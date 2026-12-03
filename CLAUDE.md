# RoadWatch La Plata

Community web map where residents of La Plata County, Colorado report road problems (potholes, washouts, rockfall, etc.) by dropping a pin and picking from a fixed list. Owner: Jake Hurworth. Built on Build Day, Dec 3, 2026, for his FLC AI course capstone.

Tagline: "Spot it. Pin it. Report it." It is a community project, **not** run by La Plata County or CDOT. Don't use county/CDOT names or logos in a way that implies it's official.

## Decisions already made (don't reopen without asking Jake)

- **Fixed defect list, no free text** for reports, to keep vulgar/inappropriate language off the site. No photos for now (see "Later").
- **All pins are public**, so people can see existing reports and avoid double reporting.
- **Reporting is anonymous by default.** Optional name + email/phone can be added; it is **private** (admins only), never shown on the map.
- **Free to run**: OpenStreetMap tiles via Leaflet, Overpass for nearest road name, Supabase free plan for data, static hosting (GitHub Pages or Netlify).
- Three-step flow: place pin → pick problem → pick severity (minor / moderate / dangerous right now).

## Layout

- `site/` the whole website (static, no build step)
  - `index.html`, `css/style.css`, `js/app.js`: public map and report flow
  - `js/defects.js`: defect list, severity levels, county bounding box. **Defect and severity ids must match the checks in `supabase/schema.sql`.**
  - `js/data.js`: data layer. Live mode uses Supabase RPCs; with `js/config.js` empty it runs a demo mode backed by localStorage.
  - `js/config.js`: Supabase URL + anon key (public by design). Never put a service_role key here.
  - `admin.html`, `js/admin.js`: admin page (Supabase Auth email/password; must be listed in `admins` table)
  - `vendor/`: Leaflet 1.9.4 and supabase-js UMD, vendored so there's no CDN dependency
- `supabase/schema.sql`: tables, row-level security, and functions. Re-runnable.
- `tests/`: `sql.test.mjs` (rules tested in PGlite with stubbed Supabase roles), `ui_test.py` and `admin_test.py` (Playwright; tiles blocked, Overpass and Supabase mocked)
- `SETUP.md`: step-by-step for Jake to put it online

## Security model (keep it this way)

- `anon` has no table privileges. It can only call `public_reports()` (visible rows, safe columns) and `submit_report(...)` (validates, rate-limits, writes report + optional contact).
- `report_contacts` is readable only by admins (`is_admin()` checks the `admins` table).
- Admins can update only `status` and `hidden`, and can delete. They can't read `ip_hash`.
- Rate limits live in `submit_report`: 5 per IP hash per 10 min, 300 global per 10 min.
- In the browser, user-supplied text (road names from OSM, contact info) is always set with `textContent`, never `innerHTML`.

## Commands

- Run locally: `npm run serve` then open http://localhost:8000 (demo mode if config is empty)
- Tests: `npm install`, then `pip install playwright && python3 -m playwright install chromium`, then `npm test`
- After changing the defect list: update `site/js/defects.js` **and** the `defect` check in `supabase/schema.sql`, rerun the SQL in Supabase, and run the tests.

## Later (from the project roadmap, not built yet)

- Forward reports to the county/CDOT (the county's form asks for road name, location, issue, contact). Jake must approve before anything is sent automatically.
- Jurisdiction label (county road vs city street vs state highway).
- "Me too" confirm button, filters, heatmap, duplicate warning.
- Photos: private by default, admin review before anything is public, strip metadata.
- Exact county boundary instead of the bounding box; a different tile provider if traffic grows.

## Working with Jake

He's not a developer. Explain changes in plain language, ask before anything that sends, signs, schedules, or spends, and ask before changing files you didn't create.
