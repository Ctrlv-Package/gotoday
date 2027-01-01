import {test, expect} from "@playwright/test";

// Read-only smoke suite: the pages a visitor hits first, checked in a real
// browser. No sign-in, no writes — safe against any deployment, including a
// PR preview (previews share the production database, so this suite must
// never save, vote, report or submit anything).

test("events API returns events near ZIP 33326", async ({request}) => {
  const r = await request.get("/api/events?postalCode=33326&radius=25&range=next7");
  expect(r.ok()).toBeTruthy();
  const d = await r.json();
  expect(d.error).toBeFalsy();
  expect((d.events || []).length).toBeGreaterThan(0);
});

test("home feed shows events for the default area", async ({page}) => {
  await page.goto("/?zip=33326");
  await expect(page.getByRole("heading", {name: /things to do/i})).toBeVisible();
  await expect(page.locator('a[href^="/events/"]', {hasText: "View details"}).first()).toBeVisible();
});

test("ZIP search and a date-range change return results", async ({page}) => {
  await page.goto("/");
  await page.locator("input[data-zip]").fill("33326");
  await page.locator("form.searchRow button[type=submit]").click();
  await expect(page.getByRole("heading", {name: /things to do/i})).toBeVisible();
  await expect(page.locator('a[href^="/events/"]', {hasText: "View details"}).first()).toBeVisible();
  // Switch the date range (Today -> Tomorrow) and expect a fresh result set.
  await page.locator(".seg.when").getByRole("button", {name: /tomorrow/i}).click();
  await expect(page.getByRole("heading", {name: /things to do/i})).toBeVisible();
  await expect(page.locator('a[href^="/events/"]', {hasText: "View details"}).first()).toBeVisible();
});

test("an event page renders its photo, time and place", async ({page}) => {
  await page.goto("/?zip=33326");
  await page.locator('a[href^="/events/"]', {hasText: "View details"}).first().click();
  await expect(page.locator("article.detailCard h1")).toBeVisible();
  await expect(page.locator("article.detailCard img").first()).toBeVisible();
  const facts = page.locator(".facts");
  await expect(facts).toContainText("When");
  await expect(facts).toContainText(/(\d{1,2}:\d{2}\s?(AM|PM))|All day/i);
  await expect(facts).toContainText("Where");
  // The save button is the sign-in-gated heart; a guest sees it on every event page.
  await expect(page.locator("button.saveBtn").first()).toBeVisible();
});

test("places list renders and a place page opens", async ({page}) => {
  await page.goto("/places");
  await expect(page.getByRole("heading", {name: "Places to go"})).toBeVisible();
  const first = page.locator('a[href^="/places/"]', {hasText: "View place"}).first();
  await expect(first).toBeVisible();
  await first.click();
  await expect(page).toHaveURL(/\/places\/[^/?]+/);
  await expect(page.locator("h1")).toBeVisible();
});

test("sign-in page renders; Google start redirects to Google with a safe callback", async ({page, request, baseURL}) => {
  await page.goto("/signin");
  await expect(page.locator('input[name="email"]')).toBeVisible();
  await expect(page.locator('input[name="password"]')).toBeVisible();
  const google = page.locator("a.googleBtn");
  await expect(google).toBeVisible();
  const href = await google.getAttribute("href");
  expect(href).toContain("/api/auth/google");

  // Follow only the first hop: /api/auth/google must send the browser to
  // Google with a redirect_uri on the canonical origin (or this deployment's
  // own public origin) — never the internal localhost:3000 listener. That
  // exact mix-up broke Google sign-in for every user on Dec 30, 2026.
  const res = await request.get(href!, {maxRedirects: 0});
  const loc = res.headers()["location"] || "";
  if (loc.includes("/signin")) {
    test.skip(true, "Google sign-in is not configured on this deployment");
  }
  expect(res.status()).toBeGreaterThanOrEqual(300);
  expect(res.status()).toBeLessThan(400);
  const u = new URL(loc);
  expect(u.origin).toBe("https://accounts.google.com");
  expect(u.searchParams.get("response_type")).toBe("code");
  expect(u.searchParams.get("code_challenge_method")).toBe("S256");
  const ru = new URL(u.searchParams.get("redirect_uri") || "");
  expect(ru.pathname).toBe("/api/auth/callback/google");
  expect(ru.hostname).not.toContain("localhost");
  expect(ru.port).not.toBe("3000");
  const allowed = new Set(["https://mygotoday.com", "https://www.mygotoday.com", new URL(baseURL!).origin]);
  expect(allowed.has(ru.origin)).toBeTruthy();
});

test("admin page shows its secret gate", async ({page}) => {
  await page.goto("/admin");
  await expect(page.locator('input[type="password"]')).toBeVisible();
  await expect(page.getByText("Ingestion secret")).toBeVisible();
});
