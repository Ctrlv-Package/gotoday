import {test, expect, type Page} from "@playwright/test";

// Shared setup for the write suite: ONE dedicated test account (a real
// mailbox Pedro controls) whose credentials reach the nightly run as the
// E2E_EMAIL / E2E_PASSWORD secrets. Until those exist, every write test
// skips itself — the suite is inert, never half-run.
export const E2E_EMAIL = process.env.E2E_EMAIL || "";
export const E2E_PASSWORD = process.env.E2E_PASSWORD || "";
// The nightly workflow already holds the ingestion secret (the site-watch
// pattern); the report test uses it to sweep its own report shut.
export const ADMIN_SECRET = process.env.INGESTION_SECRET || "";
export const MARKER = "[E2E]";

export function requireAccount() {
  test.skip(!E2E_EMAIL || !E2E_PASSWORD, "E2E_EMAIL / E2E_PASSWORD are not set — the dedicated test account does not exist yet");
}

export async function signIn(page: Page) {
  await page.goto("/signin");
  await page.locator('input[name="email"]').fill(E2E_EMAIL);
  await page.locator('input[name="password"]').fill(E2E_PASSWORD);
  await page.locator('form[action="/api/auth/email/signin"] button[type="submit"]').click();
  await page.waitForURL(/signedin=1/, {timeout: 30_000});
  const d = await (await page.request.get("/api/me")).json();
  expect(d.signedIn).toBeTruthy();
}

export async function me(page: Page) {
  return (await page.request.get("/api/me")).json();
}

/** The first event in today's feed near Sunrise (ZIP 33326). */
export async function firstFeedEvent(page: Page): Promise<{id: string; date: string}> {
  const d = await (await page.request.get("/api/events?postalCode=33326&radius=25&range=today")).json();
  const e = (d.events || []).find((x: any) => typeof x.id === "string" && x.id.startsWith("db-"));
  expect(e, "no events in today's feed near 33326").toBeTruthy();
  return {id: e.id, date: e.date};
}
