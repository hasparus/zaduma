import { expect, test } from "@playwright/test";

import type { PublicComment } from "../src/lib/comments/config";
import { articleUrl, commentUrl } from "../src/lib/comments/urls";
import { SITE_URL } from "../src/lib/siteMeta";

test("the enabled post uses one discussion and advertises the receiver", async ({
  page,
}) => {
  const postPath = "/features/comments/";
  const post = articleUrl(SITE_URL, postPath);
  const rootId = "11111111-1111-4111-8111-111111111111";
  const rootUrl = commentUrl(SITE_URL, rootId);
  const externalUrl = "https://example.org/response";
  const entries: PublicComment[] = [
    {
      id: rootId,
      parentId: null,
      name: "Mira",
      html: "<p>You can reply to this demo.</p>",
      createdAt: "2026-07-08T10:00:00Z",
      sourceUrl: rootUrl,
      targetUrl: post,
      external: false,
      kind: "reply",
      authorUrl: null,
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      parentId: rootId,
      name: "Reader",
      html: "<p>I tried the reply editor on my own site.</p>",
      createdAt: "2026-07-09T10:00:00Z",
      sourceUrl: externalUrl,
      targetUrl: rootUrl,
      external: true,
      kind: "reply",
      authorUrl: "https://example.org/",
    },
  ];
  await page.route("**/api/comments?**", async (route) => {
    if (route.request().method() === "POST") {
      const payload = route.request().postDataJSON() as { id: string };
      expect(payload).toMatchObject({
        parentId: rootId,
        name: "Guest",
        body: "**I tried it.**",
      });
      entries.push({
        id: payload.id,
        parentId: rootId,
        name: "Guest",
        html: "<p><strong>I tried it.</strong></p>",
        createdAt: "2026-07-10T10:00:00Z",
        sourceUrl: commentUrl(SITE_URL, payload.id),
        targetUrl: rootUrl,
        external: false,
        kind: "reply",
        authorUrl: null,
      });
      await route.fulfill({ status: 201, json: { status: "accepted" } });
      return;
    }
    await route.fulfill({ json: { comments: entries } });
  });
  await page.route("**/api/webmention", async (route) => {
    expect(
      new URLSearchParams(route.request().postData() ?? "").get("target"),
    ).toBe(post);
    await route.fulfill({ status: 200, body: "Webmention verified." });
  });
  await page.goto(postPath);
  const discussion = page.getByRole("region", { name: "Comments" });
  await expect(discussion).toBeVisible();
  await expect(discussion).toHaveCSS("font-size", "14px");
  await expect(page.locator('link[rel="webmention"]')).toHaveAttribute(
    "href",
    "/api/webmention",
  );
  await discussion.scrollIntoViewIfNeeded();
  await expect(
    discussion.getByRole("link", { name: "Comment permalink" }),
  ).toHaveAttribute("href", rootUrl);
  const externalReply = discussion.getByRole("link", {
    name: "Reply from example.org",
  });
  await expect(externalReply).toHaveAttribute("href", externalUrl);
  await expect(discussion.getByText("You can reply to this demo.")).toHaveCSS(
    "font-size",
    "14px",
  );
  await discussion
    .getByRole("button", { name: "Hide replies to Mira" })
    .click();
  await expect(externalReply).toBeHidden();
  await discussion
    .getByRole("button", { name: "Show 1 reply to Mira" })
    .click();
  await expect(externalReply).toBeVisible();

  await discussion.getByRole("button", { name: "Reply to Mira" }).click();
  const reply = discussion.getByRole("form", { name: "Reply to Mira" });
  const guestName = reply.getByLabel("Name", { exact: true });
  const replyBody = reply.getByLabel("Reply", { exact: true });
  await expect(guestName).toHaveAttribute("placeholder", "Name (optional)");
  await expect(guestName).toHaveCSS("border-bottom-width", "0px");
  await expect(replyBody).toHaveAccessibleDescription("markdown supported");
  await expect(
    reply.getByRole("button", { name: "Submit reply" }).locator("svg"),
  ).toBeVisible();
  const offsets = await reply
    .locator("textarea, input")
    .evaluateAll((fields) =>
      fields.map(
        (field) =>
          field.getBoundingClientRect().left +
          Number.parseFloat(getComputedStyle(field).paddingLeft),
      ),
    );
  expect(offsets[0]).toBe(offsets[1]);
  await reply.getByLabel("Name", { exact: true }).fill("Guest");
  await reply.getByLabel("Reply", { exact: true }).fill("**I tried it.**");
  await reply.getByRole("button", { name: "Submit reply" }).click();
  await expect(discussion.getByText("Reply submitted.")).toBeVisible();
  await expect(
    discussion.getByText("I tried it.", { exact: true }),
  ).toBeVisible();
  await discussion
    .getByRole("button", { name: "Webmention", exact: true })
    .click();
  const form = discussion.getByRole("form", {
    name: "Respond on your own website",
  });
  const input = form.getByLabel("Response URL");
  const send = form.getByRole("button", { name: "Submit link" });
  await expect(send).toBeDisabled();
  await input.fill("not a URL");
  await send.click();
  await expect(form.getByRole("status")).toContainText("Enter a full URL");
  await input.fill(externalUrl);
  await send.click();
  const responseUrl = form.getByLabel("Response URL");
  await expect(responseUrl).toHaveCSS("font-size", "14px");
  await expect(form.getByRole("status")).toContainText("Link checked.");
});

test("comments stay disabled on the Markdown cheat sheet", async ({ page }) => {
  await page.goto("/features/markdown-cheat-sheet/");
  await expect(
    page.getByRole("heading", { name: /markdown cheat sheet/i }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Comments" })).toHaveCount(0);
  await expect(page.locator('link[rel="webmention"]')).toHaveCount(0);
});

test("reopening a draft preserves its retry ID and newer edits survive a late response", async ({
  page,
}) => {
  const postPath = "/features/comments/";
  const rootId = "11111111-1111-4111-8111-111111111111";
  const entry: PublicComment = {
    id: rootId,
    parentId: null,
    name: "Mira",
    html:
      "<ul><li>Map<ul><li>Compass</li></ul></li></ul><pre><code>" +
      "x".repeat(220) +
      "</code></pre>",
    createdAt: "2026-07-08T10:00:00Z",
    sourceUrl: commentUrl(SITE_URL, rootId),
    targetUrl: articleUrl(SITE_URL, postPath),
    external: false,
    kind: "reply",
    authorUrl: null,
  };
  const ids: string[] = [];
  let failRefresh = false;
  const retryStarted = Promise.withResolvers<boolean>();
  const finishRetry = Promise.withResolvers<boolean>();
  await page.route("**/api/comments?**", async (route) => {
    if (route.request().method() === "GET") {
      if (failRefresh) {
        failRefresh = false;
        await route.fulfill({ status: 503, json: {} });
        return;
      }
      await route.fulfill({ json: { comments: [entry] } });
      return;
    }
    const { id } = route.request().postDataJSON() as { id: string };
    ids.push(id);
    if (ids.length === 1) {
      await route.fulfill({ status: 503, json: { message: "Try again." } });
      return;
    }
    if (ids.length === 2) {
      retryStarted.resolve(true);
      await finishRetry.promise;
    }
    await route.fulfill({ status: 201, json: { status: "accepted" } });
  });

  await page.goto(postPath);
  const discussion = page.getByRole("region", { name: "Comments" });
  await discussion.scrollIntoViewIfNeeded();
  await expect(discussion.locator("ul ul")).toHaveCSS(
    "list-style-type",
    "disc",
  );
  await expect(discussion.locator("pre code")).toHaveCSS(
    "white-space",
    "pre-wrap",
  );
  const open = discussion.getByRole("button", { name: "Comment", exact: true });
  const form = discussion.getByRole("form", { name: "Leave a comment" });
  const body = form.getByLabel("Comment", { exact: true });
  const submit = form.getByRole("button", { name: "Submit comment" });
  await open.click();
  await form.getByLabel("Name", { exact: true }).fill("Guest");
  await body.fill("Original draft");
  await submit.click();
  await expect(form.getByRole("alert")).toHaveText("Try again.");

  await open.click();
  await open.click();
  await expect(body).toHaveValue("Original draft");
  await expect(form.getByRole("alert")).toHaveText("Try again.");
  await submit.click();
  await retryStarted.promise;
  expect(ids[1]).toBe(ids[0]);

  await discussion.getByRole("button", { name: "Reply to Mira" }).click();
  await open.click();
  await expect(
    form.getByRole("button", { name: "Submitting…" }),
  ).toBeDisabled();
  await body.fill("Newer draft");
  const response = page.waitForResponse(
    (result) =>
      result.request().method() === "POST" &&
      result.url().includes("/api/comments?"),
  );
  const refreshed = page.waitForResponse(
    (result) =>
      result.request().method() === "GET" &&
      result.url().includes("/api/comments?"),
  );
  finishRetry.resolve(true);
  await response;
  await refreshed;
  await expect(body).toHaveValue("Newer draft");
  await expect(form.getByRole("alert")).toHaveCount(0);
  failRefresh = true;
  await submit.click();
  await expect(discussion.getByText("Comment submitted.")).toBeVisible();
  const refresh = discussion.getByRole("button", {
    name: "Retry loading comments",
  });
  await expect(refresh).toBeVisible();
  await refresh.click();
  await expect(refresh).toHaveCount(0);
  expect(ids).toHaveLength(3);
  expect(ids[2]).not.toBe(ids[1]);
});

test("composer focus distinguishes pointer clicks from keyboard navigation", async ({
  page,
}) => {
  await page.route("**/api/comments?*", (route) =>
    route.fulfill({ json: { comments: [] } }),
  );
  await page.goto("/features/comments/");
  const discussion = page.getByRole("region", {
    name: "Comments",
    exact: true,
  });
  await discussion.scrollIntoViewIfNeeded();
  const open = discussion.getByRole("button", { name: "Comment", exact: true });
  await expect(open).toHaveCSS("cursor", "pointer");

  const form = discussion.getByRole("form", { name: "Leave a comment" });
  const surface = form.locator(":scope > div").first();
  const textarea = form.getByLabel("Comment", { exact: true });
  const input = form.getByLabel("Name", { exact: true });
  const send = form.getByRole("button", {
    name: "Submit comment",
    exact: true,
  });
  await expect(textarea).toBeVisible();
  await expect(textarea).not.toBeFocused();
  await expect(open).toHaveAttribute("aria-expanded", "true");
  await open.click();
  await expect(form).toBeHidden();
  await open.click();
  await expect(textarea).toBeFocused();
  await expect(send).toBeDisabled();
  await expect(form.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await textarea.fill(" ");
  await expect(send).toBeDisabled();
  await textarea.fill("A comment without a name.");
  await expect(send).toBeEnabled();
  await expect(textarea).toHaveCSS("outline-style", "none");
  await expect(surface).toHaveCSS("outline-style", "none");

  await input.click();
  await expect(input).toHaveCSS("outline-style", "none");
  await expect(input).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.keyboard.press("Shift+Tab");
  await expect(textarea).toBeFocused();
  await expect(surface).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  await expect(input).toHaveCSS("outline-style", "none");
  await expect(input).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.keyboard.press("Tab");
  await expect(send).toBeFocused();
  await expect(send).toHaveCSS("outline-offset", "1px");
  await expect(send).toHaveCSS("width", "32px");
});
