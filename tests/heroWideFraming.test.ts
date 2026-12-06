import {test} from "node:test";
import assert from "node:assert/strict";
import {coverWindow,isVeryWideImage,WIDE_HERO_ASPECT,WIDE_HERO_OBJECT_POSITION} from "../lib/heroImage";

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
