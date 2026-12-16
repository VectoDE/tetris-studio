import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests of the account pages (issue #18). Run in CI only
 * (.github/workflows/e2e.yml): the gateway runs as a Docker container against
 * MySQL, the client is the production build served by `vite preview`.
 */
const PORT = 4173;
const BASE_URL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  // One server, shared per-IP limits (5 registrations per hour): run serially.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  outputDir: "test-results",
  use: {
    baseURL: BASE_URL,
    locale: "en-US",
    trace: "on",
    // The service worker would answer requests that page.route must see.
    serviceWorkers: "block",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
