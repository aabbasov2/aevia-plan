"use client";
import { useEffect, useState } from "react";
import { AeviaArc } from "@/components/brand/AeviaArc";
import { FieldError } from "@/components/auth/AuthShell";
import { Odometer } from "@/components/ui/transitions";
import { LAUNCH30_SHORT_LINE, LAUNCH30 } from "@/lib/promotion-terms";
import { analyticsConsent, checkoutAnalyticsProps, track } from "@/lib/analytics";

type Status={billingEnabled?:boolean;testModeEnabled:boolean;studentFreeUntil?:string|null;studentFreeActive?:boolean;studentCanPay?:boolean;studentEmail?:string|null;plusMonthlyEnabled?:boolean;plan:string;effectivePlan:string;planName:string;status:string;currentPeriodEnd:string|null;hasBillingAccount:boolean;studentVerified:boolean;studentExpiresAt:string|null;studentPaid:boolean;billingInterval:string|null;memberSince:string|null;aiUsed:number|null;aiCap:number;aiLeft:number|null;dailyUsed:number|null;dailySubCap:number;resetAt:string;withdrawalEligible:boolean;withdrawalDeadline:string|null;withdrawalDaysLeft:number};
const fmt=(iso:string|null)=>iso?new Date(iso).toLocaleDateString("en-GB",{day:"numeric",month:"long",year:"numeric"}):null;
const eur=new Intl.NumberFormat("en-GB",{style:"currency",currency:"EUR"});

export function MembershipPage(){
 const [s,setS]=useState<Status|null>(null); const [interval,setInterval]=useState<"month"|"year">("year");
 const [ack,setAck]=useState(false); const [busy,setBusy]=useState<string|null>(null);
 const [status,setStatus]=useState<string|null>(null); const [formError,setFormError]=useState<string|null>(null); const [fieldError,setFieldError]=useState<{field:"email"|"code";message:string}|null>(null);
 const [uniEmail,setUniEmail]=useState(""); const [uniCode,setUniCode]=useState(""); const [codeSent,setCodeSent]=useState(false); const [confirmWithdraw,setConfirmWithdraw]=useState(false); const [withdrawMsg,setWithdrawMsg]=useState<string|null>(null); const [withdrawOk,setWithdrawOk]=useState(false);
 const refresh=()=>fetch("/api/billing/status").then(r=>r.json()).then(setS).catch(()=>setFormError("Membership status is unavailable right now."));
 useEffect(()=>{if(!s||s.effectivePlan==="free")return;const q=new URLSearchParams(window.location.search);if(q.get("billing")!=="success")return;if(analyticsConsent()!=="granted")return;if(!s.billingInterval)return;const guard=`aevia-checkout-done-${s.effectivePlan}-${s.currentPeriodEnd??""}`;try{if(localStorage.getItem(guard))return;localStorage.setItem(guard,"1")}catch{return}const interval=s.billingInterval==="month"?"monthly":s.billingInterval==="semester"?"semester":"yearly";track("checkout_completed",{plan:s.effectivePlan,interval});track("plan_upgraded",{plan:s.effectivePlan});window.history.replaceState({},"",window.location.pathname)},[s]);
 useEffect(()=>{refresh();const plan=new URLSearchParams(window.location.search).get("plan");if(plan==="student"){document.getElementById("uni-email")?.focus()}if(plan==="plus"){setStatus("Plus is paid from day one — no trial. Choose monthly or yearly, tick immediate start, then Upgrade to Plus. LAUNCH30 can be entered in Stripe Checkout.")}},[]);
 async function verify(action:"start"|"confirm"){setBusy("verify");setStatus(null);setFormError(null);setFieldError(null);try{const r=await fetch("/api/student/verification",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(action==="start"?{action,email:uniEmail}:{action,code:uniCode})});const d=await r.json() as {sent?:boolean;verified?:boolean;freeUntil?:string|null;freeMonthUsed?:boolean;manualReview?:boolean;error?:string};if(d.sent){setCodeSent(true);setStatus(`Code sent to ${uniEmail.trim().toLowerCase()}. Enter it below within 15 minutes.`)}else if(d.verified){setCodeSent(false);setUniCode("");setStatus(d.freeUntil&&Date.parse(d.freeUntil)>Date.now()?`Student status verified — your free student period runs until ${fmt(d.freeUntil)}. Then €24 a semester, never auto-charged.`:"Student status verified. Your free month has already been used — pay €24 for a semester when you choose, never auto-charged.");refresh()}else if(d.error||d.manualReview){const message=d.manualReview?(d.error??"We could not auto-verify that domain. Email hello@aeviaplan.com with proof of enrolment for manual review."):(d.error as string);setFieldError({field:action==="start"?"email":"code",message});document.getElementById(action==="start"?"uni-email":"uni-code")?.focus()}else setFormError("Student verification is unavailable right now.")}catch{setFormError("Student verification is unavailable right now.")}finally{setBusy(null)}}
 async function go(path:string,body:Record<string,string|boolean>={},key=path){setBusy(key);setStatus(null);setFormError(null);if(key==="withdraw")setWithdrawMsg(null);if(key==="withdraw")setWithdrawOk(false);try{const r=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const d=await r.json() as {url?:string;error?:string;code?:string;withdrawn?:boolean;refundCents?:number};if(d.url){const props=path==="/api/billing/checkout"?checkoutAnalyticsProps(String(body.plan??"")):null;if(props)track("checkout_started",props);window.location.assign(d.url);}else if(d.withdrawn&&d.refundCents&&d.refundCents>0){const m=`Withdrawn. Refund of ${eur.format(d.refundCents/100)} is on its way to your original payment method.`;if(key==="withdraw")setWithdrawMsg(m);setWithdrawOk(true);fetch("/api/billing/status").then(r=>r.json()).then(setS)}else if(d.withdrawn){if(key==="withdraw")setWithdrawMsg("Withdrawn. If you paid and no refund amount is shown, contact hello@aeviaplan.com — do not pay again.");setWithdrawOk(true);fetch("/api/billing/status").then(r=>r.json()).then(setS)}else{const m=d.code==="withdrawal_unresolved"?(d.error??"Withdrawal could not be completed automatically. Nothing was cancelled; contact hello@aeviaplan.com and we will refund manually."):(d.error??"Billing is unavailable right now.");if(key==="withdraw")setWithdrawMsg(m);else setFormError(m)}}catch{if(key==="withdraw")setWithdrawMsg("Billing is unavailable right now.");else setFormError("Billing is unavailable right now.")}finally{setBusy(null)}}
 const enabled=Boolean(s?.billingEnabled??s?.testModeEnabled); const paid=s&&s.effectivePlan!=="free";
 const next=s?.effectivePlan==="student"&&!s.studentPaid?`Free student period until ${fmt(s.studentFreeUntil??s.studentExpiresAt)??"verification expiry"}. Then €24 a semester if you choose — no card is charged automatically.`
  :s?.status==="past_due"?"Payment failed. Update your card in billing to keep Plus."
  :s?.status==="canceled"?`Access ended${s.currentPeriodEnd?` ${fmt(s.currentPeriodEnd)}`:""}. Your data stays in Aevia.`
  :paid?`${s?.billingInterval==="semester"?"Semester ends":s?.billingInterval==="month"?"Renews monthly":"Renews yearly"}${s?.currentPeriodEnd?` on ${fmt(s.currentPeriodEnd)}`:""}.`
  :"Free plan. Core planning works; AI allowance is limited.";
 const percent=s&&s.aiUsed!==null?Math.min(100,Math.round(s.aiUsed/s.aiCap*100)):0;
 return <main className="mx-auto max-w-[1120px] px-5 py-8 sm:px-10 sm:py-11">
  <h1 className="text-[30px] font-semibold text-fg">Membership</h1>
  <p className="mt-2 text-[14px] text-fg-muted">Your plan, AI allowance and billing in one place.</p>
  {status&&<p aria-live="polite" className="mt-5 rounded-xl border border-[var(--border)] p-4 text-[13px] text-fg">{status}</p>}
  {formError&&<p role="alert" className="mt-5 rounded-xl border border-[var(--border)] p-4 text-[13px] text-fg">{formError}</p>}
  <div className="mt-10 grid gap-10 lg:grid-cols-[340px_1fr] lg:gap-14">
   <section aria-label="Current membership">
    <div className="rounded-[20px] border border-[var(--border)] bg-[linear-gradient(160deg,var(--surface-2),var(--surface)_62%)] p-7 shadow-[inset_0_1px_0_rgba(239,217,168,.12)]">
     <AeviaArc size={44}/><div className="mt-5 text-[24px] font-semibold text-fg">{s?s.planName:"Loading…"}</div>
     <p className="mt-2 text-[13px] leading-6 text-fg-muted">{s?next:"Checking your membership."}{s?.memberSince&&<><br/>Member since {fmt(s.memberSince)}</>}</p>
    </div>
    {s&&s.aiLeft!==null?<><div className="mt-9 text-[58px] font-semibold leading-none text-fg"><Odometer value={String(s.aiLeft)}/><span className="ml-2 text-[19px] font-medium text-fg-muted">of {s.aiCap} left</span></div>
    <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]"><div className="h-full rounded-full bg-[linear-gradient(90deg,#7a5a22,#d8b26a)] transition-[width]" style={{width:`${percent}%`}}/></div>
    <p className="mt-3 text-[13px] leading-6 text-fg-muted">AI actions this month. Resets {fmt(s.resetAt)}. Daily fair-use limit {s.dailySubCap}{s.dailyUsed!==null?`, ${s.dailyUsed} used today`:""}.</p></>
    :<p className="mt-8 text-[13px] text-fg-muted">AI usage is unavailable right now; your allowance is still enforced.</p>}
   </section>
   <section aria-label="Plan options">
    {!enabled&&s&&<p className="border-b border-[var(--border)] pb-5 text-[13px] text-fg-muted">Paid checkout is not enabled yet. Nothing can be charged.</p>}
    {s?.effectivePlan!=="plus"&&<>
     <div className="inline-flex rounded-full border border-[var(--border)] p-1" role="group" aria-label="Plus billing interval">
      {(["month","year"] as const).map(v=><button key={v} type="button" aria-pressed={interval===v} onClick={()=>setInterval(v)} className={`rounded-full px-4 py-2 text-[13px] ${interval===v?"bg-[var(--gold)] font-semibold text-[#171410]":"text-fg-muted"}`}>{v==="month"?"Monthly":"Yearly — save €24"}</button>)}
     </div>
     <Row title="Aevia Plus" text="300 fair-use AI planning actions a month. Promo code field is in Stripe Checkout; LAUNCH30 takes 30% off the first Plus payment." price={interval==="month"?"€9 / month":"€84 / year"} sub={interval==="month"?(s&&!s.plusMonthlyEnabled?"Monthly billing is not available right now — yearly is.":"€9 charged today, renews monthly"):"€84 charged today, renews yearly"}>
      <button className="btn btn-gold h-11 px-5" disabled={!enabled||!ack||busy!==null||(interval==="month"&&!s?.plusMonthlyEnabled)} onClick={()=>go("/api/billing/checkout",{plan:interval==="month"?"plus_monthly":"plus_yearly",withdrawalAcknowledged:true},"plus")}>{busy==="plus"?"Opening…":"Upgrade to Plus"}</button><AckHint show={enabled&&!ack}/>
     </Row><p className="border-b border-[var(--border)] pb-5 text-[12px] leading-5 text-fg-muted">{LAUNCH30_SHORT_LINE} <a className="text-gold underline" href={LAUNCH30.termsPath}>Full LAUNCH30 terms</a>. Prices shown are the total amount you pay; no VAT is added. Plus renews automatically until cancelled in Manage billing.</p></>}
    <Row title="Student" text={s?.studentPaid?`Paid semester until ${fmt(s.currentPeriodEnd)}. It will not auto-renew; choose again next semester.`:s?.studentFreeActive?`Verified${s.studentEmail?` with ${s.studentEmail}`:""}. Free student period until ${fmt(s.studentFreeUntil??s.studentExpiresAt)}. Then €24 a semester, never auto-charged.`:s?.studentCanPay?"Verified. Your free month has ended — pay €24 for a semester, never auto-charged. Until then you are on Free.":"First month free after verification. Then €24 a semester, never auto-charged — you choose each semester, or drop to Free."} price={s?.studentPaid||s?.studentCanPay?"€24 / semester":"€0 first month"} sub="150 AI planning actions a month">
     {s?.studentCanPay?<><button className="btn h-11 px-5" disabled={!enabled||!ack||busy!==null} onClick={()=>go("/api/billing/checkout",{plan:"student",withdrawalAcknowledged:true},"student")}>{busy==="student"?"Opening…":"Pay €24 semester"}</button><AckHint show={enabled&&!ack}/></>
     :s?.studentFreeActive||s?.studentPaid?null
     :<div className="flex flex-col items-stretch gap-2 sm:items-end">
       {!codeSent?<>
         <label className="sr-only" htmlFor="uni-email">University email</label>
         <input id="uni-email" name="uni-email" type="email" autoComplete="email" spellCheck={false} placeholder="you@university.edu…" value={uniEmail} onChange={e=>{setUniEmail(e.target.value);if(fieldError?.field==="email")setFieldError(null)}} aria-invalid={fieldError?.field==="email"||undefined} aria-describedby={fieldError?.field==="email"?"uni-email-error":undefined} className="h-11 w-[260px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-[13px] text-fg"/>
         <FieldError id="uni-email-error" message={fieldError?.field==="email"?fieldError.message:undefined}/>
         <button className="btn h-11 px-5" disabled={busy!==null||!uniEmail.trim()} onClick={()=>verify("start")}>{busy==="verify"?"Sending…":"Email me a code"}</button>
       </>:<>
         <label className="sr-only" htmlFor="uni-code">Verification code</label>
         <input id="uni-code" name="uni-code" inputMode="numeric" autoComplete="one-time-code" spellCheck={false} placeholder="123456…" value={uniCode} onChange={e=>{setUniCode(e.target.value.replace(/\D/g,"").slice(0,6));if(fieldError?.field==="code")setFieldError(null)}} aria-invalid={fieldError?.field==="code"||undefined} aria-describedby={fieldError?.field==="code"?"uni-code-error":undefined} className="h-11 w-[260px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-[13px] tracking-[0.3em] text-fg"/>
         <FieldError id="uni-code-error" message={fieldError?.field==="code"?fieldError.message:undefined}/>
         <button className="btn btn-gold h-11 px-5" disabled={busy!==null||uniCode.length!==6} onClick={()=>verify("confirm")}>{busy==="verify"?"Checking…":"Verify student status"}</button>
         <button type="button" className="text-[12px] text-fg-muted underline" disabled={busy!==null} onClick={()=>verify("start")}>Resend code</button><button type="button" className="text-[12px] text-fg-muted underline" disabled={busy!==null} onClick={()=>{setCodeSent(false);setUniCode("");setStatus(null);setFormError(null);setFieldError(null)}}>Use a different email</button>
       </>}
     </div>}
    </Row>
    {s?.hasBillingAccount&&<Row title="Billing and cancellation" text="Card, invoices and cancelling renewal live in the Stripe customer portal. Cancelling stops future renewal; access continues to the period end." price="" sub="">
      <button className="btn h-11 px-5" disabled={!enabled||busy!==null} onClick={()=>go("/api/billing/portal",{},"portal")}>{busy==="portal"?"Opening…":"Manage billing"}</button></Row>}
    {(paid||s?.status==="past_due")&&(s?.effectivePlan==="plus"||s?.studentPaid||s?.status==="past_due")&&<Row title="Withdraw from contract" text={s?.withdrawalEligible?`Within 14 days of paying: ${s.withdrawalDaysLeft} day${s.withdrawalDaysLeft===1?"":"s"} left, until ${fmt(s.withdrawalDeadline)}. Withdrawal ends membership now. Withdraw within the first 24 hours of paying and the full amount paid is refunded; after that, the unused part is refunded to your original payment method and each started day counts as a day used.`:"The 14-day withdrawal window has passed. Cancelling renewal in billing is the route now; it does not refund the current period."} price="" sub="">
      {withdrawMsg&&(withdrawOk?<p aria-live="polite" className="mb-3 rounded-xl border border-[var(--border)] p-3 text-[13px] text-fg">{withdrawMsg}</p>:<p role="alert" className="mb-3 rounded-xl border border-[var(--border)] p-3 text-[13px] text-fg">{withdrawMsg}</p>)}
      {s?.withdrawalEligible&&(confirmWithdraw?<span className="flex gap-2"><button className="btn h-11 px-5" disabled={busy!==null} onClick={()=>go("/api/billing/withdraw",{},"withdraw")}>{busy==="withdraw"?"Withdrawing…":"Confirm withdrawal"}</button><button className="btn h-11 px-5" disabled={busy!==null} onClick={()=>setConfirmWithdraw(false)}>Keep membership</button></span>:<button className="btn h-11 px-5" disabled={!enabled||busy!==null} onClick={()=>setConfirmWithdraw(true)}>Withdraw</button>)}</Row>}
    {enabled&&s?.effectivePlan!=="plus"&&<label className="mt-6 flex max-w-[620px] items-start gap-3 text-[12px] leading-5 text-fg-muted"><input id="start-immediately-ack" className="mt-1" type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/><span>Start immediately. I understand I may withdraw within 14 days on this Membership page: the full amount paid if I withdraw within the first 24 hours, and after that a refund of the unused part, with proportionate payment for days used (each started day counts as a day used).</span></label>}
   </section>
  </div>
 </main>;
}
function AckHint({show}:{show:boolean}){
 if(!show)return null;
 return <button type="button" className="mt-2 block text-[12px] text-gold underline sm:ml-auto" onClick={()=>{const el=document.getElementById("start-immediately-ack");el?.scrollIntoView({behavior:"smooth",block:"center"});el?.focus({preventScroll:true});}}>Tick “Start immediately” to continue</button>;
}
function Row({title,text,price,sub,children}:{title:string;text:string;price:string;sub:string;children:React.ReactNode}){
 return <div className="flex flex-col gap-4 border-b border-[var(--border)] py-6 sm:flex-row sm:items-center sm:justify-between"><div className="max-w-[560px]"><h2 className="text-[16px] font-semibold text-fg">{title}</h2><p className="mt-1 text-[13px] leading-6 text-fg-muted">{text}</p></div><div className="shrink-0 sm:text-right">{price&&<div className="text-[21px] font-semibold text-fg">{price}</div>}{sub&&<div className="mb-3 mt-1 text-[12px] text-fg-muted">{sub}</div>}{children}</div></div>;
}
