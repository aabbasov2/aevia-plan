"use client";
import {useEffect,useState} from "react";
import {analyticsConsent,setAnalyticsConsent,track} from "@/lib/analytics";
export function AnalyticsConsent(){
 const [show,setShow]=useState(false);
 useEffect(()=>{const check=()=>{const c=analyticsConsent();setShow(!c);if(c==="granted")load();else{document.querySelector("script[data-aevia-analytics]")?.remove();try{localStorage.setItem("plausible_ignore","true")}catch{}}};check();window.addEventListener("aevia-consent",check);return()=>window.removeEventListener("aevia-consent",check)},[]);
 // Active session time: counts only visible+focused minutes, reported
 // once per hide/pagehide as whole minutes. Consent-gated via track().
 useEffect(()=>{
  let activeMs=0,last=Date.now(),reported=0;
  const tick=()=>{const now=Date.now();if(document.visibilityState==="visible"&&document.hasFocus())activeMs+=now-last;last=now};
  const report=()=>{tick();const mins=Math.floor(activeMs/60000);if(mins>reported){track("session_time",{active_minutes:mins-reported});reported=mins}};
  const iv=setInterval(tick,15000);
  const onVis=()=>{if(document.visibilityState==="hidden")report();else last=Date.now()};
  document.addEventListener("visibilitychange",onVis);
  window.addEventListener("pagehide",report);
  return()=>{clearInterval(iv);document.removeEventListener("visibilitychange",onVis);window.removeEventListener("pagehide",report)};
 },[]);
 function load(){const domain=process.env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN;if(!domain||document.querySelector("script[data-aevia-analytics]"))return;const s=document.createElement("script");s.defer=true;s.dataset.domain=domain;s.dataset.aeviaAnalytics="1";s.src=process.env.NEXT_PUBLIC_PLAUSIBLE_SRC||"https://plausible.io/js/script.js";document.head.appendChild(s)}
 if(!show)return null;
 return <div role="dialog" aria-label="Analytics consent" className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-xl sm:left-auto"><p className="text-sm text-fg">Help improve Aevia?</p><p className="mt-1 text-[12px] leading-5 text-fg-muted">Optional, privacy-friendly analytics (no ads, no sale of data). Nothing loads unless you accept. See <a className="text-gold underline" href="/privacy">Privacy Policy</a>.</p><div className="mt-3 flex gap-2"><button className="btn h-10 flex-1 px-4" onClick={()=>setAnalyticsConsent("granted")}>Accept analytics</button><button className="btn h-10 flex-1 px-4" onClick={()=>setAnalyticsConsent("denied")}>Reject</button></div></div>
}
