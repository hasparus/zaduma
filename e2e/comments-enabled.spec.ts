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
      expect(route.request().postDataJSON()).toMatchObject({
        parentId: rootId,
        name: "Guest",
        body: "**I tried it.**",
      });
      await route.fulfill({ status: 201, json: { status: "pending" } });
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
  await reply.getByLabel("Name", { exact: true }).fill("Guest");
  await reply.getByLabel("Reply", { exact: true }).fill("**I tried it.**");
  await reply.getByRole("button", { name: "Submit reply" }).click();
  await expect(
    discussion.getByText("Reply submitted for review."),
  ).toBeVisible();
  await discussion
    .getByRole("button", { name: "Respond on your own website" })
    .click();
  const form = discussion.getByRole("form", {
    name: "Respond on your own website",
  });
  await form.getByLabel("Response URL").fill(externalUrl);
  await form.getByRole("button", { name: "Submit link" }).click();
  const responseUrl = form.getByLabel("Response URL");
  await expect(responseUrl).toHaveCSS("font-size", "14px");
  await expect(form.getByRole("status")).toContainText("held for review");
});

test("comments stay disabled on the Markdown cheat sheet", async ({ page }) => {
  await page.goto("/features/markdown-cheat-sheet/");
  await expect(
    page.getByRole("heading", { name: /markdown cheat sheet/i }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Comments" })).toHaveCount(0);
  await expect(page.locator('link[rel="webmention"]')).toHaveCount(0);
});
