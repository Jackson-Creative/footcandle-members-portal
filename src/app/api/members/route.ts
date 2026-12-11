// ════════════════════════════════════════════════════════════════════
// Admin member writes — server-side, service-role. Member records are PII
// and this table is our source of truth, so writes never happen with the
// public anon key in the browser. Reads still use the anon read policy
// client-side; only create/update/delete route through here.
//
// Requires env var SUPABASE_SERVICE_ROLE_KEY (set in Vercel + .env.local).
// Every write requires a valid logged-in Supabase session (bearer token).
// TODO: once real admin roles exist, check role here, not just "logged in".
// ════════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { SUPABASE_URL, SUPABASE_ANON } from '@/lib/supabaseConfig'
import { isAdmin } from '@/lib/admin'
import { COMP_TYPE } from '@/lib/comp'
import { queueEmail, sendQueued } from '@/lib/email'
import { inPersonThanksEmail } from '@/lib/inPersonRenewal'
import { duesPaidThanksEmail, sendDuesPendingEmail } from '@/lib/duesPending'

const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY

// Fields an admin may set. Anything else in the payload is ignored.
const EDITABLE = [
  'full_name', 'first_name', 'last_name', 'email',
  'status', 'renewal_date', 'expired_date', 'autorenew', 'membership_type', 'joined_on',
  'comp_until', 'comp_reason', 'dues_pending',
] as const

function admin() {
  return createClient(SUPABASE_URL, SERVICE!, { auth: { persistSession: false } })
}

async function requireUser(req: NextRequest) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!token) return null
  const { data } = await createClient(SUPABASE_URL, SUPABASE_ANON).auth.getUser(token)
  return data.user
}

// Require a logged-in admin. Returns a NextResponse to short-circuit on failure,
// or null when the caller is an allowed admin.
async function requireAdmin(req: NextRequest) {
  const user = await requireUser(req)
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  if (!isAdmin(user.email)) return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  return null
}

function clean(input: Record<string, any>) {
  const out: Record<string, any> = {}
  for (const k of EDITABLE) if (k in input) out[k] = input[k] === '' ? null : input[k]
  // Join date is never blanked (a new member falls back to today via the DB
  // default); an admin-entered date is exact, so it clears the "or earlier" flag.
  if ('joined_on' in out) {
    if (!out.joined_on) delete out.joined_on
    else out.joined_on_approx = false
  }
  // Comps pay nothing: no renewal date, no auto-renew. Leaving Comp clears the
  // comp fields (a paying member gets a renewal date from the form instead).
  if (out.membership_type === COMP_TYPE) {
    out.renewal_date = null
    out.autorenew = false
    if (!out.status) out.status = 'active'
    if ('dues_pending' in input) out.dues_pending = false
  } else if ('membership_type' in out) {
    out.comp_until = null
    out.comp_reason = null
  }
  // Dues pending: remember when it started; clearing it clears the date.
  if ('dues_pending' in out) {
    out.dues_pending = !!out.dues_pending
    if (!out.dues_pending) out.dues_pending_since = null
  }
  return out
}

function guard() {
  if (!SERVICE) {
    return NextResponse.json(
      { error: 'Server is missing SUPABASE_SERVICE_ROLE_KEY. Add it in Vercel → Settings → Environment Variables (and .env.local for local dev), then redeploy.' },
      { status: 500 },
    )
  }
  return null
}

// Update one member by id. Pass logRenewal:true (the "Renew" / "Reactivate"
// buttons) to also record an in-person renewal in membership_payments as an
// audit entry and email the member a thank-you with their new renewal date
// (pass notify:false to skip the email).
export async function PATCH(req: NextRequest) {
  const g = guard(); if (g) return g
  const denied = await requireAdmin(req); if (denied) return denied
  const { id, updates, logRenewal, notify, action } = await req.json().catch(() => ({}))
  if (id && action) return duesAction(id, action, notify)
  if (!id || !updates) return NextResponse.json({ error: 'id and updates are required' }, { status: 400 })

  // Snapshot the pre-renewal state for the audit record.
  let prev: any = null
  if (logRenewal) {
    const { data: before } = await admin().from('members').select('status,renewal_date,expired_date,autorenew,membership_type').eq('id', id).maybeSingle()
    prev = before
  }

  const patch: Record<string, any> = { ...clean(updates), updated_at: new Date().toISOString() }
  // Newly marked dues-pending (from the edit form): start the clock today.
  if (patch.dues_pending === true) {
    const { data: cur } = await admin().from('members').select('dues_pending').eq('id', id).maybeSingle()
    if (!cur?.dues_pending) patch.dues_pending_since = todayStr()
    else delete patch.dues_pending
  }
  const { data, error } = await admin().from('members').update(patch).eq('id', id).select().single()
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  if (logRenewal && data) {
    // Best-effort: an in-person renewal is cash/check at the door — no Stripe
    // charge and no known amount, so we just log the event for the history.
    try {
      await admin().from('membership_payments').insert({
        member_id: id, email: data.email, billing_reason: 'in_person', is_subscription: false,
        membership_type: data.membership_type || prev?.membership_type || null, amount_cents: null,
        prev_status: prev?.status ?? null, prev_renewal_date: prev?.renewal_date ?? null, prev_expired_date: prev?.expired_date ?? null, prev_autorenew: prev?.autorenew ?? null,
        new_status: data.status ?? null, new_renewal_date: data.renewal_date ?? null, new_expired_date: data.expired_date ?? null, new_autorenew: data.autorenew ?? null,
      })
    } catch { /* audit log is best-effort */ }
  }

  // Thank-you email (best-effort: the renewal itself has already been saved).
  let emailed = false, emailError: string | null = null
  if (logRenewal && data?.email && notify !== false) {
    try { await sendInPersonThanks(data, prev); emailed = true }
    catch (e) { emailError = e instanceof Error ? e.message : 'Email failed' }
  }
  return NextResponse.json({ member: data, emailed, emailError })
}

// After an in-person renewal: email the member a thank-you with their new
// renewal date (text in lib/inPersonRenewal).
async function sendInPersonThanks(m: any, prev: any) {
  const { subject, body, lapsed } = inPersonThanksEmail(m, prev)
  const qid = await queueEmail({ email_type: 'renewal_confirmation', recipient_email: m.email, subject, body, metadata: { auto: true, in_person: true, reactivated: lapsed, member_id: m.id } })
  await sendQueued(qid)
}

// Create a new member (e.g. a walk-up who joined in person).
export async function POST(req: NextRequest) {
  const g = guard(); if (g) return g
  const denied = await requireAdmin(req); if (denied) return denied
  const { member, notifyDues } = await req.json().catch(() => ({}))
  if (!member?.full_name) return NextResponse.json({ error: 'full_name is required' }, { status: 400 })
  const row: Record<string, any> = { ...clean(member), updated_at: new Date().toISOString() }
  // Joined but hasn't paid: an active member from today, a year from today.
  if (row.dues_pending) {
    row.status = 'active'
    row.dues_pending_since = todayStr()
    if (!row.renewal_date) row.renewal_date = plusYearFromToday()
  }
  const { data, error } = await admin().from('members').insert(row).select().single()
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  let emailed = false, emailError: string | null = null
  if (data?.dues_pending && notifyDues && data.email) {
    try { await sendDuesPendingEmail(data); emailed = true }
    catch (e) { emailError = e instanceof Error ? e.message : 'Email failed' }
  }
  return NextResponse.json({ member: data, emailed, emailError })
}

function todayStr() { return new Date().toISOString().slice(0, 10) }
function plusYearFromToday() { const d = new Date(todayStr() + 'T00:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.toISOString().slice(0, 10) }

// Dues-pending actions (Admin → Members):
//   'dues_paid'   — paid in person: clear the flag (no extra year), log the
//                   payment in their history, email a thank-you unless notify:false
//   'resend_dues' — email the payment instructions again
async function duesAction(id: string, action: string, notify: unknown) {
  const { data: m } = await admin().from('members').select('*').eq('id', id).maybeSingle()
  if (!m) return NextResponse.json({ error: 'Member not found' }, { status: 404 })
  if (action === 'resend_dues') {
    try { await sendDuesPendingEmail(m) }
    catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Email failed' }, { status: 502 }) }
    return NextResponse.json({ member: m, emailed: true })
  }
  if (action !== 'dues_paid') return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  const { data, error } = await admin().from('members')
    .update({ dues_pending: false, dues_pending_since: null, status: 'active', updated_at: new Date().toISOString() })
    .eq('id', id).select().single()
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  try {
    await admin().from('membership_payments').insert({
      member_id: id, email: data.email, billing_reason: 'in_person', is_subscription: false,
      membership_type: data.membership_type || null, amount_cents: null,
      prev_status: m.status ?? null, prev_renewal_date: m.renewal_date ?? null, prev_expired_date: m.expired_date ?? null, prev_autorenew: m.autorenew ?? null,
      new_status: data.status ?? null, new_renewal_date: data.renewal_date ?? null, new_expired_date: data.expired_date ?? null, new_autorenew: data.autorenew ?? null,
    })
  } catch { /* audit log is best-effort */ }
  let emailed = false, emailError: string | null = null
  if (data.email && notify !== false) {
    try {
      const t = duesPaidThanksEmail(data)
      const qid = await queueEmail({ email_type: 'renewal_confirmation', recipient_email: data.email, subject: t.subject, body: t.body, metadata: { auto: true, in_person: true, dues_paid: true, member_id: id } })
      await sendQueued(qid); emailed = true
    } catch (e) { emailError = e instanceof Error ? e.message : 'Email failed' }
  }
  return NextResponse.json({ member: data, emailed, emailError })
}

// Delete a member by id (?id=...).
export async function DELETE(req: NextRequest) {
  const g = guard(); if (g) return g
  const denied = await requireAdmin(req); if (denied) return denied
  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  const { error } = await admin().from('members').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ ok: true })
}
