import { createClient } from "@libsql/client";
import { expect } from "@playwright/test";
import { afterEach, beforeEach, describe, test } from "node:test";
import { mf2 } from "microformats-parser";
import { readFileSync } from "node:fs";

import { syncWebmentions } from "./deliverWebmentions";
import { commentPermalink } from "./permalink";
import {
  fetchPublic,
  isPublicAddress,
  resolvePublicAddress,
  webUrl,
} from "./publicHttp";
import type { PublicResponse } from "./publicHttp";
import { receiveWebmention } from "./receiveWebmention";
import {
  expireWebmentionVerifications,
  listVisibleComments,
  submitComment,
} from "./store";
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
  for (const migration of [
    "001-comments.sql",
    "002-webmentions.sql",
    "003-webmention-state.sql",
    "004-webmention-verification-expiry.sql",
    "005-native-comment-rate-limit.sql",
  ]) {
    await db.executeMultiple(
      readFileSync(
        new URL("../../../migrations/" + migration, import.meta.url),
        "utf8",
      ),
    );
  }
});

afterEach(() => db.close());

async function receive(
  page: PublicResponse | Promise<PublicResponse>,
  destination = target,
  now = () => 3_600_000,
) {
  const request = new Request(site + "/api/webmention", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ source, target: destination }).toString(),
  });
  const result = await receiveWebmention(
    request,
    db,
    allowed,
    site,
    () => Promise.resolve(page),
    now,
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
    "test-reader",
    3_600_000,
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
  test("publishes verified Webmentions and edits immediately and respects owner removals", async () => {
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
    expect(await listVisibleComments(db, postPath, site)).toHaveLength(1);

    const rows = await db.execute("SELECT id FROM comments");
    expect(rows.rows).toHaveLength(1);
    const id = rows.rows[0]?.id;
    if (typeof id !== "string") throw new Error("Missing stored comment");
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
    expect(await listVisibleComments(db, postPath, site)).toMatchObject([
      { html: "<p>An updated reply.</p>" },
    ]);
    await db.execute({
      sql: "UPDATE comments SET status = 'hidden' WHERE id = ?",
      args: [id],
    });
    expect(await receive(make("Another edit."))).toBe(200);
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
    expect(await receive(backlink, parentUrl)).toBe(200);
    const [, mention] = await listVisibleComments(db, postPath, site);
    expect(mention).toMatchObject({
      kind: "mention",
      parentId: rootId,
      name: "writer.example",
      html: "<p>Notes</p>",
    });

    await native(replyId, rootId);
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
    expect(await native(replyId, id)).toBe("accepted");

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

  test("does not save an older verified response after the first withdrawal", async () => {
    const backlink = htmlPage(source, `<a href="${target}">A reply</a>`);
    const page = Promise.withResolvers<PublicResponse>();
    const started = Promise.withResolvers<boolean>();
    const request = new Request(site + "/api/webmention", {
      method: "POST",
      body: new URLSearchParams({ source, target }),
    });
    const first = receiveWebmention(
      request,
      db,
      allowed,
      site,
      () => {
        started.resolve(true);
        return page.promise;
      },
      () => 3_600_000,
    );
    await started.promise;
    expect(await receive(htmlPage(source, "", 410))).toBe(400);
    page.resolve(backlink);
    const olderResponse = await first;
    expect(olderResponse.status).toBe(409);
    expect(await olderResponse.text()).toContain("superseded");
    const afterWithdrawal = await db.execute("SELECT id FROM comments");
    expect(afterWithdrawal.rows).toHaveLength(0);

    expect(await receive(backlink)).toBe(200);
    const afterRestoration = await db.execute("SELECT id FROM comments");
    expect(afterRestoration.rows).toHaveLength(1);
  });

  test("expires failed verification records and keeps expired requests stale", async () => {
    const receivedAt = 3_600_000;
    const afterExpiry = receivedAt + 86_400_000;
    const backlink = htmlPage(source, `<a href="${target}">A reply</a>`);
    expect(await receive(htmlPage(source, "", 503))).toBe(502);
    const failed = await db.execute(
      "SELECT expires_at FROM webmention_verifications",
    );
    expect(failed.rows[0]?.expires_at).toBe(afterExpiry);
    await expireWebmentionVerifications(db, afterExpiry);
    const expired = await db.execute(
      "SELECT generation FROM webmention_verifications",
    );
    expect(expired.rows).toHaveLength(0);

    const delayed = Promise.withResolvers<PublicResponse>();
    const started = Promise.withResolvers<boolean>();
    const old = receiveWebmention(
      new Request(site + "/api/webmention", {
        method: "POST",
        body: new URLSearchParams({ source, target }),
      }),
      db,
      allowed,
      site,
      () => {
        started.resolve(true);
        return delayed.promise;
      },
      () => receivedAt,
    );
    await started.promise;
    expect(
      await receive(htmlPage(source, "", 410), target, () => afterExpiry),
    ).toBe(400);
    delayed.resolve(backlink);
    await old;
    expect(await listVisibleComments(db, postPath, site)).toEqual([]);
    expect(await receive(backlink, target, () => afterExpiry)).toBe(200);
    expect(await listVisibleComments(db, postPath, site)).toHaveLength(1);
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

    expect(await receive(backlink, target, () => 7_200_000)).toBe(200);
    expect(await receive(backlink)).toBe(429);
    const rolledOver = await db.execute(
      "SELECT requests, window FROM webmention_limits WHERE bucket = '*'",
    );
    expect(rolledOver.rows[0]).toMatchObject({ requests: 1, window: 2 });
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
          body,
          200,
          "<mailto:reader@example.org>; rel=webmention",
        ),
      )?.href,
    ).toBe("https://writer.example/mentions?site=42");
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
      entry: {
        name: "Robin",
        kind: "reply",
        body: "The actual reply.",
        authorUrl: null,
      },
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
    expect(webUrl("https://remote.example/" + "é".repeat(700))).toBeUndefined();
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
  await syncWebmentions(db, new URL(site), fetchPage);
  const first = await db.execute("SELECT revision FROM webmention_deliveries");
  expect(first.rows[0]?.revision).toBe("published");
  await syncWebmentions(db, new URL(site), fetchPage);
  const second = await db.execute("SELECT revision FROM webmention_deliveries");
  expect(second.rows[0]?.revision).toBe("removed");
});

test("outbound sync retries, re-notifies changed and deleted sources, and ignores hidden native comments", async () => {
  const remote = "https://receiver.example/article";
  const endpoint = "https://receiver.example/inbox?tenant=1";
  let article = `<div data-webmention-content><a href="${remote}">Link</a></div>`;
  let deleted = false;
  let unavailable = true;
  let advertisedEndpoint = endpoint;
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
      return htmlPage(
        url,
        "",
        200,
        "<" + advertisedEndpoint + ">; rel=webmention",
      );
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
    await syncWebmentions(db, new URL(site), fetchPage);
  };
  await native(rootId, null, "[A link](" + remote + ")");
  await db.execute({
    sql: "UPDATE comments SET status = 'hidden' WHERE id = ?",
    args: [rootId],
  });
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

  const originalArticle = article;
  advertisedEndpoint = "https://receiver.example/replacement";
  article = "<div data-webmention-content>Revised article with no link.</div>";
  // Simulate a receiver accepting the withdrawal while completion fails.
  await db.execute(`CREATE TRIGGER fail_completion BEFORE UPDATE OF processed_revision
    ON webmention_deliveries WHEN NEW.processed_revision = 'removed'
    BEGIN SELECT RAISE(FAIL, 'lost completion'); END`);
  await sync();
  expect(deliveries.at(-1)?.endpoint).toBe(endpoint);
  await db.execute("DROP TRIGGER fail_completion");
  expect(deliveries.at(-1)?.source).toBe(target);
  expect(deliveries).toHaveLength(4);
  // Add the link back and then delete the source altogether.
  article = originalArticle;
  await sync();
  expect(deliveries.at(-1)?.endpoint).toBe(advertisedEndpoint);
  deleted = true;
  await sync();
  expect(deliveries.at(-1)?.source).toBe(target);
  expect(deliveries.at(-1)?.endpoint).toBe(advertisedEndpoint);
  expect(deliveries).toHaveLength(6);
  await sync();
  expect(deliveries).toHaveLength(6);
});

test("withdraws an attempted delivery even when its first completion write fails", async () => {
  const remote = "https://receiver.example/article";
  const firstEndpoint = "https://receiver.example/first";
  const originalInbox = "https://receiver.example/inbox";
  const replacementInbox = "https://receiver.example/new-inbox";
  const marker = `<div data-webmention-content><a href="${remote}">Link</a></div>`;
  let body = marker;
  let advertised = firstEndpoint;
  let redirected = originalInbox;
  const posts: string[] = [];
  const fetchPage: typeof fetchPublic = async (
    url,
    payload,
    beforeRedirect,
  ) => {
    if (payload !== undefined) {
      const inbox = url.href === firstEndpoint ? new URL(redirected) : url;
      if (inbox !== url) await beforeRedirect?.(inbox);
      posts.push(inbox.href);
      return htmlPage(inbox, "", 202);
    }
    if (url.pathname === "/webmention-sources.txt")
      return htmlPage(url, "# Zaduma Webmention sources\n" + target);
    if (url.href === target) return htmlPage(url, body);
    if (url.href === remote)
      return htmlPage(url, "", 200, "<" + advertised + ">; rel=webmention");
    throw new Error("Unexpected URL " + url.href);
  };
  await db.execute(`CREATE TRIGGER fail_completion BEFORE UPDATE OF processed_revision
    ON webmention_deliveries WHEN NEW.processed_revision IS NOT NULL
    BEGIN SELECT RAISE(FAIL, 'lost completion'); END`);
  await syncWebmentions(db, new URL(site), fetchPage);
  expect(posts).toEqual([originalInbox]);
  await db.execute("DROP TRIGGER fail_completion");

  body = "<div data-webmention-content>Unlinked article</div>";
  advertised = "https://receiver.example/replacement";
  redirected = replacementInbox;
  await syncWebmentions(db, new URL(site), fetchPage);
  expect(posts).toEqual([originalInbox, replacementInbox, originalInbox]);
});

test("stops a delivery redirected to its own site", async () => {
  const remote = "https://receiver.example/article";
  const endpoint = "https://receiver.example/inbox";
  const destination = new URL("/receiver", site);
  const errors: unknown[] = [];
  const delivered: string[] = [];
  const fetchPage: typeof fetchPublic = async (
    url,
    payload,
    beforeRedirect,
  ) => {
    if (payload !== undefined) {
      expect(url.href).toBe(endpoint);
      await beforeRedirect?.(destination);
      delivered.push(destination.href);
      return htmlPage(destination, "", 202);
    }
    if (url.pathname === "/webmention-sources.txt")
      return htmlPage(url, "# Zaduma Webmention sources\n" + target);
    if (url.href === target)
      return htmlPage(
        url,
        `<div data-webmention-content><a href="${remote}">Link</a></div>`,
      );
    if (url.href === remote)
      return htmlPage(url, "", 200, "<" + endpoint + ">; rel=webmention");
    throw new Error("Unexpected URL " + url.href);
  };

  await syncWebmentions(db, new URL(site), fetchPage, (error) =>
    errors.push(error),
  );
  expect(delivered).toEqual([]);
  expect(errors).toEqual([
    expect.objectContaining({
      message: "Cannot deliver a Webmention to this site",
    }),
  ]);
  const { rows } = await db.execute(
    "SELECT endpoint FROM webmention_recipients",
  );
  expect(rows.map((row) => row.endpoint)).toEqual([endpoint]);
});

test("withdraws a moved article’s old link without publishing from its redirected URL", async () => {
  const remote = "https://receiver.example/article";
  const endpoint = "https://receiver.example/inbox";
  const replacement = site + "/new-article/";
  const newLink = "https://receiver.example/another-article";
  let moved = false;
  let keepsLink = true;
  const deliveries: string[] = [];
  const fetchPage = async (url: URL, payload?: string) => {
    if (payload !== undefined) {
      deliveries.push(new URLSearchParams(payload).get("source") ?? "");
      return htmlPage(url, "", 202);
    }
    if (url.pathname === "/webmention-sources.txt")
      return htmlPage(
        url,
        "# Zaduma Webmention sources\n" + (moved ? "" : target),
      );
    if (url.href === target) {
      const link = keepsLink ? `<a href="${remote}">Link</a>` : "";
      return moved
        ? htmlPage(replacement, link + `<a href="${newLink}">Another link</a>`)
        : htmlPage(url, "<div data-webmention-content>" + link + "</div>");
    }
    if (url.href === remote)
      return htmlPage(url, "", 200, "<" + endpoint + ">; rel=webmention");
    throw new Error("Unexpected URL " + url.href);
  };
  const sync = async () => {
    await syncWebmentions(db, new URL(site), fetchPage);
  };
  await sync();
  expect(deliveries).toEqual([target]);
  moved = true;
  await sync();
  expect(deliveries).toEqual([target]);
  const retired = await db.execute(
    "SELECT target, revision FROM webmention_deliveries",
  );
  expect(retired.rows).toHaveLength(1);
  expect(retired.rows[0]).toMatchObject({
    target: remote,
    revision: "unpublished",
  });

  keepsLink = false;
  await sync();
  expect(deliveries).toEqual([target, target]);
  await sync();
  expect(deliveries).toHaveLength(2);
});

test("reconciles an article once for two deliveries in the same run", async () => {
  const remote = "https://receiver.example";
  const urls = [remote + "/one", remote + "/two"];
  let manifestReads = 0;
  let articleReads = 0;
  const deliveries: (string | null)[] = [];
  const fetchPage: typeof fetchPublic = async (url, payload) => {
    if (payload !== undefined) {
      deliveries.push(new URLSearchParams(payload).get("target"));
      return htmlPage(url, "", 202);
    }
    if (url.pathname === "/webmention-sources.txt") {
      manifestReads++;
      return htmlPage(url, "# Zaduma Webmention sources\n" + target);
    }
    if (url.href === target) {
      articleReads++;
      const links = urls
        .map((href) => `<a href="${href}">Article</a>`)
        .join("");
      return htmlPage(url, `<main data-webmention-content>${links}</main>`);
    }
    return htmlPage(url, "", 200, `<${remote}/inbox>; rel=webmention`);
  };

  await syncWebmentions(db, new URL(site), fetchPage);

  expect(manifestReads).toBe(1);
  expect(articleReads).toBe(1);
  expect(deliveries.sort()).toEqual(urls);
});
