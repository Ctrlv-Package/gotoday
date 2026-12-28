/** Fire a GA4 custom event for the actions that matter: save, reminder, share, add to calendar,
 *  create, loved-it, place clicks. The base tag lives in app/layout.tsx; this only fires when gtag loaded, and
 *  never throws — analytics must never break the page, and a blocked tag just means no event. */
declare global{interface Window{gtag?(...args:unknown[]):void}}
export function trackEvent(name:string,params?:Record<string,string>){
 try{if(typeof window!=="undefined"){if(params)window.gtag?.("event",name,params);else window.gtag?.("event",name)}}catch{/* analytics never breaks the page */}
}

