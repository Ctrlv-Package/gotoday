// Framing for the event page's hero picture: a 16/9 cover crop of the picture.

/** A picture wider than this is a wide graphic, not a photo: its content can run to the right edge. */
export const WIDE_HERO_ASPECT = 1.9;

/** Crop position for very wide hero graphics. Their title block sits right of center in the
 * picture — the Light Up graphic's title spans ~19-91% of its width (midpoint ~55%) — so the
 * crop window must sit on that midpoint, not merely fit the title: at 62% the title fit but
 * still sat right of center (window ~12-92%, margins 6.7% left / 1.5% right). At 75% the 16/9
 * window is ~15-95%, centered on the title with ~4% margin on both sides. Centered (50%) is
 * the default for normal pictures. */
export const WIDE_HERO_OBJECT_POSITION = "75% center";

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
