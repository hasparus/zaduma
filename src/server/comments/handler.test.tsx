import { createClient } from "@libsql/client";
import { expect } from "@playwright/test";
import { afterEach, beforeEach, describe, test } from "node:test";
import { readFileSync } from "node:fs";

import { handleComments } from "./handler";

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
      new URL("../../../migrations/002-webmentions.sql", import.meta.url),
      "utf8",
    ),
  );
});
afterEach(() => db.close());

async function submit(
  draft: { id: string; parentId: string | null; name: string; body: string },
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
  test("queues submissions and retries, publishes moderated Markdown, and hides descendants", async () => {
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
    expect(await visible()).toEqual([]);
    const pending = await db.execute("SELECT id FROM comments");
    expect(pending.rows).toHaveLength(1);
    await db.execute({
      sql: "UPDATE comments SET status = 'visible' WHERE id = ?",
      args: [parent.id],
    });

    const [published] = await visible();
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
    await db.execute({
      sql: "UPDATE comments SET status = 'visible' WHERE id = ?",
      args: [reply.id],
    });
    const thread = await visible();
    expect(thread.map((entry) => entry.parentId)).toEqual([null, parent.id]);

    await db.execute({
      sql: "UPDATE comments SET status = 'hidden' WHERE id = ?",
      args: [parent.id],
    });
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
});
