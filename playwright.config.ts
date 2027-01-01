import {defineConfig, devices} from "@playwright/test";

// Browser tests for GoToday. Suites:
//  - smoke (e2e/smoke): read-only — no account, no writes. Runs on every PR
//    against the PR's Vercel preview URL (see the e2e-smoke job in
//    .github/workflows/ci.yml) and as part of the nightly full run.
//  - write (e2e/write): the dedicated test account's write flows, nightly
//    against production only (added in a later chunk).
// E2E_BASE_URL chooses the target; the default is production.
const baseURL = process.env.E2E_BASE_URL || "https://mygotoday.com";

export default defineConfig({
  timeout: 60_000,
  expect: {timeout: 20_000},
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [["list"], ["html", {open: "never"}]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {name: "smoke", testDir: "./e2e/smoke", use: {...devices["Desktop Chrome"]}},
    // Write flows run only in the nightly production run (chunk 10's
    // workflow), never on PRs: previews share the production database.
    {name: "write", testDir: "./e2e/write", use: {...devices["Desktop Chrome"]}},
  ],
});
