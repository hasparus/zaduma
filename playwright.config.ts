import { defineConfig } from "@playwright/test";

// SAFETY: macOS uses auto-updated Chrome instead of the pinned bundled engine.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1,
  ...(process.env.CI ? { workers: 1 } : {}),
  reporter: [["list", { printSteps: true }], ["html"]],
  use: {
    ...(process.platform === "darwin" ? { channel: "chrome" as const } : {}),
    baseURL: "http://localhost:4321",
    trace: "retain-on-first-failure",
  },
  webServer: {
    command: "pnpm preview",
    url: "http://localhost:4321",
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: "desktop",
      use: { viewport: { width: 1280, height: 720 } },
    },
    {
      name: "mobile",
      use: { viewport: { width: 375, height: 667 } },
    },
  ],
});
