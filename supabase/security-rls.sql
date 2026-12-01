-- ════════════════════════════════════════════════════════════════════
-- Security: lock down what the PUBLIC key can do (run once in Supabase →
-- SQL Editor; safe to re-run). Both websites ship the public ("publishable")
-- key in their code, so these rules are what actually protect member data.
--
-- After this runs:
--   • Not signed in (anyone on the internet): read PUBLISHED screenings,
--     screening dates and community events — nothing else.
--   • Signed-in member: also their own member record(s) (by login email),
--     their own check-ins, event names, and published announcements.
--   • Staff ('door' role — check-in iPads): read members, events, check-ins;
--     record check-ins and create events.
--   • Staff ('admin' role — the portal's admin pages): everything the admin
--     pages do directly (members, screenings, events, announcements, email
--     queue, poster uploads, check-in CSV import).
--   • The server (service-role key: API routes, cron, Stripe webhook, Eventive
--     sync) bypasses these rules, as before.
--
-- ⚠ BEFORE RUNNING: (1) edit the staff list in step 1, and (2) make sure the
-- check-in iPads have been updated to the version with a sign-in screen and
-- the door account exists — otherwise check-in stops working.
-- ════════════════════════════════════════════════════════════════════

-- 1. Staff list ─────────────────────────────────────────────────────────
-- Who counts as staff, by the email they sign in with. Admins should match
-- NEXT_PUBLIC_ADMIN_EMAILS in Vercel.  EDIT THESE ROWS, then run.
create table if not exists public.app_staff (
  email text primary key,
  role  text not null check (role in ('admin', 'door'))
);
alter table public.app_staff enable row level security;   -- server-only

insert into public.app_staff (email, role) values
  ('alan@footcandle.org',    'admin'),    -- ← replace / add your admin logins
  ('checkin@footcandle.org', 'door')      -- ← the shared check-in iPad login
on conflict (email) do update set role = excluded.role;

do $$ begin
  if not exists (select 1 from public.app_staff where role = 'admin') then
    raise exception 'app_staff has no admin — add at least one admin email in step 1 before running';
  end if;
end $$;

-- 2. Helper functions (security definer so policies can use them cheaply) ─
create or replace function public.my_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_staff where lower(email) = public.my_email())
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_staff where lower(email) = public.my_email() and role = 'admin')
$$;

-- Member ids that belong to the signed-in person (households share an email).
create or replace function public.my_member_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.members where public.my_email() <> '' and lower(email) = public.my_email()
$$;

-- 3. Start clean: drop every existing policy on these tables, enable RLS ──
do $$
declare t text; p record;
begin
  foreach t in array array[
    'members', 'events', 'checkins', 'film_screenings', 'screening_dates', 'community_events',
    'admin_notes', 'email_queue', 'email_log', 'email_templates', 'membership_payments',
    'membership_inquiries', 'stripe_events', 'app_staff'
  ] loop
    if to_regclass('public.' || t) is null then
      raise notice 'skipping missing table %', t;
      continue;
    end if;
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- 4. Policies ───────────────────────────────────────────────────────────
-- members: staff read all; a member reads their own; only admins write
-- directly (check-in CSV import). The portal's member edits go through the
-- server, which isn't affected.
create policy members_read on public.members for select
  using (public.is_staff() or (public.my_email() <> '' and lower(email) = public.my_email()));
create policy members_admin_insert on public.members for insert with check (public.is_admin());
create policy members_admin_update on public.members for update using (public.is_admin()) with check (public.is_admin());
create policy members_admin_delete on public.members for delete using (public.is_admin());

-- events (check-in app's screenings): any signed-in user may read (members see
-- event names in their attendance history); staff create/edit.
create policy events_read on public.events for select using (auth.role() = 'authenticated');
create policy events_staff_write on public.events for all using (public.is_staff()) with check (public.is_staff());

-- checkins: staff read/write; a member reads their own.
create policy checkins_read on public.checkins for select
  using (public.is_staff() or member_id in (select public.my_member_ids()));
create policy checkins_staff_write on public.checkins for all using (public.is_staff()) with check (public.is_staff());

-- Public screening content: anyone reads what's published; admins manage.
create policy film_screenings_read on public.film_screenings for select using (published or public.is_staff());
create policy film_screenings_admin on public.film_screenings for all using (public.is_admin()) with check (public.is_admin());

create policy screening_dates_read on public.screening_dates for select using (
  public.is_staff() or exists (select 1 from public.film_screenings f where f.id = film_screening_id and f.published));
create policy screening_dates_admin on public.screening_dates for all using (public.is_admin()) with check (public.is_admin());

create policy community_events_read on public.community_events for select using (published or public.is_staff());
create policy community_events_admin on public.community_events for all using (public.is_admin()) with check (public.is_admin());

-- Announcements: signed-in members read published ones; admins manage.
create policy admin_notes_read on public.admin_notes for select
  using ((auth.role() = 'authenticated' and published) or public.is_staff());
create policy admin_notes_admin on public.admin_notes for all using (public.is_admin()) with check (public.is_admin());

-- Email queue: admins only (the admin pages read it and add drafts).
create policy email_queue_admin on public.email_queue for all using (public.is_admin()) with check (public.is_admin());

-- email_log, email_templates, membership_payments, membership_inquiries,
-- stripe_events, app_staff: no policies = no access with the public key at
-- all; only the server touches them.

-- 5. Poster storage (film-posters bucket) ─────────────────────────────
-- The bucket stays public for VIEWING images (that's how emails and pages show
-- posters); uploading / replacing / deleting becomes admin-only.
do $$
declare p record; only_posters boolean;
begin
  if to_regclass('storage.objects') is null then return; end if;
  select coalesce(bool_and(id = 'film-posters'), true) into only_posters from storage.buckets;
  for p in select policyname, coalesce(qual, '') || coalesce(with_check, '') as def
             from pg_policies where schemaname = 'storage' and tablename = 'objects' loop
    if only_posters or p.def ilike '%film-posters%' then
      execute format('drop policy %I on storage.objects', p.policyname);
    else
      raise notice 'left storage policy % in place (not specific to film-posters) — review it: %', p.policyname, p.def;
    end if;
  end loop;
end $$;

create policy film_posters_admin_read on storage.objects for select
  using (bucket_id = 'film-posters' and public.is_admin());
create policy film_posters_admin_insert on storage.objects for insert
  with check (bucket_id = 'film-posters' and public.is_admin());
create policy film_posters_admin_update on storage.objects for update
  using (bucket_id = 'film-posters' and public.is_admin()) with check (bucket_id = 'film-posters' and public.is_admin());
create policy film_posters_admin_delete on storage.objects for delete
  using (bucket_id = 'film-posters' and public.is_admin());
