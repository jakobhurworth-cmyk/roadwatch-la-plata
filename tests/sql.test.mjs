import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "fs";
const db = new PGlite();
// Stand-ins for what Supabase provides.
await db.exec(`
 create role anon nologin; create role authenticated nologin;
 create schema auth;
 create table auth.users (id uuid primary key default gen_random_uuid(), email text);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
 grant usage on schema public, auth to anon, authenticated;
`);
const sql = readFileSync(new URL("../supabase/schema.sql", import.meta.url), "utf8");
await db.exec(sql);
await db.exec(sql); // must be re-runnable
console.log("schema ran twice OK");

async function asRole(role, sub, headers, fn) {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub','${sub||""}',false); select set_config('request.headers','${headers||"{}"}',false);`);
  try { return await fn(); } finally { await db.exec("reset role"); }
}
const q = (s, p) => db.query(s, p);
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n); };
async function throws(n, f, needle) { try { await f(); ok(n + " (should have failed)", false); } catch (e) { ok(n + " -> " + e.message.slice(0,60), needle ? e.message.includes(needle) : true); } }

// 1 anonymous submit with private contact
const hdr = '{"cf-connecting-ip":"1.2.3.4"}';
const id = await asRole("anon", "", hdr, async () => (await q("select public.submit_report(37.2,-107.9,'pothole','moderate','East Animas Road (CR 250)','Jake','jake@example.com') as id")).rows[0].id);
ok("anon can submit a report", !!id);
// 2 anon sees it, without contact fields
const pub = await asRole("anon", "", hdr, async () => (await q("select * from public.public_reports()")).rows);
ok("anon sees the pin", pub.length === 1 && pub[0].defect === "pothole");
ok("public rows have no contact or ip", !("contact" in pub[0]) && !("ip_hash" in pub[0]) && !("hidden" in pub[0]));
// 3 anon cannot read tables directly
await throws("anon cannot read reports table", () => asRole("anon","",hdr,()=>q("select * from public.reports")), "permission denied");
await throws("anon cannot read contacts table", () => asRole("anon","",hdr,()=>q("select * from public.report_contacts")), "permission denied");
await throws("anon cannot update reports", () => asRole("anon","",hdr,()=>q("update public.reports set status='fixed'")), "permission denied");
await throws("anon cannot delete reports", () => asRole("anon","",hdr,()=>q("delete from public.reports")), "permission denied");
await throws("anon cannot insert directly", () => asRole("anon","",hdr,()=>q("insert into public.reports(lat,lng,defect,severity) values (37.2,-107.9,'pothole','minor')")), "permission denied");
// 4 validation
await throws("bad defect rejected", () => asRole("anon","",'{"cf-connecting-ip":"9.9.9.1"}',()=>q("select public.submit_report(37.2,-107.9,'<script>','minor')")), "check constraint");
await throws("out-of-area rejected", () => asRole("anon","",'{"cf-connecting-ip":"9.9.9.2"}',()=>q("select public.submit_report(40.0,-105.0,'pothole','minor')")), "check constraint");
await throws("bad contact rejected", () => asRole("anon","",'{"cf-connecting-ip":"9.9.9.3"}',()=>q("select public.submit_report(37.2,-107.9,'pothole','minor',null,null,'hello there')")), "check constraint");
// the site's problem list and the database's allowed list must match
{
  const vm = await import("node:vm");
  const ctx = {}; ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../site/js/defects.js", import.meta.url), "utf8"), ctx);
  const siteIds = ctx.RW.DEFECTS.flatMap(g => g.items.map(d => d.id)).sort();
  const def = (await q("select pg_get_constraintdef(oid) d from pg_constraint where conname='reports_defect_check'")).rows[0].d;
  const dbIds = [...def.matchAll(/'([a-z_]+)'/g)].map(m => m[1]).sort();
  ok(`site and database problem lists match (${siteIds.length})`, JSON.stringify(siteIds) === JSON.stringify(dbIds));
  for (const d of ["dust", "ruts_soft", "dead_animal", "signal_out", "brush_sightline"]) {
    const nid = await asRole("anon","",`{"cf-connecting-ip":"8.8.8.${d.length}"}`,async()=> (await q("select public.submit_report(37.2,-107.9,$1,'minor') as id", [d])).rows[0].id);
    ok("new problem accepted: " + d, !!nid);
  }
}
const okPhone = await asRole("anon","",'{"cf-connecting-ip":"9.9.9.4"}',async()=> (await q("select public.submit_report(37.2,-107.9,'cracking','minor',null,null,'(970) 555-0100') as id")).rows[0].id);
ok("phone number accepted", !!okPhone);
// 5 rate limit: 5 per ip per 10 minutes (1 already used by 1.2.3.4)
for (let i = 0; i < 4; i++) await asRole("anon","",hdr,()=>q("select public.submit_report(37.2,-107.9,'flooding','minor')"));
await throws("6th report from one IP is rate limited", () => asRole("anon","",hdr,()=>q("select public.submit_report(37.2,-107.9,'flooding','minor')")), "rate_limit");
// 6 non-admin signed-in user sees nothing
const stranger = (await q("insert into auth.users(email) values ('stranger@x.com') returning id")).rows[0].id;
const sr = await asRole("authenticated", stranger, "{}", async () => (await q("select id from public.reports")).rows);
ok("signed-in non-admin sees no rows", sr.length === 0);
await throws("signed-in non-admin cannot read contacts", async()=>{ const r=await asRole("authenticated", stranger,"{}",async()=>(await q("select * from public.report_contacts")).rows); if(r.length===0) throw new Error("permission denied (empty)"); }, "permission denied");
// 7 admin
const admin = (await q("insert into auth.users(email) values ('admin@x.com') returning id")).rows[0].id;
await q("insert into public.admins(user_id) values ($1)", [admin]);
const ar = await asRole("authenticated", admin, "{}", async () => (await q("select r.id, r.status, c.contact from public.reports r left join public.report_contacts c on c.report_id=r.id order by r.created_at")).rows);
ok("admin sees reports and contact", ar.length >= 6 && ar.some(r => r.contact === "jake@example.com"));
await throws("admin cannot read ip_hash", () => asRole("authenticated", admin, "{}", () => q("select ip_hash from public.reports")), "permission denied");
await asRole("authenticated", admin, "{}", async () => { await q("update public.reports set status='fixed', hidden=true where id=$1", [id]); });
const pub2 = await asRole("anon","",hdr,async()=>(await q("select id from public.public_reports()")).rows);
ok("hidden report disappears from public list", !pub2.some(r => r.id === id));
await asRole("authenticated", admin, "{}", async () => { await q("delete from public.reports where id=$1", [id]); });
const left = await q("select count(*)::int n from public.report_contacts where report_id=$1", [id]);
ok("deleting a report removes its contact row", left.rows[0].n === 0);
await throws("admin cannot change lat/lng", () => asRole("authenticated", admin, "{}", () => q("update public.reports set lat=37.1")), "permission denied");
// 8 "Me too" confirmations (okPhone was submitted from 9.9.9.4)
const confirm = (ip, rid) => asRole("anon", "", `{"cf-connecting-ip":"${ip}"}`, async () => (await q("select public.confirm_report($1) as n", [rid])).rows[0].n);
ok("me too: first confirmation counts", (await confirm("5.5.5.1", okPhone)) === 1);
ok("me too: same connection doesn't count twice", (await confirm("5.5.5.1", okPhone)) === 1);
ok("me too: another connection counts", (await confirm("5.5.5.2", okPhone)) === 2);
const pub3 = await asRole("anon","",hdr,async()=>(await q("select id, confirmations from public.public_reports()")).rows);
ok("me too: public list shows the count", pub3.find(r => r.id === okPhone).confirmations === 2);
await throws("me too: can't confirm your own report", () => confirm("9.9.9.4", okPhone), "own_report");
await throws("me too: unknown report rejected", () => confirm("5.5.5.1", "00000000-0000-0000-0000-000000000000"), "not_found");
const [hidId, fixId] = (await q("select id from public.reports where defect='flooding' order by created_at limit 2")).rows.map(r => r.id);
await asRole("authenticated", admin, "{}", async () => { await q("update public.reports set hidden=true where id=$1", [hidId]); await q("update public.reports set status='fixed' where id=$1", [fixId]); });
await throws("me too: hidden report rejected", () => confirm("5.5.5.1", hidId), "not_found");
await throws("me too: fixed report rejected", () => confirm("5.5.5.1", fixId), "already_fixed");
await throws("anon cannot read confirmations table", () => asRole("anon","",hdr,()=>q("select * from public.report_confirmations")), "permission denied");
await throws("anon cannot add confirmations directly", () => asRole("anon","",hdr,()=>q("insert into public.report_confirmations(report_id, ip_hash) values ($1,'x')", [okPhone])), "permission denied");
await throws("anon cannot set the count directly", () => asRole("anon","",hdr,()=>q("update public.reports set confirmations=999")), "permission denied");
const adminSees = await asRole("authenticated", admin, "{}", async () => (await q("select confirmations from public.reports where id=$1", [okPhone])).rows[0]);
ok("admin sees the count", adminSees && adminSees.confirmations === 2);
await throws("admin cannot change the count", () => asRole("authenticated", admin, "{}", () => q("update public.reports set confirmations=999 where id=$1", [okPhone])), "permission denied");
const many = (await q("insert into public.reports(lat,lng,defect,severity) select 37.2,-107.9,'pothole','minor' from generate_series(1,21) returning id")).rows.map(r => r.id);
for (let i = 0; i < 20; i++) await confirm("6.6.6.6", many[i]);
await throws("me too: 21st confirmation in 10 minutes is rate limited", () => confirm("6.6.6.6", many[20]), "rate_limit");
// 9 fixed date: set automatically when marked fixed, cleared if reopened, never set by hand
const fixedAt = async (rid) => (await q("select fixed_at from public.reports where id=$1", [rid])).rows[0].fixed_at;
const target = many[0];
ok("fixed date empty before fixing", (await fixedAt(target)) === null);
await asRole("authenticated", admin, "{}", async () => { await q("update public.reports set status='fixed' where id=$1", [target]); });
ok("marking fixed records the date", (await fixedAt(target)) !== null);
const pubFixed = await asRole("anon","",hdr,async()=>(await q("select fixed_at from public.public_reports() where id=$1", [target])).rows[0]);
ok("public list shows the fixed date", pubFixed && pubFixed.fixed_at !== null);
await asRole("authenticated", admin, "{}", async () => { await q("update public.reports set hidden=false where id=$1", [target]); });
ok("other edits keep the fixed date", (await fixedAt(target)) !== null);
await asRole("authenticated", admin, "{}", async () => { await q("update public.reports set status='reviewed' where id=$1", [target]); });
ok("reopening clears the fixed date", (await fixedAt(target)) === null);
await throws("admin cannot set the fixed date by hand", () => asRole("authenticated", admin, "{}", () => q("update public.reports set fixed_at=now() where id=$1", [target])), "permission denied");
await throws("anon cannot call the fixed-date function", () => asRole("anon","",hdr,()=>q("select public.rw_set_fixed_at()")), "");
await asRole("authenticated", admin, "{}", async () => { await q("delete from public.reports where id=$1", [okPhone]); });
const leftConf = await q("select count(*)::int n from public.report_confirmations where report_id=$1", [okPhone]);
ok("deleting a report removes its confirmations", leftConf.rows[0].n === 0);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
