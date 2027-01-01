# GoToday browser tests (Playwright)

Two suites, split by whether they write:

- **`smoke/` — read-only.** No account, no writes. Runs on every pull request
  against that PR's Vercel preview URL (the `e2e-smoke` job in
  `.github/workflows/ci.yml` discovers the URL from the Vercel deployment /
  PR comment), and nightly against production. Previews share the production
  database, so this suite must never save, vote, report or submit anything.
- **`write/` — the dedicated test account's write flows** (save/calendar,
  vote, report, community create-through-pending), each with tag-and-sweep
  teardown. Nightly against production only; never on PRs.

## Running locally

```sh
npm ci
npx playwright install chromium
npx playwright test --project=smoke                          # production
E2E_BASE_URL=https://<preview>.vercel.app npx playwright test --project=smoke
```

`E2E_BASE_URL` defaults to `https://mygotoday.com`.

## Nightly failure reporting

The nightly workflow `.github/workflows/ui-nightly.yml` runs the full suite
(smoke + write) against production. After the run,
`scripts/ui-test-report.mjs` keeps one GitHub issue (label `ui-tests`) in step
with the result, following the site-watch pattern: a red night opens or updates
the issue naming each failed test, its file, the target and the Playwright
error, with traces and screenshots attached to the workflow run as artifacts;
the next green night comments "back up" and closes the issue. A green night
with no open issue stays silent.

## Rules for new tests

- A test that writes belongs in `write/`, must use the test account
  (`E2E_EMAIL` / `E2E_PASSWORD`), must tag everything it creates with the
  `[E2E]` marker, and must remove it in teardown — residue is zero.
- A test that only reads belongs in `smoke/` and must stay read-only.
- Google sign-in is never automated through Google's own pages. The smoke
  suite asserts the redirect chain up to Google (origin, PKCE, callback
  path); the `gotoday-signin-watch` cron remains the live tripwire.
