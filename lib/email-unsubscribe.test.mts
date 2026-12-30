import assert from "node:assert/strict";
import test from "node:test";
import {
  buildListUnsubscribeHeaders,
  withListUnsubscribeHeaders,
} from "./email-unsubscribe.ts";

const URL_OK = "https://aeviaplan.com/unsubscribe?token=abc123";

test("transactional mail never gets List-Unsubscribe headers", () => {
  for (const enabled of [true, false, undefined]) {
    assert.deepEqual(
      buildListUnsubscribeHeaders({
        kind: "transactional",
        enabled,
        unsubscribeUrl: URL_OK,
        unsubscribeEmail: "unsubscribe@aeviaplan.com",
      }),
      {},
    );
  }
});

test("marketing mail: headers are OFF by default and when disabled", () => {
  assert.deepEqual(
    buildListUnsubscribeHeaders({ kind: "marketing", unsubscribeUrl: URL_OK }),
    {},
  );
  assert.deepEqual(
    buildListUnsubscribeHeaders({ kind: "marketing", enabled: false, unsubscribeUrl: URL_OK }),
    {},
  );
});

test("marketing mail: enabled + valid https URL yields both headers", () => {
  const headers = buildListUnsubscribeHeaders({
    kind: "marketing",
    enabled: true,
    unsubscribeUrl: URL_OK,
  });
  assert.equal(headers["List-Unsubscribe"], `<${URL_OK}>`);
  assert.equal(headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
});

test("marketing mail: valid mailto target is appended, invalid is dropped", () => {
  const withMail = buildListUnsubscribeHeaders({
    kind: "marketing",
    enabled: true,
    unsubscribeUrl: URL_OK,
    unsubscribeEmail: "unsubscribe@aeviaplan.com",
  });
  assert.equal(
    withMail["List-Unsubscribe"],
    `<${URL_OK}>, <mailto:unsubscribe@aeviaplan.com>`,
  );
  const badMail = buildListUnsubscribeHeaders({
    kind: "marketing",
    enabled: true,
    unsubscribeUrl: URL_OK,
    unsubscribeEmail: "not-an-email",
  });
  assert.equal(badMail["List-Unsubscribe"], `<${URL_OK}>`);
});

test("marketing mail: missing or non-https URL fails closed (no headers)", () => {
  for (const unsubscribeUrl of [undefined, null, "", "  ", "http://aeviaplan.com/u", "not a url", "https://exa mple.com/u"]) {
    assert.deepEqual(
      buildListUnsubscribeHeaders({ kind: "marketing", enabled: true, unsubscribeUrl }),
      {},
      `expected no headers for ${JSON.stringify(unsubscribeUrl)}`,
    );
  }
});

test("withListUnsubscribeHeaders: merges for marketing, no-op otherwise", () => {
  const base = { subject: "Hi", headers: { "X-Campaign": "launch" } };
  const merged = withListUnsubscribeHeaders(base, {
    kind: "marketing",
    enabled: true,
    unsubscribeUrl: URL_OK,
  });
  assert.equal(merged.headers["X-Campaign"], "launch");
  assert.equal(merged.headers["List-Unsubscribe"], `<${URL_OK}>`);
  assert.equal(merged.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");

  const untouched = withListUnsubscribeHeaders(base, {
    kind: "transactional",
    enabled: true,
    unsubscribeUrl: URL_OK,
  });
  assert.equal(untouched, base, "transactional payload is returned unchanged");
});
