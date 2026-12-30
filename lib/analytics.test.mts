import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
// analytics.ts touches localStorage/window/fetch lazily; stub before use.
const store = new Map<string, string>();
const sessionStore = new Map<string, string>();
const storage = (m: Map<string, string>) => ({
  getItem: (k: string) => m.get(k) ?? null,
  setItem: (k: string, v: string) => { m.set(k, v); },
  removeItem: (k: string) => { m.delete(k); },
});
(globalThis as Record<string, unknown>).localStorage = storage(store);
(globalThis as Record<string, unknown>).sessionStorage = storage(sessionStore);
(globalThis as Record<string, unknown>).window = { dispatchEvent: () => true };
const fetches: Array<{ url: string; body: Record<string, unknown> }> = [];
(globalThis as Record<string, unknown>).fetch = async (url: string, init: { body: string }) => {
  fetches.push({ url, body: JSON.parse(init.body) });
  return { ok: true };
};
const {
  track, sanitizeProps, setAnalyticsConsent, withdrawAnalyticsConsent,
  clearAnalyticsOnDeletion, analyticsConsent, consentRecord, maybeTrackD7, d7Bucket, signupAnchorMs,
  CONSENT_KEY, CONSENT_POLICY_VERSION, CONSENT_VERSION, ensureConsentCookie,
} = await import("./analytics.ts");
const flush = () => new Promise((r) => setTimeout(r, 0));
const events = () => fetches.filter((f) => f.url === "/api/analytics/event");

test("allowlist drops PII-shaped keys and free-text values", () => {
  assert.deepEqual(
    sanitizeProps("first_task_created", { placed: "full", title: "Essay", email: "a@b.c" } as Record<string, string>),
    { placed: "full" },
  );
  // Enum validation: arbitrary strings through allowlisted keys are dropped.
  assert.deepEqual(sanitizeProps("signup_completed", { method: "a@b.c" }), {});
  assert.deepEqual(sanitizeProps("ai_proposal_accepted", { surface: "Essay title" }), {});
  assert.deepEqual(sanitizeProps("session_time", { active_minutes: 1e9 }), {});
  assert.deepEqual(sanitizeProps("session_time", { active_minutes: 12 }), { active_minutes: 12 });
  assert.deepEqual(sanitizeProps("capacity_set", { skipped: "yes" } as Record<string, string>), {});
  assert.deepEqual(sanitizeProps("d7_return", { days_since_signup: "8-14" }), { days_since_signup: "8-14" });
});

test("unset/denied = zero sends and no analytics storage; granted sends first-party only", async () => {
  store.clear(); sessionStore.clear(); fetches.length = 0;
  track("signup_started");
  await flush();
  assert.equal(events().length, 0);
  assert.equal(store.size, 0); // nothing stored before a choice
  setAnalyticsConsent("granted");
  track("signup_completed", { method: "email" });
  await flush();
  assert.equal(events().length, 1);
  assert.equal(events()[0].body.event, "signup_completed");
  assert.deepEqual(events()[0].body.props, { method: "email" });
  // Consent cookie mint was requested before the event.
  assert.equal(fetches[0].url, "/api/analytics/consent");
  assert.equal(fetches[0].body.value, "granted");
});

test("consent record carries timestamp + policy version; legacy values re-ask", () => {
  setAnalyticsConsent("granted");
  const record = consentRecord();
  assert.equal(record?.value, "granted");
  assert.equal(record?.policy, CONSENT_POLICY_VERSION);
  assert.ok(record && !Number.isNaN(Date.parse(record.ts)));
  store.set(CONSENT_KEY, "granted"); // legacy unversioned
  assert.equal(analyticsConsent(), null);
  store.set(CONSENT_KEY, JSON.stringify({ v: "1", value: "denied" })); // v1, no timestamp
  assert.equal(analyticsConsent(), null);
});

test("reject/withdraw clears analytics keys, keeps consent record, stops sends", async () => {
  setAnalyticsConsent("granted");
  store.set("aevia-first-seen-at", "1");
  store.set("aevia-first-block-seen", "1");
  store.set("aevia-d7-sent", "1");
  store.set("plausible_ignore", "true");
  sessionStore.set("aevia-session-id", "x");
  fetches.length = 0;
  withdrawAnalyticsConsent();
  assert.equal(analyticsConsent(), "denied");
  for (const key of ["aevia-first-seen-at", "aevia-first-block-seen", "aevia-d7-sent", "plausible_ignore"]) {
    assert.equal(store.has(key), false, key);
  }
  assert.equal(sessionStore.has("aevia-session-id"), false);
  assert.ok(store.has(CONSENT_KEY)); // denial itself is remembered
  track("signup_started");
  await flush();
  assert.equal(events().length, 0);
  assert.ok(fetches.some((f) => f.url === "/api/analytics/consent" && f.body.value === "denied"));
});

test("re-grant after withdraw sends again (single path, no duplicate queue)", async () => {
  setAnalyticsConsent("granted");
  fetches.length = 0;
  track("signup_started");
  await flush();
  assert.equal(events().length, 1);
});

test("clearAnalyticsOnDeletion removes the consent record too", () => {
  setAnalyticsConsent("granted");
  clearAnalyticsOnDeletion();
  assert.equal(store.has(CONSENT_KEY), false);
  assert.equal(analyticsConsent(), null);
});

test("maybeTrackD7 never writes its flag before consent", async () => {
  store.clear(); fetches.length = 0;
  maybeTrackD7(1, 30 * 86400000);
  await flush();
  assert.equal(store.has("aevia-d7-sent"), false);
  assert.equal(events().length, 0);
  setAnalyticsConsent("granted");
  maybeTrackD7(1, 30 * 86400000);
  await flush();
  assert.equal(store.get("aevia-d7-sent"), "1");
  assert.equal(events().filter((f) => f.body.event === "d7_return").length, 1);
});

test("d7 anchor is the account signup time, never a first-seen timestamp", () => {
  const now = Date.parse("2026-12-30T12:00:00.000Z");
  assert.equal(signupAnchorMs("2026-12-20T12:00:00.000Z", now), Date.parse("2026-12-20T12:00:00.000Z"));
  // Unparseable / absent / future-dated anchors yield no event rather
  // than a bogus bucket.
  assert.equal(signupAnchorMs(null, now), null);
  assert.equal(signupAnchorMs(undefined, now), null);
  assert.equal(signupAnchorMs("not-a-date", now), null);
  assert.equal(signupAnchorMs("2027-01-05T00:00:00.000Z", now), null);
  // Wiring guards: Today anchors D7 to the profile signup time and no
  // longer writes/reads the per-browser first-seen key; the profile
  // provider derives signupAt from auth user.created_at.
  const today = readFileSync(new URL("../app/today/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(today, /aevia-first-seen-at/);
  assert.match(today, /maybeTrackD7\(signupAt\)/);
  const profile = readFileSync(new URL("../components/shell/ProfileProvider.tsx", import.meta.url), "utf8");
  assert.match(profile, /signupAnchorMs\(user\.created_at\)/);
  assert.match(profile, /signupAt/);
});

test("d7 buckets", () => {
  assert.equal(d7Bucket(0, 6 * 86400000), null);
  assert.equal(d7Bucket(0, 7 * 86400000), "7");
  assert.equal(d7Bucket(0, 10 * 86400000), "8-14");
  assert.equal(d7Bucket(0, 30 * 86400000), "15+");
});

test("consent expires: policy mismatch, >12 months, future-dated all re-ask", () => {
  const rec = (over: Record<string, unknown>) => JSON.stringify({
    v: CONSENT_VERSION, value: "granted",
    ts: new Date().toISOString(), policy: CONSENT_POLICY_VERSION, ...over,
  });
  store.set(CONSENT_KEY, rec({ policy: "1999-01-01" }));
  assert.equal(analyticsConsent(), null);
  store.set(CONSENT_KEY, rec({ ts: "2020-01-01T00:00:00.000Z" }));
  assert.equal(analyticsConsent(), null);
  const thirteenMonthsAgo = new Date(Date.now() - 395 * 86400000).toISOString();
  store.set(CONSENT_KEY, rec({ ts: thirteenMonthsAgo }));
  assert.equal(analyticsConsent(), null);
  const elevenMonthsAgo = new Date(Date.now() - 334 * 86400000).toISOString();
  store.set(CONSENT_KEY, rec({ ts: elevenMonthsAgo }));
  assert.equal(analyticsConsent(), "granted");
  store.set(CONSENT_KEY, rec({ ts: new Date(Date.now() + 86400000).toISOString() }));
  assert.equal(analyticsConsent(), null);
  // Denied records expire too, so the choice is re-asked yearly.
  store.set(CONSENT_KEY, rec({ value: "denied", ts: thirteenMonthsAgo }));
  assert.equal(analyticsConsent(), null);
});

test("ensureConsentCookie never re-mints on load", async () => {
  setAnalyticsConsent("granted");
  await flush(); // serialized consent mint settles before the reset
  fetches.length = 0;
  ensureConsentCookie();
  await flush();
  assert.equal(fetches.length, 0);
});

const { minutesBucket, newlyCompletedIds, checkoutAnalyticsProps } =
  await import("./analytics.ts");

test("minutesBucket boundaries match the allowlisted bucket shape", () => {
  assert.equal(minutesBucket(0), "0-9");
  assert.equal(minutesBucket(9), "0-9");
  assert.equal(minutesBucket(10), "10-24");
  assert.equal(minutesBucket(25), "25-49");
  assert.equal(minutesBucket(50), "50-89");
  assert.equal(minutesBucket(240), "90+");
  assert.deepEqual(
    sanitizeProps("focus_session_completed", { minutes_bucket: minutesBucket(25) }),
    { minutes_bucket: "25-49" },
  );
});

test("newlyCompletedIds emits transitions, drops bulk sync flips", () => {
  assert.deepEqual(newlyCompletedIds(new Set(["a"]), ["a", "b"]), ["b"]);
  assert.deepEqual(newlyCompletedIds(new Set(["a", "b"]), ["a"]), []);
  assert.deepEqual(
    newlyCompletedIds(new Set(), ["1", "2", "3", "4"]),
    [],
    "hydration/cloud-sync bulk flip must not fabricate completions",
  );
});

const { completionEmission } = await import("./analytics.ts");

test("completionEmission: only observed transitions emit (wave-3)", () => {
  const run = (
    prevAll: string[], nextAll: string[], prevDone: string[], nextDone: string[],
  ) => completionEmission({
    previousAllIds: new Set(prevAll), nextAllIds: new Set(nextAll),
    previousCompletedIds: new Set(prevDone), nextCompletedIds: new Set(nextDone),
  });
  // Genuine completion: id existed uncompleted, now completed.
  assert.deepEqual(run(["a", "b"], ["a", "b"], [], ["a"]), { emit: ["a"], rebaseline: false });
  // Cloud merge ADDS an already-completed task into a non-empty
  // workspace (the case the removal-based guard missed): fabricated.
  assert.deepEqual(run(["a"], ["a", "c"], [], ["c"]), { emit: [], rebaseline: true });
  // Cloud load from empty / account switch: everything is new.
  assert.deepEqual(run([], ["a", "b"], [], ["a", "b"]), { emit: [], rebaseline: true });
  assert.deepEqual(run(["x"], ["a"], ["x"], ["a"]), { emit: [], rebaseline: true });
  // Mixed write: observed transition emits, unobserved arrival does not.
  assert.deepEqual(run(["a"], ["a", "c"], [], ["a", "c"]), { emit: ["a"], rebaseline: true });
  // Bulk observed flips (>3 in one write) are dropped, not emitted.
  assert.deepEqual(
    run(["a", "b", "c", "d"], ["a", "b", "c", "d"], [], ["a", "b", "c", "d"]),
    { emit: [], rebaseline: true },
  );
  // No change: nothing.
  assert.deepEqual(run(["a"], ["a"], ["a"], ["a"]), { emit: [], rebaseline: false });
});

test("first_task_created sends once only; checkout/plan events dedupe per session", async () => {
  store.clear(); sessionStore.clear(); fetches.length = 0;
  setAnalyticsConsent("granted");
  await flush(); await flush();
  track("first_task_created", { placed: "full", has_deadline: true });
  track("first_task_created", { placed: "none", has_deadline: false });
  track("checkout_completed", { plan: "plus", interval: "monthly" });
  track("checkout_completed", { plan: "plus", interval: "monthly" });
  track("plan_upgraded", { plan: "plus" });
  track("plan_upgraded", { plan: "plus" });
  await flush(); await flush();
  const sent = (name: string) => events().filter((f) => f.body.event === name);
  assert.equal(sent("first_task_created").length, 1);
  assert.equal(sent("checkout_completed").length, 1);
  assert.equal(sent("plan_upgraded").length, 1);
  // A different interval is a different purchase signature: sends.
  track("checkout_completed", { plan: "plus", interval: "yearly" });
  await flush(); await flush();
  assert.equal(sent("checkout_completed").length, 2);
  // Withdrawal clears the once-flag (ANALYTICS_LOCAL_KEYS), so a fresh
  // grant for a new account/profile can send the milestone again.
  withdrawAnalyticsConsent();
  setAnalyticsConsent("granted");
  track("first_task_created", { placed: "full", has_deadline: true });
  await flush(); await flush();
  assert.equal(sent("first_task_created").length, 2);
});

test("consent cookie sync is serialized: a slow mint cannot overwrite a later choice", async () => {
  const realFetch = (globalThis as Record<string, unknown>).fetch;
  const applied: string[] = [];
  let releaseFirst: () => void = () => {};
  let calls = 0;
  (globalThis as Record<string, unknown>).fetch = (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { value?: string };
    if (String(url).includes("/api/analytics/consent")) {
      calls += 1;
      if (calls === 1) {
        return new Promise((resolve) => {
          releaseFirst = () => { applied.push(body.value!); resolve({ ok: true }); };
        });
      }
      applied.push(body.value!);
      return Promise.resolve({ ok: true });
    }
    return Promise.resolve({ ok: true });
  };
  try {
    setAnalyticsConsent("granted");
    setAnalyticsConsent("denied");
    await flush();
    // The denied mint has NOT started: it waits behind the granted one,
    // so the server can never end up with granted-after-denied.
    assert.equal(calls, 1);
    releaseFirst();
    await flush(); await flush();
    assert.deepEqual(applied, ["granted", "denied"]);
  } finally {
    (globalThis as Record<string, unknown>).fetch = realFetch;
  }
});

test("checkoutAnalyticsProps maps only real checkout choices", () => {
  assert.deepEqual(checkoutAnalyticsProps("plus_monthly"), { plan: "plus", interval: "monthly" });
  assert.deepEqual(checkoutAnalyticsProps("plus_yearly"), { plan: "plus", interval: "yearly" });
  assert.deepEqual(checkoutAnalyticsProps("student"), { plan: "student", interval: "semester" });
  assert.equal(checkoutAnalyticsProps("portal"), null);
  assert.deepEqual(
    sanitizeProps("checkout_started", checkoutAnalyticsProps("plus_yearly")!),
    { plan: "plus", interval: "yearly" },
  );
});
