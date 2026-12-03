-- RoadWatch La Plata: database setup for Supabase.
-- Paste this whole file into Supabase > SQL Editor > New query, then press Run.
-- It is safe to run more than once.
--
-- How access works:
--  * The public (the "anon" role) has NO direct access to any table.
--  * The public can only call three functions:
--      public_reports()  -> returns visible reports (no contact info, no hidden rows)
--      submit_report()   -> checks and saves a new report, and the optional private contact
--      confirm_report()  -> "Me too": adds one confirmation to a report, once per connection
--  * Only people listed in the "admins" table (signed in via Supabase Auth) can read
--    contact details, change a report's status, hide, or delete reports.

-- ---------- tables ----------

create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  lat         double precision not null check (lat between 36.9 and 37.8),
  lng         double precision not null check (lng between -108.55 and -107.25),
  defect      text not null, -- allowed values: see reports_defect_check below
  severity    text not null check (severity in ('minor','moderate','dangerous')),
  road_name   text check (road_name is null or char_length(road_name) <= 80),
  status      text not null default 'reported' check (status in ('reported','reviewed','fixed')),
  hidden      boolean not null default false,
  ip_hash     text
);

create index if not exists reports_created_idx on public.reports (created_at desc);
create index if not exists reports_ip_idx on public.reports (ip_hash, created_at);

create table if not exists public.report_contacts (
  report_id     uuid primary key references public.reports(id) on delete cascade,
  contact_name  text check (contact_name is null or char_length(contact_name) <= 80),
  contact       text check (contact is null or (
                  char_length(contact) <= 120 and (
                    contact ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
                    or contact ~ '^[0-9+(). -]{7,20}$'))),
  created_at    timestamptz not null default now()
);

create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

-- The list of problem types. Must match site/js/defects.js. Replaced on every
-- run, so adding a problem type here and rerunning this file updates it.
alter table public.reports drop constraint if exists reports_defect_check;
alter table public.reports add constraint reports_defect_check check (defect in (
  'pothole','cracking','uneven_pavement','gravel_washboard','edge_breakup','ruts_soft','dust',
  'flooding','washout','blocked_culvert',
  'rockfall','tree_debris','snow_ice','mud_slump','dead_animal',
  'sign_damaged','striping_faded','signal_out','brush_sightline',
  'guardrail','bridge_concern','other'));

-- When a report was marked fixed. Set automatically (see the trigger below);
-- nobody can set it by hand.
alter table public.reports add column if not exists fixed_at timestamptz;

-- "Me too" confirmations: how many other people say they've seen the same problem.
alter table public.reports add column if not exists confirmations integer not null default 0 check (confirmations >= 0);

create table if not exists public.report_confirmations (
  report_id   uuid not null references public.reports(id) on delete cascade,
  ip_hash     text not null,
  created_at  timestamptz not null default now(),
  primary key (report_id, ip_hash)
);
create index if not exists report_confirmations_ip_idx on public.report_confirmations (ip_hash, created_at);
create index if not exists report_confirmations_created_idx on public.report_confirmations (created_at);

-- ---------- lock everything down ----------

alter table public.reports               enable row level security;
alter table public.report_contacts       enable row level security;
alter table public.admins                enable row level security;
alter table public.report_confirmations  enable row level security;

revoke all on public.reports, public.report_contacts, public.admins, public.report_confirmations from anon, authenticated;

-- ---------- helper: is the signed-in user an admin? ----------

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid());
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- admin access (signed-in admins only) ----------
-- Admins can read every column except the hashed IP address.

grant select (id, created_at, lat, lng, defect, severity, road_name, status, hidden, confirmations, fixed_at) on public.reports to authenticated;
grant update (status, hidden) on public.reports to authenticated;
grant delete on public.reports to authenticated;
grant select on public.report_contacts to authenticated;

drop policy if exists admin_read_reports on public.reports;
create policy admin_read_reports on public.reports for select to authenticated using (public.is_admin());
drop policy if exists admin_update_reports on public.reports;
create policy admin_update_reports on public.reports for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_delete_reports on public.reports;
create policy admin_delete_reports on public.reports for delete to authenticated using (public.is_admin());
drop policy if exists admin_read_contacts on public.report_contacts;
create policy admin_read_contacts on public.report_contacts for select to authenticated using (public.is_admin());

-- ---------- record when a report is marked fixed ----------
-- Marking a report Fixed stamps fixed_at with the time; changing it back to
-- Reported or Under review clears it.

create or replace function public.rw_set_fixed_at()
returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status = 'fixed' and old.status is distinct from 'fixed' then
    new.fixed_at := now();
  elsif new.status <> 'fixed' then
    new.fixed_at := null;
  end if;
  return new;
end;
$$;
revoke all on function public.rw_set_fixed_at() from public, anon, authenticated;

drop trigger if exists reports_set_fixed_at on public.reports;
create trigger reports_set_fixed_at before update of status on public.reports
  for each row execute function public.rw_set_fixed_at();

-- ---------- public function: list visible reports ----------

-- Dropped first because its list of columns grew (confirmations, fixed_at), which
-- "create or replace" can't change.
drop function if exists public.public_reports();
create function public.public_reports()
returns table (id uuid, created_at timestamptz, lat double precision, lng double precision,
               defect text, severity text, road_name text, status text, confirmations integer,
               fixed_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.created_at, r.lat, r.lng, r.defect, r.severity, r.road_name, r.status, r.confirmations, r.fixed_at
  from public.reports r
  where r.hidden = false
  order by r.created_at desc
  limit 3000;
$$;

revoke all on function public.public_reports() from public;
grant execute on function public.public_reports() to anon, authenticated;

-- ---------- public function: submit a report ----------
-- Basic abuse protection: at most 5 reports per connection per 10 minutes,
-- and at most 300 reports from everyone combined per 10 minutes.

create or replace function public.submit_report(
  p_lat double precision,
  p_lng double precision,
  p_defect text,
  p_severity text,
  p_road_name text default null,
  p_contact_name text default null,
  p_contact text default null
)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_headers json;
  v_ip text;
  v_hash text;
  v_id uuid;
  v_name text := nullif(btrim(coalesce(p_contact_name, '')), '');
  v_contact text := nullif(btrim(coalesce(p_contact, '')), '');
begin
  begin
    v_headers := current_setting('request.headers', true)::json;
  exception when others then
    v_headers := null;
  end;
  v_ip := coalesce(v_headers ->> 'cf-connecting-ip', split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1), 'unknown');
  if v_ip = '' then v_ip := 'unknown'; end if;
  v_hash := md5(v_ip || ':roadwatch');

  if (select count(*) from public.reports where ip_hash = v_hash and created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'rate_limit';
  end if;
  if (select count(*) from public.reports where created_at > now() - interval '10 minutes') >= 300 then
    raise exception 'rate_limit';
  end if;

  insert into public.reports (lat, lng, defect, severity, road_name, ip_hash)
  values (p_lat, p_lng, p_defect, p_severity, nullif(btrim(coalesce(p_road_name, '')), ''), v_hash)
  returning id into v_id;

  if v_name is not null or v_contact is not null then
    insert into public.report_contacts (report_id, contact_name, contact) values (v_id, v_name, v_contact);
  end if;

  return v_id;
end;
$$;

revoke all on function public.submit_report(double precision, double precision, text, text, text, text, text) from public;
grant execute on function public.submit_report(double precision, double precision, text, text, text, text, text) to anon, authenticated;

-- ---------- public function: "Me too" ----------
-- Adds one confirmation to a visible, not-yet-fixed report. Each connection
-- counts once per report, the original reporter can't confirm their own
-- report, and there are limits: 20 per connection and 1000 overall per 10 minutes.
-- Returns the report's confirmation count.

create or replace function public.confirm_report(p_id uuid)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_headers json;
  v_ip text;
  v_hash text;
  v_report public.reports%rowtype;
  v_added integer;
begin
  begin
    v_headers := current_setting('request.headers', true)::json;
  exception when others then
    v_headers := null;
  end;
  v_ip := coalesce(v_headers ->> 'cf-connecting-ip', split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1), 'unknown');
  if v_ip = '' then v_ip := 'unknown'; end if;
  v_hash := md5(v_ip || ':roadwatch');

  select * into v_report from public.reports where id = p_id and hidden = false;
  if not found then raise exception 'not_found'; end if;
  if v_report.status = 'fixed' then raise exception 'already_fixed'; end if;
  if v_report.ip_hash = v_hash then raise exception 'own_report'; end if;

  -- Already confirmed from this connection: nothing to add.
  if exists (select 1 from public.report_confirmations where report_id = p_id and ip_hash = v_hash) then
    return v_report.confirmations;
  end if;

  if (select count(*) from public.report_confirmations where ip_hash = v_hash and created_at > now() - interval '10 minutes') >= 20 then
    raise exception 'rate_limit';
  end if;
  if (select count(*) from public.report_confirmations where created_at > now() - interval '10 minutes') >= 1000 then
    raise exception 'rate_limit';
  end if;

  insert into public.report_confirmations (report_id, ip_hash) values (p_id, v_hash) on conflict do nothing;
  get diagnostics v_added = row_count;
  if v_added > 0 then
    update public.reports set confirmations = confirmations + 1 where id = p_id
    returning confirmations into v_report.confirmations;
  end if;
  return v_report.confirmations;
end;
$$;

revoke all on function public.confirm_report(uuid) from public;
grant execute on function public.confirm_report(uuid) to anon, authenticated;

-- ---------- make yourself an admin ----------
-- 1. In Supabase > Authentication > Users, click "Add user" and create a user
--    with your email and a strong password (tick "Auto Confirm User").
-- 2. Replace the email below with yours and run this one statement:
--
--    insert into public.admins (user_id)
--    select id from auth.users where email = 'you@example.com'
--    on conflict do nothing;
