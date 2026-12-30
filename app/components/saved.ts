"use client";
// Saved events live in the account: saving takes signing in — a guest who taps the heart is
// sent to sign in first, and the save finishes when they come back (SaveButton). Saves made
// before that rule, still sitting in this browser, move into the account at sign-in.
// Saving never touches anyone's calendar: calendar adds are recorded separately
// (recordCalAdd), only ever from the Calendar button, one picked day at a time.
export type SavedItem={id:string;title:string;date?:string;venue?:string};
const KEY="gotoday:saved";
type Me={signedIn:boolean;name?:string|null;email?:string;image?:string|null;saved?:string[];following?:number[];mine?:string[];calConnected?:boolean;calAdds?:Record<string,string[]>};

let me:Promise<Me>|null=null;
const listeners=new Set<()=>void>();
export const onSavedChange=(f:()=>void)=>{listeners.add(f);return()=>{listeners.delete(f)}};
const notify=()=>listeners.forEach(f=>f());

// Coming back to a page (browser Back can show a frozen copy of it) or to the tab: re-check what's saved, so a heart
// removed on My GoToday isn't still shown filled here.
if(typeof window!=="undefined"){
 let last=Date.now();
 const refresh=()=>{last=Date.now();me=null;loadMe().then(()=>notify())};
 window.addEventListener("pageshow",e=>{if((e as PageTransitionEvent).persisted)refresh()});
 document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&Date.now()-last>20000)refresh()});
 window.addEventListener("storage",e=>{if(e.key===KEY)notify()});
}

export function guestSaved():SavedItem[]{try{return JSON.parse(localStorage.getItem(KEY)||"[]")}catch{return[]}}
function setGuest(list:SavedItem[]){try{localStorage.setItem(KEY,JSON.stringify(list.slice(0,200)))}catch{}}

/** Who's signed in and what they've saved (asked once per page). Moves a guest's saves into the account. */
export function loadMe(force=false):Promise<Me>{
 if(!me||force)me=fetch("/api/me",{cache:"no-store"}).then(r=>r.json()).catch(()=>({signedIn:false})).then(async(m:Me)=>{
  const g=guestSaved();
  if(m.signedIn&&g.length){
   const r=await fetch("/api/me/saved",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({merge:g.map(x=>x.id)})}).catch(()=>null);
   if(r?.ok){setGuest([]);m.saved=[...new Set([...(m.saved||[]),...g.map(x=>x.id)])]}
  }
  return m;
 });
 return me;
}

export async function isSaved(id:string){const m=await loadMe();return m.signedIn?!!m.saved?.includes(id):guestSaved().some(x=>x.id===id)}

export async function setSaved(item:SavedItem,on:boolean){
 const m=await loadMe();
 // No account, no save: the heart sends guests to sign in instead of writing a
 // browser-only save they could never find again (the merge in loadMe still adopts
 // saves left in this browser from before this rule).
 if(!m.signedIn)throw new Error("Sign in to save");
 const r=await fetch("/api/me/saved",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id:item.id,on})});
 if(!r.ok)throw new Error("save failed");
 m.saved=on?[...new Set([...(m.saved||[]),item.id])]:(m.saved||[]).filter(x=>x!==item.id);
 notify();
}

/** Remember a Calendar-button add: this event, on this one picked day. Only ever called
 *  from the calendar flow — a signed-in person's pick joins their GoToday calendar feed;
 *  guests' one-off adds (an .ics file, a Google Calendar tab) leave nothing behind. */
export async function recordCalAdd(id:string,date:string){
 const m=await loadMe();if(!m.signedIn)return;
 const r=await fetch("/api/me/calendar-add",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id,date})}).catch(()=>null);
 if(!r?.ok)return;
 const list=m.calAdds?.[id]||[];
 if(!list.includes(date))m.calAdds={...(m.calAdds||{}),[id]:[...list,date].sort()};
 notify();
}

export async function setFollowing(id:string,on:boolean){
 const r=await fetch("/api/me/follow",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id,on})});
 const d=await r.json().catch(()=>({}));
 if(!r.ok)throw new Error(d.error||"follow failed");
 const m=await loadMe();
 if(d.series)m.following=on?[...new Set([...(m.following||[]),d.series])]:(m.following||[]).filter(x=>x!==d.series);
 if(on)m.saved=[...new Set([...(m.saved||[]),id])];
 notify();
}
