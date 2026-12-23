import type { Client } from "./database";
import { load } from "cheerio/slim";
import { createHash } from "node:crypto";

import { commentUrl } from "../../lib/comments/urls";

import { fetchPublic, webUrl } from "./publicHttp";
import type { PublicResponse } from "./publicHttp";
import { discoverWebmention, isHtml } from "./webmentionHtml";

const removed = "removed";
const unpublished = "unpublished";

interface ObservedSource {
  url: string;
  revision: string;
  targets: Set<string>;
}

async function observeSource(
  source: URL,
  site: URL,
  mayPublish: boolean,
  fetchPage: typeof fetchPublic,
): Promise<ObservedSource | undefined> {
  const page = await fetchPage(source);
  if (page.status === 404 || page.status === 410) {
    return { url: source.href, revision: removed, targets: new Set() };
  }
  if (page.status !== 200 || !isHtml(page)) return;

  const $ = load(page.body);
  const marker = $("[data-webmention-content]").first();
  // A retired URL can redirect to a page outside the publishing template.
  // Read its links to decide withdrawals without treating it as a new source.
  if (mayPublish && marker.length === 0 && page.url.href === source.href)
    return;
  const canonicalPath = (url: URL) => url.pathname.replace(/\/+$/, "");
  const canPublish =
    mayPublish &&
    page.url.origin === site.origin &&
    canonicalPath(page.url) === canonicalPath(source) &&
    marker.length > 0;
  const baseHref = $("base[href]").first().attr("href");
  const base = (baseHref && webUrl(baseHref, page.url)) || page.url;
  $("script, template").remove();
  const links = canPublish
    ? marker.find("a[href], area[href]")
    : $("a[href], area[href], link[href]");
  const hrefs = links.toArray().map((node) => $(node).attr("href"));
  const replyTo = $(".h-entry .u-in-reply-to[href]").first().attr("href");
  const targets = new Set<string>();
  for (const href of [...hrefs, replyTo]) {
    const target = href ? webUrl(href, base) : undefined;
    if (target && target.origin !== site.origin) targets.add(target.href);
  }

  return {
    url: source.href,
    revision: canPublish
      ? createHash("sha256")
          .update(marker.html() ?? "")
          .update("\0" + (replyTo ?? ""))
          .digest("hex")
      : unpublished,
    targets,
  };
}

function revisionForTarget(observed: ObservedSource, target: string): string {
  return observed.targets.has(target) ? observed.revision : removed;
}

async function rememberSource(db: Client, observed: ObservedSource) {
  const previous = await db.execute({
    sql: "SELECT target, notified FROM webmention_deliveries WHERE source = ?",
    args: [observed.url],
  });
  const targets = new Map(
    observed.revision === unpublished
      ? []
      : [...observed.targets].map((target) => [target, observed.revision]),
  );
  for (const { target, notified } of previous.rows) {
    if (typeof target === "string" && notified === 1) {
      targets.set(target, revisionForTarget(observed, target));
    }
  }

  const updates = [
    ...[...targets].map(([target, revision]) => ({
      sql: `INSERT INTO webmention_deliveries (source, target, revision, processed_revision) VALUES (?, ?, ?, ?)
      ON CONFLICT(source, target) DO UPDATE SET revision = excluded.revision,
        processed_revision = excluded.processed_revision, attempts = 0, next_attempt_at = 0
      WHERE revision != excluded.revision`,
      args: [
        observed.url,
        target,
        revision,
        revision === unpublished ? revision : null,
      ],
    })),
    // Discard work for links that never reached an inbox.
    ...previous.rows.flatMap(({ target, notified }) =>
      typeof target === "string" && !targets.has(target) && notified === 0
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

export async function syncWebmentions(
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

  // Check all listed articles and rotate through other known sources.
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

  const observations = new Map<string, Promise<ObservedSource | undefined>>();
  async function reconcile(href: string): Promise<ObservedSource | undefined> {
    const url = webUrl(href);
    if (!url || url.origin !== site.origin) return;
    try {
      // Advance the rotation even when the fetch fails or the job stops.
      await db.execute({
        sql: `INSERT INTO webmention_sources (url, checked_at) VALUES (?, ?)
          ON CONFLICT(url) DO UPDATE SET checked_at = excluded.checked_at`,
        args: [href, Date.now()],
      });
      const observed = await observeSource(
        url,
        site,
        eligible.has(href),
        fetchPage,
      );
      if (observed) await rememberSource(db, observed);
      return observed;
    } catch (error) {
      report?.(error);
      return undefined;
    }
  }

  function reconcileOnce(href: string) {
    const existing = observations.get(href);
    if (existing) return existing;
    const pending = reconcile(href);
    observations.set(href, pending);
    return pending;
  }

  for (let index = 0; index < sources.length; index += 4) {
    await Promise.all(sources.slice(index, index + 4).map(reconcileOnce));
  }
  await deliverWebmentions(db, site, reconcileOnce, fetchPage, report);
}

function failure(response: PublicResponse): Error {
  return new Error("Webmention delivery returned HTTP " + response.status);
}

async function discoverEndpoint(
  target: URL,
  site: URL,
  fetchPage: typeof fetchPublic,
): Promise<URL | undefined> {
  const page = await fetchPage(target);
  if (page.status >= 500 || page.status === 429) throw failure(page);
  const endpoint = discoverWebmention(page);
  return endpoint?.origin === site.origin ? undefined : endpoint;
}

async function rememberRecipient(
  db: Client,
  source: URL,
  target: URL,
  endpoint: URL,
) {
  // Persist the recipient before POST, including when a receiver may accept
  // the request and its response or the completion write is lost.
  await db.batch(
    [
      {
        sql: "UPDATE webmention_deliveries SET notified = 1 WHERE source = ? AND target = ?",
        args: [source.href, target.href],
      },
      {
        sql: `INSERT INTO webmention_recipients (source, target, endpoint) VALUES (?, ?, ?)
        ON CONFLICT(source, target, endpoint) DO UPDATE SET withdrawn = 0`,
        args: [source.href, target.href, endpoint.href],
      },
    ],
    "write",
  );
}

async function postWebmention(
  source: URL,
  target: URL,
  endpoint: URL,
  site: URL,
  fetchPage: typeof fetchPublic,
  beforeRedirect?: (destination: URL) => Promise<void>,
) {
  const payload = new URLSearchParams({
    source: source.href,
    target: target.href,
  });
  const response = await fetchPage(
    endpoint,
    payload.toString(),
    async (destination) => {
      if (destination.origin === site.origin)
        throw new Error("Cannot deliver a Webmention to this site");
      await beforeRedirect?.(destination);
    },
  );
  if (response.status < 200 || response.status >= 300) throw failure(response);
}

async function deliveryEndpoints(
  db: Client,
  source: URL,
  target: URL,
  site: URL,
  withdrawal: boolean,
  fetchPage: typeof fetchPublic,
): Promise<URL[]> {
  if (withdrawal) {
    const { rows } = await db.execute({
      sql: "SELECT endpoint, withdrawn FROM webmention_recipients WHERE source = ? AND target = ? ORDER BY endpoint",
      args: [source.href, target.href],
    });
    if (rows.length > 0) {
      return rows
        .flatMap(({ endpoint, withdrawn }) =>
          withdrawn === 0 && typeof endpoint === "string"
            ? [new URL(endpoint)]
            : [],
        )
        .filter((endpoint) => endpoint.origin !== site.origin);
    }
    // Older deliveries may not have a recorded recipient.
  }
  const endpoint = await discoverEndpoint(target, site, fetchPage);
  if (!endpoint) return [];
  await rememberRecipient(db, source, target, endpoint);
  return [endpoint];
}

async function completeDelivery(
  db: Client,
  source: string,
  target: string,
  revision: string,
) {
  await db.execute({
    sql: `UPDATE webmention_deliveries SET processed_revision = ?, attempts = 0, next_attempt_at = 0
      WHERE source = ? AND target = ? AND revision = ?`,
    args: [revision, source, target, revision],
  });
}

async function deliverWebmentions(
  db: Client,
  site: URL,
  reconcile: (href: string) => Promise<ObservedSource | undefined>,
  fetchPage: typeof fetchPublic,
  report?: (error: unknown) => void,
): Promise<void> {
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

    const sourceUrl = webUrl(source);
    const targetUrl = webUrl(target);
    if (
      !sourceUrl ||
      !targetUrl ||
      sourceUrl.origin !== site.origin ||
      targetUrl.origin === site.origin
    ) {
      await completeDelivery(db, source, target, revision);
      continue;
    }

    try {
      const observed = await reconcile(source);
      if (!observed || revisionForTarget(observed, target) !== revision)
        continue;

      const withdrawal = revision === removed;
      const endpoints = await deliveryEndpoints(
        db,
        sourceUrl,
        targetUrl,
        site,
        withdrawal,
        fetchPage,
      );
      let delivered = true;
      for (const endpoint of endpoints) {
        try {
          await postWebmention(
            sourceUrl,
            targetUrl,
            endpoint,
            site,
            fetchPage,
            withdrawal
              ? undefined
              : (destination) =>
                  rememberRecipient(db, sourceUrl, targetUrl, destination),
          );
          if (withdrawal) {
            await db.execute({
              sql: "UPDATE webmention_recipients SET withdrawn = 1 WHERE source = ? AND target = ? AND endpoint = ?",
              args: [source, target, endpoint.href],
            });
          }
        } catch (error) {
          delivered = false;
          report?.(error);
        }
      }
      if (!delivered) continue;
      await completeDelivery(db, source, target, revision);
    } catch (error) {
      report?.(error);
    }
  }
}
