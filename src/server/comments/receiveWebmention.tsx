import type { Client } from "./database";

import { articleUrl, commentIdPattern } from "../../lib/comments/urls";

import { fetchPublic, webUrl } from "./publicHttp";
import { readSmallBody } from "./requestBody";
import type { LocalTarget } from "./store";
import {
  retractWebmention,
  saveWebmention,
  startWebmentionVerification,
  visibleComment,
} from "./store";
import { isHtml, verifyWebmention } from "./webmentionHtml";

function reply(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function localTarget(
  db: Client,
  posts: ReadonlySet<string>,
  site: string,
  url: URL,
): Promise<LocalTarget | undefined> {
  if (url.origin !== new URL(site).origin || url.search) return;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const id = /^\/comments\/([^/]+)$/.exec(path)?.[1];
  if (id && commentIdPattern.test(id)) {
    const parent = await visibleComment(db, id, posts, site);
    if (!parent) return;
    return {
      postPath: parent.postPath,
      parentId: id,
      url: parent.comment.sourceUrl,
    };
  }
  for (const postPath of posts) {
    const canonical = articleUrl(site, postPath);
    if (
      new URL(canonical).pathname.replace(/\/+$/, "") ===
      (path === "/" ? "" : path)
    ) {
      return { postPath, parentId: null, url: canonical };
    }
  }
  return;
}

async function takeLimit(db: Client, host: string, window: number) {
  const result = await db.execute({
    sql: `WITH buckets(bucket, quota) AS (VALUES ('*', 120), (:host, 15))
      INSERT INTO webmention_limits (bucket, window, requests)
      SELECT bucket, :window, 1 FROM buckets
      WHERE NOT EXISTS (
        SELECT 1 FROM webmention_limits AS usage JOIN buckets USING (bucket)
        WHERE usage.window > :window
          OR (usage.window = :window AND usage.requests >= buckets.quota)
      )
      ON CONFLICT(bucket) DO UPDATE SET
        requests = CASE WHEN window = excluded.window THEN requests + 1 ELSE 1 END,
        window = excluded.window`,
    args: { host: "host:" + host, window },
  });
  return result.rowsAffected === 2;
}

export async function receiveWebmention(
  request: Request,
  db: Client,
  posts: ReadonlySet<string>,
  site: string,
  fetchPage = fetchPublic,
  now = Date.now,
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Send source and target by POST.", {
      status: 405,
      headers: { Allow: "POST" },
    });
  }
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/x-www-form-urlencoded"
  ) {
    return reply(415, "Send source and target as form fields.");
  }

  const body = await readSmallBody(request, 12_000);
  if (body === undefined) return reply(413, "Request too large.");
  const form = new URLSearchParams(body);
  const source = webUrl(form.get("source") ?? "");
  const target = webUrl(form.get("target") ?? "");
  if (
    !source ||
    !target ||
    source.origin === new URL(site).origin ||
    form.getAll("source").length !== 1 ||
    form.getAll("target").length !== 1
  ) {
    return reply(400, "Provide an external source and a valid target.");
  }
  const local = await localTarget(db, posts, site, target);
  if (!local) return reply(400, "This target does not accept Webmentions.");

  const receivedAt = now();
  const window = Math.floor(receivedAt / 3_600_000);
  if (!(await takeLimit(db, source.hostname, window))) {
    return new Response("Too many Webmentions. Try again later.", {
      status: 429,
      headers: { "Retry-After": "3600", "Cache-Control": "no-store" },
    });
  }
  await db.execute({
    sql: "DELETE FROM webmention_limits WHERE window < ?",
    args: [window - 1],
  });

  const reservation = await startWebmentionVerification(
    db,
    source.href,
    local.url,
    receivedAt,
  );
  let page;
  try {
    page = await fetchPage(source);
  } catch {
    return reply(422, "Could not safely read the source URL.");
  }
  if (page.url.origin === new URL(site).origin)
    return reply(400, "Provide an external source.");

  const removed = page.status === 404 || page.status === 410;
  if (!removed && (page.status !== 200 || !isHtml(page))) {
    return reply(
      page.status >= 500 ? 502 : 422,
      "The source did not return an HTML page.",
    );
  }
  const canonicalTarget = new URL(local.url);
  canonicalTarget.hash = target.hash;
  const verification = removed
    ? ({ status: "unlinked" } as const)
    : verifyWebmention(page, canonicalTarget);
  if (verification.status === "fragment-mismatch")
    return reply(400, "The source does not link to the requested fragment.");
  if (verification.status === "unlinked") {
    const outcome = await retractWebmention(
      db,
      source.href,
      local.url,
      reservation,
    );
    if (outcome === "withdrawn") return reply(200, "Webmention withdrawn.");
    if (outcome === "unlinked")
      return reply(400, "The source does not link to the target.");
    return reply(409, "A newer Webmention check superseded this one.");
  }

  const outcome = await saveWebmention(
    db,
    source.href,
    local,
    verification.entry,
    reservation,
  );
  if (outcome === "saved") return reply(200, "Webmention verified.");
  if (outcome === "superseded")
    return reply(409, "A newer Webmention check superseded this one.");
  return reply(409, "This discussion no longer accepts this Webmention.");
}
