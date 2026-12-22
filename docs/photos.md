# Photos: the stopping rule

GoToday shows, in order of preference:
1. **The organizer's own photo** for the event (from its page or post).
2. **A shared library photo for the event's type** (storytime, concert, market…)
   when the organizer's photo is missing, blocked, or a generic banner/logo.
3. **A genuinely related photo** when the event's type has no photo yet: the
   closest related type the readings can name honestly (a theatre photo for a
   theatre character meet, a meeting photo for a civic meeting), or the
   venue/organizer's own picture first.
4. Never an unrelated photo — and never leave it there: an event with no
   related photo goes on the missing-photo list (`missing_photos`, read by the
   monthly review on the 1st of each month) so its type gets added to the
   library, and the next ingest fills it.

The library holds 12 photos per event type (24 for busy types — storytime, kids, food, markets), so two events of the same type share a photo about 1 time in 12.

## When to stop tuning

Photo selection is *done* for a category when a card with the category photo gets
clicked at roughly the same rate as a card with the organizer's own photo
(check Analytics: card clicks by photo kind). Until that measurement exists for a
category:

- **No new per-title or per-keyword photo rules.** The commit history shows where
  that road leads: an endless series of one-listing fixes.
- A wrong-photo report is fixed by improving the **category** match or the
  generic-picture rejection, never by special-casing one event, one venue or
  one title.
- Photos that could frighten or mislead (horror imagery, dolls/clowns for kids'
  events, a different town's skyline) are the exception: those are correctness
  bugs, fixed immediately, and the fix is a rejection rule, not a new picture.

If a category has no honest library photo, the category goes on the
missing-photo list and the card shows the most related honest photo until the
library has one.

The weak-match gate (Dec 2026, lib/stockPhotos): a substitute comes only from the
decided topic or its closest related type (one NEXT hop); when neither the AI reader
nor the keyword rules find a real subject, a curated related topic is derived
from the venue, source or title (theatre, civic…) — never a blind grab from
whatever topic has photos. An event with no related photo at all is logged in
`missing_photos` for the monthly review instead of getting a random picture,
and the fill plan serves logged topics first on the next ingest.

The last resort (Fix C, Dec 22, 2026): an event with no exact topic and no
related one still gets a photo — a community-gathering photo, the honest
generic, related in the broadest sense to any local event and never a random
topic's photo (only the community topic's own photos, no NEXT borrow). It is
still logged in `missing_photos` (topic "", fallback `generic:community`) so
the monthly review sees the gap and adds a fitting photo type. Only when the
community topic itself has no photo yet does the card ship with no image.
