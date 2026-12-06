// Framing for the event page's hero picture: a 16/9 cover crop of the picture.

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

/** Horizontal window of the picture (fractions of its width) visible in a cover crop inside a
 * container of the given aspect ratio, at the given object-position percentage (0-100).
 * When the picture is no wider than the container, the full width shows. */
export function coverWindow(imageAspect:number,containerAspect:number,positionPercent:number):[number,number]{
 if(!(imageAspect>containerAspect))return [0,1];
 const visible=containerAspect/imageAspect;
 const left=(1-visible)*(positionPercent/100);
 return [left,left+visible];
}
