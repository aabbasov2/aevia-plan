import test from "node:test"; import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(p:string)=>readFileSync(new URL(`../${p}`,import.meta.url),"utf8");
test("primary nav is Today, Plan, Aevia AI, Focus only",()=>{
 const sidebar=read("components/shell/Sidebar.tsx");
 for(const label of ["Today","Plan","Aevia AI","Focus","Library"]) assert.match(sidebar,new RegExp(`label="${label}"|>${label}<`),label);
 // Secondary destinations are not permanent rail/mobile items.
 assert.doesNotMatch(sidebar,/SidebarItem[^>]*href="\/(tasks|calendar|inbox|thoughts|projects|commitments|focus-world|membership)"/);
 assert.match(sidebar,/mobile-dock/);
});
test("library and account are disclosures, never full-screen",()=>{
 const sidebar=read("components/shell/Sidebar.tsx");
 assert.match(sidebar,/aria-expanded=\{libraryOpen\}/);
 assert.match(sidebar,/md:w-\[300px\]/);
 assert.match(sidebar,/max-h-\[62dvh\]/);
 assert.match(sidebar,/aria-haspopup="menu"/);
 for(const label of ["Inbox","Thoughts","Projects","Commitments","Focus World","Membership","Settings","Sign out"]) assert.match(sidebar,new RegExp(label),label);
 assert.match(sidebar,/event\.key === "Escape"/);
});
test("plan merges tasks and calendar with segmented control",()=>{
 const plan=read("app/plan/page.tsx");
 assert.match(plan,/role="tablist"/);
 assert.match(plan,/view === "calendar" \? <CalendarPage \/> : <TasksPage \/>/);
 assert.match(read("components/shell/app-shell-routes.ts"),/"\/plan"/);
});
