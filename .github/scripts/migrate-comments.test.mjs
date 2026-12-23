import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { createClient } from "@libsql/client";

import {
  migrateComments,
  migrateConfiguredComments,
} from "./migrate-comments.mjs";

const migrations = new URL("../../migrations/", import.meta.url);
const names = readdirSync(migrations)
  .filter((name) => name.endsWith(".sql"))
  .sort();

function testDatabase(t) {
  const db = createClient({ url: "file::memory:" });
  t.after(() => db.close());
  return db;
}

test("applies pending migrations once and records their order", async (t) => {
  const db = testDatabase(t);
  assert.deepEqual(await migrateComments(db), { adopted: 0, applied: names });
  assert.deepEqual(await migrateComments(db), { adopted: 0, applied: [] });
});

test("adopts a manually migrated database and preserves existing comments", async (t) => {
  const db = testDatabase(t);
  for (const name of names.slice(0, 4))
    await db.executeMultiple(readFileSync(new URL(name, migrations), "utf8"));
  await db.execute(
    "INSERT INTO comments (id, post_path, name, body) VALUES ('old', '/article', 'Guest', 'Existing comment')",
  );

  assert.deepEqual(await migrateComments(db), {
    adopted: 4,
    applied: names.slice(4),
  });
  const result = await db.execute("SELECT body FROM comments WHERE id = 'old'");
  assert.equal(result.rows[0]?.body, "Existing comment");
  assert.deepEqual(await migrateComments(db), { adopted: 0, applied: [] });
});

test("rejects a partial manual migration", async (t) => {
  const db = testDatabase(t);
  await db.execute("CREATE TABLE comments (id TEXT PRIMARY KEY)");
  await assert.rejects(
    migrateComments(db),
    /does not match a complete migration prefix/,
  );
});

test("rolls back a failed migration without leaving partial changes", async (t) => {
  const db = testDatabase(t);
  await migrateComments(db);
  const temporary = mkdtempSync(join(tmpdir(), "comments-migrations-"));
  t.after(() => rmSync(temporary, { recursive: true, force: true }));
  const directory = pathToFileURL(temporary + "/");
  for (const name of names)
    copyFileSync(new URL(name, migrations), new URL(name, directory));
  writeFileSync(
    new URL("999-fails.sql", directory),
    "CREATE TABLE partial (id TEXT); INSERT INTO missing VALUES (1);",
  );

  await assert.rejects(
    migrateComments(db, directory),
    /no such table: missing/,
  );
  const result = await db.execute(
    "SELECT name FROM sqlite_schema WHERE name = 'partial'",
  );
  assert.equal(result.rows.length, 0);
  assert.deepEqual(await migrateComments(db), { adopted: 0, applied: [] });
});

for (const [scheme, endpoint] of [
  ["turso", "/v3/pipeline"],
  ["libsql", "/v2/pipeline"],
]) {
  test(`connects to ${scheme} migrations over HTTPS without falling back on auth failure`, async (t) => {
    const requests = [];
    t.mock.method(globalThis, "fetch", async (input, init) => {
      requests.push(new Request(input, init));
      return new Response(null, { status: 401 });
    });

    await assert.rejects(
      migrateConfiguredComments({
        COMMENTS_DATABASE_URL: `${scheme}://comments.example.test`,
        COMMENTS_DATABASE_AUTH_TOKEN: "test-token",
      }),
      /401/,
    );
    assert.ok(requests.length > 0);
    for (const request of requests) {
      assert.equal(request.url, "https://comments.example.test" + endpoint);
      assert.equal(request.headers.get("authorization"), "Bearer test-token");
    }
  });
}

test("skips an unconfigured database and catches incomplete credentials", async () => {
  await migrateConfiguredComments({});
  await assert.rejects(
    migrateConfiguredComments({
      COMMENTS_DATABASE_URL: "libsql://example.com",
    }),
    /Set both comments database credentials/,
  );
});
