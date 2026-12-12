// Second daily run for website sources only (vercel.json, 18:00 UTC = 1pm EST / 2pm EDT): an event
// announced at noon no longer waits until tomorrow's 10:00 UTC run. Vercel tells the two crons apart
// with the x-vercel-cron-schedule header (its own docs: use it when multiple crons share a path);
// ?midday=1 is the same switch for a manual run or a non-Vercel scheduler (Hetzner cron at cutover).
// The midday run re-reads the same non-Instagram website sources, stalest first, and skips the
// morning-only housekeeping in app/api/ingest/route.ts — including decidePending, the route's one AI
// call — so it adds no Gemini/Claude reads and no paid cost. Instagram stays on its own GitHub job.
export const MIDDAY_CRON_SCHEDULE="0 18 * * *";
export function isMiddayIngest(params:URLSearchParams,headers:{get:(name:string)=>string|null}){
 return params.get("midday")==="1"||headers.get("x-vercel-cron-schedule")===MIDDAY_CRON_SCHEDULE;
}
