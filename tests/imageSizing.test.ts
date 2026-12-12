import {test} from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {db} from "../lib/db";
import {getImageVariant} from "../lib/images";
import {ownImageKey,parseImageWidth,imageVariantUrl,imageSrcSet,CARD_IMAGE_WIDTHS} from "../lib/imageUrls";

const KEY="aaaaaaaaaaaaaaaaaaaaaaaa";
const OWN=`/img/${KEY}`;
const EXTERNAL="https://cdninstagram.com/p/abc123.jpg";

test("ownImageKey only accepts our stored /img/<key> URLs",()=>{
 assert.equal(ownImageKey(OWN),KEY);
 assert.equal(ownImageKey(EXTERNAL),undefined);
 assert.equal(ownImageKey("/img/short"),undefined);
 assert.equal(ownImageKey("/img/aaaaaaaaaaaaaaaaaaaaaaaa?w=400"),undefined);
 assert.equal(ownImageKey(undefined),undefined);
});

test("parseImageWidth only accepts the widths the /img route serves",()=>{
 assert.equal(parseImageWidth("400"),400);
 assert.equal(parseImageWidth("800"),800);
 assert.equal(parseImageWidth("1200"),1200);
 assert.equal(parseImageWidth("500"),undefined);
 assert.equal(parseImageWidth("1600"),undefined);
 assert.equal(parseImageWidth("abc"),undefined);
 assert.equal(parseImageWidth(null),undefined);
});

test("imageVariantUrl and imageSrcSet stay silent for external URLs",()=>{
 assert.equal(imageVariantUrl(OWN,400),`${OWN}?w=400`);
 assert.equal(imageVariantUrl(EXTERNAL,400),undefined);
 assert.equal(imageSrcSet(OWN),`${OWN}?w=400 400w, ${OWN}?w=800 800w, ${OWN}?w=1200 1200w`);
 assert.equal(imageSrcSet(OWN,CARD_IMAGE_WIDTHS),`${OWN}?w=400 400w, ${OWN}?w=800 800w`);
 assert.equal(imageSrcSet(EXTERNAL),undefined);
 assert.equal(imageSrcSet(undefined),undefined);
});

// Resizing the stored bytes: a 1600px upload asked for 400w comes back 400px wide, and an
// 800px original asked for 1200w is never enlarged — the browser just gets the 800px picture.
test("getImageVariant resizes stored bytes and never enlarges",async()=>{
 const big=await sharp({create:{width:1600,height:900,channels:3,background:{r:200,g:30,b:30}}}).webp().toBuffer();
 const small=await sharp({create:{width:800,height:600,channels:3,background:{r:30,g:30,b:200}}}).webp().toBuffer();
 const orig=(db as any).query;
 let selects=0,current=big;
 (db as any).query=async(sql:string)=>{
  if(typeof sql==="string"&&sql.includes("select type,data")){selects++;return{rows:[{type:"image/webp",data:current}]}}
  return{rows:[]};
 };
 try{
  const v400=await getImageVariant(KEY,400);
  assert.ok(v400);
  assert.equal(v400.type,"image/webp");
  assert.equal((await sharp(v400.data).metadata()).width,400);
  assert.equal((await sharp(v400.data).metadata()).height,225);
  // Second request for the same variant is served from the cache, not the database.
  await getImageVariant(KEY,400);
  assert.equal(selects,1);
  current=small;
  const v1200=await getImageVariant("bbbbbbbbbbbbbbbbbbbbbbbb",1200);
  assert.ok(v1200);
  assert.equal((await sharp(v1200.data).metadata()).width,800);
 }finally{(db as any).query=orig}
});

test("getImageVariant is undefined when the stored picture is gone",async()=>{
 const orig=(db as any).query;
 (db as any).query=async(sql:string)=>{
  if(typeof sql==="string"&&sql.includes("select type,data"))return{rows:[]};
  return{rows:[]};
 };
 try{
  assert.equal(await getImageVariant("cccccccccccccccccccccccc",400),undefined);
 }finally{(db as any).query=orig}
});
