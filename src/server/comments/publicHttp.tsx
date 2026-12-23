import { lookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

const maxResponseBytes = 512 * 1024;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

export function webUrl(input: string, base?: string | URL): URL | undefined {
  if (input.length > 4096) return;
  try {
    const url = new URL(input, base);
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.href.length <= 4096
    )
      return url;
  } catch {
    return;
  }
  return;
}

export function isPublicAddress(address: string): boolean {
  if (!isIP(address)) return false;
  const ip = ipaddr.process(address);
  // Only global IPv6 unicast, with special-use subnets also filtered by ipaddr.
  if (ip.kind() === "ipv6" && !/[23]/.test(ip.toNormalizedString().charAt(0)))
    return false;
  return ip.range() === "unicast";
}

export async function resolvePublicAddress(
  hostname: string,
  resolveAll = (host: string) => lookup(host, { all: true }),
): Promise<LookupAddress> {
  const host = hostname.replaceAll(/^\[|\]$/g, "");
  const family = isIP(host);
  const addresses = family
    ? [{ address: host, family }]
    : await resolveAll(host);
  const first = addresses[0];
  if (!first || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error("Webmention host must resolve only to public IP addresses");
  }
  return first;
}

export interface PublicResponse {
  url: URL;
  status: number;
  headers: Headers;
  body: string;
}

function download(
  url: URL,
  address: LookupAddress,
  signal: AbortSignal,
  payload?: string,
): Promise<PublicResponse> {
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const outgoing = request(
      url,
      {
        method: payload === undefined ? "GET" : "POST",
        agent: false,
        signal,
        // Preserve the hostname for TLS and Host while using the validated DNS answer.
        lookup: (_host, options, callback) => {
          if (options.all) callback(null, [address]);
          else callback(null, address.address, address.family);
        },
        headers: {
          "User-Agent": "Zaduma Webmention",
          Accept: "text/html, application/xhtml+xml, text/plain;q=0.5",
          "Accept-Encoding": "identity",
          ...(payload === undefined
            ? {}
            : {
                "Content-Type": "application/x-www-form-urlencoded",
                "Content-Length": Buffer.byteLength(payload),
              }),
        },
      },
      (response) => {
        const status = response.statusCode ?? 502;
        const headers = new Headers();
        for (const [key, value] of Object.entries(response.headers)) {
          if (value !== undefined)
            headers.set(key, Array.isArray(value) ? value.join(", ") : value);
        }
        if (
          payload !== undefined ||
          redirectStatuses.has(status) ||
          status >= 400
        ) {
          response.destroy();
          resolve({ url, status, headers, body: "" });
          return;
        }
        if (
          Number(headers.get("Content-Length")) > maxResponseBytes ||
          !["", "identity"].includes(
            headers.get("Content-Encoding")?.toLowerCase() ?? "",
          )
        ) {
          response.destroy();
          reject(new Error("Unsupported Webmention response size or encoding"));
          return;
        }

        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > maxResponseBytes) {
            response.destroy(
              new Error("Webmention response exceeded the size limit"),
            );
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () =>
          resolve({
            url,
            status,
            headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    outgoing.on("error", reject);
    outgoing.end(payload);
  });
}

async function beforeDeadline<T>(
  signal: AbortSignal,
  task: () => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const result = await Promise.race([task(), cancelled]);
    signal.throwIfAborted();
    return result;
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export async function fetchPublic(
  input: URL,
  payload?: string,
  beforePostRedirect?: (destination: URL) => Promise<void>,
): Promise<PublicResponse> {
  let url = webUrl(input.href);
  const signal = AbortSignal.timeout(8000);
  for (let hop = 0; hop <= 5 && url; hop++) {
    const destination = url;
    const address = await beforeDeadline(signal, () =>
      resolvePublicAddress(destination.hostname),
    );
    if (hop > 0 && payload !== undefined && beforePostRedirect)
      await beforeDeadline(signal, () => beforePostRedirect(destination));
    const response = await download(destination, address, signal, payload);
    if (!redirectStatuses.has(response.status)) return response;
    const location = response.headers.get("Location");
    if (!location) return response;
    // Only redirects that preserve an unsafe HTTP method can forward a form.
    if (
      payload !== undefined &&
      response.status !== 307 &&
      response.status !== 308
    )
      return response;
    url = webUrl(location, url);
  }
  throw new Error("Unsafe or excessive Webmention redirects");
}
