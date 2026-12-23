import { createClient } from "@libsql/client";
import { expect } from "@playwright/test";
import { afterEach, beforeEach, describe, test } from "node:test";
import { readFileSync } from "node:fs";

import { handleComments } from "./handler";
import type { CommentSubmission } from "./store";

const origin = "https://blog.example";
const post = "/why-dragon";
const endpoint = origin + "/api/comments?post=" + post;
const allowed = new Set([post, "/another-post"]);
const migration = readFileSync(
  new URL("../../../migrations/001-comments.sql", import.meta.url),
  "utf8",
);

let db: ReturnType<typeof createClient>;

beforeEach(async () => {
  db = createClient({ url: "file::memory:" });
  await db.executeMultiple(migration);
  await db.executeMultiple(
    readFileSync(
      new URL(
        "../../../migrations/005-native-comment-rate-limit.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await db.executeMultiple(
    readFileSync(
      new URL("../../../migrations/002-webmentions.sql", import.meta.url),
      "utf8",
    ),
  );
});
afterEach(() => db.close());

async function submit(
  draft: { id: string; parentId: string | null; name?: string; body: string },
  url = endpoint,
  from = origin,
  mediaType = "application/json",
) {
  const request = new Request(url, {
    method: "POST",
    headers: { "Content-Type": mediaType },
    body: JSON.stringify(draft),
  });
  request.headers.set("Origin", from);
  const response = await handleComments(request, db, allowed);
  return response.status;
}

async function visible() {
  const response = await handleComments(new Request(endpoint), db, allowed);
  const payload = (await response.json()) as {
    comments: { html: string; name: string; parentId: string | null }[];
  };
  return payload.comments;
}

describe("comments endpoint", () => {
  test("accepts anonymous comments and replies, while rejecting empty messages", async () => {
    const comment = {
      id: crypto.randomUUID(),
      parentId: null,
      body: "A comment without a name.",
    };
    expect(await submit(comment)).toBe(201);
    expect(await submit({ ...comment, name: " " })).toBe(201);
    const reply = {
      id: crypto.randomUUID(),
      parentId: comment.id,
      name: "",
      body: "A reply without a name.",
    };
    expect(await submit(reply)).toBe(201);
    expect(
      await submit({ ...comment, id: crypto.randomUUID(), body: " " }),
    ).toBe(400);
    const comments = await visible();
    expect(comments.map(({ name }) => name)).toEqual([
      "Anonymous",
      "Anonymous",
    ]);
  });

  test("publishes Markdown immediately, deduplicates retries, and hides descendants", async () => {
    const parent = {
      id: crypto.randomUUID(),
      parentId: null,
      name: "Reader",
      body: "**Nice post**\n\n- One\n- Two\n\n<span>Literal text</span>\n\n![Photo](https://example.test/)",
    };
    expect(await submit(parent, endpoint, origin, "Application/JSON")).toBe(
      201,
    );
    expect(await submit(parent)).toBe(201);
    const comments = await visible();
    expect(comments).toHaveLength(1);
    const [published] = comments;
    expect(published?.html).toContain("<strong>Nice post</strong>");
    expect(published?.html).toContain("<li>Two</li>");
    expect(published?.html).toContain("&lt;span&gt;");
    expect(published?.html).not.toContain("<img");

    const reply = {
      id: crypto.randomUUID(),
      parentId: parent.id,
      name: "Another reader",
      body: "A reply.",
    };
    expect(await submit(reply)).toBe(201);
    const thread = await visible();
    expect(thread.map((entry) => entry.parentId)).toEqual([null, parent.id]);

    await db.execute({
      sql: "UPDATE comments SET status = 'hidden' WHERE id = ?",
      args: [parent.id],
    });
    expect(await submit(parent)).toBe(201);
    expect(await visible()).toEqual([]);
    expect(
      await submit({ ...reply, id: crypto.randomUUID(), parentId: reply.id }),
    ).toBe(409);
  });

  test("rejects cross-origin submissions, disabled posts, and replies across posts", async () => {
    const draft = {
      id: crypto.randomUUID(),
      parentId: null,
      name: "Reader",
      body: "Hello",
    };
    expect(await submit(draft, endpoint, "https://elsewhere.example")).toBe(
      403,
    );
    expect(await submit(draft, origin + "/api/comments?post=/disabled")).toBe(
      404,
    );
    expect(await submit(draft)).toBe(201);
    await db.execute("UPDATE comments SET status = 'visible'");
    expect(
      await submit(
        { ...draft, id: crypto.randomUUID(), parentId: draft.id },
        origin + "/api/comments?post=/another-post",
      ),
    ).toBe(409);
  });

  test("limits new posts and replies per client across discussions, while allowing exact retries", async () => {
    const start = 3_600_000;
    const client = "2001:db8:1234:1::1";
    const original = {
      id: crypto.randomUUID(),
      parentId: null,
      name: "Reader",
      body: "A comment.",
    };
    function postComment(
      draft: CommentSubmission,
      address: string,
      now = start,
      url = endpoint,
    ) {
      const request = new Request(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      request.headers.set("Origin", origin);
      return handleComments(request, db, allowed, origin, {
        trustedAddress: address,
        now: () => now,
      });
    }

    const first = await postComment(original, client);
    expect(first.status).toBe(201);
    const replies = await Promise.all(
      Array.from({ length: 10 }, () =>
        postComment(
          { ...original, id: crypto.randomUUID(), parentId: original.id },
          client,
        ),
      ),
    );
    expect(replies.filter(({ status }) => status === 201)).toHaveLength(9);
    expect(replies.filter(({ status }) => status === 429)).toHaveLength(1);
    expect(await visible()).toHaveLength(10);

    const draft = { ...original, id: crypto.randomUUID() };
    const rotated = "2001:db8:1234:1::2";
    const limited = await postComment(
      draft,
      rotated,
      start + 5000,
      origin + "/api/comments?post=/another-post",
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("895");
    expect(limited.headers.get("Cache-Control")).toBe("no-store");
    const replay = await postComment(original, rotated);
    expect(replay.status).toBe(201);
    const conflict = await postComment(
      { ...original, body: "Different content." },
      rotated,
    );
    expect(conflict.status).toBe(409);
    const otherClient = await postComment(
      { ...draft, id: crypto.randomUUID() },
      "2001:db8:1234:2::1",
    );
    expect(otherClient.status).toBe(201);
    const afterExpiry = await postComment(
      draft,
      rotated,
      start + 15 * 60 * 1000,
    );
    expect(afterExpiry.status).toBe(201);
  });
});
