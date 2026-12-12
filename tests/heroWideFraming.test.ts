import {test} from "node:test";
import assert from "node:assert/strict";
import {coverWindow,heroFit,isPortraitImage,isVeryWideImage,WIDE_HERO_ASPECT,WIDE_HERO_OBJECT_POSITION} from "../lib/heroImage";

// The motivating case: the City of Sunrise graphic is 1213x547 (aspect 2.22), its title runs to
// the right edge, and the centered 16/9 cover crop clips the final letter on phones.
test("the Light Up graphic (1213x547) is very wide",()=>{
 assert.equal(isVeryWideImage(1213,547),true);
});

test("normal photos are not very wide",()=>{
 assert.equal(isVeryWideImage(900,600),false); // 3:2
 assert.equal(isVeryWideImage(1200,900),false); // 4:3
 assert.equal(isVeryWideImage(1080,1080),false); // square
 assert.equal(isVeryWideImage(1280,720),false); // 16:9
});

test("the threshold sits just above 16:9",()=>{
 assert.equal(WIDE_HERO_ASPECT,1.9);
 assert.equal(isVeryWideImage(1900,1000),false); // exactly 1.9 is not above
 assert.equal(isVeryWideImage(1901,1000),true);
 assert.equal(isVeryWideImage(0,0),false);
 assert.equal(isVeryWideImage(100,0),false);
});

test("the wide position centers the crop window on the title block",()=>{
 assert.equal(WIDE_HERO_OBJECT_POSITION,"82% center");
});

// The graphic's title spans ~19-93.7% of its width (midpoint ~56.4%). In a 16/9 container the
// centered crop shows 10-90%, so the final letter is clipped; at 62% the window is ~12-92%,
// which still clips it (right edge 92.5% < 93.7%); at 75% the window is ~15-95%, so the title
// fits but its margins are lopsided (4.1% left, 1.3% right) and it still sits right of center.
// At 82% the window is ~16.3-96.4%: the title fits with ~2.7% margin on both sides and the
// window center sits on the title midpoint.
test("at 82% the wide graphic's title is centered in the window; at 75% it is not",()=>{
 const [wideLeft,wideRight]=coverWindow(1213/547,16/9,82);
 assert.ok(wideLeft<=0.19&&wideRight>=0.937);
 assert.ok(Math.abs((wideLeft+wideRight)/2-0.5635)<0.01);
 assert.ok(Math.abs((0.19-wideLeft)-(wideRight-0.937))<0.01);
 const [fitLeft,fitRight]=coverWindow(1213/547,16/9,75);
 assert.ok(fitLeft<=0.19&&fitRight>=0.937);
 assert.ok((0.19-fitLeft)-(fitRight-0.937)>0.02);
 const [,clipRight]=coverWindow(1213/547,16/9,62);
 assert.ok(clipRight<0.937);
 const [,centerRight]=coverWindow(1213/547,16/9,50);
 assert.ok(centerRight<0.937);
});

test("pictures no wider than the container show their full width",()=>{
 assert.deepEqual(coverWindow(3/2,16/9,62),[0,1]);
 assert.deepEqual(coverWindow(16/9,16/9,62),[0,1]);
});

// The motivating case: the Winter Wonderland Instagram photo is portrait (1080x1350); the
// wide 16/9 cover crop sliced the toasted marshmallow in half at the top edge (Dec 12 2026).
// A portrait source is shown whole — the frame follows its natural aspect — instead of cover-cropped.
test("the Winter Wonderland photo (1080x1350) is portrait",()=>{
 assert.equal(isPortraitImage(1080,1350),true);
});

test("portrait means narrower than tall; square and landscape are not",()=>{
 assert.equal(isPortraitImage(1080,1350),true);
 assert.equal(isPortraitImage(1080,1080),false);
 assert.equal(isPortraitImage(1200,900),false);
 assert.equal(isPortraitImage(1213,547),false); // the wide Light Up graphic stays wide
 assert.equal(isPortraitImage(0,0),false);
 assert.equal(isPortraitImage(100,0),false);
});

test("wide-graphic behavior is untouched by the portrait rule",()=>{
 assert.equal(isVeryWideImage(1213,547),true);
 assert.equal(isVeryWideImage(1080,1350),false);
 assert.equal(WIDE_HERO_OBJECT_POSITION,"82% center");
});

// The absolute rule (Dec 12 2026): a photo is shown whole, never cover-cropped — the page
// adapts to the image. Only a very wide graphic keeps the cover crop, because its 82%
// window was verified against the graphic's content (Light Up, PRs #58/#60). The crop a
// 16/9 cover would take: square ~44% of the height, 4:3 ~25%, 3:2 ~16%.
test("heroFit shows every photo whole; only a very wide graphic keeps the cover crop",()=>{
 assert.equal(heroFit(1080,1350),"contain"); // Winter Wonderland portrait: the marshmallow
 assert.equal(heroFit(1080,1080),"contain"); // square
 assert.equal(heroFit(1200,900),"contain"); // 4:3
 assert.equal(heroFit(1200,800),"contain"); // 3:2
 assert.equal(heroFit(1280,720),"contain"); // 16:9 fills the frame exactly
 assert.equal(heroFit(1900,1000),"contain"); // 1.9 is not above the wide threshold
 assert.equal(heroFit(1213,547),"cover"); // the Light Up graphic keeps its verified window
 assert.equal(heroFit(0,0),"contain");
 assert.equal(heroFit(100,0),"contain");
});

test("the wide-graphic window is still the verified 82% position",()=>{
 assert.equal(WIDE_HERO_OBJECT_POSITION,"82% center");
 assert.equal(heroFit(1213,547),"cover");
});
