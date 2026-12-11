# CLAUDE.md — Footcandle Members Portal

Project notes for Claude Code sessions. Keep this file current when architecture,
env vars, tables, or workflows change.

## What this is

The members portal for **Footcandle Film Society** (Western North Carolina), live at
**https://members.footcandle.org**. Owned by Jackson Creative (`Jackson-Creative/footcandle-members-portal`).
Companion app: `Jackson-Creative/footcandle-checkin` (iPad door check-in), which shares the
same Supabase project and the `members` / `events` / `checkins` tables.

It handles: public pages (home, film & community event pages, membership info,
Filmmaker Grant), member login + dashboard, paid joins/renewals via Stripe, and an
admin area (members, screenings, community events, announcements, email queue,
newsletter builder, renewal reminders, membership inquiries).

## Stack

- **Next.js 14** (App Router, `src/app`), React 18, TypeScript (`strict`), Tailwind 3
  (brand colors in `tailwind.config.js`: `brand` `#2a5680`, `brand-dark`, `brand-tint`)
- **Supabase** (project `rcjvdvyaqfpbqjunmqjf`) — auth, Postgres, Storage
- **Stripe** — Checkout (inline `price_data`, no pre-created Prices), webhooks, Billing Portal
- **Brevo** — transactional/broadcast email
- **Vercel** — hosting + Vercel Cron
- Icons: `lucide-react`. Path alias `@/*` → `src/*`.

There are **no tests and no lint config**. Verify changes with `npm run build`
(type-checks) before pushing.

## Commands

```bash
npm install
npm run dev     # http://localhost:3000
npm run build   # production build + type-check
```

Local dev needs `.env.local` (copy `.env.local.example`).

In a Claude Code cloud session, server-side `fetch` won't go through the sandbox's HTTPS
proxy by default, so pages that read Supabase at build/render time come out empty. Run
`npm run build` / `npx next start` with `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt`
to preview with real data.

## Layout

```
src/
  app/
    page.tsx                     public home: compact next screening + row of later Film Society
                                 screenings, then community events; revalidate 60
    film/[id], community/[id]    public detail pages, revalidate 60
    membership, filmmaker-grant-program, newmember   public pages
    login, auth/callback         Supabase auth: magic link or email+password (both offered on /login)
    dashboard                    logged-in member view
    renew (+ RenewForm, success) renew/join; works logged-in OR via signed ?t= link
    admin/                       admin area; layout.tsx gates the UI with isAdmin()
      members, members/[id]      list (sortable) + profile (payments, refunds, email history)
      film-screenings(/manage), community-events, announcements,
      compose, email-queue, newsletter, renewal-reminders,
      membership-inquiries       new-member funnel: invite prospects, import a list, edit invitation text
    api/                         server routes (see below)
  lib/
    supabase.ts        browser client (anon key) + auth helpers
    supabaseConfig.ts  SUPABASE_URL / SUPABASE_ANON with hard-coded fallbacks
    admin.ts           ADMIN_EMAILS allow-list + isAdmin()
    email.ts           Brevo send, branded template, merge fields, audiences, queueEmail()
    stripe.ts          lazy Stripe client + TIERS (regular $50, student $25; Founders are comp)
    renewToken.ts      HMAC-signed member tokens for passwordless /renew?t= links
    benefits.ts        single source of truth for membership benefits copy
    comp.ts            comped (free) members: isComp(), daily end-date notice + expiry
    invite.ts          new-member invitation funnel: editable templates (email_templates),
                       signed /newmember?invite= links, live dues/screenings blocks, 10-day follow-ups
  types/index.ts       Member, CommunityEvent, Event, CheckIn, Announcement
```

## Key patterns (follow these)

- **Access rules (RLS) — `supabase/security-rls.sql`.** The anon key is public, so RLS is the real
  protection. Not signed in: published `film_screenings` / `screening_dates` / `community_events`
  only. Signed-in member: also own `members` rows (by login email) + own `checkins`, `events`,
  published `admin_notes`. Staff listed in `app_staff` (`admin` / `door`): what the admin pages and
  check-in iPads do directly (`is_admin()` / `is_staff()`). Everything else (`email_log`,
  `membership_payments`, `membership_inquiries`, `email_templates`, `stripe_events`) is server-only.
  Poster uploads: admins only. **Server routes that read member data must use `admin()`** (service
  role), never the anon client. New admins must be added to BOTH `NEXT_PUBLIC_ADMIN_EMAILS` and `app_staff`.
- **Reads vs writes.** Browser code reads with the anon key (RLS read policies).
  All writes to member/PII/admin data go through `src/app/api/*` routes using the
  **service-role** key (`SUPABASE_SERVICE_ROLE_KEY`, server-only).
- **API auth.** Client sends `Authorization: Bearer <supabase access token>`. Routes
  resolve the user via `auth.getUser(token)` and check `isAdmin(email)` (see
  `requireUser` / `requireAdmin` in `api/members/route.ts`). Return 401/403 JSON.
  The admin layout check is UI-only — **every admin API route must enforce it too**.
- **Admin allow-list.** `NEXT_PUBLIC_ADMIN_EMAILS` (comma-separated). If empty, admin
  is open to any logged-in user ("setup grace") — make sure it is set in production.
- **Missing env vars fail gracefully**: Stripe/service-role clients are lazy and routes
  return a clear JSON error rather than crashing at import.
- **Cache refresh.** After writes that affect public pages, call `revalidatePath('/')`
  and the relevant `/film/[id]` or `/community/[id]` page.
- **Route header comments.** Each API route starts with a comment block explaining what
  it does, who may call it, and which env vars it needs. Keep that convention.
- **Email.** Queue rows in `email_queue` (drafts are editable; sent rows are locked),
  then send via `sendQueued()`. Audiences (`recipient_filter`): `all_members`,
  `all_active`, `all_expired`, `expired_12mo`, `expired_12mo_not_recent`,
  `expired_last_30`, or explicit `recipient_email` list. Recipients are grouped by email
  (households share an address): the record with the latest membership date is primary (renew
  link, dates) and the greeting names everyone on that address with the primary's status
  ("Dear Nancy and Robert") — see `groupByAddress` in `lib/email.ts`. Merge fields like `{{first_name}}`, `{{expired_date}}`,
  `{{renew_button}}`. Every send writes `email_log` rows per recipient.

## New-member funnel

Prospect → `membership_inquiries` (website form via `/api/membership-interest`, with a hidden
`company` spam trap; or pasted list) → admin reviews and sends the invitation (Membership
Inquiries page → `/api/admin/membership-invites`) → personal `/newmember?invite=<token>` link
pre-fills the form (`/api/invite-context`) → checkout carries `inquiry_id` → webhook marks the
inquiry `joined_at`. Prospects who haven't joined get one follow-up after 10 days. A batch of
invitations can carry a one-time note (inserted after the greeting; not saved, not in follow-ups). The
invitation must contain `{{next_screening}}`: the next *standard monthly* screening, detected as
the soonest non-OBSCURA film that plays on 2+ days.

## "Around Town" area-screenings emails

Recurring promo spotlighting films at OTHER local theaters (Carolina Theater, New State Cinema…),
not Footcandle events. Template: `src/lib/areaScreenings.ts` (`renderAreaScreenings`). Each mailing
is a JSON edition in `email-editions/area-screenings/<date>.json` (films, theater, poster URL,
synopsis, showtimes, notes such as accessibility warnings, online-tickets yes/no, trailer link). Render with
`npx tsx --tsconfig tsconfig.json scripts/area-screenings.ts <edition.json> <outDir>` → `body.html`
(queue `html_body`), `body.txt`, `subject.txt`, `preview.html`. Take posters, synopses and showtimes
from the theaters' own movie pages (their day tabs load per click — read each day). Every edition's opening
paragraph ends with a bold reminder that these aren't Footcandle screenings and membership gives no
free tickets (`DEFAULT_REMINDER`).

## Payments flow (Stripe)

1. `/renew` (existing member — session or `?t=` token) → `POST /api/checkout`;
   `/newmember` (no login) → `POST /api/checkout-new`. Both support a **second person**
   (spouse) in one payment.
2. `POST /api/stripe/webhook` is the **source of truth**: activates/creates member(s),
   stores `stripe_customer_id` / `stripe_subscription_id`, links couples with
   `household_id`, records `membership_payments` (with a pre-payment snapshot), sends
   the confirmation email. Idempotent via the `stripe_events` table.
   Events: `checkout.session.completed`, `invoice.paid`.
3. `POST /api/billing-portal` — member manages card / cancels auto-renew in Stripe.
4. `POST /api/admin/refund` — refunds a payment and restores the snapshot (leaves
   auto-renew alone). Mainly for accidental double payments.
5. In-person renewals: Admin → Members **Renew** (active) / **Reactivate** (lapsed) buttons →
   `PATCH /api/members` with `logRenewal` — extends a year, logs `membership_payments`
   (`in_person`), and emails a thank-you with the new date (`lib/inPersonRenewal.ts`: "Welcome back"
   if lapsed; `notify:false` skips it). Shows in member history.
6. **Dues pending** (`supabase/dues-pending.sql`: `members.dues_pending`, `dues_pending_since`): joined in
   person but hasn't paid. Added via Admin → Members with "Dues pending" ticked — active from the join
   date, renewal a year after — optionally emailed payment instructions (`lib/duesPending.ts`: personal
   `/renew?t=` pay link + next monthly screening for paying at the door). Paying online: the webhook
   settles the dues **without adding a year**. In person: **Mark paid** (`PATCH /api/members`
   `action:'dues_paid'`) clears the flag, logs `in_person`, emails a thank-you. **Resend payment email**
   = `action:'resend_dues'`. No automatic reminders or expiry (by request).
7. **Households** (`lib/household.ts`, existing `members.household_id`; up to 4): couples/families stay
   individual members but pay together. Admin → Members: add up to 4 people at once ("Joining
   together?"), or link/unlink existing members in the edit form (`action:'link_household'` /
   `'unlink_household'`); list shows a 👥 marker. `/api/renew-context` (token or session) returns the
   household; `/renew` shows "Who are you paying for?" (pre-ticks who owes dues, else who's expired or
   renewing within 60 days; comps excluded) and posts `people:[{id,tier}]` to `/api/checkout`, which
   checks each id is in the payer's household and sends `member_ids`/`tiers` metadata. The webhook
   settles exactly those ids (dues-pending keeps its date) and sends ONE confirmation per inbox. Dues
   emails are one per inbox listing everyone owing + total; links carry `&dues=1` so a partner's link
   after everyone paid shows "already paid". Mark paid can cover the whole household.
8. **Welcome email** (`lib/welcomeEmail.ts`): Admin → Add Member for someone already paid or comped,
   with "Send a welcome email" ticked (default) → one email per inbox: membership status per person
   (active-through date, or complimentary), invitations note, their first monthly screening, dashboard
   link. Dues-pending adds get the payment email instead; online joins get the Stripe confirmation;
   Eventive/CSV imports send nothing.

## Scheduled jobs (`vercel.json`)

| Route | Schedule (UTC) | Notes |
|---|---|---|
| `/api/cron/renewal-reminders` | `0 14 * * *` daily | 30- and 7-day reminders; skips live Stripe auto-renew subscribers. Also sends the 10-day invitation follow-ups (`sendInviteFollowups`) and runs comp maintenance (`runCompMaintenance`: 7-day staff notice, expire past `comp_until`) |
| `/api/cron/digest` | `0 14 * * 2` Tuesdays | sends only on the first Tuesday of the month; `?force=1` to test |

Both require `Authorization: Bearer $CRON_SECRET` (Vercel Cron sends it automatically).

## Supabase

Tables used by this app: `members`, `film_screenings`, `screening_dates`
(per-showtime, incl. `closed_captioned`), `community_events`, `admin_notes`
(announcements), `email_queue`, `email_log`, `membership_payments`,
`membership_inquiries` (+ funnel columns `source`, `invited_at`, `followup_sent_at`, `joined_at`),
`email_templates` (editable invitation text), `stripe_events`, `checkins` (+ `events`, owned by the check-in app).
Storage bucket: `film-posters` (public; used for film and community-event posters).

**The full schema / RLS policies are not in this repo.** Changes to tables are made in the
Supabase dashboard. If you add columns, put the SQL in `supabase/<feature>.sql` and tell the
user to run it (e.g. `supabase/membership-invites.sql`). TODO: commit a full schema dump.

`members` is shared with the check-in app, which upserts on `full_name` from Eventive
CSV/sync. Be careful with changes to `members` columns or uniqueness.

`members.joined_on` (+ `joined_on_approx`) is the join date (`supabase/member-join-dates.sql`):
backfilled from the creation time in each Eventive ObjectId (members in the Jul 31–Aug 2, 2020
move into Eventive are flagged approx → shown as "Aug 2020 or earlier"), else first payment.
New rows default to today (Eastern); a before-insert trigger sets it from `eventive_id` for
Eventive-synced members. Admin edits clear the approx flag.

**Comped (free) members** (`supabase/comp-members.sql`): `membership_type = 'Comp'`, status active,
no `renewal_date`, no auto-renew, never sent renewal reminders; optional `comp_until` (blank =
open-ended) and `comp_reason`. The `/api/members` write path enforces this; a comp who pays via
Stripe becomes that paying tier (webhook). A DB trigger (`members_keep_comp`) stops an Eventive
re-import ("Bucket - …" type / null status) from un-comping someone.

## Environment variables

See `.env.local.example`. Set in Vercel → Settings → Environment Variables.

| Var | Scope | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | public | Supabase (publishable key; fallbacks hard-coded) |
| `NEXT_PUBLIC_SITE_URL` | public | absolute links in emails / auth redirects |
| `NEXT_PUBLIC_ADMIN_EMAILS` | public | admin allow-list |
| `SUPABASE_SERVICE_ROLE_KEY` | server | admin writes |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME` | server | email |
| `CRON_SECRET` | server | protects cron routes |
| `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | mixed | payments |
| `RENEW_LINK_SECRET` | server | signs `/renew?t=` links (falls back to `CRON_SECRET`) |

Never commit real secret values. The Supabase publishable key in source is intentional.

## Workflow

- Deploys: Vercel builds from GitHub `main` automatically.
- Claude sessions work on a `claude/*` branch and push there; open a PR only when asked.
- Commit messages follow `Area: what changed` (e.g. `Screenings: per-showtime Closed Captioned flag`).
- After pushing, list any manual steps the user must do (Supabase SQL, Vercel env vars,
  Stripe webhook settings) — the user does those by hand.

## Known gaps / TODO

- No full schema dump in version control (RLS is in `supabase/security-rls.sql`).
- No automated tests or ESLint config.
- `src/types/index.ts` is partial (no types for screenings, email queue, payments).
