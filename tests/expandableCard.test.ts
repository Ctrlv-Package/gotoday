import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {directionsForPlace} from "../lib/event-detail";
import {ES,RU} from "../lib/i18n-dict";

const src=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

// Step 1B, second half: tapping a card on My GoToday expands it in place — the
// guest view first, the owner row underneath for your own events — instead of
// navigating to the event page. One card open at a time.

const NEW_STRINGS=[
 "Show details for {title}",
 "Hide details for {title}",
 "Edit",
 "Delete this event",
 "Yes, delete it",
 "Guest list",
 "No replies yet",
 "Share link",
];

test("every new expandable-card string is translated (EN/ES/RU), no 'visibility'",()=>{
 for(const s of NEW_STRINGS){
  assert.ok(ES[s]&&ES[s]!==s,`missing ES for "${s}"`);
  assert.ok(RU[s]&&RU[s]!==s,`missing RU for "${s}"`);
  assert.ok(!/visibility/i.test(s),`"${s}" must never say visibility`);
  assert.ok(!/visibility/i.test(ES[s]),`ES for "${s}" must never say visibility`);
  assert.ok(!/visibility/i.test(RU[s]),`RU for "${s}" must never say visibility`);
 }
});

// Directions for the expanded detail: the same Google Maps link the event page
// uses, from the venue + address + city the row already carries.
test("directionsForPlace builds a Maps directions link from venue and city",()=>{
 const u=directionsForPlace("Weston Town Center",null,"Weston, FL");
 assert.equal(u,"https://www.google.com/maps/dir/?api=1&destination="+encodeURIComponent("Weston Town Center, Weston, FL"));
 assert.equal(directionsForPlace("St. Paul Lutheran Church","580 Indian Trace","Weston, FL"),
  "https://www.google.com/maps/dir/?api=1&destination="+encodeURIComponent("St. Paul Lutheran Church, 580 Indian Trace, Weston, FL"));
 assert.equal(directionsForPlace(null,null,"Weston, FL"),
  "https://www.google.com/maps/dir/?api=1&destination="+encodeURIComponent("Weston, FL"));
});

test("EventCard: the expandable branch makes the photo and body the toggle, actions outside it",()=>{
 const card=src("../app/components/EventCard.tsx");
 assert.ok(card.includes("onToggle?:()=>void"),"onToggle prop exists");
 assert.ok(card.includes("expanded?:boolean"),"expanded prop exists");
 assert.ok(card.includes("expandedDetail?:ReactNode"),"expandedDetail prop exists");
 // The toggle is keyboard-reachable and announces its state.
 assert.ok(card.includes('role="button"'),"toggle has a button role");
 assert.ok(card.includes("tabIndex={0}"),"toggle is focusable");
 assert.ok(card.includes("aria-expanded={!!expanded}"),"toggle announces expanded state");
 assert.ok(card.includes('aria-label={toggleLabel}'),"toggle is named");
 assert.ok(card.includes('ev.key==="Enter"||ev.key===" "'),"Enter and Space toggle");
 assert.ok(card.includes("ev.preventDefault();onToggle()"),"keyboard toggle fires the same handler");
 // The action row sits outside the toggle, so Save / Share / Manage keep their taps.
 const toggleAt=card.indexOf('className="expandToggle"');
 const actionsAt=card.indexOf('className="cardActions"');
 const detailAt=card.indexOf("{expanded&&expandedDetail}");
 assert.ok(toggleAt>0&&actionsAt>toggleAt,"actions render after the toggle");
 assert.ok(detailAt>actionsAt,"expanded detail renders after the actions");
 // Without onToggle the markup is exactly as before: a linked photo and title.
 assert.ok(card.includes("if(!expandable)return"),"non-expandable path is separate");
 assert.ok(card.includes('<a className={e.image?"pic":"pic noimg"}'),"linked photo kept for search cards");
 assert.ok(card.includes("<h3>{href&&!expandable?"),"title stays a link off My GoToday");
 // An expandable card never navigates: even with an href, photo and title are plain.
 assert.ok(card.includes("An expandable card never navigates"),"the no-navigation rule is written down");
});

test("expandable wrapper: one card open at a time, guest view before owner row",()=>{
 const w=src("../app/me/expandable.tsx");
 assert.ok(w.includes("useState<string|null>(null)"),"one expanded id, none to start");
 assert.ok(w.includes("setExpanded(expanded?null:id)"),"tapping again collapses");
 assert.ok(w.includes("const expanded=expandedId===id"),"only the open card is expanded");
 assert.ok(w.includes('t(expanded?"Hide details for {title}":"Show details for {title}",{title})'),"toggle label names the event and flips with state");
 assert.ok(w.includes('<div className="meDetail">{detail}{owner}</div>'),"guest view first, owner row second");
 assert.ok(w.includes("MeExpandProvider"),"the provider is exported");
});

test("My GoToday: all three sections use the expandable card, and no card navigates on tap",()=>{
 const page=src("../app/me/page.tsx");
 assert.ok(page.includes("<MeExpandProvider>"),"the three sections share one provider");
 assert.ok(page.includes("</MeExpandProvider>"),"the provider closes after My events");
 assert.ok(page.includes("const savedCard=(r:MyEventRow)=>"),"saved cards are built");
 assert.ok(page.includes("<MeExpandableCard key={r.id} id={`db-${r.id}`}"),"saved cards expand");
 assert.ok(page.includes("<MeExpandableCard key={f.seriesId} id={`series-${f.seriesId}`}"),"remind-me cards expand");
 assert.ok(page.includes("<MeExpandableCard key={c.id} id={`community-${c.id}`}"),"my-events cards expand");
 assert.ok(!page.includes("<EventCard"),"no card on /me renders EventCard directly any more");
 assert.ok(!page.includes("e={card} href="),"no card passes a navigation href");
 assert.ok(page.includes('detail={savedDetail(r)}'),"saved cards expand to the guest view");
 assert.ok(page.includes('detail={tbaDetail(f)}'),"a Date TBA card expands to its last occurrence");
 assert.ok(page.includes('detail={myDetail(c)} owner={ownerRow(c)}'),"my-events cards expand to guest view, then owner row");
});

test("My events owner row: RSVP info, copy share link, edit, create again, delete",()=>{
 const page=src("../app/me/page.tsx");
 assert.ok(page.includes("const ownerRow=(c:any)=>"),"the owner row is built");
 assert.ok(page.includes("rsvpLine(c)"),"the owner row reuses the RSVP counts line");
 assert.ok(page.includes('{t("No replies yet")}'),"no replies yet is shown when there are none");
 assert.ok(page.includes('{t("Guest list")}'),"the guest list link is in the owner row");
 assert.ok(page.includes("<CopyLink"),"the share link copies from the owner row");
 assert.ok(page.includes('`${SITE}/e/${c.shareToken}`'),"the copied link is the event's share link");
 assert.ok(page.includes('{t("Edit")}'),"edit is in the owner row");
 assert.ok(page.includes('href={`/manage/${c.ownerToken}`}>{t("Edit")}'),"edit goes to the manage page");
 assert.ok(page.includes('{t("Repost")}'),"create again is in the owner row, under the kept Repost label");
 assert.ok(page.includes('href={`/create?from=${c.ownerToken}`}>{t("Repost")}'),"create again reuses the Repost flow");
 assert.ok(page.includes("<DeleteMyEvent ownerToken={c.ownerToken}/>"),"delete is in the owner row");
 // The guest view comes before the owner row in the panel.
 const panel=src("../app/me/expandable.tsx");
 assert.ok(panel.indexOf("{detail}")<panel.indexOf("{owner}"),"guest view renders before the owner row");
 // Expanding doesn't mark replies as seen — only opening the guest list does.
 assert.ok(page.includes("expanding here doesn't mark replies as seen"),"the seen rule is written down");
});

test("Saved card: the heart still unsaves; Remind-me card: no owner row",()=>{
 const page=src("../app/me/page.tsx");
 const saved=page.slice(page.indexOf("const savedCard="),page.indexOf("const remindCard="));
 assert.ok(saved.includes("<SaveButton compact"),"the saved card keeps its heart");
 assert.ok(saved.includes('{t("View details")}'),"the saved card keeps its way to the full page");
 const remind=page.slice(page.indexOf("const remindCard="),page.indexOf("const statusLabel="));
 assert.ok(!remind.includes("ownerRow"),"a remind-me card has no owner row");
 assert.ok(!remind.includes("owner={"),"a remind-me card passes no owner content");
 assert.ok(remind.includes("<Unfollow"),"a remind-me card keeps its Remove action");
 // The collapsed card is unchanged: same photo, same buttons, same counts.
 assert.ok(page.includes("extra={rsvpLine(c)}"),"my-events cards keep their RSVP counts under the venue line");
 assert.ok(page.includes('{past'),"past events still show Repost");
 assert.ok(page.includes('{t("Repost")}'),"the Repost label is untouched");
 assert.ok(page.includes('{t("Manage")}'),"the Manage label is untouched");
});

test("delete: two taps to confirm, the manage DELETE, back to /me with the deleted note",()=>{
 const parts=src("../app/me/parts.tsx");
 assert.ok(parts.includes("export function DeleteMyEvent"),"DeleteMyEvent exists");
 assert.ok(parts.includes('method:"DELETE"'),"it calls DELETE");
 assert.ok(parts.includes('headers:{authorization:`Bearer ${ownerToken}`}'),"it authorizes with the owner token");
 assert.ok(parts.includes('window.location.href="/me?deleted=1"'),"a delete lands back on My GoToday with the note");
 assert.ok(parts.includes('{t("Delete this event")}'),"first tap asks");
 assert.ok(parts.includes('{t("Yes, delete it")}'),"second tap confirms");
 assert.ok(parts.includes('{t("Cancel")}'),"the confirm can be cancelled");
});

test("expanded card spans the grid; the toggle shows a pointer and a focus ring",()=>{
 const css=src("../app/globals.css");
 assert.ok(css.includes(".expandToggle{display:flex;flex-direction:column;flex:1;min-width:0;cursor:pointer}"),"the toggle is a pointer");
 assert.ok(css.includes(".expandToggle:focus-visible"),"the toggle has a visible focus ring");
 assert.ok(css.includes(".detailCard .grid>.card.expanded{grid-column:1/-1}"),"an open card spans the grid");
 assert.ok(css.includes(".meDetail{border-top:1px solid var(--line)"),"the expanded panel is separated from the card");
 assert.ok(css.includes(".meOwner{"),"the owner row has its own block");
});
