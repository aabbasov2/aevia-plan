import assert from "node:assert/strict";
import test from "node:test";
import {
  WELCOME_FROM,
  WELCOME_REPLY_TO,
  buildWelcomeEmail,
  hasWelcomeBeenSent,
  sendWelcomeEmail,
  welcomeFirstName,
  welcomeIdempotencyKey,
  welcomeMetadataPatch,
} from "./welcome-email.ts";

test("content: from Aziz, reply-to hello@, personal sign-off in html and text", () => {
  const email = buildWelcomeEmail("Maria Silva");
  assert.equal(email.from, "Aziz from Aevia <aziz@aeviaplan.com>");
  assert.equal(email.from, WELCOME_FROM);
  assert.equal(email.replyTo, "hello@aeviaplan.com");
  assert.equal(email.replyTo, WELCOME_REPLY_TO);
  assert.equal(email.subject, "Welcome to Aevia — I'm Aziz");
  for (const body of [email.html, email.text]) {
    assert.match(body, /Hi Maria,/);
    assert.doesNotMatch(body, /Silva/);
    assert.match(body, /I'm Aziz\. I built Aevia because I work full-time/);
    assert.match(body, /reply to this email/);
    assert.match(body, /Founder, Aevia Plan · Tallinn/);
    assert.match(body, /never auto-charge/);
    assert.match(body, /aeviaplan\.com/);
  }
});

test("content: no name falls back to a neutral greeting, never email-derived", () => {
  for (const name of [undefined, null, "", "   "]) {
    const email = buildWelcomeEmail(name);
    assert.match(email.text, /^Hi,/);
    assert.match(email.html, /<p>Hi,<\/p>/);
  }
});

test("content: hostile name is stripped/escaped, cannot inject markup", () => {
  const email = buildWelcomeEmail('<script>alert(1)</script> & "Co"');
  assert.doesNotMatch(email.html, /<script>/);
  assert.doesNotMatch(email.html, /alert\(1\)<\/script>/);
  assert.equal(welcomeFirstName("  Anna\nMaria  "), "Anna");
  assert.equal(welcomeFirstName(""), null);
  assert.equal(welcomeFirstName(null), null);
  assert.equal(welcomeFirstName("x".repeat(80))?.length, 40);
});

test("deliverability: a real plain-text part always accompanies the HTML", () => {
  for (const name of ["Maria Silva", undefined, null]) {
    const email = buildWelcomeEmail(name);
    assert.equal(typeof email.text, "string");
    assert.ok(email.text.length > 200, "text part is a full version, not a stub");
    assert.ok(email.html.length > 0);
    // Same content in both parts: greeting, core paragraphs, sign-off.
    for (const fragment of [/I'm Aziz\. I built Aevia/, /Start with one real week/, /— Aziz/, /Founder, Aevia Plan · Tallinn/]) {
      assert.match(email.text, fragment);
      assert.match(email.html, fragment);
    }
  }
});

test("deliverability: text and HTML carry the same links", () => {
  const email = buildWelcomeEmail("Maria Silva");
  const textLinks = email.text.match(/https?:\/\/[^\s<>"']+/g) ?? [];
  assert.ok(textLinks.length > 0, "text part links somewhere");
  for (const link of textLinks) {
    assert.ok(
      email.html.includes(`href="${link}"`) || email.html.includes(link),
      `HTML part must carry the text part's link ${link}`,
    );
  }
  assert.ok(email.html.includes('href="https://aeviaplan.com/today"'));
  assert.ok(email.text.trimEnd().endsWith("https://aeviaplan.com/today"));
});

test("deliverability: no promotional vocabulary in either part", () => {
  const email = buildWelcomeEmail("Maria Silva");
  const promo = /\b(act now|limited[- ]time|buy now|hurry|% off|discount|sale ends|free trial|don'?t miss|exclusive offer|deal of)\b/i;
  assert.doesNotMatch(email.text, promo);
  assert.doesNotMatch(email.html, promo);
  assert.doesNotMatch(email.subject, promo);
});

test("idempotency key: stable per user, distinct across users", () => {
  assert.equal(welcomeIdempotencyKey("user-1"), welcomeIdempotencyKey("user-1"));
  assert.equal(welcomeIdempotencyKey(" user-1 "), welcomeIdempotencyKey("user-1"));
  assert.notEqual(welcomeIdempotencyKey("user-1"), welcomeIdempotencyKey("user-2"));
  assert.match(welcomeIdempotencyKey("user-1"), /^aevia-welcome-user-1$/);
});

test("once-only guard: welcome_sent_at presence decides", () => {
  assert.equal(hasWelcomeBeenSent({ welcome_sent_at: "2026-12-29T18:00:00.000Z" }), true);
  assert.equal(hasWelcomeBeenSent({}), false);
  assert.equal(hasWelcomeBeenSent({ welcome_sent_at: "" }), false);
  assert.equal(hasWelcomeBeenSent({ welcome_sent_at: "  " }), false);
  assert.equal(hasWelcomeBeenSent({ welcome_sent_at: 123 }), false);
  assert.equal(hasWelcomeBeenSent(null), false);
  assert.equal(hasWelcomeBeenSent(undefined), false);
});

test("metadata patch preserves existing keys and stamps welcome_sent_at", () => {
  const patch = welcomeMetadataPatch(
    { first_intent: "study", full_name: "Maria Silva" },
    "2026-12-29T18:00:00.000Z",
  );
  assert.deepEqual(patch, {
    first_intent: "study",
    full_name: "Maria Silva",
    welcome_sent_at: "2026-12-29T18:00:00.000Z",
  });
  assert.equal(hasWelcomeBeenSent(patch), true);
  assert.deepEqual(welcomeMetadataPatch(null, "t"), { welcome_sent_at: "t" });
});

test("send: posts to Resend with auth, idempotency key and exact envelope", async () => {
  let seenUrl = "";
  let seenInit: RequestInit | undefined;
  const fetchFn = async (url: string, init?: RequestInit) => {
    seenUrl = url;
    seenInit = init;
    return Response.json({ id: "email_123" });
  };
  const result = await sendWelcomeEmail({
    userId: "user-1",
    to: "maria@example.com",
    name: "Maria Silva",
    apiKey: "re_test",
    fetchFn: fetchFn as typeof fetch,
  });
  assert.deepEqual(result, { ok: true, id: "email_123" });
  assert.equal(seenUrl, "https://api.resend.com/emails");
  const headers = seenInit?.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer re_test");
  assert.equal(headers["Idempotency-Key"], "aevia-welcome-user-1");
  const body = JSON.parse(String(seenInit?.body));
  assert.equal(body.from, "Aziz from Aevia <aziz@aeviaplan.com>");
  assert.deepEqual(body.to, ["maria@example.com"]);
  assert.equal(body.reply_to, "hello@aeviaplan.com");
  assert.match(body.text, /Hi Maria,/);
  assert.match(body.html, /Hi Maria,/);
  // Both parts are actually sent, non-empty (plain-text alternative is a
  // deliverability requirement, not an optional extra).
  assert.ok(typeof body.text === "string" && body.text.length > 200);
  assert.ok(typeof body.html === "string" && body.html.length > 0);
  // Transactional welcome mail must NOT carry List-Unsubscribe headers —
  // those are marketing-only (lib/email-unsubscribe.ts, default off).
  assert.equal(body.headers, undefined);
  assert.doesNotMatch(JSON.stringify(body), /List-Unsubscribe/i);
});

test("send: fail-soft on missing key, provider error and network error", async () => {
  let calls = 0;
  const counting = async () => {
    calls += 1;
    return new Response(null, { status: 500 });
  };
  const saved = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    assert.deepEqual(
      await sendWelcomeEmail({ userId: "u", to: "a@b.co", fetchFn: counting as typeof fetch }),
      { ok: false, reason: "not_configured", status: null },
    );
  } finally {
    if (saved !== undefined) process.env.RESEND_API_KEY = saved;
  }
  assert.equal(calls, 0, "no provider call without an API key");

  assert.deepEqual(
    await sendWelcomeEmail({ userId: "u", to: "a@b.co", apiKey: "re_test", fetchFn: counting as typeof fetch }),
    { ok: false, reason: "provider_error", status: 500 },
  );
  const boom = async () => {
    throw new Error("offline");
  };
  assert.deepEqual(
    await sendWelcomeEmail({ userId: "u", to: "a@b.co", apiKey: "re_test", fetchFn: boom as unknown as typeof fetch }),
    { ok: false, reason: "network_error", status: null },
  );
});

test("send: invalid recipient or user id never reaches the provider", async () => {
  let calls = 0;
  const counting = async () => {
    calls += 1;
    return Response.json({ id: "x" });
  };
  for (const input of [
    { userId: "", to: "a@b.co" },
    { userId: "u", to: "not-an-email" },
    { userId: "u", to: "" },
  ]) {
    const result = await sendWelcomeEmail({ ...input, apiKey: "re_test", fetchFn: counting as typeof fetch });
    assert.equal(result.ok, false);
  }
  assert.equal(calls, 0);
});
