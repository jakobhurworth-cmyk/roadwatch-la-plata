# Putting RoadWatch La Plata online

Everything here uses free plans: Supabase for the database, GitHub Pages (or Netlify) for the website. No credit card should be needed, but check each service's current free-plan terms when you sign up.

Allow about 30–45 minutes the first time.

## 0. Try it first (no accounts needed)

Open a terminal in this folder and run:

```
python3 -m http.server 8000 --directory site
```

Then visit http://localhost:8000. With `site/js/config.js` left empty, the site runs in **demo mode**: reports are saved only in your browser. Good for clicking through the flow.

## 1. Create the database (Supabase)

1. Go to https://supabase.com and sign up (free).
2. Click **New project**. Name it `roadwatch-la-plata`, set a strong database password (save it somewhere safe), and pick the region closest to Colorado.
3. When the project is ready, open **SQL Editor > New query**.
4. Open `supabase/schema.sql` from this folder, copy all of it, paste it in, and press **Run**. You should see "Success". (It is safe to run again later.)
5. **Turn off public sign-ups**, so strangers can't create accounts: **Authentication > Sign In / Providers**, turn off **Allow new users to sign up**. (Even if someone did sign up, they couldn't see anything, but there's no reason to allow it.)
6. **Create your admin login:** **Authentication > Users > Add user > Create new user**. Use your email and a strong password, and tick **Auto Confirm User**.
7. **Make that login an admin:** back in **SQL Editor**, run this with your email:

   ```sql
   insert into public.admins (user_id)
   select id from auth.users where email = 'you@example.com'
   on conflict do nothing;
   ```

8. **Copy your keys:** **Project Settings > API** (or **Data API**). Copy the **Project URL** and the **anon / public** key.
   - The anon key is designed to be public. **Never** use the `service_role` / secret key in the website.

9. Open `site/js/config.js` and paste them in:

   ```js
   window.RW_CONFIG = {
     SUPABASE_URL: "https://xxxxxxxx.supabase.co",
     SUPABASE_ANON_KEY: "eyJhbGciOi..."
   };
   ```

Note: on the free plan, Supabase pauses a project after about a week with too little activity, and you get a warning email first. Opening the project in the Supabase dashboard, or regular use of the site, keeps it awake. A paused project can be restored from the dashboard.

## 2. Put the website online

The website is just the `site` folder: plain HTML, CSS, and JavaScript, with no build step.

### Option A: GitHub Pages (recommended, pairs well with Claude Code)

1. Create a free account at https://github.com if you don't have one.
2. Create a new **public** repository called `roadwatch-la-plata`.
3. Upload this whole project folder to it (Claude Code can do this for you, or use **Add file > Upload files** on GitHub).
4. In the repository: **Settings > Pages**. Under **Build and deployment**, choose **Deploy from a branch**, pick the **main** branch and the **/ (root)** folder, and save.
5. After a minute or two, your site is live at `https://<your-username>.github.io/roadwatch-la-plata/site/`.
   (Claude Code can set up a shorter address later if you want one.)

### Option B: Netlify Drop (quickest)

1. Go to https://app.netlify.com/drop and sign up (free).
2. Drag the `site` folder onto the page. You get a live link right away.
3. To update later, drag the folder again from your site's **Deploys** page.

## 3. Check it works (the CR 250 test)

1. Open the live site on your phone.
2. Tap **Report a problem**, drag the map to a spot on CR 250 (East Animas Road), and check that "Nearest road" shows it.
3. Confirm the spot, choose **Pothole**, choose a severity, and submit.
4. Reload the page. The pin should still be there, and tapping it should show Pothole, the severity, and the road.
5. Open `/admin.html` on your site, sign in with your admin login, and check the report appears. Try marking it **Fixed** and **Hide**, and check the public map updates after a reload.

## Admin page

`https://<your-site>/admin.html`

- See every report, including private contact info.
- Change status: Reported, Under review, Fixed.
- **Hide** removes a pin from the public map without deleting it. **Delete** removes it permanently.
- **Copy as CSV** copies the current list, for a spreadsheet or for sending to the county.

## What's protected, and how

- The public can only **list visible reports** and **submit a report**, through two database functions. They have no direct access to any table.
- Contact info goes into a separate table only admins can read. It never appears on the map.
- Defect types, severity, and location are checked by the database, so junk values are rejected.
- Rate limits: 5 reports per connection per 10 minutes, and 300 per 10 minutes overall. The site also slows down rapid repeat submissions and ignores a common kind of bot.
- To apply the limits, the database keeps a scrambled (hashed) form of each reporter's internet address. Admins can't see it. This is basic protection, not bulletproof, so watch the admin page for spam.

## Things to know

- **Map tiles** come from OpenStreetMap's free servers, which have a usage policy for light use. If the site gets heavy traffic, switch to another tile provider by changing one line in `site/js/app.js` (see the project docs on map options).
- **Nearest road names** come from OpenStreetMap's Overpass service, also free and meant for light use. If it's slow or down, reporting still works, just without a road name.
- **The county box is approximate.** It's a rectangle around La Plata County, not the exact county line.
