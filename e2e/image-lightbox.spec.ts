import { compile } from "@mdx-js/mdx";
import { expect, test } from "@playwright/test";

import { markLinkedImagesPlugin } from "../src/build-time/markLinkedImagesPlugin";
import { unwrapFigcaptionPlugin } from "../src/build-time/unwrapFigcaptionPlugin";

const cheatSheet = "/features/markdown-cheat-sheet/";
const thinker = /The Thinker in The Gates of Hell/i;

test("opens the article image, zooms, and restores focus on Escape", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(cheatSheet);
  const trigger = page.getByRole("link", { name: thinker });
  await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  await expect(
    page.getByRole("link", { name: "Photo on Wikimedia Commons" }),
  ).toHaveAttribute("href", /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
  await trigger.scrollIntoViewIfNeeded();
  await trigger.press("Enter");

  const viewer = page.getByRole("dialog", { name: "Image viewer" });
  await expect(viewer).toBeVisible();
  await expect(viewer).toHaveAccessibleDescription(
    /The Thinker at the Musée Rodin/,
  );
  await expect(
    viewer.getByRole("button", { name: "Close image viewer" }),
  ).toBeFocused();
  await expect
    .poll(() =>
      viewer
        .getByRole("img", { name: thinker })
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(1584);

  await viewer.getByRole("button", { name: "View original size" }).click();
  const scroller = viewer.getByRole("region", { name: /Full-size image/ });
  await expect(scroller).toBeFocused();
  const x = await scroller.evaluate((element) => element.scrollLeft);
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollLeft))
    .toBeLessThan(x);

  await page.keyboard.press("Escape");
  await expect(viewer).not.toBeVisible();
  await expect(trigger).toBeFocused();
});

test.describe("Without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("opens the original image as a normal link", async ({ page }) => {
    await page.goto(cheatSheet);
    await page.getByRole("link", { name: thinker }).click();
    await expect(page).toHaveURL(/the-thinker.*\.png/);
    await expect
      .poll(() =>
        page
          .getByRole("img")
          .evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBe(1584);
  });
});

test("MDX keeps linked images and caption markup intact", async () => {
  const result = String(
    await compile(
      "[![Linked](./linked.webp)](/destination)\n\n![Standalone](./standalone.webp)\n\n<figcaption>\n\nA _caption_ with a [link](/credit).\n\n</figcaption>",
      {
        jsx: true,
        rehypePlugins: [unwrapFigcaptionPlugin, markLinkedImagesPlugin],
      },
    ),
  );
  expect(result).toContain(
    '<_components.img src="./linked.webp" alt="Linked" data-linked-image=""',
  );
  expect(result).toContain(
    '<_components.img src="./standalone.webp" alt="Standalone" />',
  );
  expect(result).toContain('<figcaption>{"A "}<_components.em>');
  expect(result).toContain('<_components.a href="/credit">');
});
