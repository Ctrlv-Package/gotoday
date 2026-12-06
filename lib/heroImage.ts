// Framing for the event page's hero picture: a 16/9 cover crop of the picture.

/** A picture wider than this is a wide graphic, not a photo: its content can run to the right edge. */
export const WIDE_HERO_ASPECT = 1.9;

/** Crop position for very wide hero graphics, shifting the visible window right so right-side
 * content (e.g. a title ending near the right edge) stays visible. Centered (50%) is the default. */
export const WIDE_HERO_OBJECT_POSITION = "62% center";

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
