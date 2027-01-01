import {db} from "./db";
// Idempotent, additive schema changes. Runs once per server instance.
let ready:Promise<void>|null=null;
const STATEMENTS=[
 `alter table events add column if not exists age_min smallint, add column if not exists age_max smallint,
   add column if not exists registration_url text, add column if not exists registration_text text, add column if not exists recurrence text,
   add column if not exists timezone text, add column if not exists local_date date,
   add column if not exists latitude double precision, add column if not exists longitude double precision`,
 // Backfill rows saved before these columns existed (all earlier sources were Eastern).
 `update events set timezone='America/New_York' where timezone is null`,
 `update events set local_date=(start_at at time zone timezone)::date where local_date is null`,
 `create index if not exists events_local_date_idx on events(local_date) where status='active'`,
 `create index if not exists events_latlng_idx on events(latitude,longitude) where status='active'`,
 // The feed's own shape (Dec 31, 2026): it filters a date window and sorts by start_at,
 // so give it an index in that order — without one, the next-7/next-30 views scanned and
 // sorted every active row in the window on every search. The second index leads with
 // the date so a located search can narrow by day and box together (the old latlng
 // index alone can't serve the window, and the "or latitude is null" branch kept the
 // planner from using it for the box at all).
 `create index if not exists events_feed_date_start_idx on events(local_date,start_at) where status='active'`,
 `create index if not exists events_feed_date_latlng_idx on events(local_date,latitude,longitude) where status='active'`,
 // Geocoded places ("Weston, FL" -> lat/lng), so every event can be placed on the map even without a street address.
 `create table if not exists places(key text primary key,latitude double precision,longitude double precision,updated_at timestamptz default now())`,
 // Local attractions ("Places to go"): hand-curated places, never mixed into the dated
 // event feed. One canonical row per place (name+town), seeded from a code list
 // (lib/attractions.ts ATTRACTION_SEED) — NOT columns on venues: venue rows are created
 // per name+address by ingestion, so one place can hold several rows. venue_match is the
 // normalized venue name used to pull the place's upcoming events from the feed.
 // last_checked is the date the summary line was last verified against the place's own
 // website. A place never drops out of browse on age alone (Phase 0, Dec 27, 2026):
 // a blocked or unreachable source flags the place for checking, never drops it.
 `create table if not exists attractions(id serial primary key,slug text unique not null,name text not null,town text not null,
   category text not null,address text,latitude double precision,longitude double precision,website text,summary_line text,hours_url text,setting text,
   paid boolean not null default false,description text not null default '',good_to_know text,
   photo_url text,image_url text,photo_credit text,photo_source text,status text not null default 'published',until_date date,photo_status text,venue_match text,last_checked date,created_at timestamptz not null default now(),updated_at timestamptz not null default now())`,
 // Setting (Indoor / Outdoor / both, null = unknown): added after the table existed,
 // so the column lands on existing databases too. A place with no setting on file is
 // never hidden by the Setting filter (fail-open, like unknown hours).
 `alter table attractions add column if not exists setting text`,
 // Phase 0 (Dec 27, 2026): the summary line + official hours link replace the copied
 // hours and price fields (nothing goes stale in the database); status/until_date
 // carry the photo gate and the seasonal hide; photo_credit/photo_source record
 // the photo's provenance, photo_status its last fetch outcome.
 `alter table attractions add column if not exists summary_line text, add column if not exists hours_url text,
   add column if not exists photo_credit text, add column if not exists photo_source text,
   add column if not exists status text not null default 'published', add column if not exists until_date date,
   add column if not exists photo_status text`,
 // The copied hours and price fields are gone (Phase 0): the summary line is the
 // only hours/price text the site stores, and it links out for the full list.
 `alter table attractions drop column if exists hours, drop column if exists price_text`,
 // Source configuration: which adapter, its settings, region, time zone, and whether it runs on Vercel or remotely.
 `create table if not exists source_configs(name text primary key,platform text not null,params jsonb not null default '{}',
   source_type text not null default 'official-city',url text,priority int not null default 90,region text,timezone text not null default 'America/New_York',
   enabled boolean not null default true,remote boolean not null default false,created_at timestamptz default now(),updated_at timestamptz default now())`,
 // API keys that renew themselves (Instagram's 60-day token); seed = tail of the Vercel value it came from.
 `create table if not exists app_tokens(name text primary key,value text not null,expires_at timestamptz,seed text,updated_at timestamptz default now())`,
 // Meta's hourly app-usage meter (from the x-app-usage header), shared across runners so Instagram fetching can pace itself.
 `create table if not exists meta_app_usage(id int primary key,usage int not null,at timestamptz not null default now())`,
 // Events people create on GoToday (public ones are also mirrored into events). manage_hash = sha256 of the creator's secret link.
 `create table if not exists community_events(id serial primary key,share_token text unique not null,manage_hash text unique not null,visibility text not null,status text not null,
   review_reason text,title text not null,description text,start_date date not null,start_time text,end_time text,all_day boolean not null default false,timezone text not null,
   venue text,address text,city text,latitude double precision,longitude double precision,is_free boolean not null default true,price_text text,age_min smallint,age_max smallint,
   category text,link text,host_name text,event_id bigint,ip_hash text,created_at timestamptz default now(),updated_at timestamptz default now())`,
 `create table if not exists rsvps(id serial primary key,community_event_id int not null references community_events(id) on delete cascade,name text not null,status text not null,
   guests int not null default 0,note text,created_at timestamptz default now())`,
 `create unique index if not exists rsvps_event_name_idx on rsvps(community_event_id,lower(name))`,
 // One row per full ingest (scheduled or manual) so the status page can show when the daily update last ran.
 `create table if not exists ingest_log(id serial primary key,trigger text,sources int,succeeded int,failed int,started_at timestamptz default now(),finished_at timestamptz)`,
 `alter table ingest_log add column if not exists notes text`,
 // Instagram's hourly limit isn't a source failure (now skipped instead): clear the ones recorded as failures.
 `update sources set last_error=null,last_error_at=null where last_error like 'Instagram API: (#4)%'`,
 // Web look-ups for events whose Instagram post says little (official page + description), one per event.
 `create table if not exists event_details(key text primary key,data jsonb not null,created_at timestamptz default now())`,
 // Personal (not business) Instagram accounts can't be read; their towns' official accounts cover them.
 `create index if not exists events_image_url_idx on events(image_url)`,
 `delete from source_configs where name in ('Lake Eola · Instagram','Pines City Center · Instagram','Tamarac Parks & Rec · Instagram')`,
 // CivicPlus-hosted city sites block Vercel's servers: fetch them all from the GitHub job instead.
 `update source_configs set remote=true,updated_at=now() where platform='civicplus' and remote=false`,
 // broward.org blocks cloud servers (since Oct 2026): the GitHub job fetches the parks calendar from a real browser.
 `update source_configs set remote=true,updated_at=now() where platform='broward-parks' and remote=false`,
 // Temple Terrace's parks account is @ttleisureservices (the earlier handle wasn't readable): switch and un-pause.
 `update source_configs set params=jsonb_set(jsonb_set(params,'{username}','"ttleisureservices"'),'{idPrefix}','"ig-ttleisureservices"'),url='https://www.instagram.com/ttleisureservices/',enabled=true,updated_at=now()
   where name='Temple Terrace Parks & Rec · Instagram' and params->>'username'='templeterraceparks_recreation'`,
 // Instagram posts already read (and the events found in them), so each post is sent to the AI once.
 `create table if not exists social_posts(id text primary key,permalink text,posted_at timestamptz,extracted jsonb not null default '[]',created_at timestamptz default now())`,
 // Which model read the post (gemini/claude), so the public health page can show today's split
 // against the AI_POSTS_PER_DAY cap. NULL for posts read before this column existed.
 `alter table social_posts add column if not exists reader text`,
 // Discovery once saved North Miami Beach's library over the city calendar (same name). The library now has
 // its own row, so point the city row back at the city's CivicPlus calendar.
 `update source_configs set platform='civicplus',params='{"site":"https://www.citynmb.com","city":"North Miami Beach, FL","idPrefix":"nmb"}'::jsonb,
   source_type='official-city',url='https://www.citynmb.com/Calendar.aspx',remote=false,updated_at=now()
   where name='City of North Miami Beach' and platform<>'civicplus'`,
 // ---- Accounts (optional: everything on the site works without one) ----
 `create table if not exists users(id serial primary key,email text unique not null,name text,image text,google_sub text unique,
   calendar_token text unique,created_at timestamptz default now(),last_seen_at timestamptz default now())`,
 // Sign-in sessions: only a hash of the cookie's random token is stored.
 `create table if not exists sessions(token_hash text primary key,user_id int not null references users(id) on delete cascade,
   created_at timestamptz default now(),expires_at timestamptz not null)`,
 `create index if not exists sessions_user_idx on sessions(user_id)`,
 // Annual-event families: "Plantation Fall Festival" is one family; each year's listing is an occurrence of it.
 `create table if not exists event_series(id serial primary key,key text unique not null,title text not null,town text,created_at timestamptz default now())`,
 `alter table events add column if not exists series_id int`,
 `create index if not exists events_series_idx on events(series_id)`,
 `alter table events add column if not exists likes int`,
 `create table if not exists event_actions(id serial primary key,event_id int not null,action text not null,at timestamptz not null default now())`,
 `create index if not exists event_actions_event_idx on event_actions(event_id)`,
 `create index if not exists events_quarantine_idx on events(local_date) where status='quarantine' or quarantine_reason is not null`,
 `create table if not exists saved_events(user_id int not null references users(id) on delete cascade,event_id int not null,created_at timestamptz default now(),primary key(user_id,event_id))`,
 // Calendar adds are their own rows, apart from saves (Dec 30, 2026): a row exists only when the
 // person tapped Calendar and picked this day. Saving an event never writes here, so the heart
 // can't put anything into anyone's calendar — the personal feed serves these rows, one per day picked.
 `create table if not exists calendar_adds(user_id int not null references users(id) on delete cascade,event_id int not null,on_date date not null,created_at timestamptz default now(),primary key(user_id,event_id,on_date))`,
 // Personal calendar status: when they tapped "Add to …", and when a calendar app last read the feed (and which).
 `alter table users add column if not exists cal_clicked_at timestamptz,add column if not exists cal_clicked text,
   add column if not exists cal_fetched_at timestamptz,add column if not exists cal_client text`,
 `alter table users add column if not exists cal_ua text`,
 // Personal calendar sync on/off (the My GoToday toggle). Default true: existing
 // subscriptions keep working; turning it off only stops the feed serving events.
 `alter table users add column if not exists cal_enabled boolean not null default true`,
 // Per-calendar sync toggles (My GoToday): which calendar apps are paused, by name
 // ("Google Calendar" / "Apple Calendar" / "Outlook"). Empty means every app syncs;
 // a missing value is the same as empty, so existing subscriptions keep working.
 `alter table users add column if not exists cal_disabled text[] not null default '{}'`,
 `alter table users add column if not exists lang text`,
 // Every request for someone's calendar link (which app, when, what we answered): to see whether Google is checking.
 `create table if not exists calendar_fetches(id serial primary key,user_id int,at timestamptz default now(),client text,ua text,method text,events int)`,
 // Every calendar app that reads someone's GoToday calendar (a person can use Google and Apple at the same time).
 `create table if not exists calendar_clients(user_id int not null references users(id) on delete cascade,client text not null,first_seen timestamptz default now(),last_seen timestamptz default now(),ua text,primary key(user_id,client))`,
 `insert into calendar_clients(user_id,client,first_seen,last_seen,ua) select id,cal_client,cal_fetched_at,cal_fetched_at,cal_ua from users where cal_client is not null and cal_fetched_at is not null on conflict do nothing`,
 // Events people create while signed in belong to their account (listed in My GoToday on any device, with the manage
 // link kept for them so they don't have to save it).
 `alter table community_events add column if not exists user_id int,add column if not exists owner_token text`,
 `create index if not exists community_events_user_idx on community_events(user_id)`,
 `alter table community_events add column if not exists image text`,
 `alter table community_events add column if not exists categories text[]`,
 `alter table community_events add column if not exists repeat jsonb`,
 `alter table community_events add column if not exists rsvp jsonb`,
 `alter table community_events add column if not exists rsvp_seen_at timestamptz`,
 `create table if not exists push_subs(endpoint text primary key,keys jsonb not null,user_id int,manage_hash text,created_at timestamptz default now())`,
 `create index if not exists push_subs_user_idx on push_subs(user_id)`,
 `create index if not exists push_subs_manage_idx on push_subs(manage_hash)`,
 `create table if not exists follows(user_id int not null references users(id) on delete cascade,series_id int not null references event_series(id) on delete cascade,
   created_at timestamptz default now(),primary key(user_id,series_id))`,
 // Quarantine (quality system): why a held listing is held; null means it published normally.
 // Public queries only read status='active', so a 'quarantine' row is invisible until approved.
 `alter table events add column if not exists quarantine_reason text`,
 // When a row entered quarantine (stamped by saveEvent in lib/ingestion/persist.ts): the
 // self-resolve step (lib/ingestion/selfResolve.ts) auto-rejects a hold that has sat too
 // long, and hold age needs the day the hold began, not the last re-read. Rows already
 // held are backfilled from updated_at — the best stamp they have.
 `alter table events add column if not exists quarantined_at timestamptz`,
 `update events set quarantined_at=updated_at where status='quarantine' and quarantined_at is null`,
 // Email + password sign-in: the password is stored only as a scrypt hash (see lib/auth.ts),
 // never in plain text. email_verified_at is set when the address is proven — by a verification
 // link, a password reset link, or a Google sign-in for the same email. email_tokens holds the
 // hashed one-time tokens for verification and reset links; a row is deleted when its link is used.
 `alter table users add column if not exists password_hash text`,
 `alter table users add column if not exists email_verified_at timestamptz`,
 `alter table users add column if not exists failed_attempts int not null default 0`,
 `alter table users add column if not exists locked_until timestamptz`,
 `create table if not exists email_tokens(token_hash text primary key,user_id int not null references users(id) on delete cascade,
   purpose text not null,expires_at timestamptz not null,created_at timestamptz default now())`,
 // Reports about event pages ("wrong date", "cancelled", ...). No foreign key on purpose: listings
 // are deleted by the retention cleanup, and a report about a deleted listing is simply history.
 // Listing reports (Pedro's process, Dec 31, 2026) carry the reporting user's id and resolve
 // themselves at the next ingestion run of the event's source — resolved_at + resolution record
 // how (lib/reports.ts resolveReportOutcome). Community reports stay anonymous (user_id null)
 // and still wait for an admin, as before — except a report whose event's date has passed
 // (either kind) or whose listing is gone, which closes itself (persist.ts closeOutReports).
 `create table if not exists event_reports(id serial primary key,kind text not null,event_id int not null,
   reason text not null,note text, status text not null default 'open',created_at timestamptz default now())`,
 `create index if not exists event_reports_open_idx on event_reports(created_at desc) where status='open'`,
 `alter table event_reports add column if not exists user_id int`,
 `alter table event_reports add column if not exists resolved_at timestamptz`,
 `alter table event_reports add column if not exists resolution text`,
 `create index if not exists event_reports_open_event_idx on event_reports(event_id) where status='open'`,
 // "Loved it" taps: one row per user per event family. No foreign key on event_id on purpose:
 // retention cleanup deletes old listings, but their loves still count toward the family
 // (like event_reports). series_id null = a one-off with no family. loved_year is the year of
 // the occurrence as listed when tapped, so a new occurrence can say it was "loved last year".
 `create table if not exists event_love(user_id int not null references users(id) on delete cascade,event_id int not null,
   series_id int,loved_year int not null,created_at timestamptz default now(),primary key(user_id,event_id))`,
 `create unique index if not exists event_love_user_series_idx on event_love(user_id,series_id) where series_id is not null`,
 // Live "worth it" votes (Dec 31, 2026): one row per user per occurrence — vote is
 // 1 (worth it) or -1 (not worth it), tags are the offered one-tap words. No foreign
 // key on event_id on purpose (like event_love): retention cleanup deletes old
 // listings, but a past edition's verdict still speaks for its family ("Last time:
 // 82% said worth it"), so the vote keeps the occurrence's series and local date.
 `create table if not exists event_votes(user_id int not null references users(id) on delete cascade,event_id int not null,
   series_id int,event_date date not null,vote smallint not null,tags text[] not null default '{}',
   created_at timestamptz default now(),updated_at timestamptz default now(),primary key(user_id,event_id))`,
 `create index if not exists event_votes_event_idx on event_votes(event_id)`,
 `create index if not exists event_votes_series_idx on event_votes(series_id,event_date desc)`,
 // What the source says you need in order to attend (proof of residency, an ID, an age limit,
 // tickets/registration required): read at ingestion, shown as a "Good to know" callout on the page.
 `alter table events add column if not exists good_to_know text`,
 // Whether the Free mark is a last-resort default (reader + market rule + enrichment found no price):
 // the detail page warns the reader to confirm with the organizer. False for every row saved
 // before this column existed — those keep their existing Free/Paid reading with no warning.
 `alter table events add column if not exists free_assumed boolean not null default false`,
 // Per-IP rate-limit counters for the anonymous write endpoints (lib/rateLimit.ts): one row per
 // endpoint + hashed IP, fixed one-hour window. Old rows are pruned whenever the schema check runs.
 `create table if not exists rate_limits(key text primary key,count int not null,window_start timestamptz not null default now())`,
 `delete from rate_limits where window_start<now()-interval '2 hours'`,
 // Automated places ingestion pipeline (Dec 27, 2026): the candidate queue and
 // the run log. place_candidates keeps every mined lead (a source + title is
 // one candidate), so the 2-day rejected_events retention never loses a lead
 // once seen; place_ingest_runs records each mine/verify/reverify run.
 // attractions.verify_note is the freshness flag the re-verify step writes
 // when a place's own site is unreachable or its display is no longer listed
 // (a blocked site flags the place, never drops it). attractions.season_start
 // is the seasonal window's start (until_date is its end): a display shows
 // only inside its window. attractions.last_reading is the re-check's own
 // last GUESSED summary for the place: the flag decision compares each new
 // guess against it, never against the curated summary_line — a hand-written
 // summary would never match a guess word for word, so comparing against it
 // flagged every hand-written place on the first run, permanently. The
 // unique partial index on place_ingest_runs is
 // the run lock: only one open (unfinished) run may exist at a time, so two
 // runs starting together can't both write the same places.
 `create table if not exists place_candidates(id serial primary key,source_key text unique not null,source_name text not null,title text not null,place_name text,town text,website text,source_url text,category text,status text not null default 'new',reason text,first_seen timestamptz not null default now(),last_seen timestamptz not null default now(),created_at timestamptz not null default now(),updated_at timestamptz not null default now())`,
 `create table if not exists place_ingest_runs(id serial primary key,trigger text,step text,area text,mined int,verified int,published int,failed int,notes text,started_at timestamptz not null default now(),finished_at timestamptz)`,
 `alter table attractions add column if not exists verify_note text`,
 `alter table attractions add column if not exists season_start date`,
 `alter table attractions add column if not exists last_reading text`,
 // Whether a place's Free mark is the assumed-Free default (the places pipeline
 // checked the place's own site and found no price information — Dec 30, 2026,
 // the events rule): the place page and card warn the reader to confirm, exactly
 // like events (events.free_assumed). False for every row saved before this
 // column existed — those keep their existing Free/Paid reading with no warning.
 `alter table attractions add column if not exists free_assumed boolean not null default false`,
 `create unique index if not exists place_ingest_one_open_run on place_ingest_runs ((1)) where finished_at is null`,
 // Mail health (Dec 30, 2026): one row (id=1) holding when the last account email
 // (verification / password reset / report) last succeeded, when one last failed, and
 // why — written by sendEmail (lib/emailHealth.ts), read back by /api/db-health. It
 // exists because a deleted Resend key failed every send from Dec 26-30, 2026 and
 // left no trace anywhere; the next dead mail path should be visible in one look.
 `create table if not exists email_health(id int primary key,last_success_at timestamptz,last_failure_at timestamptz,last_error text)`,
];
export function ensureSchema(){
 if(!ready)ready=(async()=>{for(const s of STATEMENTS)await db.query(s)})().catch(e=>{ready=null;throw e});
 return ready;
}
/** Read paths use this instead of ensureSchema(). If the schema check fails — e.g. the database plan is
  * blocking writes — reads keep working against the schema that's already there instead of taking the
  * page down with it. The failure is logged, and the next write still retries the check, so a genuine
  * schema change still lands. Writes always use the fatal ensureSchema() above. */
export function ensureSchemaSoft(){
 if(!softRetryDue(softFailedAt,Date.now()))return Promise.resolve();
 return ensureSchema().catch(e=>{softFailedAt=Date.now();console.warn("schema check failed, serving reads anyway:",e instanceof Error?e.message:String(e))});
}
/** A failed schema pass clears `ready`, so without a pause every later read would re-run
 *  all ~200 statements before answering — during exactly the database trouble that caused
 *  the failure, when the box can least afford it. After a soft (read-path) failure, soft
 *  reads wait out this pause before trying the pass again; the fatal path is untouched,
 *  so a write still retries — and heals — immediately. */
export const SOFT_RETRY_MS=60_000;
let softFailedAt=0;
export const softRetryDue=(lastFailedAt:number,now:number)=>lastFailedAt===0||now-lastFailedAt>=SOFT_RETRY_MS;
