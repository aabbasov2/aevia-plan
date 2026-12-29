// Two-account + anon RLS proof. Requires throwaway test accounts (env), never run against real users.
// Usage: AEVIA_RLS_TEST_CONFIRM=1 NEXT_PUBLIC_SUPABASE_URL=... NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=... RLS_USER_A_EMAIL=... RLS_USER_A_PASSWORD=... RLS_USER_B_EMAIL=... RLS_USER_B_PASSWORD=... node scripts/verify-rls.mjs
import {createClient} from "@supabase/supabase-js";import {randomUUID} from "node:crypto";
if(process.env.AEVIA_RLS_TEST_CONFIRM!=="1"){console.error("Set AEVIA_RLS_TEST_CONFIRM=1 with throwaway accounts.");process.exit(2)}
const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const mk=()=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
const A=mk(),B=mk(),anon=mk();const fail=m=>{throw new Error("FAILED: "+m)};const ok=m=>console.log("PASS:",m);
const [a,b]=await Promise.all([A.auth.signInWithPassword({email:process.env.RLS_USER_A_EMAIL,password:process.env.RLS_USER_A_PASSWORD}),B.auth.signInWithPassword({email:process.env.RLS_USER_B_EMAIL,password:process.env.RLS_USER_B_PASSWORD})]);
if(a.error||b.error)fail("test sign-in");const uid=a.data.user.id;const id=randomUUID();
const row={user_id:uid,id,title:"RLS probe",duration_minutes:15,project:"personal",completed:false,recurrence:{kind:"none"},data:{id,title:"RLS probe"}};
let r=await A.from("tasks").insert(row);if(r.error)fail("owner insert "+r.error.message);ok("owner insert");
for(const [name,client] of [["other",B],["anon",anon]]){r=await client.from("tasks").select("id").eq("id",id);if(r.data?.length)fail(name+" read");ok(name+" cannot read");
 r=await client.from("tasks").update({title:"x"}).eq("id",id).select("id");if(r.data?.length)fail(name+" update");ok(name+" cannot update");
 r=await client.from("google_calendar_connections").select("user_id");if(r.data?.length)fail(name+" google conn visible");ok(name+" google connections hidden");}
r=await B.from("tasks").insert({...row,id:randomUUID()});if(!r.error)fail("foreign insert");ok("foreign insert denied");
await A.from("tasks").delete().eq("id",id);await Promise.all([A.auth.signOut(),B.auth.signOut()]);console.log("RLS proof complete (tasks + google deny; extend per-table seeds as schema reconciles).");
