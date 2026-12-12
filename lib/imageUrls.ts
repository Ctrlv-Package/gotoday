// Pure helpers for our stored pictures (/img/<key>). No server imports here:
// event cards and the hero are client components, so this runs in the browser too.

/** Widths the /img route can serve on demand (/img/<key>?w=400). */
export const IMAGE_WIDTHS=[400,800,1200] as const;

/** The widths cards need: a card is at most ~400 CSS px wide, so 400 covers 1x and 800 covers 2x phones. */
export const CARD_IMAGE_WIDTHS=[400,800] as const;

/** How wide a card picture shows: one column on phones, two from 720px, three from 1080px. */
export const CARD_IMAGE_SIZES="(max-width: 719px) 100vw, (max-width: 1079px) 50vw, 33vw";
/** The event-page hero fills the detail column (max 860px wide, 16px page padding each side). */
export const HERO_IMAGE_SIZES="(max-width: 860px) 100vw, 828px";

/** The stored key inside an /img/<key> URL, or undefined for anything else (external URLs, blanks). */
export function ownImageKey(url?:string|null):string|undefined{
 if(!url)return;
 const m=/^\/img\/([0-9a-f]{24})$/.exec(url);
 return m?.[1];
}

/** A ?w= value the /img route understands, or undefined (unknown widths serve the stored picture). */
export function parseImageWidth(value:string|null|undefined):number|undefined{
 if(!value)return;
 const w=Number(value);
 return (IMAGE_WIDTHS as readonly number[]).includes(w)?w:undefined;
}

/** One resized variant of a stored picture, or undefined for external URLs. */
export function imageVariantUrl(url:string|undefined,width:number):string|undefined{
 const key=ownImageKey(url);
 return key?`/img/${key}?w=${width}`:undefined;
}

/** srcset for a stored picture (400/800 for cards, 400/800/1200 for the hero); undefined for external
 *  URLs, so those keep their single src and existing fallback exactly as before. */
export function imageSrcSet(url:string|undefined,widths:readonly number[]=IMAGE_WIDTHS):string|undefined{
 const key=ownImageKey(url);
 if(!key)return;
 return widths.map(w=>`/img/${key}?w=${w} ${w}w`).join(", ");
}
