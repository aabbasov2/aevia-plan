import assert from "node:assert/strict";
import test from "node:test";
import { INTENT_KEY, clearIntent, makeIntent, parseIntent, readIntent, saveIntent } from "./intent.ts";
function fake() { const m = new Map<string,string>(); return { getItem:(k:string)=>m.get(k)??null, setItem:(k:string,v:string)=>{m.set(k,v)}, removeItem:(k:string)=>{m.delete(k)}, m }; }
test("save/read round-trip with duration+deadline", () => {
  const s = fake(); const i = makeIntent(" Essay ", "trial", { durationMinutes: 180, deadline: "2027-01-10" }, 1000)!;
  saveIntent(i, s); assert.deepEqual(readIntent(2000, s), i);
});
test("expired and malformed clear and return null", () => {
  const s = fake(); saveIntent(makeIntent("x","signup",{},0)!, s);
  assert.equal(readIntent(25*3600*1000, s), null); assert.equal(s.m.has(INTENT_KEY), false);
  s.setItem(INTENT_KEY, "{nope"); assert.equal(readIntent(0, s), null); assert.equal(s.m.has(INTENT_KEY), false);
});
test("legacy bare string back-compat; empty rejected", () => {
  assert.equal(parseIntent("Finish essay", 5000)?.title, "Finish essay");
  assert.equal(parseIntent("  ", 0), null); assert.equal(makeIntent(" "), null);
});
test("clearIntent removes", () => { const s=fake(); saveIntent(makeIntent("x")!,s); clearIntent(s); assert.equal(readIntent(Date.now(),s),null); });
