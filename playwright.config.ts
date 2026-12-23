import { defineConfig } from "@playwright/test";

const enabledSpec = "**/comments-enabled.spec.ts";
const enabledOrigin = "http://127.0.0.1:4322";
const enabledBuild = ".astro/playwright-comments";
const viewports = [
  { name: "desktop", use: { viewport: { width: 1280, height: 720 } } },
  { name: "mobile", use: { viewport: { width: 375, height: 667 } } },
];

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1,
  ...(process.env.CI ? { workers: 1 } : {}),
  reporter: [["list", { printSteps: true }], ["html"]],
  use: {
    ...(process.platform === "darwin" ? { channel: "chrome" as const } : {}),
    baseURL: "http://127.0.0.1:4321",
    trace: "retain-on-first-failure",
  },
  // The test runner owns both processes and checks their separate ports.
  webServer: [
    {
      command: "pnpm preview --port 4321 --host 127.0.0.1",
      url: "http://127.0.0.1:4321",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command:
        `pnpm build --outDir ${enabledBuild} && ` +
        `pnpm exec vite preview --outDir ${enabledBuild} --port 4322 --host 127.0.0.1 --strictPort --bypass-lock`,
      url: enabledOrigin,
      env: {
        COMMENTS_DATABASE_URL: "libsql://comments.test",
        COMMENTS_DATABASE_AUTH_TOKEN: "test-placeholder",
        OG_IMAGE_SECRET: "placeholder",
      },
      timeout: 120_000,
    },
  ],
  projects: [
    ...viewports.map((project) => ({ ...project, testIgnore: enabledSpec })),
    ...viewports.map(({ name, use }) => ({
      name: "comments-" + name,
      testMatch: enabledSpec,
      use: { ...use, baseURL: enabledOrigin },
    })),
  ],
});
