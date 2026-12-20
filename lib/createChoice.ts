// Step 1C: the create-flow front door. The public/private choice comes first, in plain words,
// before any form fields — and a direct link can pre-answer it. Pure helpers, so the flow
// is testable without rendering the page.

export type CreateChoice = "public" | "private";

/** The two options, in the plan's words. "Visibility" never appears in any of this copy. */
export const CREATE_CHOICES: {id: CreateChoice; icon: string; title: string; desc: string}[] = [
 {id: "public", icon: "🌎", title: "Public event",
  desc: "Listed on GoToday for everyone. Gets a quick automatic check before it appears."},
 {id: "private", icon: "🔒", title: "Private event",
  desc: "Only people you send the link to can see it. Guests RSVP right on the page; only you see who replied."},
];

/** What /create shows first, from its query string. A Repost (`from`) and an explicit
 *  answer (`private=1`, `type=private|public`) skip the chooser; a bare visit asks first.
 *  A Repost starts from the type-param default — the stored event's own choice replaces it
 *  once the fetch resolves. */
export function initialChoice(search: string): {choice: CreateChoice | null; showChooser: boolean} {
 const q = new URLSearchParams(search);
 const fromType: CreateChoice = q.get("type") === "private" ? "private" : "public";
 if (q.get("from")) return {choice: fromType, showChooser: false};
 if (q.get("private") === "1" || q.get("type") === "private") return {choice: "private", showChooser: false};
 if (q.get("type") === "public") return {choice: "public", showChooser: false};
 return {choice: null, showChooser: true};
}

/** After creating, the creator lands on My GoToday with the new event on top. */
export function createdRedirect(shareUrl: string): string {
 const m = /\/e\/([A-Za-z0-9_-]+)/.exec(shareUrl || "");
 return m ? `/me?created=${m[1]}` : "/me";
}

/** Split My GoToday's created events so a just-created one renders first, still once. */
export function highlightCreated<T extends {shareToken: string}>(events: T[], token?: string | null): {highlighted?: T; rest: T[]} {
 if (!token) return {rest: [...events]};
 const i = events.findIndex(e => e.shareToken === token);
 if (i < 0) return {rest: [...events]};
 return {highlighted: events[i], rest: [...events.slice(0, i), ...events.slice(i + 1)]};
}
