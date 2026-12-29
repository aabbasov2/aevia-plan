import assert from "node:assert/strict";
import test from "node:test";
// analytics.ts touches localStorage/window lazily; stub before import use.
const store = new Map<string,string>();
(globalThis as Record<string, unknown>).localStorage = { getItem:(k:string)=>store.get(k)??null, setItem:(k:string,v:string)=>{store.set(k,v)}, removeItem:(k:string)=>{store.delete(k)} };
const sent: Array<[string, { props: Record<string, unknown> }]> = [];
(globalThis as Record<string, unknown>).window = { dispatchEvent: () => true, plausible: (e: string, o: { props: Record<string, unknown> }) => sent.push([e, o]) };
const { track, sanitizeProps, setAnalyticsConsent, withdrawAnalyticsConsent, d7Bucket } = await import("./analytics.ts");
test("allowlist drops PII-shaped keys", () => {
  assert.deepEqual(sanitizeProps("first_task_created", { placed:"full", title:"Essay", email:"a@b.c" } as Record<string, string>), { placed:"full" });
});
test("denied/unset = zero sends; granted sends; withdraw stops", () => {
  track("signup_started"); assert.equal(sent.length, 0);
  setAnalyticsConsent("granted"); track("signup_completed", { method:"email" });
  assert.equal(sent.length, 1); assert.deepEqual(sent[0][1].props, { method:"email" });
  withdrawAnalyticsConsent(); track("signup_started"); assert.equal(sent.length, 1);
});
test("d7 buckets", () => {
  assert.equal(d7Bucket(0, 6*86400000), null);
  assert.equal(d7Bucket(0, 7*86400000), "7");
  assert.equal(d7Bucket(0, 10*86400000), "8-14");
  assert.equal(d7Bucket(0, 30*86400000), "15+");
});
