import { defineConfig, devices } from "@playwright/test";
import { WEB_URL } from "./lib/env";

/**
 * Runs against the local stack started with `pnpm dev:local`; it doesn't start
 * servers itself. Every test signs up its own accounts and rooms, so tests
 * can run in parallel, and global-teardown deletes all of them afterwards.
 */
export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  workers: process.env.CI ? 1 : 3,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "list" : [["list"], ["html", { open: "never" }]],
  globalSetup: "./global-setup.ts",
  globalTeardown: "./global-teardown.ts",
  use: {
    baseURL: WEB_URL,
    // Canvas tests click at screen coordinates: keep the viewport fixed.
    viewport: { width: 1200, height: 760 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1200, height: 760 } } }],
});
