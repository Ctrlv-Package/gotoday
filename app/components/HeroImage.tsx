"use client";
import {useCallback,useEffect,useState} from "react";
import ExpandableImage from "./ExpandableImage";
import {isVeryWideImage,heroFit,WIDE_HERO_OBJECT_POSITION} from "../../lib/heroImage";
import {imageSrcSet,HERO_IMAGE_SIZES} from "../../lib/imageUrls";

/** The event page's picture. If it fails to load (blocked or removed on the other site), shows the library photo instead.
 * Tapping it opens the full image. */
export default function HeroImage({src,backup,stock,note}:{src:string;backup?:string;stock:boolean;note:string}){
 const [s,setS]=useState(src),[isStock,setStock]=useState(stock),[gone,setGone]=useState(false),[wide,setWide]=useState(false),[whole,setWhole]=useState(false);
 // A picture that failed before the page became interactive never fires onError: test it once more after load.
 // The probe mirrors the displayed srcset, so it reuses the same resized copy instead of fetching the full picture too.
 useEffect(()=>{const im=new Image();im.referrerPolicy="no-referrer";im.onerror=()=>{if(backup&&s!==backup){setS(backup);setStock(true)}else if(s===src)setGone(true)};const ss=imageSrcSet(s);if(ss){im.srcset=ss;im.sizes=HERO_IMAGE_SIZES}im.src=s;
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[s]);
 // Very wide graphics carry their content to the right edge, where the centered 16/9 crop clips it:
 // shift the crop window right so the full title stays visible. Every other picture shows whole
 // (contain over a blurred copy): the 16/9 cover crop would cut its height — the Winter Wonderland
 // marshmallow was sliced in half, and a square photo would lose ~44%. The page adapts to the
 // image, never the other way around.
 const onLoad=useCallback((w:number,h:number)=>{setWide(isVeryWideImage(w,h));setWhole(heroFit(w,h)==="contain")},[]);
 if(gone)return null;
 return <div className={`heroWrap${whole?" whole":""}${wide?" wide":""}`}>{whole&&<img className="heroBlur" src={s} alt="" aria-hidden="true" referrerPolicy="no-referrer"/>}<ExpandableImage className="detailHero" src={s} srcSet={imageSrcSet(s)} sizes={HERO_IMAGE_SIZES} alt="" referrerPolicy="no-referrer"
  style={wide?{objectPosition:WIDE_HERO_OBJECT_POSITION}:undefined} onLoad={onLoad}
  onError={()=>{if(backup&&s!==backup){setS(backup);setStock(true)}else setGone(true)}}/>
  {isStock&&<span className="stockNote">{note}</span>}</div>;
}
