import { defineConfig, devices } from "@playwright/test";
import { WEB_URL } from "./lib/env";

// Canvas tests click at screen coordinates: keep the viewport fixed.
const viewport = { width: 1200, height: 760 };

/**
 * The cross-browser smoke set: sign-in and the core canvas features, run in
 * Firefox as well as Chromium. Everything runs in Chromium.
 */
const SMOKE = [
  /auth\//,
  /a11y\/csp/,
  /pwa\//,
  /canvas\/(shapes|selection|text|connectors|sticky|eraser|zoom|comments|presence|local-board|share-board|backup)\.spec\.ts$/,
];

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
  // CI also writes the HTML report: it's published to GitHub Pages from main.
  reporter: [["list"], ["html", { open: "never" }]],
  globalSetup: "./global-setup.ts",
  globalTeardown: "./global-teardown.ts",
  use: {
    baseURL: WEB_URL,
    viewport,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport } },
    { name: "firefox", use: { ...devices["Desktop Firefox"], viewport }, testMatch: SMOKE },
  ],
});
