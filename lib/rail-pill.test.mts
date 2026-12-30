import test from "node:test"; import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(p:string)=>readFileSync(new URL(`../${p}`,import.meta.url),"utf8");
test("rail pill expands on hover and keyboard focus, shrinks fast",()=>{
 const css=read("app/globals.css");
 assert.match(css,/\.rail-pill:hover \.rail-pill-bg,\.rail-pill:focus-visible \.rail-pill-bg\{width:var\(--rail-pill-w/);
 assert.match(css,/\.rail-pill:not\(:hover\):not\(:focus-visible\) \.rail-pill-bg\{transition:width \.24s/);
 assert.match(css,/rail-pill-squash/);
});
test("rail pill respects reduced motion",()=>{
 const css=read("app/globals.css");
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)\{\s*\.rail-pill-bg/);
});
test("rail controls have no native title double labels",()=>{
 for(const f of ["components/shell/SidebarItem.tsx","components/shell/SidebarSearch.tsx","components/shell/ThemeToggle.tsx"]) assert.doesNotMatch(read(f),/title=/,f);
 const sidebar=read("components/shell/Sidebar.tsx");
 assert.doesNotMatch(sidebar,/title="(Show navigation|Hide navigation|Aevia|Membership|Account settings|Sign out)"/);
 assert.match(read("components/shell/SidebarItem.tsx"),/aria-label=\{label\}/);
});
