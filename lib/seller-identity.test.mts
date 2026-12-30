import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SELLER_ADDRESS_LINE } from "./seller-identity.ts";

// Aziz, 30 Dec 2026: the FIE published address is his own address,
// "Puhangu 8, Tallinn, Estonia" (as supplied 13 Dec 2026). No postcode is
// on record — never invent one. No FIE registry code is published yet.
test("seller address line is exactly the address on record", () => {
  assert.equal(SELLER_ADDRESS_LINE, "Aziz Abbasov, Puhangu 8, Tallinn, Estonia");
  assert.doesNotMatch(SELLER_ADDRESS_LINE, /\d{5}/, "no postcode may be invented");
});

test("every legal page publishes the seller address from the shared constant", () => {
  for (const file of ["app/privacy/page.tsx", "app/terms/page.tsx", "app/accessibility/page.tsx"]) {
    const text = readFileSync(file, "utf8");
    assert.match(text, /SELLER_ADDRESS_LINE/, `${file} must render the shared seller address`);
    assert.match(text, /Published address:/, `${file} must label the published address`);
  }
});

test("no legal page states a registry code that is not on record", () => {
  for (const file of ["app/privacy/page.tsx", "app/terms/page.tsx", "app/accessibility/page.tsx", "lib/seller-identity.ts"]) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /registry code[:\s]+\d/i, `${file} must not state an unrecorded registry code`);
  }
});
