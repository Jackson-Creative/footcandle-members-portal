-- Member join dates (run once in Supabase → SQL Editor). Safe to re-run.
--
-- Adds members.joined_on and fills it in for everyone already on the list:
--   • Eventive members: the date their Eventive membership record was created.
--     Eventive ids are MongoDB ObjectIds, whose first 8 hex digits are the
--     creation time. Footcandle moved its existing members into Eventive on
--     Jul 31 – Aug 2, 2020, so those people are flagged joined_on_approx
--     ("Aug 2020 or earlier") — Eventive has nothing older for them.
--   • Everyone else (joined through the website, or added by hand): their first
--     membership payment, else when their record was last saved.
-- From then on, new members get today's date automatically, and members the
-- Eventive sync adds get the date from their Eventive id.

alter table public.members
  add column if not exists joined_on date,
  add column if not exists joined_on_approx boolean not null default false;

-- Creation date (US Eastern) encoded in an Eventive/Mongo ObjectId.
create or replace function public.eventive_id_date(eid text) returns date
language sql immutable as $$
  select case when eid ~ '^[0-9a-f]{24}$'
    then (to_timestamp(('x' || substr(eid, 1, 8))::bit(32)::bigint) at time zone 'America/New_York')::date
  end
$$;

-- 1. Eventive members.
update public.members
   set joined_on = public.eventive_id_date(eventive_id)
 where joined_on is null and public.eventive_id_date(eventive_id) is not null;

update public.members
   set joined_on_approx = true
 where joined_on between date '2020-07-31' and date '2020-08-02'
   and public.eventive_id_date(eventive_id) = joined_on;

-- 2. Everyone else: first payment, else last-saved date, else the initial import.
update public.members m
   set joined_on = coalesce(
         (select (min(p.created_at) at time zone 'America/New_York')::date
            from public.membership_payments p where p.member_id = m.id),
         (m.updated_at at time zone 'America/New_York')::date,
         date '2026-06-09')
 where m.joined_on is null;

-- 3. Going forward: today's date (Eastern) for new members…
alter table public.members
  alter column joined_on set default ((now() at time zone 'America/New_York')::date);

-- …and the Eventive date for members the Eventive sync / CSV import adds.
create or replace function public.members_set_joined_on() returns trigger
language plpgsql as $$
begin
  if public.eventive_id_date(new.eventive_id) is not null then
    new.joined_on := public.eventive_id_date(new.eventive_id);
    new.joined_on_approx := new.joined_on between date '2020-07-31' and date '2020-08-02';
  end if;
  return new;
end
$$;

drop trigger if exists members_set_joined_on on public.members;
create trigger members_set_joined_on before insert on public.members
  for each row execute function public.members_set_joined_on();
