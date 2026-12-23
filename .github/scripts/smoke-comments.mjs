import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

import { chromium } from "@playwright/test";

import { createCommentsClient } from "../../src/server/comments/client.mts";

const project = "zaduma";
const post = "/features/comments";
const preview = new URL(process.argv[2] ?? "https://invalid.invalid");
const previewHostname = new RegExp(
  String.raw`^${project}-[a-z0-9]+-hasparus-projects\.vercel\.app$`,
);
assert.ok(
  preview.protocol === "https:" &&
    !preview.username &&
    !preview.password &&
    !preview.port &&
    previewHostname.test(preview.hostname),
  "Pass the unique Vercel Preview deployment URL",
);

let deployment;
try {
  deployment = JSON.parse(
    execFileSync(
      "vercel",
      ["inspect", preview.origin, "--json", "--scope", "hasparus-projects"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ),
  );
} catch {
  throw new Error("Could not verify Vercel deployment metadata");
}
assert.ok(
  deployment.target === "preview" &&
    deployment.readyState === "READY" &&
    deployment.name === project &&
    deployment.url === preview.hostname,
  "The deployment must be a ready Preview of the matching project",
);

const { COMMENTS_DATABASE_URL, COMMENTS_DATABASE_AUTH_TOKEN } = process.env;
const dbUrl = new URL(COMMENTS_DATABASE_URL ?? "libsql://invalid.invalid");
assert.ok(
  ["libsql:", "turso:"].includes(dbUrl.protocol) &&
    new RegExp(
      String.raw`^${project}-pr-[0-9]+-hasparus(?:\.[a-z0-9-]+)?\.turso\.io$`,
    ).test(dbUrl.hostname) &&
    COMMENTS_DATABASE_AUTH_TOKEN,
  "Supply the disposable Preview database credentials",
);

const db = createCommentsClient({
  url: dbUrl.href,
  authToken: COMMENTS_DATABASE_AUTH_TOKEN,
});
const probe = crypto.randomUUID();
const author = "Preview smoke " + probe.slice(0, 8);
const body = "Saved comment " + probe;
let browser;
try {
  // Prove the deployment reads from this disposable database before submitting
  // a comment through the browser. Always remove the isolated test rows.
  await db.execute({
    sql: "INSERT INTO comments (id, post_path, name, body, status) VALUES (?, ?, ?, ?, 'visible')",
    args: [probe, post, author, "Smoke database probe"],
  });
  const api = new URL("/api/comments", preview);
  api.searchParams.set("post", post);
  const response = await fetch(api, { redirect: "error" });
  assert.equal(response.status, 200);
  const { comments } = await response.json();
  assert.ok(
    comments.some(({ id }) => id === probe),
    "Preview is using another database",
  );

  browser = await chromium.launch({
    channel: process.env.SMOKE_BROWSER_CHANNEL,
  });
  const page = await browser.newPage();
  const article = new URL(post + "/", preview);
  await page.goto(article.href);
  assert.equal(new URL(page.url()).origin, preview.origin);
  const discussion = page.getByRole("region", {
    name: "Comments",
    exact: true,
  });
  await discussion.scrollIntoViewIfNeeded();
  await discussion
    .getByRole("button", { name: "Comment", exact: true })
    .click();
  const form = discussion.getByRole("form", { name: "Leave a comment" });
  await form.getByLabel("Comment", { exact: true }).fill(body);
  const [submitted] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url() === api.href && response.request().method() === "POST",
    ),
    form.getByRole("button", { name: "Submit comment", exact: true }).click(),
  ]);
  assert.equal(submitted.status(), 201);

  await page.reload();
  await discussion.scrollIntoViewIfNeeded();
  await discussion
    .getByText(body, { exact: true })
    .waitFor({ state: "visible" });
  const { rows } = await db.execute({
    sql: "SELECT id FROM comments WHERE post_path = ? AND name = 'Anonymous' AND body = ? AND status = 'visible'",
    args: [post, body],
  });
  assert.equal(
    rows.length,
    1,
    "The browser comment must persist in disposable Turso",
  );
  // eslint-disable-next-line no-console -- Report the smoke test result.
  console.log(
    "Anonymous Preview comment persisted after reload and was found in disposable Turso.",
  );
} finally {
  try {
    await browser?.close();
    await db.batch(
      [
        {
          sql: "DELETE FROM native_comment_submissions WHERE comment_id IN (SELECT id FROM comments WHERE post_path = ? AND name = 'Anonymous' AND body = ?)",
          args: [post, body],
        },
        {
          sql: "DELETE FROM comments WHERE id = ? OR (post_path = ? AND name = 'Anonymous' AND body = ?)",
          args: [probe, post, body],
        },
      ],
      "write",
    );
  } finally {
    db.close();
  }
}
