import {NextRequest, NextResponse} from "next/server";
import {isAdminOrCronRequest} from "../../../lib/adminAuth";
import {buildDigests, sendDigests} from "../../../lib/digest";

// Morning digest run (#4). Protected like the ingest endpoints:
//   GET /api/digest            -> build today's digests; send them if
//                                 DIGEST_WEBHOOK_URL is configured, and report.
//   GET /api/digest?dry=1      -> build only, return the digests themselves.
// A zero-send day answers 503 with error "digest_unsent" (see lib/digest.ts):
// the morning-digest workflow treats any non-200 as a failed run, so a day
// when nobody was emailed fails visibly instead of passing silently.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const authed = (req: NextRequest) => isAdminOrCronRequest(req);

export async function GET(req: NextRequest) {
  if (!authed(req)) return NextResponse.json({error: "unauthorized"}, {status: 401});
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  const digests = await buildDigests((process.env.NEXT_PUBLIC_SITE_URL || "https://www.mygotoday.com").replace(/\/$/, ""));
  if (dry) return NextResponse.json({count: digests.length, digests});
  const {sent, skipped, alert} = await sendDigests(digests);
  if (alert) return NextResponse.json({built: digests.length, sent, skipped, error: "digest_unsent", alert}, {status: 503});
  return NextResponse.json({built: digests.length, sent, skipped});
}
