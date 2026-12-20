"use client";
import {createContext,useContext,useState,type ReactNode} from "react";
import {useT} from "../components/Lang";
import EventCard,{type CardEvent} from "../components/EventCard";

const ExpandCtx=createContext<{expandedId:string|null;setExpanded:(id:string|null)=>void}>({expandedId:null,setExpanded:()=>{}});

/** One card expanded at a time across My GoToday: opening a second card closes
 *  the first, so the page never grows a stack of open details. */
export function MeExpandProvider({children}:{children:ReactNode}){
 const [expandedId,setExpanded]=useState<string|null>(null);
 return <ExpandCtx.Provider value={{expandedId,setExpanded}}>{children}</ExpandCtx.Provider>;
}

/** A My GoToday card that opens in place instead of navigating away: the photo and
 *  body are the toggle (keyboard-reachable, aria-expanded, named with the event's
 *  title); the action row stays outside the toggle, so Save / Share / Manage keep
 *  their own taps; and the expanded panel — guest view first, owner row second —
 *  renders inside the card, below the actions. The collapsed card is unchanged:
 *  same photo, same buttons, same counts. */
export function MeExpandableCard({id,title,e,statusBadge,cancelled,extra,actions,hideCost,photoNote,detail,owner}:{
 id:string;title:string;e:CardEvent;statusBadge?:string;cancelled?:boolean;extra?:ReactNode;actions?:ReactNode;hideCost?:boolean;photoNote?:string;
 detail?:ReactNode;owner?:ReactNode;
}){
 const {expandedId,setExpanded}=useContext(ExpandCtx);
 const {t}=useT();
 const expanded=expandedId===id;
 const toggleLabel=t(expanded?"Hide details for {title}":"Show details for {title}",{title});
 // Guest view first, owner actions second — that ordering is the point.
 const panel=(detail||owner)?<div className="meDetail">{detail}{owner}</div>:null;
 return <EventCard e={e} statusBadge={statusBadge} cancelled={cancelled} extra={extra} actions={actions} hideCost={hideCost} photoNote={photoNote}
  expanded={expanded} onToggle={()=>setExpanded(expanded?null:id)} toggleLabel={toggleLabel} expandedDetail={panel}/>;
}
