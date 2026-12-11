'use client'

import { useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { MEMBERSHIP_BENEFITS } from '@/lib/benefits'

type Member = { full_name: string; email: string | null; membership_type: string | null; renewal_date: string | null; status: string | null; dues_pending?: boolean }
// A household member as /api/renew-context returns them.
export type Person = Member & { id: string; comp?: boolean }
type Tier = 'regular' | 'student'
type Mode = 'subscription' | 'payment'

const BRAND = '#2a5680'
const INK = '#1f2937'
const MUTED = '#5b6472'

const TIERS: { id: Tier; label: string; price: string; note: string }[] = [
  { id: 'regular', label: 'Regular', price: '$50', note: 'per person / year' },
  { id: 'student', label: 'Student', price: '$25', note: 'per year' },
]

function fmt(s: string | null) {
  if (!s) return null
  const d = new Date(s.slice(0, 10) + 'T00:00:00Z')
  return isNaN(d.getTime()) ? null : d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

const PRICE: Record<Tier, number> = { regular: 50, student: 25 }

export default function RenewForm({ email, token, canceled, member, household = [], fromDuesEmail = false }: { email: string; token?: string; canceled: boolean; member: Member | null; household?: Person[]; fromDuesEmail?: boolean }) {
  // Household mode: 2+ linked members → pay for any of them together.
  const payable = household.filter((p) => !p.comp)
  const householdMode = household.length > 1 && payable.length > 0
  const anyPending = payable.some((p) => p.dues_pending)
  // Pre-tick who's due: anyone owing dues; otherwise anyone expired or renewing
  // within 60 days (a partner due months later stays unticked) — or, if
  // nobody is, the person who opened the page.
  const [picked, setPicked] = useState<Record<string, boolean>>(() => {
    const soon = new Date(); soon.setDate(soon.getDate() + 60)
    const soonStr = soon.toISOString().slice(0, 10)
    const due = (p: Person) => anyPending ? !!p.dues_pending : (p.status !== 'active' || !p.renewal_date || p.renewal_date.slice(0, 10) <= soonStr)
    const ticks = Object.fromEntries(payable.map((p) => [p.id, due(p)]))
    if (!Object.values(ticks).some(Boolean) && payable.length) ticks[payable[0].id] = true
    return ticks
  })
  const [tiers, setTiers] = useState<Record<string, Tier>>(() => Object.fromEntries(payable.map((p) => [p.id, /student/i.test(p.membership_type || '') ? 'student' : 'regular'])))
  const chosen = payable.filter((p) => picked[p.id])
  const [tier, setTier] = useState<Tier>('regular')
  const [mode, setMode] = useState<Mode>('subscription')
  const [addSecond, setAddSecond] = useState(false)
  const [secondName, setSecondName] = useState('')
  const [secondEmail, setSecondEmail] = useState('')
  const [secondTier, setSecondTier] = useState<Tier>('regular')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const total = householdMode ? chosen.reduce((n, p) => n + PRICE[tiers[p.id]], 0) : PRICE[tier] + (addSecond ? PRICE[secondTier] : 0)

  async function checkout() {
    setError('')
    if (householdMode && !chosen.length) { setError('Choose at least one person to pay for.'); return }
    if (!householdMode && addSecond && (!secondName.trim() || !secondEmail.includes('@'))) {
      setError('Please enter the second person’s name and a valid email — or uncheck the second membership.')
      return
    }
    setLoading(true)
    try {
      const { data: sess } = await supabase.auth.getSession()
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sess.session?.access_token || ''}` },
        body: JSON.stringify(householdMode
          ? { mode, token, people: chosen.map((p) => ({ id: p.id, tier: tiers[p.id] })) }
          : { tier, mode, token, second: addSecond ? { name: secondName, email: secondEmail, tier: secondTier } : undefined }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.url) throw new Error(json.error || 'Could not start checkout')
      window.location.href = json.url
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
      setLoading(false)
    }
  }

  const renewalStr = fmt(member?.renewal_date || null)

  // Came from a dues email, but the household's dues are already settled
  // (e.g. a spouse paid for everyone) — don't offer to charge again.
  if (fromDuesEmail && household.length > 0 && !household.some((p) => p.dues_pending)) {
    return (
      <div style={{ background: '#f7f9fc', color: INK, minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <div style={{ maxWidth: 520, textAlign: 'center' }}>
          <img src="/footcandle-logo.png" alt="Footcandle Film Society" style={{ width: 240, maxWidth: '80%', height: 'auto', display: 'block', margin: '0 auto 24px' }} />
          <h1 style={{ fontSize: 26, fontWeight: 800 }}>{household.length > 1 ? 'Your household’s dues are paid' : 'Your dues are paid'} — thank you!</h1>
          <p style={{ marginTop: 14, color: '#4b5563', lineHeight: 1.6 }}>There’s nothing more to pay right now. We’ll see you at the movies!</p>
          <Link href="/" style={{ display: 'inline-block', marginTop: 24, background: BRAND, color: '#fff', fontWeight: 700, padding: '12px 24px', borderRadius: 8, textDecoration: 'none' }}>Back to Footcandle</Link>
        </div>
      </div>
    )
  }

  return (
    <div style={{ background: '#f7f9fc', color: INK, minHeight: '100vh' }}>
      <div style={{ maxWidth: 620, margin: '0 auto', padding: '28px 24px 64px' }}>
        <Link href="/dashboard"><img src="/footcandle-logo.png" alt="Footcandle Film Society" style={{ height: 40, width: 'auto', display: 'block' }} /></Link>

        <h1 style={{ fontSize: 34, fontWeight: 800, marginTop: 32, letterSpacing: '-0.02em' }}>
          {householdMode
            ? (anyPending ? 'Pay your household’s membership dues' : 'Renew your household’s memberships')
            : member ? (member.dues_pending ? `Pay your membership dues, ${member.full_name.split(' ')[0]}.` : `Renew your membership, ${member.full_name.split(' ')[0]}.`) : 'Renew your membership'}
        </h1>
        {householdMode && (
          <p style={{ marginTop: 10, color: MUTED }}>Pay for everyone together in one payment — or just the people you choose. Each person keeps their own membership and renewal date.</p>
        )}
        {!householdMode && member && renewalStr && (member.dues_pending ? (
          <p style={{ marginTop: 10, color: MUTED }}>
            Welcome! Your membership is active through <b style={{ color: BRAND }}>{renewalStr}</b> — paying below settles your dues for this year.
          </p>
        ) : (
          <p style={{ marginTop: 10, color: MUTED }}>
            Your membership {member.status === 'expired' ? 'expired' : 'is set to renew'} on <b style={{ color: BRAND }}>{renewalStr}</b>. Renewing adds another year.
          </p>
        ))}

        {canceled && <div style={{ marginTop: 20, padding: '12px 14px', borderRadius: 8, background: '#fff4e5', color: '#8a5a00', fontSize: 14 }}>Checkout canceled — no charge was made. You can try again below.</div>}

        <h2 style={label}>Your membership includes</h2>
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {MEMBERSHIP_BENEFITS.map((b, i) => (
            <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', color: '#374151', lineHeight: 1.5, fontSize: 15 }}>
              <span style={{ color: BRAND, fontWeight: 800, flex: 'none' }}>✓</span>
              <span>{b}</span>
            </li>
          ))}
        </ul>

        {householdMode ? (
          <>
            <h2 style={label}>Who are you paying for?</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {household.map((p) => {
                const when = fmt(p.renewal_date)
                const note = p.comp ? 'Complimentary membership — nothing to pay'
                  : p.dues_pending ? 'Dues pending'
                  : when ? `${p.status === 'expired' ? 'Expired' : 'Renews'} ${when}` : ''
                return (
                  <div key={p.id} style={{ background: '#fff', border: `1.5px solid ${picked[p.id] && !p.comp ? BRAND : '#dbe3ec'}`, borderRadius: 12, padding: '14px 16px', opacity: p.comp ? 0.6 : 1 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: p.comp ? 'default' : 'pointer' }}>
                      <input type="checkbox" disabled={p.comp} checked={!p.comp && !!picked[p.id]} onChange={(e) => setPicked((x) => ({ ...x, [p.id]: e.target.checked }))} style={{ width: 18, height: 18, accentColor: BRAND }} />
                      <span style={{ fontWeight: 700, color: INK }}>{p.full_name}</span>
                      <span style={{ fontSize: 13, color: p.dues_pending ? '#9a3412' : MUTED, marginLeft: 'auto', textAlign: 'right' }}>{note}</span>
                    </label>
                    {!p.comp && picked[p.id] && (
                      <div style={{ display: 'flex', gap: 8, marginTop: 10, marginLeft: 28, flexWrap: 'wrap' }}>
                        {TIERS.map((t) => (
                          <button key={t.id} onClick={() => setTiers((x) => ({ ...x, [p.id]: t.id }))} style={{ ...pill, ...(tiers[p.id] === t.id ? pillOn : {}) }}>{t.label} · {t.price}</button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </>
        ) : (<>
        <h2 style={label}>Membership</h2>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          {TIERS.map((t) => (
            <button key={t.id} onClick={() => setTier(t.id)} style={{ ...tierCard, ...(tier === t.id ? active : {}) }}>
              <div style={{ fontSize: 15, fontWeight: 700 }}>{t.label}</div>
              <div style={{ fontSize: 26, fontWeight: 800, color: BRAND, marginTop: 4 }}>{t.price}</div>
              <div style={{ fontSize: 12, color: MUTED }}>{t.note}</div>
            </button>
          ))}
        </div>
        </>)}
        <h2 style={label}>Billing</h2>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <button onClick={() => setMode('subscription')} style={{ ...modeCard, ...(mode === 'subscription' ? active : {}) }}>
            <div style={{ fontWeight: 700 }}>Auto-renew yearly</div>
            <div style={{ fontSize: 12.5, color: MUTED, marginTop: 3 }}>Renews automatically each year. Cancel anytime.</div>
          </button>
          <button onClick={() => setMode('payment')} style={{ ...modeCard, ...(mode === 'payment' ? active : {}) }}>
            <div style={{ fontWeight: 700 }}>One-time (one year)</div>
            <div style={{ fontSize: 12.5, color: MUTED, marginTop: 3 }}>Pay for a single year, no auto-charge.</div>
          </button>
        </div>

        <p style={{ ...label, marginBottom: 6 }}>Member Email Address</p>
        <div style={{ padding: '12px 14px', borderRadius: 8, background: '#eef3f8', border: '1px solid #dbe3ec', fontSize: 15, color: INK }}>{email}</div>

        {/* Optional second membership (e.g. a spouse), paid together — not in
            household mode, where the household is already listed above. */}
        {!householdMode && <div style={{ marginTop: 24, padding: 16, background: '#f7f9fc', border: '1px solid #dbe3ec', borderRadius: 10 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontWeight: 600, color: INK }}>
            <input type="checkbox" checked={addSecond} onChange={(e) => setAddSecond(e.target.checked)} />
            Add a second membership (e.g., for a spouse), paid together
          </label>
          {addSecond && (
            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div><label style={s2}>Second person’s name</label><input value={secondName} onChange={(e) => setSecondName(e.target.value)} placeholder="First and last name" style={input} /></div>
              <div><label style={s2}>Second person’s email</label><input type="email" value={secondEmail} onChange={(e) => setSecondEmail(e.target.value)} placeholder="their@email.com" style={input} /></div>
              <div>
                <label style={s2}>Membership type</label>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {TIERS.map((t) => (
                    <button key={t.id} onClick={() => setSecondTier(t.id)} style={{ ...tierCard, flex: '1 1 130px', ...(secondTier === t.id ? active : {}) }}>
                      <div style={{ fontSize: 14, fontWeight: 700 }}>{t.label}</div>
                      <div style={{ fontSize: 20, fontWeight: 800, color: BRAND }}>{t.price}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>}

        {error && <div style={{ marginTop: 16, padding: '12px 14px', borderRadius: 8, background: '#fee2e2', color: '#b1281f', fontSize: 14 }}>{error}</div>}

        <button onClick={checkout} disabled={loading} style={{ ...cta, opacity: loading ? 0.6 : 1 }}>
          {loading ? 'Redirecting to secure checkout…' : `Continue to secure checkout — $${total}${mode === 'subscription' ? '/yr' : ''}`}
        </button>
        <p style={{ fontSize: 12, color: MUTED, marginTop: 14, textAlign: 'center' }}>Payments are processed securely by Stripe. Footcandle never sees your card details.</p>
        <p style={{ marginTop: 18, textAlign: 'center' }}><Link href={token ? '/' : '/dashboard'} style={{ color: BRAND, fontWeight: 600, textDecoration: 'none' }}>{token ? '← Back to Footcandle' : '← Back to my dashboard'}</Link></p>
      </div>
    </div>
  )
}

const label: React.CSSProperties = { fontSize: 13, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.14em', color: MUTED, margin: '32px 0 12px' }
const pill: React.CSSProperties = { padding: '7px 12px', borderRadius: 999, border: '1.5px solid #cfd8e3', background: '#fff', color: INK, fontSize: 13, fontWeight: 600, cursor: 'pointer' }
const pillOn: React.CSSProperties = { borderColor: BRAND, background: '#eef3f8', color: BRAND }
const s2: React.CSSProperties = { fontSize: 13, fontWeight: 600, color: MUTED, marginBottom: 6, display: 'block' }
const input: React.CSSProperties = { width: '100%', padding: '13px 14px', borderRadius: 8, border: '1.5px solid #cfd8e3', background: '#fff', color: INK, fontSize: 15, fontFamily: 'inherit' }
const tierCard: React.CSSProperties = { flex: '1 1 160px', textAlign: 'left', background: '#fff', border: '1.5px solid #dbe3ec', borderRadius: 12, padding: '16px 18px', cursor: 'pointer', color: INK }
const modeCard: React.CSSProperties = { flex: '1 1 200px', textAlign: 'left', background: '#fff', border: '1.5px solid #dbe3ec', borderRadius: 12, padding: '14px 16px', cursor: 'pointer', color: INK }
const active: React.CSSProperties = { borderColor: BRAND, background: '#eef3f8', boxShadow: `0 0 0 1px ${BRAND}` }
const cta: React.CSSProperties = { width: '100%', marginTop: 24, padding: '15px', background: BRAND, color: '#fff', fontWeight: 800, fontSize: 16, border: 'none', borderRadius: 10, cursor: 'pointer' }
