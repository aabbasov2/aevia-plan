import test from "node:test"; import assert from "node:assert/strict"; import { parseAuthLink } from "./auth-link.ts";
test("PKCE code link",()=>assert.deepEqual(parseAuthLink(new URLSearchParams("code=abc&next=/onboarding")),{kind:"code",code:"abc",next:"/onboarding"}));
test("token hash signup defaults onboarding",()=>assert.deepEqual(parseAuthLink(new URLSearchParams("token_hash=abc&type=signup")),{kind:"token_hash",tokenHash:"abc",type:"signup",next:"/onboarding"}));
test("recovery defaults reset",()=>assert.equal(parseAuthLink(new URLSearchParams("token_hash=abc&type=recovery")).next,"/reset-password"));
test("bad type invalid",()=>assert.equal(parseAuthLink(new URLSearchParams("token_hash=abc&type=evil")).kind,"invalid"));
