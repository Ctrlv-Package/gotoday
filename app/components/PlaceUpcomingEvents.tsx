"use client";
import Link from "next/link";
import {trackEvent} from "../../lib/analytics";

/** The place page's "Upcoming events here" list. A client component only so a click on
 *  one of the place's events fires the place_events_click GA4 event with the place's slug
 *  and town (usage per place); the rows are the same event links the page always rendered,
 *  with their date lines formatted by the server and passed in as `when`. */
export default function PlaceUpcomingEvents({slug,town,events}:{slug:string;town:string;events:{id:number;title:string;when:string}[]}){
 const track=()=>trackEvent("place_events_click",{place_slug:slug,place_town:town});
 return <ul>{events.map(o=><li key={o.id}><Link href={`/events/db-${o.id}`} onClick={track}><b>{o.title}</b><span>{o.when}</span></Link></li>)}</ul>;
}
