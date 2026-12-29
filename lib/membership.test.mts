import test from "node:test"; import assert from "node:assert/strict";
import { membershipState, usageSummary } from "./membership.ts";
const now=new Date("2026-12-29T12:00:00Z");
test("plus monthly withdrawal separate state",()=>{const s=membershipState({billingPlan:"plus",billingStatus:"active",currentPeriodStart:"2026-12-29T00:00:00Z",currentPeriodEnd:"2027-01-29T00:00:00Z",lastPaidAt:"2026-12-29T00:00:00Z"},now);assert.equal(s.effectivePlan,"plus");assert.equal(s.billingInterval,"month");assert.equal(s.withdrawalEligible,true);assert.equal(s.aiCap,300)});
test("student free verified lifecycle",()=>{const s=membershipState({studentVerified:true,studentExpiresAt:"2027-06-29T00:00:00Z"},now);assert.equal(s.effectivePlan,"student");assert.equal(s.studentPaid,false);assert.equal(s.withdrawalEligible,false)});
test("usage clamps and unknown stays unknown",()=>{assert.deepEqual(usageSummary(11,15),{used:11,left:4,percent:73});assert.equal(usageSummary(null,15),null);assert.equal(usageSummary(99,15)?.left,0)});
