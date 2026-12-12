"use client";
import {useCallback,useEffect,useState} from "react";

/** An event picture that opens full-screen when tapped — flyers carry the details (times, prices, lineups),
 * so the cropped hero view isn't enough. Backdrop tap, ✕, or Escape closes it. */
export default function ExpandableImage({src,srcSet,sizes,className,alt,referrerPolicy,onError,onLoad,style}:{src:string;srcSet?:string;sizes?:string;className?:string;alt?:string;referrerPolicy?:React.ImgHTMLAttributes<HTMLImageElement>["referrerPolicy"];onError?:()=>void;onLoad?:(width:number,height:number)=>void;style?:React.CSSProperties}){
 const [open,setOpen]=useState(false);
 // The picture may already be loaded (cached, or finished before hydration): report it once it exists.
 const report=useCallback((img:HTMLImageElement|null)=>{if(img&&img.complete&&img.naturalWidth>0)onLoad?.(img.naturalWidth,img.naturalHeight)},[onLoad]);
 useEffect(()=>{
  if(!open)return;
  const onKey=(e:KeyboardEvent)=>{if(e.key==="Escape")setOpen(false)};
  document.addEventListener("keydown",onKey);
  const prev=document.body.style.overflow;document.body.style.overflow="hidden";
  return()=>{document.removeEventListener("keydown",onKey);document.body.style.overflow=prev};
 },[open]);
 return <>
  <img ref={report} className={className} src={src} srcSet={srcSet} sizes={sizes} alt={alt||""} referrerPolicy={referrerPolicy} onError={onError}
   onLoad={e=>onLoad?.(e.currentTarget.naturalWidth,e.currentTarget.naturalHeight)}
   onClick={()=>setOpen(true)} title="View full image" style={{cursor:"zoom-in",...style}}/>
  {open&&<div className="lightboxBack" role="dialog" aria-modal="true" aria-label="Full image" onClick={()=>setOpen(false)}>
   <img className="lightboxImg" src={src} alt={alt||""} onClick={e=>e.stopPropagation()}/>
   <button type="button" className="lightboxX" aria-label="Close full image" onClick={()=>setOpen(false)}>✕</button>
  </div>}
 </>;
}
