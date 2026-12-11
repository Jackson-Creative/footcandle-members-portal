'use client'

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import type { Member } from '@/types'
import Link from 'next/link'
import { ArrowLeft, Search, Plus, RefreshCw, Trash2, Save, X, CalendarCheck, History, Users } from 'lucide-react'

type Editable = Partial<Member>

const STATUSES = ['active', 'expired', 'canceled'] as const
// 'Comp' = complimentary (free): active, no dues, no renewal date or reminders.
const TYPES = ['Membership', 'Regular', 'Student', 'Comp'] as const
const isComp = (m: { membership_type?: string | null }) => (m.membership_type || '') === 'Comp'
// Lapsed = not active, or still marked active but past their renewal date.
const isLapsed = (m: Member) => m.status !== 'active' || (!!m.renewal_date && m.renewal_date.slice(0, 10) < new Date().toISOString().slice(0, 10))

function ymd(d: Date) {
  return d.toISOString().slice(0, 10)
}
function fmtDate(s: string | null) {
  if (!s) return '—'
  const d = new Date(s.length <= 10 ? s + 'T00:00:00Z' : s)
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-US', { timeZone: 'UTC' })
}
// Members moved into Eventive in the Aug 2020 batch joined then or earlier.
function fmtJoined(m: Member) {
  if (!m.joined_on) return '—'
  return m.joined_on_approx ? 'Aug 2020 or earlier' : fmtDate(m.joined_on)
}
// Renewal extends from the later of today or the current (unexpired) renewal date.
function plusOneYear(current: string | null) {
  const today = ymd(new Date())
  const baseStr = current && current.slice(0, 10) > today ? current.slice(0, 10) : today
  const d = new Date(baseStr + 'T00:00:00Z')
  d.setUTCFullYear(d.getUTCFullYear() + 1)
  return ymd(d)
}

export default function MembersManager() {
  const [members, setMembers] = useState<Member[]>([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [typeFilter, setTypeFilter] = useState<string>('all')
  const [sortKey, setSortKey] = useState<'name' | 'email' | 'joined_on' | 'renewal_date'>('name')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState<Editable>({})
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notifyDues, setNotifyDues] = useState(true) // email payment instructions when adding a dues-pending member
  const [notifyWelcome, setNotifyWelcome] = useState(true) // email a welcome when adding a paid / comped member
  // Extra people joining with the one being added (a household of up to 4).
  const [extras, setExtras] = useState<{ full_name: string; email: string; membership_type: string }[]>([])
  const [linkQuery, setLinkQuery] = useState('') // edit form: find a member to link into this household

  useEffect(() => {
    ;(async () => {
      const user = await supabase.auth.getUser()
      if (!user.data.user) {
        window.location.href = '/login'
        return
      }
      await load()
    })()
  }, [])

  async function load() {
    setLoading(true)
    const { data, error } = await supabase
      .from('members')
      .select('*')
      .order('last_name', { ascending: true, nullsFirst: false })
      .order('full_name', { ascending: true })
    if (error) setMsg({ text: `Error loading members: ${error.message}`, ok: false })
    setMembers((data as Member[]) || [])
    setLoading(false)
  }

  async function apiWrite(method: 'PATCH' | 'POST' | 'DELETE', payload: any) {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token || ''
    const url = method === 'DELETE' ? `/api/members?id=${encodeURIComponent(payload.id)}` : '/api/members'
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: method === 'DELETE' ? undefined : JSON.stringify(payload),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || `${method} failed`)
    return json
  }

  // One-time: reconstruct per-member email history from already-sent broadcasts.
  async function backfillEmailHistory() {
    if (!confirm('Rebuild email history from past sends? This reconstructs which members received earlier broadcasts (approximate) and is safe to run more than once.')) return
    setBusy(true); setMsg(null)
    try {
      const { data } = await supabase.auth.getSession()
      const res = await fetch('/api/admin/backfill-email-log', { method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token || ''}` } })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Backfill failed')
      setMsg({ text: `Email history rebuilt — ${json.inserted} entries added across ${json.processed} past emails.`, ok: true })
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Backfill failed', ok: false }) } finally { setBusy(false) }
  }

  const types = useMemo(
    () => Array.from(new Set(members.map((m) => m.membership_type).filter(Boolean))) as string[],
    [members],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = members.filter((m) => {
      if (statusFilter === 'dues_pending') { if (!m.dues_pending) return false }
      else if (statusFilter !== 'all' && (m.status || '') !== statusFilter) return false
      if (typeFilter !== 'all' && (m.membership_type || '') !== typeFilter) return false
      if (!q) return true
      return (
        (m.full_name || '').toLowerCase().includes(q) ||
        (m.email || '').toLowerCase().includes(q)
      )
    })
    const keyOf = (m: Member) => {
      if (sortKey === 'email') return (m.email || '').toLowerCase()
      if (sortKey === 'renewal_date') return (m.renewal_date || '')
      if (sortKey === 'joined_on') return (m.joined_on || '')
      // name → last name, then first name
      return `${(m.last_name || m.full_name || '').toLowerCase()} ${(m.first_name || '').toLowerCase()}`
    }
    list.sort((a, b) => {
      const av = keyOf(a), bv = keyOf(b)
      const cmp = av < bv ? -1 : av > bv ? 1 : 0
      return sortDir === 'asc' ? cmp : -cmp
    })
    return list
  }, [members, query, statusFilter, typeFilter, sortKey, sortDir])

  function sortBy(key: 'name' | 'email' | 'joined_on' | 'renewal_date') {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortKey(key); setSortDir('asc') }
  }
  const arrow = (key: string) => (sortKey === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '')

  // The Joined column appears once supabase/member-join-dates.sql has been run.
  const hasJoinDates = members.some((m) => 'joined_on' in m)
  const editing = editId ? members.find((m) => m.id === editId) : undefined
  // Comp option appears once supabase/comp-members.sql has been run.
  const hasComp = members.some((m) => 'comp_until' in m)
  // "Dues pending" appears once supabase/dues-pending.sql has been run.
  const hasDues = members.some((m) => 'dues_pending' in m)

  // Switching type: Comp → active, no dues/auto-renew (the comp fields show);
  // Comp → paying → give them a renewal date a year out to start from.
  function setType(t: string) {
    if (t === 'Comp') setForm({ ...form, membership_type: t, status: 'active', autorenew: false, comp_until: form.comp_until ?? '', comp_reason: form.comp_reason ?? '' })
    else setForm({ ...form, membership_type: t, renewal_date: form.renewal_date || plusOneYear(null) })
  }

  const counts = useMemo(() => {
    const c = { active: 0, expired: 0, canceled: 0, other: 0 }
    for (const m of members) {
      if (m.status === 'active') c.active++
      else if (m.status === 'expired') c.expired++
      else if (m.status === 'canceled') c.canceled++
      else c.other++
    }
    return c
  }, [members])

  function startEdit(m: Member) {
    setAdding(false)
    setEditId(m.id)
    setForm({
      full_name: m.full_name,
      email: m.email,
      membership_type: m.membership_type,
      status: m.status,
      renewal_date: m.renewal_date ? m.renewal_date.slice(0, 10) : null,
      expired_date: m.expired_date ? m.expired_date.slice(0, 10) : null,
      autorenew: m.autorenew,
      // Only once the join-date column exists (supabase/member-join-dates.sql).
      // "Aug 2020 or earlier" members start blank, so saving other changes
      // keeps that flag; typing a date replaces it.
      ...('joined_on' in m ? { joined_on: m.joined_on && !m.joined_on_approx ? m.joined_on.slice(0, 10) : '' } : {}),
      ...('comp_until' in m ? { comp_until: m.comp_until ? m.comp_until.slice(0, 10) : '', comp_reason: m.comp_reason || '' } : {}),
      ...('dues_pending' in m ? { dues_pending: !!m.dues_pending } : {}),
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function startAdd() {
    setEditId(null)
    setAdding(true)
    setNotifyDues(true)
    setNotifyWelcome(true)
    setForm({ full_name: '', email: '', membership_type: 'Membership', status: 'active', renewal_date: plusOneYear(null), expired_date: null, autorenew: false })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function cancelForm() {
    setEditId(null)
    setAdding(false)
    setForm({})
    setExtras([])
    setLinkQuery('')
  }

  // Everyone sharing a member's household (including them).
  const householdOf = (m: Member) => (m.household_id ? members.filter((x) => x.household_id === m.household_id) : [m])
  const mergeMembers = (list: Member[]) => setMembers((prev) => {
    const byId = new Map(prev.map((x) => [x.id, x]))
    for (const x of list) byId.set(x.id, x)
    return Array.from(byId.values())
  })

  async function linkHousehold(m: Member) {
    const q = linkQuery.trim().toLowerCase()
    const other = members.find((x) => x.id !== m.id && (`${x.full_name} (${x.email || 'no email'})`.toLowerCase() === q))
    if (!other) { setMsg({ text: 'Pick a member from the list to link with.', ok: false }); return }
    setBusy(true); setMsg(null)
    try {
      const r = await apiWrite('PATCH', { id: m.id, action: 'link_household', otherId: other.id })
      mergeMembers(r.members || [])
      setLinkQuery('')
      setMsg({ text: `Linked ${m.full_name} and ${other.full_name} as a household — they can now pay together.`, ok: true })
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Link failed', ok: false }) } finally { setBusy(false) }
  }

  async function unlinkHousehold(m: Member) {
    if (!confirm(`Remove ${m.full_name} from their household? Their membership isn't changed — they just won't pay together anymore.`)) return
    setBusy(true); setMsg(null)
    try {
      const r = await apiWrite('PATCH', { id: m.id, action: 'unlink_household' })
      mergeMembers(r.members || [])
      setMsg({ text: `${m.full_name} is no longer linked to a household.`, ok: true })
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Update failed', ok: false }) } finally { setBusy(false) }
  }

  async function saveForm() {
    setBusy(true)
    setMsg(null)
    try {
      if (adding) {
        const r = await apiWrite('POST', { member: form, household: extras, notifyDues: !!form.dues_pending && notifyDues, notifyWelcome: !form.dues_pending && notifyWelcome })
        const added = (r.members || [r.member]) as Member[]
        mergeMembers(added)
        const names = added.map((x) => x.full_name)
        const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} as a household` : names[0]
        const what = r.emailKind === 'welcome' ? 'Welcome email sent' : 'Payment instructions emailed'
        const mail = r.emailed ? ` ${what} (${r.emailed} ${r.emailed === 1 ? 'inbox' : 'inboxes'}).` : r.emailError ? ` (The email couldn’t be sent: ${r.emailError})` : ''
        setMsg({ text: `Added ${who}${added[0]?.dues_pending ? ' (dues pending)' : ''}.${mail}`, ok: !r.emailError })
      } else if (editId) {
        const { member } = await apiWrite('PATCH', { id: editId, updates: form })
        setMembers((prev) => prev.map((m) => (m.id === editId ? member : m)))
        setMsg({ text: `Saved ${member.full_name}.`, ok: true })
      }
      cancelForm()
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Save failed', ok: false })
    } finally {
      setBusy(false)
    }
  }

  // In-person renewal / reactivation (paid cash or check at a screening):
  // extends a year from today (or from their current date if still active),
  // logs it in their history, and — unless skipped — emails them a thank-you
  // with the new renewal date ("Welcome back" if they had lapsed).
  async function markRenewed(m: Member) {
    const lapsed = isLapsed(m)
    const newDate = plusOneYear(m.renewal_date)
    const verb = lapsed ? 'Reactivate' : 'Renew'
    if (!confirm(`${verb} ${m.full_name} (paid in person) through ${fmtDate(newDate)}?`)) return
    const notify = !!m.email && confirm(m.email
      ? `Email ${m.email} a ${lapsed ? '“Welcome back”' : '“Thank you for renewing”'} message with their new renewal date?\n\nOK = send the email · Cancel = ${verb.toLowerCase()} without emailing`
      : '')
    setBusy(true)
    setMsg(null)
    try {
      const updates = { renewal_date: newDate, status: 'active', expired_date: null }
      const r = await apiWrite('PATCH', { id: m.id, updates, logRenewal: true, notify })
      const member = r.member as Member
      setMembers((prev) => prev.map((x) => (x.id === m.id ? member : x)))
      const mail = r.emailed ? ` Thank-you email sent to ${member.email}.` : r.emailError ? ` (The thank-you email couldn’t be sent: ${r.emailError})` : notify ? '' : ' No email sent.'
      setMsg({ text: `${member.full_name} ${lapsed ? 'reactivated' : 'renewed'} through ${fmtDate(member.renewal_date)}.${mail}`, ok: !r.emailError })
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : `${verb} failed`, ok: false })
    } finally {
      setBusy(false)
    }
  }

  // Dues pending → paid in person: clears the flag (their year already started
  // when they joined), logs the payment, and emails a thank-you unless skipped.
  async function markDuesPaid(m: Member) {
    const othersOwing = householdOf(m).filter((x) => x.id !== m.id && x.dues_pending)
    let household = false
    if (othersOwing.length) {
      const all = [m, ...othersOwing].map((x) => x.full_name).join(', ')
      household = confirm(`Mark the whole household paid (${all})?\n\nOK = everyone · Cancel = just ${m.full_name}`)
    }
    if (!household && !confirm(`Mark ${m.full_name}'s dues as paid in person?`)) return
    const notify = confirm(`Email a short “Thank you — your dues are paid” note?\n\nOK = send · Cancel = don't email`)
    setBusy(true); setMsg(null)
    try {
      const r = await apiWrite('PATCH', { id: m.id, action: 'dues_paid', notify, household })
      const updated = (r.members || [r.member]) as Member[]
      mergeMembers(updated)
      const mail = r.emailed ? ` Thank-you emailed.` : r.emailError ? ` (The thank-you couldn’t be sent: ${r.emailError})` : ''
      setMsg({ text: `${updated.map((x) => x.full_name).join(' and ')} — dues marked paid.${mail}`, ok: !r.emailError })
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Update failed', ok: false })
    } finally { setBusy(false) }
  }

  async function resendDues(m: Member) {
    if (!m.email || !confirm(`Email the payment instructions to ${m.full_name} (${m.email}) again?`)) return
    setBusy(true); setMsg(null)
    try {
      await apiWrite('PATCH', { id: m.id, action: 'resend_dues' })
      setMsg({ text: `Payment instructions sent to ${m.email}.`, ok: true })
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Email failed', ok: false })
    } finally { setBusy(false) }
  }

  async function removeMember(m: Member) {
    if (!confirm(`Delete ${m.full_name}? This cannot be undone.`)) return
    setBusy(true)
    setMsg(null)
    try {
      await apiWrite('DELETE', { id: m.id })
      setMembers((prev) => prev.filter((x) => x.id !== m.id))
      setMsg({ text: `Deleted ${m.full_name}.`, ok: true })
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Delete failed', ok: false })
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <div style={s.loading}>Loading members…</div>

  return (
    <div style={s.container}>
      <header style={s.header}>
        <Link href="/admin" style={s.backLink}>
          <ArrowLeft size={20} />
          Back to Admin
        </Link>
        <h1 style={{ fontSize: 22 }}>Members</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={backfillEmailHistory} disabled={busy} style={s.ghostHeaderBtn} title="One-time: rebuild per-member email history from past sends">
            <History size={15} /> Rebuild email history
          </button>
          <button onClick={startAdd} style={s.addBtn}>
            <Plus size={16} /> Add Member
          </button>
        </div>
      </header>

      <main style={s.main}>
        {msg && (
          <div style={{ ...s.message, background: msg.ok ? '#d1fae5' : '#fee2e2', color: msg.ok ? '#065f46' : '#7f1d1d' }}>
            {msg.text}
          </div>
        )}

        {(adding || editId) && (
          <div style={s.card}>
            <div style={s.editHead}>
              <h2 style={{ fontSize: 18 }}>{adding ? 'Add Member' : 'Edit Member'}</h2>
              <button onClick={cancelForm} style={s.iconBtn} title="Cancel"><X size={18} /></button>
            </div>
            <div style={s.formGrid}>
              <Field label="Full name">
                <input style={s.input} value={form.full_name ?? ''} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
              </Field>
              <Field label="Email">
                <input style={s.input} value={form.email ?? ''} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </Field>
              <Field label="Membership type">
                <select style={s.input} value={form.membership_type ?? ''} onChange={(e) => setType(e.target.value)}>
                  {TYPES.filter((t) => t !== 'Comp' || hasComp).map((t) => <option key={t} value={t}>{t === 'Comp' ? 'Comp (free — no dues)' : t}</option>)}
                  {form.membership_type && !(TYPES as readonly string[]).includes(form.membership_type) && <option value={form.membership_type}>{form.membership_type}</option>}
                </select>
              </Field>
              <Field label="Status">
                <select style={s.input} value={form.status ?? ''} onChange={(e) => setForm({ ...form, status: e.target.value as any })}>
                  <option value="">—</option>
                  {STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
                </select>
              </Field>
              {hasJoinDates && (
                <Field label="Join date">
                  <input type="date" style={s.input} value={(form.joined_on as string) ?? ''} onChange={(e) => {
                    const joined_on = e.target.value
                    // New member: their year runs from the day they joined.
                    if (adding && joined_on && !isComp(form)) { const d = new Date(joined_on + 'T00:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() + 1); setForm({ ...form, joined_on, renewal_date: ymd(d) }) }
                    else setForm({ ...form, joined_on })
                  }} />
                  <span style={{ display: 'block', marginTop: 4, fontSize: 12, color: '#6b7280' }}>{adding ? 'Leave blank for today' : editing?.joined_on_approx ? 'Currently “Aug 2020 or earlier” — enter a date if you know it' : ''}</span>
                </Field>
              )}
              {isComp(form) ? (
                <>
                  <Field label="Comp through (optional)">
                    <input type="date" style={s.input} value={(form.comp_until as string) ?? ''} onChange={(e) => setForm({ ...form, comp_until: e.target.value })} />
                    <span style={{ display: 'block', marginTop: 4, fontSize: 12, color: '#6b7280' }}>Leave blank for no end date</span>
                  </Field>
                  <Field label="Comp reason (optional)">
                    <input style={s.input} placeholder="e.g. Founders, Board, Volunteer" value={(form.comp_reason as string) ?? ''} onChange={(e) => setForm({ ...form, comp_reason: e.target.value })} />
                  </Field>
                </>
              ) : (
                <Field label="Renewal date">
                  <input type="date" style={s.input} value={(form.renewal_date as string) ?? ''} onChange={(e) => setForm({ ...form, renewal_date: e.target.value })} />
                </Field>
              )}
              <Field label="Expired date">
                <input type="date" style={s.input} value={(form.expired_date as string) ?? ''} onChange={(e) => setForm({ ...form, expired_date: e.target.value })} />
              </Field>
              {hasDues && !isComp(form) && (
                <Field label="Dues">
                  <label style={s.checkboxRow}>
                    <input type="checkbox" checked={!!form.dues_pending} onChange={(e) => setForm({ ...form, dues_pending: e.target.checked })} />
                    <span style={{ fontSize: 14 }}>Dues pending — joined but hasn’t paid yet</span>
                  </label>
                  {adding && form.dues_pending && (
                    <label style={{ ...s.checkboxRow, marginTop: 6 }}>
                      <input type="checkbox" checked={notifyDues && !!form.email} disabled={!form.email} onChange={(e) => setNotifyDues(e.target.checked)} />
                      <span style={{ fontSize: 13, color: form.email ? '#374151' : '#9ca3af' }}>Email them how to pay (online, or at the next screening)</span>
                    </label>
                  )}
                </Field>
              )}
              {!isComp(form) && (
                <Field label="Auto-renew">
                  <label style={s.checkboxRow}>
                    <input type="checkbox" checked={!!form.autorenew} onChange={(e) => setForm({ ...form, autorenew: e.target.checked })} />
                    <span style={{ fontSize: 14 }}>On autopay</span>
                  </label>
                </Field>
              )}
            </div>
            {adding && !form.dues_pending && (
              <label style={{ ...s.checkboxRow, marginTop: 14 }}>
                <input type="checkbox" checked={notifyWelcome && (!!form.email || extras.some((x) => x.email.trim()))} disabled={!form.email && !extras.some((x) => x.email.trim())} onChange={(e) => setNotifyWelcome(e.target.checked)} />
                <span style={{ fontSize: 14 }}>Send a welcome email {isComp(form) ? '(complimentary membership — no dues)' : '(with their renewal date and first screening)'}</span>
              </label>
            )}

            {adding && (
              <div style={s.hhBox}>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}><Users size={15} /> Joining together? (couple / family)</div>
                <div style={{ fontSize: 12.5, color: '#6b7280', marginBottom: 10 }}>Each person becomes their own member with the same join date, renewal date and dues status — linked as a household so they can pay together. Leave an email blank to use the same email as above.</div>
                {extras.map((x, i) => (
                  <div key={i} style={{ display: 'grid', gridTemplateColumns: '1.3fr 1.3fr 1fr auto', gap: 8, marginBottom: 8 }}>
                    <input style={s.input} placeholder="Full name" value={x.full_name} onChange={(e) => setExtras((p) => p.map((y, j) => (j === i ? { ...y, full_name: e.target.value } : y)))} />
                    <input style={s.input} placeholder="Email (blank = same as above)" value={x.email} onChange={(e) => setExtras((p) => p.map((y, j) => (j === i ? { ...y, email: e.target.value } : y)))} />
                    <select style={s.input} value={x.membership_type} onChange={(e) => setExtras((p) => p.map((y, j) => (j === i ? { ...y, membership_type: e.target.value } : y)))}>
                      {TYPES.filter((t) => t !== 'Comp').map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                    <button onClick={() => setExtras((p) => p.filter((_, j) => j !== i))} style={s.iconBtn} title="Remove"><X size={16} /></button>
                  </div>
                ))}
                {extras.length < 3 && (
                  <button onClick={() => setExtras((p) => [...p, { full_name: '', email: '', membership_type: (form.membership_type as string) || 'Membership' }])} style={s.secondaryBtn}>
                    <Plus size={14} /> Add another person to this household
                  </button>
                )}
              </div>
            )}

            {editId && editing && (
              <div style={s.hhBox}>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}><Users size={15} /> Household</div>
                {householdOf(editing).length > 1 ? (
                  <div style={{ fontSize: 14, marginBottom: 10 }}>
                    Linked with {householdOf(editing).filter((x) => x.id !== editing.id).map((x) => x.full_name).join(', ')} — they can pay together.{' '}
                    <button onClick={() => unlinkHousehold(editing)} disabled={busy} style={{ ...s.linkBtn, marginLeft: 4 }}>Remove {editing.full_name} from household</button>
                  </div>
                ) : (
                  <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 10 }}>Not linked to anyone. Link a spouse or family member so they can pay together (up to 4 people).</div>
                )}
                {householdOf(editing).length < 4 && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <input list="member-link-options" style={{ ...s.input, flex: '1 1 280px' }} placeholder="Start typing a member’s name…" value={linkQuery} onChange={(e) => setLinkQuery(e.target.value)} />
                    <datalist id="member-link-options">
                      {members.filter((x) => x.id !== editing.id && (!editing.household_id || x.household_id !== editing.household_id)).map((x) => <option key={x.id} value={`${x.full_name} (${x.email || 'no email'})`} />)}
                    </datalist>
                    <button onClick={() => linkHousehold(editing)} disabled={busy || !linkQuery.trim()} style={s.secondaryBtn}>Link to household</button>
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <button onClick={saveForm} disabled={busy} style={{ ...s.primaryBtn, opacity: busy ? 0.6 : 1 }}>
                <Save size={16} /> {busy ? 'Saving…' : 'Save'}
              </button>
              <button onClick={cancelForm} style={s.secondaryBtn}>Cancel</button>
            </div>
          </div>
        )}

        <div style={s.toolbar}>
          <div style={s.searchWrap}>
            <Search size={16} style={{ color: '#9ca3af' }} />
            <input
              style={s.searchInput}
              placeholder="Search by name or email…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select style={s.select} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">All statuses</option>
            {hasDues && <option value="dues_pending">Dues pending</option>}
            {STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
          </select>
          <select style={s.select} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="all">All types</option>
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <button onClick={load} style={s.secondaryBtn} title="Reload"><RefreshCw size={16} /></button>
        </div>

        <p style={s.summary}>
          {members.length} members · <b style={{ color: '#059669' }}>{counts.active} active</b> · <b style={{ color: '#d97706' }}>{counts.expired} expired</b> · {counts.canceled} canceled{counts.other ? ` · ${counts.other} no status` : ''} — showing {filtered.length}
        </p>

        <div style={s.tableWrap}>
          <table style={s.table}>
            <thead>
              <tr>
                <th style={{ ...s.th, cursor: 'pointer' }} onClick={() => sortBy('name')}>Name (last){arrow('name')}</th>
                <th style={{ ...s.th, cursor: 'pointer' }} onClick={() => sortBy('email')}>Email{arrow('email')}</th>
                <th style={s.th}>Type</th>
                <th style={s.th}>Status</th>
                {hasJoinDates && <th style={{ ...s.th, cursor: 'pointer' }} onClick={() => sortBy('joined_on')}>Joined{arrow('joined_on')}</th>}
                <th style={{ ...s.th, cursor: 'pointer' }} onClick={() => sortBy('renewal_date')}>Renewal{arrow('renewal_date')}</th>
                <th style={s.th}>Auto</th>
                <th style={{ ...s.th, textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((m) => (
                <tr key={m.id} style={{ borderBottom: '1px solid #eee' }}>
                  <td style={s.td}><Link href={`/admin/members/${m.id}`} style={s.nameLink} title="View history & payments">{m.full_name}</Link>{m.household_id && householdOf(m).length > 1 && <span style={s.hhTag} title={`Household: ${householdOf(m).map((x) => x.full_name).join(', ')}`}><Users size={12} /> {householdOf(m).length}</span>}</td>
                  <td style={{ ...s.td, color: '#6b7280' }}>{m.email || '—'}</td>
                  <td style={{ ...s.td, color: '#6b7280' }}>{m.membership_type || '—'}</td>
                  <td style={s.td}><StatusBadge status={m.status} />{m.dues_pending && <span style={s.duesTag} title={m.dues_pending_since ? `Joined ${fmtDate(m.dues_pending_since)} — hasn't paid yet` : 'Hasn’t paid yet'}>Dues pending</span>}</td>
                  {hasJoinDates && <td style={{ ...s.td, color: m.joined_on_approx ? '#6b7280' : undefined, whiteSpace: 'nowrap' }} title={m.joined_on_approx ? 'Moved into Eventive with the Aug 2020 member batch — joined then or earlier' : undefined}>{fmtJoined(m)}</td>}
                  <td style={s.td}>{isComp(m) ? <span style={s.compTag} title={m.comp_reason || undefined}>Comp{m.comp_until ? ` · to ${fmtDate(m.comp_until)}` : ''}</span> : fmtDate(m.renewal_date)}</td>
                  <td style={s.td}>{m.autorenew ? '✓' : ''}</td>
                  <td style={{ ...s.td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {m.dues_pending && (
                      <>
                        <button onClick={() => markDuesPaid(m)} disabled={busy} style={s.renewBtn} title="Paid their dues in person — clear 'dues pending' and email a thank-you">
                          <CalendarCheck size={14} /> Mark paid
                        </button>
                        <button onClick={() => resendDues(m)} disabled={busy || !m.email} style={s.linkBtn} title={m.email ? `Email the payment instructions to ${m.email} again` : 'No email address on file'}>Resend payment email</button>
                      </>
                    )}
                    {!isComp(m) && !m.dues_pending && (
                      <button onClick={() => markRenewed(m)} disabled={busy} style={s.renewBtn} title={isLapsed(m) ? 'Re-joined in person — reactivate for 1 year and email a welcome-back' : 'Paid in person — renew 1 year and email a thank-you'}>
                        <CalendarCheck size={14} /> {isLapsed(m) ? 'Reactivate' : 'Renew'}
                      </button>
                    )}
                    <Link href={`/admin/members/${m.id}`} style={s.linkBtn} title="Payments & email history">History</Link>
                    <button onClick={() => startEdit(m)} style={s.linkBtn}>Edit</button>
                    <button onClick={() => removeMember(m)} style={s.trashBtn} title="Delete"><Trash2 size={14} /></button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td style={{ ...s.td, color: '#9ca3af' }} colSpan={7}>No members match.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label style={s.label}>{label}</label>
      {children}
    </div>
  )
}

function StatusBadge({ status }: { status: string | null }) {
  const map: Record<string, { bg: string; fg: string }> = {
    active: { bg: '#d1fae5', fg: '#065f46' },
    expired: { bg: '#fee2e2', fg: '#7f1d1d' },
    canceled: { bg: '#f3f4f6', fg: '#4b5563' },
  }
  const c = (status && map[status]) || { bg: '#f3f4f6', fg: '#9ca3af' }
  return <span style={{ ...s.badge, background: c.bg, color: c.fg }}>{status || 'none'}</span>
}

const s: Record<string, React.CSSProperties> = {
  hhTag: { display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 6, background: '#e0e7ff', color: '#3730a3', fontSize: 11, fontWeight: 700, borderRadius: 999, padding: '1px 7px', verticalAlign: 'middle' },
  hhBox: { marginTop: 16, padding: 14, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 },
  duesTag: { display: 'inline-block', marginLeft: 6, background: '#ffedd5', color: '#9a3412', fontSize: 11, fontWeight: 700, borderRadius: 999, padding: '2px 8px', whiteSpace: 'nowrap', verticalAlign: 'middle' },
  compTag: { display: 'inline-block', background: '#ede9fe', color: '#5b21b6', fontSize: 12, fontWeight: 700, borderRadius: 999, padding: '2px 9px', whiteSpace: 'nowrap' },
  container: { minHeight: '100vh', background: '#f9fafb' },
  header: { background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)', color: 'white', padding: '20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  backLink: { display: 'flex', alignItems: 'center', gap: 8, color: 'white', textDecoration: 'none', cursor: 'pointer' },
  addBtn: { display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', background: 'rgba(255,255,255,0.2)', color: 'white', border: 'none', borderRadius: 6, cursor: 'pointer', fontWeight: 600 },
  ghostHeaderBtn: { display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px', background: 'rgba(255,255,255,0.12)', color: 'white', border: '1px solid rgba(255,255,255,0.35)', borderRadius: 6, cursor: 'pointer', fontWeight: 600, fontSize: 13 },
  main: { maxWidth: 1100, margin: '32px auto', padding: '0 20px' },
  card: { background: 'white', borderRadius: 12, padding: 24, boxShadow: '0 2px 8px rgba(0,0,0,0.1)', marginBottom: 20 },
  editHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  formGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 },
  label: { display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6, color: '#374151' },
  input: { width: '100%', padding: '9px 10px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 14, fontFamily: 'inherit' },
  checkboxRow: { display: 'flex', alignItems: 'center', gap: 8, padding: '9px 0' },
  toolbar: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 },
  searchWrap: { display: 'flex', alignItems: 'center', gap: 8, background: 'white', border: '1px solid #d1d5db', borderRadius: 8, padding: '0 12px', flex: 1, minWidth: 220 },
  searchInput: { border: 'none', outline: 'none', padding: '10px 0', fontSize: 14, width: '100%', fontFamily: 'inherit' },
  select: { padding: '10px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 14, background: 'white' },
  summary: { color: '#6b7280', fontSize: 13, margin: '4px 2px 14px' },
  tableWrap: { background: 'white', borderRadius: 12, boxShadow: '0 2px 8px rgba(0,0,0,0.08)', overflow: 'hidden', overflowX: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 14 },
  th: { textAlign: 'left', padding: '12px 14px', background: '#f9fafb', borderBottom: '1px solid #e5e7eb', fontWeight: 600, color: '#374151', whiteSpace: 'nowrap' },
  td: { padding: '11px 14px', color: '#1f2937', verticalAlign: 'middle' },
  badge: { display: 'inline-block', padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600 },
  renewBtn: { display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 10px', background: '#ecfdf5', color: '#065f46', border: '1px solid #a7f3d0', borderRadius: 6, cursor: 'pointer', fontSize: 13, marginRight: 8 },
  linkBtn: { background: 'none', border: 'none', color: '#2563eb', cursor: 'pointer', fontSize: 13, fontWeight: 600, marginRight: 8, textDecoration: 'none' },
  nameLink: { color: '#1e3f5f', fontWeight: 600, textDecoration: 'none' },
  trashBtn: { background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', verticalAlign: 'middle' },
  primaryBtn: { display: 'flex', alignItems: 'center', gap: 6, padding: '10px 18px', background: '#059669', color: 'white', border: 'none', borderRadius: 6, fontSize: 14, fontWeight: 600, cursor: 'pointer' },
  secondaryBtn: { display: 'flex', alignItems: 'center', gap: 6, padding: '10px 14px', background: '#e5e7eb', color: '#374151', border: 'none', borderRadius: 6, fontSize: 14, cursor: 'pointer' },
  iconBtn: { background: 'none', border: 'none', cursor: 'pointer', color: '#6b7280' },
  message: { padding: '12px 14px', borderRadius: 8, marginBottom: 16, fontSize: 14 },
  loading: { display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', fontSize: 18, color: '#6b7280' },
}
