// @ts-check

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { createClient } from "@libsql/client";

import { createCommentsClient } from "../../src/server/comments/client.mjs";

const migrationDirectory = new URL("../../migrations/", import.meta.url);
// This prefix was shipped as manual SQL. Later migrations always use the ledger.
const lastManualMigration = "005-native-comment-rate-limit.sql";
const schemaQuery =
  "SELECT name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY name";

/** @param {URL} directory */
function readMigrations(directory) {
  return readdirSync(directory)
    .filter((name) => /^\d{3}-[^/]+\.sql$/.test(name))
    .sort()
    .map((name) => {
      const sql = readFileSync(new URL(name, directory), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      return { name, sql, checksum };
    });
}

/** @param {import("@libsql/client").ResultSet | import("@tursodatabase/serverless/compat").ResultSet} result */
function schemaOf(result) {
  return result.rows.map((row) => [row.name, row.sql]);
}

/**
 * Compare against the actual SQLite schema produced by each manual migration
 * prefix. A partial or drifted schema cannot be marked as migrated.
 * @param {import("@libsql/client").Transaction | import("@tursodatabase/serverless/compat").Transaction} transaction
 * @param {ReturnType<typeof readMigrations>} migrations
 */
async function manualMigrationCount(transaction, migrations) {
  const cutoff = migrations.findIndex(
    ({ name }) => name === lastManualMigration,
  );
  if (cutoff === -1)
    throw new Error("Missing the final manual comments migration");

  const shadow = createClient({ url: "file::memory:" });
  try {
    const snapshots = [[]];
    for (const migration of migrations.slice(0, cutoff + 1)) {
      await shadow.executeMultiple(migration.sql);
      snapshots.push(schemaOf(await shadow.execute(schemaQuery)));
    }

    const names = new Set(snapshots.flat().map(([name]) => name));
    const actual = schemaOf(await transaction.execute(schemaQuery)).filter(
      ([name]) => names.has(name),
    );
    const fingerprint = JSON.stringify(actual);
    const count = snapshots.findIndex(
      (schema) => JSON.stringify(schema) === fingerprint,
    );
    if (count === -1)
      throw new Error(
        "Comments schema does not match a complete migration prefix",
      );
    return count;
  } finally {
    shadow.close();
  }
}

/**
 * Check, apply, and record migrations in one write transaction. Concurrent
 * deploys recheck the committed ledger after acquiring the database write lock.
 * @param {ReturnType<typeof createCommentsClient>} db
 * @param {URL} [directory]
 */
export async function migrateComments(db, directory = migrationDirectory) {
  const migrations = readMigrations(directory);
  if (migrations.length === 0) throw new Error("No comments migrations found");

  const transaction = await db.transaction("write");
  try {
    await transaction.execute(`CREATE TABLE IF NOT EXISTS comments_schema_migrations (
      name TEXT PRIMARY KEY NOT NULL,
      checksum TEXT NOT NULL
    )`);
    const { rows } = await transaction.execute(
      "SELECT name, checksum FROM comments_schema_migrations ORDER BY name",
    );
    for (const [index, row] of rows.entries()) {
      if (
        row.name !== migrations[index]?.name ||
        row.checksum !== migrations[index]?.checksum
      )
        throw new Error(
          "Comments migration history does not match this revision at " +
            String(row.name),
        );
    }

    const adopted =
      rows.length === 0
        ? await manualMigrationCount(transaction, migrations)
        : 0;
    for (const migration of migrations.slice(0, adopted)) {
      await transaction.execute({
        sql: "INSERT INTO comments_schema_migrations (name, checksum) VALUES (?, ?)",
        args: [migration.name, migration.checksum],
      });
    }
    const pending = migrations.slice(rows.length + adopted);
    for (const migration of pending) {
      await transaction.executeMultiple(migration.sql);
      await transaction.execute({
        sql: "INSERT INTO comments_schema_migrations (name, checksum) VALUES (?, ?)",
        args: [migration.name, migration.checksum],
      });
    }
    await transaction.commit();
    return { adopted, applied: pending.map(({ name }) => name) };
  } finally {
    transaction.close();
  }
}

/** @param {Record<string, string | undefined>} env */
export async function migrateConfiguredComments(env) {
  const {
    COMMENTS_DATABASE_URL: url,
    COMMENTS_DATABASE_AUTH_TOKEN: authToken,
  } = env;
  if (!url && !authToken) return;
  if (!url || !authToken)
    throw new Error("Set both comments database credentials before deploying");

  const db = createCommentsClient({ url, authToken }, createClient);
  try {
    const { adopted, applied } = await migrateComments(db);
    if (adopted)
      process.stdout.write(
        `Recorded ${adopted} existing comments migrations.\n`,
      );
    for (const name of applied) process.stdout.write(`Applied ${name}.\n`);
    if (applied.length === 0)
      process.stdout.write("Comments schema is up to date.\n");
  } finally {
    db.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await migrateConfiguredComments(process.env);
}
