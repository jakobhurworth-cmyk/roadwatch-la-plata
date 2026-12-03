// Tests the county report logic (site/js/report.js) with made-up reports.
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// Run the browser scripts with a stand-in "window" that is also the global scope, as in a browser.
const ctx = {};
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ["defects.js", "report.js"]) {
  vm.runInContext(fs.readFileSync(path.join(here, "../site/js", f), "utf8"), ctx);
}
const RW = ctx.RW;

let pass = 0, fail = 0;
function check(name, ok) { if (ok) { pass++; console.log("PASS " + name); } else { fail++; console.log("FAIL " + name); } }

const now = new Date("2026-12-03T18:00:00Z");
const ago = (d) => new Date(now - d * 86400000).toISOString();
const rows = [
  { id: 1, created_at: ago(2), lat: 37.3, lng: -107.85, defect: "pothole", severity: "minor", road_name: "CR 250", status: "reported", hidden: false, report_contacts: { contact_name: "Pat", contact: "pat@example.com" } },
  { id: 2, created_at: ago(5), lat: 37.31, lng: -107.84, defect: "pothole", severity: "dangerous", road_name: "CR 250", status: "reviewed", hidden: false },
  { id: 3, created_at: ago(40), lat: 37.2, lng: -107.9, defect: "washout", severity: "moderate", road_name: "US 550", status: "reported", hidden: false },
  { id: 4, created_at: ago(1), lat: 37.2, lng: -107.9, defect: "rockfall", severity: "dangerous", road_name: null, status: "reported", hidden: false, confirmations: 3 },
  { id: 5, created_at: ago(3), lat: 37.2, lng: -107.9, defect: "pothole", severity: "dangerous", road_name: "CR 250", status: "fixed", hidden: false },
  { id: 6, created_at: ago(3), lat: 37.2, lng: -107.9, defect: "other", severity: "dangerous", road_name: "Spam Rd", status: "reported", hidden: true }
];

let s = RW.countyReport.summarize(rows, { range: "all", includeFixed: false, now });
check("hidden reports left out", !s.list.some((r) => r.hidden));
check("fixed left out by default", !s.list.some((r) => r.status === "fixed"));
check("open total is 4", s.total === 4);
check("severity counts", s.bySeverity.dangerous === 2 && s.bySeverity.moderate === 1 && s.bySeverity.minor === 1);
check("dangerous listed first", s.list[0].severity === "dangerous" && s.list[1].severity === "dangerous");
check("top road is CR 250 with 2", s.byRoad[0].road === "CR 250" && s.byRoad[0].count === 2 && s.byRoad[0].dangerous === 1);
check("missing road name labelled", s.byRoad.some((x) => x.road === "Road name not found"));
check("problem labels used", s.byDefect[0].label === "Pothole" && s.byDefect[0].count === 2);
check("oldest open is 40 days", s.oldestDays === 40);

s = RW.countyReport.summarize(rows, { range: "30", includeFixed: false, now });
check("last 30 days drops the 40-day-old report", s.total === 3 && !s.list.some((r) => r.id === 3));

s = RW.countyReport.summarize(rows, { range: "all", includeFixed: true, now });
check("include fixed adds it back", s.total === 5 && s.fixed === 1 && s.open === 4);

s = RW.countyReport.summarize(rows, { range: "all", includeFixed: false, now });
const txt = RW.countyReport.emailText(s, "https://example.org/site/");
check("email has counts", txt.includes("4 reports: 2 dangerous right now, 1 moderate, 1 minor."));
check("email lists dangerous with map link", txt.includes("Pothole on CR 250") && txt.includes("openstreetmap.org/?mlat=37.31"));
check("email never includes contact info", !txt.includes("pat@example.com") && !txt.includes("Pat"));
check("email has disclaimer", txt.includes("not run by La Plata County or CDOT"));

check("most-confirmed dangerous report listed first", s.list[0].id === 4);
check("confirmations totalled", s.confirmations === 3);
check("email shows seen-by count", txt.includes("seen by 4 people") && txt.includes('3 "me too"s'));

const empty = RW.countyReport.summarize([], { range: "7", includeFixed: false, now });
check("empty list works", empty.total === 0 && empty.byRoad.length === 0 && empty.oldestDays === 0);

console.log("\n" + pass + " passed, " + fail + " failed");
if (fail) process.exit(1);
