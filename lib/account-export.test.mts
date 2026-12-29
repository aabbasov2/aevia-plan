import assert from "node:assert/strict";
import test from "node:test";
import { billingExportMetadata, googleExportMetadata } from "./account-export.ts";

test("google export metadata never includes token material", () => {
  const out = googleExportMetadata({
    google_email: "a@example.com",
    token_scope: "openid email",
    created_at: "2026-01-01T00:00:00Z",
    refresh_token_ciphertext: "secret",
  });
  assert.deepEqual(out, { connected: true, googleEmail: "a@example.com", scopes: "openid email", connectedAt: "2026-01-01T00:00:00Z" });
  assert.equal(JSON.stringify(out).includes("secret"), false);
  assert.deepEqual(googleExportMetadata(null), { connected: false });
});

test("billing export metadata is plan/status only", () => {
  const out = billingExportMetadata({ plan: "plus", status: "active", current_period_end: "2027-01-01", stripe_customer_id: "cus_x" });
  assert.deepEqual(out, { plan: "plus", status: "active", currentPeriodEnd: "2027-01-01" });
  assert.equal(billingExportMetadata(null), null);
});
