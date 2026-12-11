-- "Dues pending" members (run once in Supabase → SQL Editor). Safe to re-run.
--
-- Someone who has officially joined (active, on the member list, getting
-- emails, at check-in) but hasn't paid yet. Their year starts the day they
-- joined; paying — online via their personal link, or in person when an admin
-- clicks "Mark dues paid" — clears the flag without adding another year.
alter table public.members
  add column if not exists dues_pending boolean not null default false,
  add column if not exists dues_pending_since date;
