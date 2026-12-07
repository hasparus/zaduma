import type { Client } from "@libsql/client";
import { load } from "cheerio/slim";
import { createHash } from "node:crypto";

import { commentUrl } from "../../lib/comments/urls";

import { fetchPublic, webUrl } from "./publicHttp";
import type { PublicResponse } from "./publicHttp";
import { discoverWebmention, isHtml } from "./webmentionHtml";

const removed = "removed";

interface PublishedSource {
  url: string;
  revision: string;
  targets: Set<string>;
}

async function observeSource(
  source: URL,
  site: URL,
  fetchPage: typeof fetchPublic,
): Promise<PublishedSource | undefined> {
  const page = await fetchPage(source);
  if (page.url.origin !== site.origin) return;
  if (page.status === 404 || page.status === 410) {
    return { url: source.href, revision: removed, targets: new Set() };
  }
  if (page.status !== 200 || !isHtml(page)) return;

  const $ = load(page.body);
  const marker = $("[data-webmention-content]").first();
  if (marker.length === 0) return;
  const targets = new Set<string>();
  const markup = marker.html() ?? "";
  const replyTo = $(".h-entry .u-in-reply-to[href]").first().attr("href");
  const links = marker
    .find("a[href], area[href]")
    .toArray()
    .map((node) => $(node).attr("href"));
  for (const href of [...links, replyTo]) {
    const target = href ? webUrl(href, page.url) : undefined;
    if (target && target.origin !== site.origin) targets.add(target.href);
  }

  return {
    url: source.href,
    revision: createHash("sha256")
      .update(markup)
      .update("\0" + (replyTo ?? ""))
      .digest("hex"),
    targets,
  };
}

async function rememberSource(db: Client, observed: PublishedSource) {
  const previous = await db.execute({
    sql: "SELECT target, notified FROM webmention_deliveries WHERE source = ?",
    args: [observed.url],
  });
  const targets = new Map(
    [...observed.targets].map((target) => [target, observed.revision]),
  );
  for (const { target, notified } of previous.rows) {
    if (typeof target === "string" && !targets.has(target) && notified === 1) {
      targets.set(target, removed);
    }
  }

  const updates = [
    ...[...targets].map(([target, revision]) => ({
      sql: `INSERT INTO webmention_deliveries (source, target, revision) VALUES (?, ?, ?)
      ON CONFLICT(source, target) DO UPDATE SET revision = excluded.revision,
        attempts = 0, next_attempt_at = 0
      WHERE revision != excluded.revision`,
      args: [observed.url, target, revision],
    })),
    // A link withdrawn before its first delivery needs no notification.
    ...previous.rows.flatMap(({ target, notified }) =>
      typeof target === "string" &&
      !observed.targets.has(target) &&
      notified === 0
        ? [
            {
              sql: "DELETE FROM webmention_deliveries WHERE source = ? AND target = ? AND notified = 0",
              args: [observed.url, target],
            },
          ]
        : [],
    ),
  ];
  if (updates.length > 0) await db.batch(updates, "write");
}

async function productionManifest(site: URL, fetchPage: typeof fetchPublic) {
  const manifest = await fetchPage(new URL("/webmention-sources.txt", site));
  const lines = manifest.body.trim().split(/\r?\n/);
  if (
    manifest.status !== 200 ||
    manifest.url.origin !== site.origin ||
    lines.shift() !== "# Zaduma Webmention sources"
  ) {
    throw new Error("The deployed site did not publish a Webmention manifest");
  }

  const sources = new Set<string>();
  for (const line of lines) {
    const source = webUrl(line);
    if (source?.origin === site.origin && !source.hash && !source.search)
      sources.add(source.href);
  }
  return sources;
}

export async function scanWebmentionSources(
  db: Client,
  site: URL,
  fetchPage = fetchPublic,
  report?: (error: unknown) => void,
): Promise<void> {
  const articles = await productionManifest(site, fetchPage);
  const [approved, recorded] = await db.batch([
    "SELECT id FROM comments WHERE source_url IS NULL AND status = 'visible'",
    "SELECT url, checked_at FROM webmention_sources ORDER BY checked_at, url",
  ]);
  const eligible = new Set(articles);
  for (const row of approved?.rows ?? []) {
    if (typeof row.id === "string") eligible.add(commentUrl(site.href, row.id));
  }

  // Check all published articles after a deployment. Rotate through the newer
  // native permalinks and old sources on the periodic run.
  const scheduled = new Map([...eligible].map((url) => [url, 0]));
  for (const row of recorded?.rows ?? []) {
    if (typeof row.url === "string")
      scheduled.set(row.url, Number(row.checked_at));
  }
  const sources = [
    ...articles,
    ...[...scheduled.entries()]
      .filter(([url]) => !articles.has(url))
      .sort((a, b) => a[1] - b[1])
      .slice(0, 40)
      .map(([url]) => url),
  ];
  for (let index = 0; index < sources.length; index += 4) {
    await Promise.all(
      sources.slice(index, index + 4).map(async (href) => {
        const url = webUrl(href);
        if (!url || url.origin !== site.origin) return;
        try {
          // Rotate attempted sources even when the fetch fails or the job stops.
          await db.execute({
            sql: `INSERT INTO webmention_sources (url, checked_at) VALUES (?, ?)
              ON CONFLICT(url) DO UPDATE SET checked_at = excluded.checked_at`,
            args: [href, Date.now()],
          });
          const observed = await observeSource(url, site, fetchPage);
          if (observed && (eligible.has(href) || observed.revision === removed))
            await rememberSource(db, observed);
        } catch (error) {
          report?.(error);
        }
      }),
    );
  }
}

function failure(response: PublicResponse): Error {
  return new Error("Webmention delivery returned HTTP " + response.status);
}

export async function deliverWebmentions(
  db: Client,
  site: URL,
  fetchPage = fetchPublic,
  report?: (error: unknown) => void,
): Promise<void> {
  // Gating every run on the deployed manifest avoids sending from previews or
  // from a local checkout, including when a production build disabled comments.
  const articles = await productionManifest(site, fetchPage);
  const due = await db.execute({
    sql: `SELECT source, target, revision, attempts FROM webmention_deliveries
      WHERE processed_revision IS NOT revision AND next_attempt_at <= ?
      ORDER BY next_attempt_at, source, target LIMIT 24`,
    args: [Date.now()],
  });
  for (const row of due.rows) {
    const { source, target, revision, attempts } = row;
    if (
      typeof source !== "string" ||
      typeof target !== "string" ||
      typeof revision !== "string"
    )
      continue;
    const sourceUrl = webUrl(source);
    const targetUrl = webUrl(target);
    if (
      !sourceUrl ||
      !targetUrl ||
      sourceUrl.origin !== site.origin ||
      targetUrl.origin === site.origin
    )
      continue;
    const retry = Math.min(
      86_400_000,
      60_000 * 2 ** Math.min(11, Number(attempts)),
    );
    const claim = await db.execute({
      sql: `UPDATE webmention_deliveries SET attempts = attempts + 1, next_attempt_at = ?
        WHERE source = ? AND target = ? AND revision = ? AND processed_revision IS NOT revision AND next_attempt_at <= ?`,
      args: [Date.now() + retry, source, target, revision, Date.now()],
    });
    if (claim.rowsAffected !== 1) continue;

    try {
      const page = await observeSource(sourceUrl, site, fetchPage);
      if (!page) continue;
      const isComment = sourceUrl.pathname.startsWith("/comments/");
      if (page.revision !== removed && !isComment && !articles.has(source))
        continue;
      const current = page.targets.has(target) ? page.revision : removed;
      if (current !== revision) {
        await rememberSource(db, page);
        continue;
      }

      const targetPage = await fetchPage(targetUrl);
      if (targetPage.status >= 500 || targetPage.status === 429)
        throw failure(targetPage);
      const endpoint = discoverWebmention(targetPage);
      let notified = 0;
      if (endpoint && endpoint.origin !== site.origin) {
        const payload = new URLSearchParams({ source, target }).toString();
        const response = await fetchPage(endpoint, payload);
        if (response.status < 200 || response.status >= 300)
          throw failure(response);
        notified = 1;
      }
      await db.execute({
        sql: `UPDATE webmention_deliveries SET processed_revision = ?, notified = max(notified, ?),
          attempts = 0, next_attempt_at = 0 WHERE source = ? AND target = ? AND revision = ?`,
        args: [revision, notified, source, target, revision],
      });
    } catch (error) {
      report?.(error);
    }
  }
}
