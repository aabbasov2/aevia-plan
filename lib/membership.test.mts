import test from "node:test"; import assert from "node:assert/strict";
import { membershipState, usageSummary } from "./membership.ts";
const now=new Date("2026-12-29T12:00:00Z");
test("plus monthly withdrawal separate state",()=>{const s=membershipState({billingPlan:"plus",billingStatus:"active",currentPeriodStart:"2026-12-29T00:00:00Z",currentPeriodEnd:"2027-01-29T00:00:00Z",lastPaidAt:"2026-12-29T00:00:00Z"},now);assert.equal(s.effectivePlan,"plus");assert.equal(s.billingInterval,"month");assert.equal(s.withdrawalEligible,true);assert.equal(s.aiCap,300)});
test("student free verified lifecycle",()=>{const s=membershipState({studentVerified:true,studentExpiresAt:"2027-12-29T00:00:00Z",studentFreeUntil:"2027-01-29T00:00:00Z"},now);assert.equal(s.effectivePlan,"student");assert.equal(s.studentPaid,false);assert.equal(s.withdrawalEligible,false)});
test("usage clamps and unknown stays unknown",()=>{assert.deepEqual(usageSummary(11,15),{used:11,left:4,percent:73});assert.equal(usageSummary(null,15),null);assert.equal(usageSummary(99,15)?.left,0)});
test("student can pay after free month, not during it",()=>{const during=membershipState({studentVerified:true,studentExpiresAt:"2027-12-29T00:00:00Z",studentFreeUntil:"2027-06-29T00:00:00Z"},now);assert.equal(during.studentFreeActive,true);assert.equal(during.studentCanPay,false);const after=membershipState({studentVerified:true,studentExpiresAt:"2027-12-29T00:00:00Z",studentFreeUntil:"2026-12-01T00:00:00Z"},now);assert.equal(after.effectivePlan,"free");assert.equal(after.studentCanPay,true)});

test("null student dates fail closed; past_due can withdraw",()=>{assert.equal(membershipState({studentVerified:true},now).effectivePlan,"free");const s=membershipState({billingPlan:"plus",billingStatus:"past_due",currentPeriodStart:"2026-12-29T00:00:00Z",currentPeriodEnd:"2027-01-29T00:00:00Z",lastPaidAt:"2026-12-29T00:00:00Z"},now);assert.equal(s.withdrawalEligible,true)});

import { readFileSync } from "node:fs";
test("withdraw errors surface next to the withdraw control, not only at page top (live 2026-12-30)",()=>{
  const page=readFileSync(new URL("../components/membership/MembershipPage.tsx",import.meta.url),"utf8");
  // Dedicated withdraw message state, set from the withdraw call outcome…
  assert.match(page,/withdrawMsg/);
  assert.match(page,/key==="withdraw"\)setWithdrawMsg/);
  // …and rendered inside the withdraw row area (after the Withdraw title).
  const rowAt=page.indexOf("Withdraw from contract");
  const alertAt=page.indexOf("withdrawMsg&&",rowAt);
  assert.ok(rowAt>0&&alertAt>rowAt,"withdraw alert must render within the withdraw row, below its title");
});

test("unticked 'Start immediately' acknowledgement explains itself at the gated buttons (live 2026-12-30)",()=>{
  const page=readFileSync(new URL("../components/membership/MembershipPage.tsx",import.meta.url),"utf8");
  // The hint copy exists and is wired to scroll to + focus the acknowledgement checkbox.
  assert.match(page,/Tick “Start immediately” to continue/);
  assert.match(page,/id="start-immediately-ack"/);
  assert.match(page,/getElementById\("start-immediately-ack"\)/);
  // The hint renders next to BOTH ack-gated checkout buttons (Plus upgrade, Student pay)…
  const hints=page.match(/<AckHint show=\{enabled&&!ack\}\/>/g)??[];
  assert.ok(hints.length>=2,"AckHint must render beside both the Plus and Student checkout buttons");
  const plusAt=page.indexOf("Upgrade to Plus");
  const studentAt=page.indexOf("Pay €24 semester");
  const hintAfterPlus=page.indexOf("<AckHint",plusAt);
  const hintAfterStudent=page.indexOf("<AckHint",studentAt);
  assert.ok(plusAt>0&&hintAfterPlus>plusAt,"hint must follow the Upgrade button");
  assert.ok(studentAt>0&&hintAfterStudent>studentAt,"hint must follow the Student pay button");
  // …and only while the box is unticked: the hint's own show gate and the legal text stay intact.
  assert.match(page,/function AckHint\(\{show\}/);
  assert.match(page,/Start immediately\. I understand I may withdraw within 14 days/);
});
