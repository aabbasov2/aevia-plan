import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SELLER_ADDRESS_LINE, SELLER_REGISTRY_CODE } from "./seller-identity.ts";

// Aziz, 30 Dec 2026: the FIE published address is his own address,
// "Puhangu 8, Tallinn, Estonia" (as supplied 13 Dec 2026). No postcode is
// on record — never invent one. The FIE registry code 17677008 was issued
// on the register entry of 30 Dec 2026 (proceeding 46441246) and verified
// against the public e-Business Register card for Aziz Abbasov.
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

test("seller registry code is exactly the code on record", () => {
  assert.equal(SELLER_REGISTRY_CODE, "17677008");
  assert.match(SELLER_REGISTRY_CODE, /^\d{8}$/, "registry code is 8 digits");
});

test("every legal page publishes the registry code from the shared constant", () => {
  for (const file of ["app/privacy/page.tsx", "app/terms/page.tsx", "app/accessibility/page.tsx"]) {
    const text = readFileSync(file, "utf8");
    assert.match(text, /SELLER_REGISTRY_CODE/, `${file} must render the shared seller registry code`);
    assert.match(text, /FIE registry code:/, `${file} must label the registry code`);
  }
});

test("no legal page states a registry code other than the one on record", () => {
  for (const file of ["app/privacy/page.tsx", "app/terms/page.tsx", "app/accessibility/page.tsx", "lib/seller-identity.ts"]) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/registry code[:\s]+(\d{8})/gi)) {
      assert.equal(match[1], SELLER_REGISTRY_CODE, `${file} states a registry code that is not on record`);
    }
  }
});
