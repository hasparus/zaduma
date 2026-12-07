import { createClient } from "@libsql/client";
import { expect } from "@playwright/test";
import { afterEach, beforeEach, describe, test } from "node:test";
import { mf2 } from "microformats-parser";
import { readFileSync } from "node:fs";

import {
  deliverWebmentions,
  scanWebmentionSources,
} from "./deliverWebmentions";
import { commentPermalink } from "./permalink";
import {
  fetchPublic,
  isPublicAddress,
  resolvePublicAddress,
  webUrl,
} from "./publicHttp";
import type { PublicResponse } from "./publicHttp";
import { receiveWebmention } from "./receiveWebmention";
import { listVisibleComments, submitComment } from "./store";
import { discoverWebmention, verifyWebmention } from "./webmentionHtml";

const site = "https://blog.example";
const postPath = "/an-article";
const target = site + postPath + "/";
const allowed = new Set([postPath]);
const source = "https://writer.example/response";
const rootId = "11111111-1111-4111-8111-111111111111";
const replyId = "22222222-2222-4222-8222-222222222222";

function htmlPage(
  url: string | URL,
  body: string,
  status = 200,
  link?: string,
): PublicResponse {
  return {
    url: new URL(url),
    body,
    status,
    headers: new Headers({
      "content-type": "text/html",
      ...(link ? { link } : {}),
    }),
  };
}

let db: ReturnType<typeof createClient>;

beforeEach(async () => {
  db = createClient({ url: "file::memory:" });
  for (const migration of ["001-comments.sql", "002-webmentions.sql"]) {
    await db.executeMultiple(
      readFileSync(
        new URL("../../../migrations/" + migration, import.meta.url),
        "utf8",
      ),
    );
  }
});

afterEach(() => db.close());

async function receive(page: PublicResponse, destination = target) {
  const request = new Request(site + "/api/webmention", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ source, target: destination }).toString(),
  });
  const result = await receiveWebmention(request, db, allowed, site, () =>
    Promise.resolve(page),
  );
  return result.status;
}

async function publish(id: string) {
  await db.execute({
    sql: "UPDATE comments SET status = 'visible' WHERE id = ?",
    args: [id],
  });
}

async function native(
  id: string,
  parentId: string | null,
  body = "**A comment.**",
) {
  return submitComment(
    db,
    postPath,
    { id, parentId, body, name: "Reader & writer" },
    site,
  );
}

function permalink(id: string) {
  return commentPermalink(
    new Request(site + "/comments/" + id),
    db,
    allowed,
    site,
  );
}

describe("Webmention receiving", () => {
  test("verifies and deduplicates MF2 replies, re-moderates edits, and withdraws a removed link", async () => {
    const make = (body: string) =>
      htmlPage(
        source,
        `<article class="h-entry">
      <a class="u-in-reply-to" href="${target}">Article</a>
      <a class="p-author h-card" href="/about"><span class="p-name">Robin</span></a>
      <time class="dt-published" datetime="2026-03-01T10:00:00Z">March 1</time>
      <div class="e-content">${body}</div>
    </article>`,
      );
    const first = make("A verified reply.");
    expect(await receive(first)).toBe(200);
    expect(await receive(first)).toBe(200);
    expect(await listVisibleComments(db, postPath, site)).toEqual([]);

    const rows = await db.execute("SELECT id FROM comments");
    expect(rows.rows).toHaveLength(1);
    const id = rows.rows[0]?.id;
    if (typeof id !== "string") throw new Error("Missing stored comment");
    await publish(id);

    const [external] = await listVisibleComments(db, postPath, site);
    expect(external).toMatchObject({
      kind: "reply",
      name: "Robin",
      authorUrl: "https://writer.example/about",
      sourceUrl: source,
      targetUrl: target,
      createdAt: "2026-03-01T10:00:00.000Z",
    });
    expect(await receive(first)).toBe(200);
    expect(await listVisibleComments(db, postPath, site)).toHaveLength(1);
    expect(await receive(make("An updated reply."))).toBe(200);
    expect(await listVisibleComments(db, postPath, site)).toHaveLength(0);
    await publish(id);
    expect(
      await receive(htmlPage(source, "The original link was removed.")),
    ).toBe(200);
    expect(await listVisibleComments(db, postPath, site)).toHaveLength(0);
    expect(await receive(htmlPage(source, "", 410))).toBe(200);
  });

  test("accepts an ordinary backlink to a comment and never exposes a hidden reply chain", async () => {
    await native(rootId, null);
    const parentUrl = site + "/comments/" + rootId;
    const backlink = htmlPage(
      source,
      `<title>Notes</title><a href="${parentUrl}">Reader's note</a>`,
    );
    expect(await receive(backlink, parentUrl)).toBe(400);
    await publish(rootId);
    expect(await receive(backlink, parentUrl)).toBe(200);
    await db.execute(
      "UPDATE comments SET status = 'visible' WHERE source_url IS NOT NULL",
    );
    const [, mention] = await listVisibleComments(db, postPath, site);
    expect(mention).toMatchObject({
      kind: "mention",
      parentId: rootId,
      name: "writer.example",
      html: "<p>Notes</p>",
    });

    await native(replyId, rootId);
    const pending = await permalink(replyId);
    expect(pending.status).toBe(404);
    await publish(replyId);
    const response = await permalink(replyId);
    expect(response.status).toBe(200);
    const markup = await response.text();
    const [entry] = mf2(markup, { baseUrl: site }).items;
    expect(entry?.properties["in-reply-to"]).toEqual([parentUrl]);
    expect(entry?.properties.url).toEqual([site + "/comments/" + replyId]);
    expect(entry?.properties.author).toEqual(["Reader & writer"]);
    expect(markup).toContain("<strong>A comment.</strong>");
    expect(response.headers.get("link")).toContain('rel="webmention"');

    await db.execute({
      sql: "UPDATE comments SET status = 'hidden' WHERE id = ?",
      args: [rootId],
    });
    expect(await listVisibleComments(db, postPath, site)).toHaveLength(0);
    const hidden = await permalink(replyId);
    expect(hidden.status).toBe(404);
  });

  test("withdraws a canonical interaction only after its last backlink disappears", async () => {
    const section = target + "#introduction";
    const otherSection = target + "#conclusion";
    const backlink = htmlPage(source, `<a href="${section}">A reply</a>`);
    expect(await receive(backlink, section)).toBe(200);
    const rows = await db.execute("SELECT id, target_url FROM comments");
    const id = rows.rows[0]?.id;
    if (typeof id !== "string") throw new Error("Missing stored comment");
    expect(rows.rows[0]?.target_url).toBe(target);
    await publish(id);
    expect(await native(replyId, id)).toBe("pending");
    await publish(replyId);

    expect(await receive(backlink, otherSection)).toBe(400);
    expect(await listVisibleComments(db, postPath, site)).toHaveLength(2);
    const visibleReply = await permalink(replyId);
    expect(visibleReply.status).toBe(200);

    expect(await receive(htmlPage(source, "Backlink removed"), section)).toBe(
      200,
    );
    expect(await listVisibleComments(db, postPath, site)).toEqual([]);
    const withdrawnReply = await permalink(replyId);
    expect(withdrawnReply.status).toBe(404);
  });

  test("bounds repeated submissions before fetching the source", async () => {
    const backlink = htmlPage(source, `<a href="${target}">Mention</a>`);
    for (let attempt = 0; attempt < 15; attempt++)
      expect(await receive(backlink)).toBe(200);
    expect(await receive(backlink)).toBe(429);
    const global = await db.execute(
      "SELECT requests FROM webmention_limits WHERE bucket = '*'",
    );
    expect(global.rows[0]?.requests).toBe(15);
  });

  test("rejects oversized form bodies before looking up the source", async () => {
    const request = new Request(site + "/api/webmention", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "source=" + "a".repeat(12_000),
    });
    const result = await receiveWebmention(request, db, allowed, site, () => {
      throw new Error("An oversized request must not fetch its source");
    });
    expect(result.status).toBe(413);
  });
});

describe("Webmention protocol and safe fetching", () => {
  test("discovers Link headers first, then HTML endpoints in document order", () => {
    const body =
      '<!-- <link rel="webmention" href="/fake"> --><a rel="other WEBMENTION" href="../mentions?site=42">Here</a><link rel="webmention" href="/second">';
    expect(
      discoverWebmention(
        htmlPage(
          "https://remote.example/posts/one",
          body,
          200,
          '</headers?site=5>; rel="alternate WebMention", </ignored>; rel=webmention',
        ),
      )?.href,
    ).toBe("https://remote.example/headers?site=5");
    expect(
      discoverWebmention(htmlPage("https://remote.example/posts/one", body))
        ?.href,
    ).toBe("https://remote.example/mentions?site=42");
    expect(
      discoverWebmention(
        htmlPage(
          source,
          '<link rel="webmention"><link rel="webmention" href="">',
        ),
      )?.href,
    ).toBe(source);
  });

  test("classifies likes and reposts only for the linked target and extracts plain text", () => {
    for (const [property, kind] of [
      ["like-of", "like"],
      ["repost-of", "repost"],
    ] as const) {
      const result = verifyWebmention(
        htmlPage(
          source,
          `<article class="h-entry"><a class="u-${property}" href="${target}">link</a></article>`,
        ),
        new URL(target),
      );
      expect(result).toMatchObject({ status: "verified", entry: { kind } });
    }
    const invalid = verifyWebmention(
      htmlPage(
        source,
        `<script>const text = '<a href="${target}">fake</a>'</script>`,
      ),
      new URL(target),
    );
    expect(invalid).toEqual({ status: "unlinked" });
    const markup = htmlPage(
      source,
      `<article class="h-entry"><a class="u-in-reply-to" href="${target}">Reply</a>
      <p class="e-content">&lt;iframe&gt;plain text&lt;/iframe&gt;<img src="/tracker.png"><script>hidden</script></p></article>`,
    );
    expect(verifyWebmention(markup, new URL(target))).toMatchObject({
      status: "verified",
      entry: { body: "<iframe>plain text</iframe>" },
    });
  });

  test("attributes a feed backlink to the entry that contains it", () => {
    const unrelated = `<article class="h-entry">
      <a class="u-url" href="${source}">Unrelated entry</a>
      <span class="p-author">Alex</span><p class="e-content">Different post.</p>
    </article>`;
    const response = htmlPage(
      source,
      `${unrelated}<article class="h-entry">
        <span class="p-author">Robin</span>
        <a class="u-in-reply-to" href="${target}">Article</a>
        <p class="e-content">The actual reply.</p>
      </article>`,
    );
    expect(verifyWebmention(response, new URL(target))).toMatchObject({
      status: "verified",
      entry: { name: "Robin", kind: "reply", body: "The actual reply." },
    });
    const ordinary = htmlPage(
      source,
      `<title>Links of the week</title>${unrelated}<a href="${target}">Article</a>`,
    );
    expect(verifyWebmention(ordinary, new URL(target))).toMatchObject({
      status: "verified",
      entry: {
        name: "writer.example",
        kind: "mention",
        body: "Links of the week",
      },
    });
  });

  test("disallows non-web schemes, credentials, unusual ports, and unsafe DNS answers", async () => {
    for (const value of [
      "file:///etc/hosts",
      "https://user:pass@remote.example/",
      "https://remote.example:8080/",
    ]) {
      expect(webUrl(value)).toBeUndefined();
    }
    for (const address of [
      "127.0.0.1",
      "10.0.0.1",
      "169.254.169.254",
      "100.64.0.1",
      "::1",
      "::ffff:192.168.1.1",
      "fd00::1",
    ]) {
      expect(isPublicAddress(address)).toBe(false);
    }
    expect(isPublicAddress("8.8.8.8")).toBe(true);
    expect(await apiMixedDns().catch((error: unknown) => error)).toEqual(
      new Error("Webmention host must resolve only to public IP addresses"),
    );
    expect(
      await fetchPublic(new URL("http://127.0.0.1/")).catch(
        (error: unknown) => error,
      ),
    ).toEqual(
      new Error("Webmention host must resolve only to public IP addresses"),
    );
  });
});

function apiMixedDns() {
  return resolvePublicAddress("example.test", () =>
    Promise.resolve([
      { address: "8.8.8.8", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]),
  );
}

test("rotates failed source scans so later withdrawals still get checked", async () => {
  const unavailable = Array.from(
    { length: 40 },
    (_, index) => new URL("/unavailable-" + index, site).href,
  );
  const withdrawn = new URL("/withdrawn", site).href;
  const remote = "https://receiver.example/article";
  await db.batch(
    [...unavailable, withdrawn].map((url, index) => ({
      sql: "INSERT INTO webmention_sources (url, checked_at) VALUES (?, ?)",
      args: [url, index],
    })),
  );
  await db.execute({
    sql: `INSERT INTO webmention_deliveries
      (source, target, revision, processed_revision, notified) VALUES (?, ?, 'published', 'published', 1)`,
    args: [withdrawn, remote],
  });
  const fetchPage = async (url: URL) => {
    if (url.pathname === "/webmention-sources.txt")
      return htmlPage(url, "# Zaduma Webmention sources");
    if (url.href === withdrawn) return htmlPage(url, "", 410);
    throw new Error("Source timed out");
  };
  await scanWebmentionSources(db, new URL(site), fetchPage);
  const first = await db.execute("SELECT revision FROM webmention_deliveries");
  expect(first.rows[0]?.revision).toBe("published");
  await scanWebmentionSources(db, new URL(site), fetchPage);
  const second = await db.execute("SELECT revision FROM webmention_deliveries");
  expect(second.rows[0]?.revision).toBe("removed");
});

test("outbound sync retries, re-notifies changed and deleted sources, and gates pending native comments", async () => {
  const remote = "https://receiver.example/article";
  const endpoint = "https://receiver.example/inbox?tenant=1";
  let article = `<div data-webmention-content><a href="${remote}">Link</a></div>`;
  let deleted = false;
  let unavailable = true;
  let enabled = false;
  const deliveries: {
    endpoint: string;
    source: string | null;
    target: string | null;
  }[] = [];
  const fetchPage = async (url: URL, payload?: string) => {
    if (payload !== undefined) {
      const form = new URLSearchParams(payload);
      deliveries.push({
        endpoint: url.href,
        source: form.get("source"),
        target: form.get("target"),
      });
      return htmlPage(url, "", unavailable ? 503 : 202);
    }
    if (url.pathname === "/webmention-sources.txt") {
      return htmlPage(
        url,
        enabled
          ? "# Zaduma Webmention sources\n" + (deleted ? "" : target + "\n")
          : "# Webmentions disabled\n",
      );
    }
    if (url.href === target) return htmlPage(url, article, deleted ? 410 : 200);
    if (url.href === remote)
      return htmlPage(url, "", 200, "<" + endpoint + ">; rel=webmention");
    if (url.pathname.startsWith("/comments/")) {
      const response = await commentPermalink(
        new Request(url),
        db,
        allowed,
        site,
      );
      return htmlPage(url, await response.text(), response.status);
    }
    throw new Error("Unexpected URL " + url.href);
  };
  const sync = async () => {
    await scanWebmentionSources(db, new URL(site), fetchPage);
    await deliverWebmentions(db, new URL(site), fetchPage);
  };
  await native(rootId, null, "[A link](" + remote + ")");
  expect(await sync().catch((error: unknown) => error)).toEqual(
    new Error("The deployed site did not publish a Webmention manifest"),
  );
  expect(deliveries).toHaveLength(0);
  enabled = true;
  await sync();
  expect(deliveries).toEqual([{ endpoint, source: target, target: remote }]);
  await sync();
  expect(deliveries).toHaveLength(1);
  unavailable = false;
  await db.execute("UPDATE webmention_deliveries SET next_attempt_at = 0");
  await sync();
  expect(deliveries).toHaveLength(2);
  await publish(rootId);
  await sync();
  expect(deliveries.at(-1)?.source).toBe(site + "/comments/" + rootId);
  expect(deliveries).toHaveLength(3);

  article = "<div data-webmention-content>Revised article with no link.</div>";
  await sync();
  expect(deliveries.at(-1)?.source).toBe(target);
  expect(deliveries).toHaveLength(4);
  // Add the link back and then delete the source altogether.
  article = `<div data-webmention-content><a href="${remote}">Restored link</a></div>`;
  await sync();
  deleted = true;
  await sync();
  expect(deliveries.at(-1)?.source).toBe(target);
  expect(deliveries).toHaveLength(6);
  await sync();
  expect(deliveries).toHaveLength(6);
});
