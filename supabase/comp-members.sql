-- Comped (free) memberships (run once in Supabase → SQL Editor). Safe to re-run.
--
-- A comp member is an ACTIVE member with membership_type = 'Comp': no dues, no
-- renewal reminders, no renewal date. comp_until is optional — blank means an
-- open-ended comp; a date means the comp ends then (the daily job marks them
-- expired the day after). comp_reason is a free-text note (Founders, Board…).

alter table public.members
  add column if not exists comp_until date,
  add column if not exists comp_reason text;

-- Convert the Eventive "Bucket - COMP / Founders / GHIC" records into active comps,
-- keeping the bucket name as the reason.
update public.members
   set comp_reason = coalesce(comp_reason, trim(substr(membership_type, length('Bucket - ') + 1))),
       membership_type = 'Comp',
       status = 'active',
       autorenew = false,
       renewal_date = null,
       expired_date = null,
       updated_at = now()
 where membership_type in ('Bucket - COMP', 'Bucket - Founders', 'Bucket - GHIC');

-- Safeguard: an Eventive sync / CSV import must not quietly un-comp anyone.
-- Eventive knows these people as "Bucket - …" with no status, so if an import
-- writes that back, keep them as active comps. Deliberate admin changes (to
-- another type, or to expired/canceled) still go through.
create or replace function public.members_keep_comp() returns trigger
language plpgsql as $$
begin
  if old.membership_type = 'Comp' then
    if new.membership_type like 'Bucket - %' then
      new.membership_type := 'Comp';
    end if;
    if new.membership_type = 'Comp' and new.status is null then
      new.status := old.status;
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists members_keep_comp on public.members;
create trigger members_keep_comp before update on public.members
  for each row execute function public.members_keep_comp();
