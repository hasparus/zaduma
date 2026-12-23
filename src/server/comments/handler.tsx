import type { Client } from "./database";
import ipaddr from "ipaddr.js";
import { createHash } from "node:crypto";
import { isIP } from "node:net";

import { commentIdPattern } from "../../lib/comments/urls";
import { SITE_URL } from "../../lib/siteMeta";
import { commentLimits } from "../../lib/comments/config";

import { readSmallBody } from "./requestBody";
import { listVisibleComments, submitComment } from "./store";
import type { CommentSubmission } from "./store";

function parseSubmission(json: unknown): CommentSubmission | undefined {
  if (typeof json !== "object" || json === null) return;
  if (!("id" in json && "body" in json && "parentId" in json)) return;
  const { id, parentId, body } = json;
  const name = "name" in json ? json.name : "";
  if (typeof id !== "string" || !commentIdPattern.test(id)) return;
  if (
    parentId !== null &&
    (typeof parentId !== "string" || !commentIdPattern.test(parentId))
  )
    return;
  if (typeof name !== "string" || name.trim().length > commentLimits.name)
    return;
  if (
    typeof body !== "string" ||
    !body.trim() ||
    body.length > commentLimits.body
  )
    return;
  return { id, parentId, name: name.trim() || "Anonymous", body };
}

function problem(
  status: number,
  message: string,
  headers?: HeadersInit,
): Response {
  return Response.json(
    { message },
    {
      status,
      headers: { "Cache-Control": "no-store", ...headers },
    },
  );
}

function clientBucket(address: string | null | undefined): string {
  if (!address || !isIP(address)) return "unidentified";
  const ip = ipaddr.process(address);
  // Treat an IPv6 /64 as one client so address rotation does not reset its budget.
  const key =
    ip.kind() === "ipv6"
      ? Buffer.from(ip.toByteArray().slice(0, 8)).toString("hex")
      : ip.toString();
  return createHash("sha256").update(key).digest("hex");
}

export async function handleComments(
  request: Request,
  db: Client,
  allowedPosts: ReadonlySet<string>,
  site = SITE_URL,
  {
    trustedAddress,
    now = Date.now,
  }: { trustedAddress?: string | null; now?: () => number } = {},
): Promise<Response> {
  const url = new URL(request.url);
  const post = url.searchParams.get("post");
  if (!post || !allowedPosts.has(post))
    return problem(404, "Comments are disabled for this post.");

  if (request.method === "GET") {
    return Response.json(
      { comments: await listVisibleComments(db, post, site) },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  }

  if (request.method !== "POST") {
    return problem(405, "This method is unavailable.", { Allow: "GET, POST" });
  }
  if (request.headers.get("Origin") !== url.origin) {
    return problem(403, "Submit comments from the post page.");
  }
  if (
    request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return problem(415, "Send the comment as JSON.");
  }

  const payload = await readSmallBody(request, 12_000);
  if (payload === undefined) return problem(413, "This comment is too long.");

  let json: unknown;
  try {
    json = JSON.parse(payload);
  } catch {
    return problem(400, "The comment could not be read.");
  }
  const submission = parseSubmission(json);
  if (!submission)
    return problem(
      400,
      "Enter a comment within the length limits. A name is optional.",
    );

  const received = now();
  const result = await submitComment(
    db,
    post,
    submission,
    site,
    clientBucket(trustedAddress),
    received,
  );
  if (typeof result === "object") {
    const seconds = Math.max(1, Math.ceil((result.retryAt - received) / 1000));
    return problem(429, "Too many comments. Please try again later.", {
      "Retry-After": String(seconds),
    });
  }

  switch (result) {
    case "accepted":
      return Response.json(
        { status: "accepted" },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      );
    case "missing-parent":
      return problem(409, "That comment is no longer available for replies.");
    case "conflict":
      return problem(409, "This submission has already been used. Try again.");
  }
}
