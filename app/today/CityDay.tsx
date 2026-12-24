import Link from "next/link";
import SiteHeader from "../components/SiteHeader";
import PlaceCard, {type PlaceCardPlace} from "../components/PlaceCard";
import {SEO_CITIES, citySlug} from "../../lib/cities";
import {CATEGORY_SLUGS, type CityEvent} from "../../lib/todayPages";
import {costLabel, cardBadges} from "../../lib/facets";
import {fmtDate, fmtTime} from "../../lib/event-detail";
import {DEFAULT_TZ} from "../../lib/time";
import {imageSrcSet, imageVariantUrl, CARD_IMAGE_WIDTHS, CARD_IMAGE_SIZES} from "../../lib/imageUrls";

// A badge that names a facet links to that facet's /today page; ages and
// plain category labels stay spans.
function badgeFacetSlug(label: string): string | null {
  const slug = Object.keys(CATEGORY_SLUGS).find(s => CATEGORY_SLUGS[s] === label);
  return slug ?? null;
}

// Shared rendering for /today/[city] and /today/[city]/[category].
// Places live under the dated listings, never mixed into them: the same event-vs-place
// lane split as everywhere else on the site.
export default function CityDay({city, facet, events, todayLabel, places}: {city: string; facet?: string; events: CityEvent[]; todayLabel: string; places?: PlaceCardPlace[]}) {
  const town = city.replace(/, [A-Z]{2}$/, "");
  const heading = facet ? `${facet} events today in ${town}` : `Things to do today in ${town}`;
  const jsonLd = {
    "@context": "https://schema.org", "@type": "ItemList", name: heading,
    itemListElement: events.slice(0, 30).map((e, i) => ({"@type": "ListItem", position: i + 1, url: `https://www.mygotoday.com/events/db-${e.id}`, name: e.title})),
  };
  return <main className="detail">
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html: JSON.stringify(jsonLd)}} />
    <SiteHeader />
    <div className="detailWrap">
      <h1 style={{marginTop: 24}}>{heading}</h1>
      <p>{todayLabel} · {events.length} {events.length === 1 ? "event" : "events"} within about 12 miles of {town}.
        {" "}<Link href="/">Search another ZIP →</Link></p>
      <nav style={{display: "flex", gap: 8, flexWrap: "wrap", margin: "14px 0"}}>
        <Link href={`/today/${citySlug(city)}`}>All</Link>
        {Object.entries(CATEGORY_SLUGS).map(([slug, name]) => <Link key={slug} href={`/today/${citySlug(city)}/${slug}`}>{name}</Link>)}
      </nav>
      {events.length === 0
        ? <p>Nothing is listed for today yet — listings appear as organizers publish them. <Link href="/">See what&apos;s on nearby →</Link></p>
        : <div className="grid">{events.map(e => (
          <article className="card" key={e.id}>
            {e.image ? <a className="pic whole" href={`/events/db-${e.id}`} aria-hidden tabIndex={-1}>
              <img className="picBlur" src={imageVariantUrl(e.image, 400) ?? e.image} alt="" aria-hidden="true" loading="lazy" referrerPolicy="no-referrer" />
              <img className="picMain" src={e.image} srcSet={imageSrcSet(e.image, CARD_IMAGE_WIDTHS)} sizes={CARD_IMAGE_SIZES} alt="" loading="lazy" referrerPolicy="no-referrer" />
              <em className={`freeBadge${costLabel(e.isFree, e.facets) === "Paid" ? " paid" : ""}`}>{costLabel(e.isFree, e.facets)}</em>
            </a> : null}
            <div className="cardBody">
              <h3><Link href={`/events/db-${e.id}`}>{e.title}</Link></h3>
              <div>{fmtTime(e.start, DEFAULT_TZ)} · {e.venue || e.city}</div>
              <div className="tags">{cardBadges({isFree: e.isFree, facets: e.facets, category: e.category ?? undefined}).map(b => {
                const slug = badgeFacetSlug(b.label);
                return slug ? <Link key={b.label} href={`/today/${citySlug(city)}/${slug}`}><span className={b.cls || undefined}>{b.label}</span></Link> : <span key={b.label} className={b.cls || undefined}>{b.label}</span>;
              })}</div>
            </div>
          </article>))}
        </div>}
      {places&&places.length>0&&<><h2 style={{marginTop:36}}>Places to go in {town}</h2>
       <p>Places to go any day — not just today.</p>
       <div className="grid">{places.map(p=><PlaceCard key={p.slug} p={p}/>)}</div></>}
      <h2 style={{marginTop: 36}}>Other cities today</h2>
      <p>{SEO_CITIES.filter(c => c !== city).map(c => (
        <span key={c}><Link href={`/today/${citySlug(c)}`}>{c.replace(/, [A-Z]{2}$/, "")}</Link>{" · "}</span>))}</p>
      <p style={{margin: "24px 0 48px"}}><Link href="/">← GoToday home</Link></p>
    </div>
  </main>;
}
export function cityMetadata(city: string, facet?: string) {
  const town = city.replace(/, [A-Z]{2}$/, "");
  const title = facet ? `${facet} events today in ${town} · GoToday` : `Things to do today in ${town} · GoToday`;
  const description = facet
    ? `${facet} events happening today in ${town}, Florida — times, places and free options, updated daily on GoToday.`
    : `What's on today in ${town}, Florida: concerts, storytimes, markets, festivals and free local events, updated daily on GoToday.`;
  return {title, description};
}
export {fmtDate};
