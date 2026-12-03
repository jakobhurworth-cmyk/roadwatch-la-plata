# RoadWatch La Plata

Community web map where residents of La Plata County, Colorado report road problems (potholes, washouts, rockfall, etc.) by dropping a pin and picking from a fixed list. Owner: Jake Hurworth. Built on Build Day, Dec 3, 2026, for his FLC AI course capstone.

Tagline: "Spot it. Pin it. Report it." It is a community project, **not** run by La Plata County or CDOT. Don't use county/CDOT names or logos in a way that implies it's official.

## Decisions already made (don't reopen without asking Jake)

- **Fixed defect list, no free text** for reports, to keep vulgar/inappropriate language off the site. No photos for now (see "Later").
- **All pins are public**, so people can see existing reports and avoid double reporting.
- **Reporting is anonymous by default.** Optional name + email/phone can be added; it is **private** (admins only), never shown on the map.
- **Free to run**: OpenStreetMap tiles via Leaflet, Overpass for nearest road name (falls back to OSM's Nominatim reverse geocoder after 4 s, max 1 request/s, road must be within ~150 m), Supabase free plan for data, static hosting on GitHub Pages.
- Three-step flow: place pin → pick problem → pick severity (minor / moderate / dangerous right now).
- **"Me too"** on an existing pin instead of a duplicate report. "Seen by" = original reporter + confirmations. A duplicate warning (same problem, not fixed, within 100 m) offers Me too before the severity step; "different problem" continues normally.
- **"Likely owner"** is only a guess (road name: US/CO/SH → state, CR → county, FS → forest, BIA → tribal; otherwise rough town boxes for Durango/Bayfield/Ignacio; else "Not sure (may be private)"). It is computed in the browser, not stored, and always labelled "likely".
- County reports are generated in the admin page and **sent by Jake himself**. Nothing is emailed or forwarded automatically.

## Where it lives

- Live site: https://jakobhurworth-cmyk.github.io/roadwatch-la-plata/site/ (admin: `.../site/admin.html`)
- GitHub repo: `jakobhurworth-cmyk/roadwatch-la-plata` (public), deployed from `main` / root by GitHub Pages. Pushing publishes: ask Jake first.
- Supabase project URL and publishable key are in `site/js/config.js`. Schema changes are applied by **Jake** pasting `supabase/schema.sql` into the Supabase SQL Editor; Claude has no database access beyond the public key. When a change needs both SQL and site code, Jake runs the SQL first, then the site is pushed.
- `qr-code/` (QR code + printable sign, `sign.html` → PDF via Edge headless) and the copies at the top level are not in git.

## Layout

- `site/` the whole website (static, no build step)
  - `index.html`, `css/style.css`, `js/app.js`: public map and report flow, pin popups with the Me too button and likely owner, fixed pins in green, the scoreboard (reported / fixed / average days to fix), the duplicate-warning screen, and the home panel that slides down (handle tap/drag; also on map drag; hidden while a popup is open)
  - `js/defects.js`: defect list (22 problems in 6 groups), severity levels, county bounding box, road owners (`RW.OWNERS`, `RW.TOWNS` boxes, `RW.owner()`, `RW.OWNER_GROUPS`). **Defect and severity ids must match the checks in `supabase/schema.sql`.**
  - `js/data.js`: data layer. Live mode uses Supabase RPCs; with `js/config.js` empty it runs a demo mode backed by localStorage.
  - `js/config.js`: Supabase URL + anon key (public by design). Never put a service_role key here.
  - `admin.html`, `js/admin.js`: admin page (Supabase Auth email/password; must be listed in `admins` table)
  - `js/report.js`: County report on the admin page (printable / Save as PDF, plus a copyable email summary). Has a road-owner filter and a "Likely owner" column. Never includes contact details or hidden reports.
  - `vendor/`: Leaflet 1.9.4 and supabase-js UMD, vendored so there's no CDN dependency
- `supabase/schema.sql`: tables, row-level security, and functions. Re-runnable.
- `tests/`: `sql.test.mjs` (rules tested in PGlite with stubbed Supabase roles; also checks the site and database defect lists match), `report.test.mjs` (County report logic), `ui_test.py` and `admin_test.py` (Playwright; tiles blocked, Overpass and Supabase mocked)
- `SETUP.md`: step-by-step for Jake to put it online

## Security model (keep it this way)

- `anon` has no table privileges. It can only call `public_reports()` (visible rows, safe columns incl. `confirmations` and `fixed_at`), `submit_report(...)` (validates, rate-limits, writes report + optional contact), and `confirm_report(id)` ("Me too").
- `report_contacts` is readable only by admins (`is_admin()` checks the `admins` table).
- Admins can update only `status` and `hidden`, and can delete. They can't read `ip_hash`.
- `fixed_at` is set only by the `reports_set_fixed_at` trigger (`rw_set_fixed_at()`, no execute for anyone): stamped when status becomes fixed, cleared when it changes back. Reports fixed before Dec 3, 2026 have no date; they count as fixed but not in the average.
- Rate limits live in `submit_report`: 5 per IP hash per 10 min, 300 global per 10 min.
- `confirm_report`: once per IP hash per report (`report_confirmations` table, no access for anyone but the function), not on hidden/fixed reports or your own (same IP hash), 20 per IP hash and 1000 global per 10 min. The count is `reports.confirmations`; admins can read it but not change it.
- In the browser, user-supplied text (road names from OSM, contact info) is always set with `textContent`, never `innerHTML`.

## Commands

- Run locally: `npm run serve` then open http://localhost:8000 (demo mode if config is empty). **Python isn't installed on Jake's PC**, so `npm run serve`, `test:ui` and `test:admin` don't run there; serve `site/` with a small Node static server instead.
- Tests: `npm install`, then `npm run test:sql` and `npm run test:report` (Node only). Full `npm test` also needs `pip install playwright && python3 -m playwright install chromium`.
- After changing the defect list: update `site/js/defects.js` **and** the `reports_defect_check` list in `supabase/schema.sql` (it's dropped and re-added on every run, so rerunning updates a live database), have Jake rerun the SQL, and run the tests. The severity check is still inline in `create table`, so changing severities would need an `alter table` too.
- After changing a site file, bump its `?v=` tag in `index.html` / `admin.html` so browsers don't use a cached copy (GitHub Pages caches for ~10 min).

## Later (from the project roadmap, not built yet)

- Forward reports to the county/CDOT (the county's form asks for road name, location, issue, contact). Jake must approve before anything is sent automatically.
- Map filters, heatmap. (Me too, duplicate warning, scoreboard and likely-owner label are built.)
- Photos: private by default, admin review before anything is public, strip metadata.
- Exact county boundary instead of the bounding box, and real city/town limits instead of the rough boxes; a different tile provider if traffic grows.

## Working with Jake

He's not a developer. Explain changes in plain language, ask before anything that sends, signs, schedules, or spends, and ask before changing files you didn't create.
