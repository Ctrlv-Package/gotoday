// Framing for the event page's hero picture. The rule is absolute: a photo is shown whole,
// never cover-cropped — the frame follows the photo's natural aspect, never the other way
// around. A portrait photo renders tall (capped in height so it doesn't take the whole
// screen), a landscape photo wide, a square photo square. No crop, no stretch, no fill.
// Only a very wide graphic (aspect above 1.9) keeps the cover crop, because its content was
// verified to fit the 82% window (Light Up graphic, PRs #58/#60): the crop there removes
// empty margins, not content. A square photo in a 16/9 cover crop would lose ~44% of its
// height; a 4:3 ~25%; a 3:2 ~16% — the same failure as the Winter Wonderland marshmallow
// (portrait, sliced in half at the top edge, Dec 12 2026).

/** A picture wider than this is a wide graphic, not a photo: its content can run to the right edge. */
export const WIDE_HERO_ASPECT = 1.9;

/** Crop position for very wide hero graphics. Their title block sits right of center in the
 * picture — the Light Up graphic's title spans ~19-93.7% of its width (midpoint ~56.4%) — so the
 * crop window must sit on that midpoint, not merely fit the title: at 62% the window is
 * ~12-92% and still clips the final "s" (right edge 92.5% < 93.7%); at 75% the title fit but
 * still sat right of center (window ~15-95%, margins 4.1% left / 1.3% right, ~25px / ~8px on a
 * phone). At 82% the 16/9 window is ~16.3-96.4%, centered on the title with ~2.7% margin on
 * both sides (~17px each on a phone). Centered (50%) is the default for normal pictures. */
export const WIDE_HERO_OBJECT_POSITION = "82% center";

/** True when the loaded picture is a very wide graphic (natural aspect ratio above 1.9). */
export function isVeryWideImage(naturalWidth:number,naturalHeight:number):boolean{
 return naturalHeight>0&&naturalWidth/naturalHeight>WIDE_HERO_ASPECT;
}

/** True when the loaded picture is portrait (taller than wide) — one case of the whole-photo
 *  rule below: a portrait photo in the 16/9 hero box loses ~55% of its height to the cover
 *  crop, top first. */
export function isPortraitImage(naturalWidth:number,naturalHeight:number):boolean{
 return naturalHeight>0&&naturalWidth/naturalHeight<1;
}

/** How the hero shows a picture of the given natural size: "cover" only for a very wide
 *  graphic (its 82% window was verified against the graphic's content); "contain" for
 *  everything else — and contain means the frame follows the photo's natural aspect,
 *  so the whole photo is always visible with nothing to fill and nothing to cut. */
export function heroFit(naturalWidth:number,naturalHeight:number):"contain"|"cover"{
 return isVeryWideImage(naturalWidth,naturalHeight)?"cover":"contain";
}

/** Horizontal window of the picture (fractions of its width) visible in a cover crop inside a
 * container of the given aspect ratio, at the given object-position percentage (0-100).
 * When the picture is no wider than the container, the full width shows. */
export function coverWindow(imageAspect:number,containerAspect:number,positionPercent:number):[number,number]{
 if(!(imageAspect>containerAspect))return [0,1];
 const visible=containerAspect/imageAspect;
 const left=(1-visible)*(positionPercent/100);
 return [left,left+visible];
}
