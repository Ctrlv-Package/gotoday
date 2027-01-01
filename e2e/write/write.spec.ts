import {test, expect} from "@playwright/test";
import {requireAccount, signIn, firstFeedEvent, me, ADMIN_SECRET, MARKER} from "./helpers";

// The write suite: the signed-in flows a visitor actually uses, proven
// against production on the nightly run with ONE dedicated test account.
// Everything a test creates is tagged and swept in the same test — residue
// is zero (the one exception, a lone vote, is explained in its test).
// These tests never run on PRs: previews share the production database.

test.describe("test-account write flows", () => {
  test.beforeEach(() => requireAccount());

  test("save an event and add a picked day to the calendar, then sweep both", async ({page}) => {
    await signIn(page);
    const ev = await firstFeedEvent(page);
    await page.goto(`/events/${ev.id}`);

    const save = page.locator("button.saveBtn").first();
    await save.click();
    await expect(save).toHaveAttribute("aria-pressed", "true");
    expect(((await me(page)).saved || [])).toContain(ev.id);

    // The Calendar button's menu: a multi-day event asks which day first.
    await page.locator('button[aria-label="Add to calendar"]').click();
    const dayBtn = page.locator(".calMenu .calDay").first();
    if (await dayBtn.count()) await dayBtn.click();
    const download = page.waitForEvent("download").catch(() => null);
    await page.getByRole("menuitem", {name: /Other calendar/}).click();
    await download; // the .ics itself is not the point; the click records the day
    await expect.poll(async () => (((await me(page)).calAdds || {})[ev.id] || []).length).toBeGreaterThan(0);

    // Sweep through the same APIs the buttons use.
    const adds = (((await me(page)).calAdds || {})[ev.id] || []) as string[];
    for (const date of adds) {
      await page.request.post("/api/me/calendar-add", {data: {id: ev.id, date, on: false}});
    }
    await page.request.post("/api/me/saved", {data: {id: ev.id, on: false}});
    const after = await me(page);
    expect(after.saved || []).not.toContain(ev.id);
    expect(((after.calAdds || {})[ev.id] || [])).toHaveLength(0);
  });

  test("cast a worth-it vote on an event that is live right now", async ({page}) => {
    await signIn(page);
    const d = await (await page.request.get("/api/events?postalCode=33326&radius=25&range=today")).json();
    const live = (d.events || []).filter((x: any) => x.live && typeof x.id === "string" && x.id.startsWith("db-"));
    test.skip(live.length === 0, "no event is in its live window right now");
    let voted = false;
    for (const e of live.slice(0, 8)) {
      await page.goto(`/events/${e.id}`);
      const btn = page.locator(".liveVote .voteBtns button.voteBtn").first(); // 👍 Worth it
      if (!(await btn.count())) continue;
      await btn.click();
      await expect(btn).toHaveClass(/on/);
      voted = true;
      break;
    }
    expect(voted, "live events were listed but none offered vote buttons").toBeTruthy();
    // Residue, by design: there is no un-vote API, and one vote from this
    // account can never reach the 3-vote public threshold, so the verdict
    // stays invisible. The vote is the test account's own, on a real event
    // it "attended" during the run.
  });

  test("report an event, then sweep the report through the admin API", async ({page}) => {
    await signIn(page);
    const ev = await firstFeedEvent(page);
    await page.goto(`/events/${ev.id}`);
    await page.getByRole("button", {name: "Report something wrong with this event"}).click();
    await page.locator(".reportForm textarea").fill(`${MARKER} nightly write-suite report — automated, please ignore`);
    await page.getByRole("button", {name: "Send report"}).click();
    await expect(page.getByText("Thanks — we'll re-check this event against its source.")).toBeVisible();

    // Sweep: resolve our own report so the admin queue is left as found.
    // (Without the secret it would still close itself at the event's next
    // ingestion re-check — PR #139's design — just not tonight.)
    if (ADMIN_SECRET) {
      const headers = {authorization: `Bearer ${ADMIN_SECRET}`};
      const list = await (await page.request.get("/api/admin/reports", {headers})).json();
      const mine = (list.reports || []).find((x: any) => (x.note || "").includes(MARKER));
      expect(mine, "the report just sent is not in the admin list").toBeTruthy();
      await page.request.post("/api/admin/reports", {headers, data: {id: mine.id, resolve: true}});
      const after = await (await page.request.get("/api/admin/reports", {headers})).json();
      expect((after.reports || []).map((x: any) => x.id)).not.toContain(mine.id);
    }
  });

  test("community create lands in pending and is deleted by its manage token", async ({page}) => {
    await signIn(page);
    const tomorrow = new Date(Date.now() + 86400e3).toISOString().slice(0, 10);
    const res = await page.request.post("/api/community", {
      data: {
        title: `${MARKER} Neighborhood get-together`,
        description: "A small get-together. Details to come.",
        date: tomorrow, startTime: "18:00", endTime: "19:00",
        venue: "Community Room", city: "Sunrise, FL",
        categories: ["Community"], visibility: "public", isFree: true,
      },
    });
    expect(res.ok()).toBeTruthy();
    const d = await res.json();
    expect(d.ok).toBeTruthy();
    const token = String(d.manageUrl || "").split("/manage/")[1];
    try {
      expect(token).toBeTruthy();
      // Thin details, no source link, no photo: this must wait for review,
      // never publish itself.
      expect(d.status).toBe("pending");
      const pub = await page.goto(d.shareUrl);
      expect(pub?.status()).toBe(200);
      await expect(page.getByText("Waiting for review")).toBeVisible();
    } finally {
      // Sweep: delete through the manage token, whatever the assertions said.
      if (token) {
        const del = await page.request.delete("/api/community/manage", {headers: {authorization: `Bearer ${token}`}});
        expect((await del.json()).ok).toBeTruthy();
        const gone = await page.request.get("/api/community/manage", {headers: {authorization: `Bearer ${token}`}});
        expect(gone.status()).toBe(404);
      }
    }
  });
});
