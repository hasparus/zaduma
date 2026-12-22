import { load } from "cheerio/slim";
import LinkHeader from "http-link-header";
import { mf2 } from "microformats-parser";

import type { InteractionKind } from "../../lib/comments/config";

import { webUrl } from "./publicHttp";
import type { PublicResponse } from "./publicHttp";
import type { ExternalInteraction } from "./store";

type Item = ReturnType<typeof mf2>["items"][number];
type Property = Item["properties"][string][number];

type WebmentionVerification =
  | { status: "unlinked" }
  | { status: "fragment-mismatch" }
  | { status: "verified"; entry: ExternalInteraction };

function propertyValue(value: Property | undefined): string | undefined {
  if (typeof value === "string") return value;
  return typeof value?.value === "string" ? value.value : undefined;
}

function hasMentionRel(rel: string | undefined): boolean {
  return rel?.toLowerCase().split(/\s+/).includes("webmention") ?? false;
}

export function isHtml(response: PublicResponse): boolean {
  const type = response.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  return type === "text/html" || type === "application/xhtml+xml";
}

export function discoverWebmention(response: PublicResponse): URL | undefined {
  const link = response.headers.get("link");
  if (link) {
    try {
      for (const ref of LinkHeader.parse(link).refs) {
        if (!hasMentionRel(ref.rel) || ref.anchor) continue;
        const endpoint = webUrl(ref.uri, response.url);
        if (endpoint) return endpoint;
      }
    } catch {
      // An invalid Link header does not preclude discovery in the document.
    }
  }

  if (!isHtml(response)) return;
  const $ = load(response.body);
  for (const node of $("link[href], a[href]").toArray()) {
    const element = $(node);
    if (!hasMentionRel(element.attr("rel"))) continue;
    const endpoint = webUrl(element.attr("href")!, response.url);
    if (endpoint) return endpoint;
  }
  return;
}

function targetKey(url: URL): string {
  const key = new URL(url);
  key.hash = "";
  key.pathname = key.pathname.replace(/\/+$/, "") || "/";
  return key.href;
}

function matchingTarget(
  value: string | undefined,
  base: URL,
  target: URL,
): boolean {
  const candidate = value ? webUrl(value, base) : undefined;
  if (!candidate) return false;
  if (target.hash && target.hash !== candidate.hash) return false;
  return targetKey(candidate) === targetKey(target);
}

const relations: [string, InteractionKind][] = [
  ["in-reply-to", "reply"],
  ["like-of", "like"],
  ["repost-of", "repost"],
  ["mention-of", "mention"],
];

function cleanText(text: string | undefined, length: number): string {
  return text?.trim().slice(0, length) ?? "";
}

export function verifyWebmention(
  response: PublicResponse,
  target: URL,
): WebmentionVerification {
  const $ = load(response.body);
  const baseHref = $("base[href]").first().attr("href");
  const base = (baseHref && webUrl(baseHref, response.url)) || response.url;
  $(
    "base, script, style, template, img, picture, video, audio, object, iframe",
  ).remove();
  const key = targetKey(target);
  const backlinks = $("a[href], area[href], link[href]")
    .toArray()
    .flatMap((node) => {
      const href = $(node).attr("href");
      const url = href ? webUrl(href, base) : undefined;
      return url && targetKey(url) === key ? [{ node, url }] : [];
    });
  if (backlinks.length === 0) return { status: "unlinked" };

  const matchingLinks = backlinks.filter(
    ({ url }) => !target.hash || target.hash === url.hash,
  );
  if (matchingLinks.length === 0) return { status: "fragment-mismatch" };

  const linkedEntries = new Set(
    matchingLinks.flatMap(({ node }) =>
      $(node).closest(".h-entry, .hentry").toArray(),
    ),
  );
  const items: Item[] = [];
  // Nested entry scopes can count the same HTML multiple times.
  let remaining = response.body.length * 2;
  for (const node of linkedEntries) {
    const markup = $.html(node);
    if (markup.length > remaining) break;
    remaining -= markup.length;
    const { items: parsed } = mf2(markup, { baseUrl: base.href });
    items.push(...parsed.filter((item) => item.type?.includes("h-entry")));
  }
  const primary =
    items.find((item) =>
      item.properties.url?.some((value) =>
        matchingTarget(propertyValue(value), base, response.url),
      ),
    ) ?? items[0];
  const relation =
    primary &&
    relations.find(([property]) =>
      primary.properties[property]?.some((value) =>
        matchingTarget(propertyValue(value), base, target),
      ),
    );
  const author = primary?.properties.author?.[0];
  const card =
    typeof author === "object" && "properties" in author
      ? author.properties
      : undefined;
  const authorLink = typeof author === "string" ? webUrl(author) : undefined;
  const name = cleanText(
    propertyValue(card?.name?.[0]) ??
      (typeof author === "string" && !authorLink ? author : undefined),
    100,
  );
  const cardHref = propertyValue(card?.url?.[0]);
  const authorUrl = cardHref ? webUrl(cardHref, base) : authorLink;
  const published = Date.parse(
    propertyValue(primary?.properties.published?.[0]) ?? "",
  );
  const title = cleanText(
    propertyValue(primary?.properties.name?.[0]) ?? $("title").first().text(),
    160,
  );
  const kind = relation?.[1] ?? "mention";
  const body = cleanText(
    kind === "like" || kind === "repost"
      ? ""
      : (propertyValue(primary?.properties.content?.[0]) ??
          propertyValue(primary?.properties.summary?.[0]) ??
          title),
    1600,
  );

  return {
    status: "verified",
    entry: {
      kind,
      body,
      name: name || response.url.hostname,
      authorUrl: authorUrl?.href ?? null,
      published: Number.isFinite(published)
        ? new Date(published).toISOString()
        : null,
    },
  };
}
