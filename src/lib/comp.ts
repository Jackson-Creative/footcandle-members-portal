// ════════════════════════════════════════════════════════════════════
// Comped (free) memberships: membership_type 'Comp', status active, no dues,
// no renewal date, never sent renewal reminders. comp_until is optional —
// blank = open-ended; a date = the comp ends then. Server-only helpers for
// the daily job (supabase/comp-members.sql adds the columns).
// ════════════════════════════════════════════════════════════════════
import { admin, queueEmail, sendQueued } from '@/lib/email'

export const COMP_TYPE = 'Comp'
export function isComp(m: { membership_type?: string | null } | null | undefined) {
  return (m?.membership_type || '') === COMP_TYPE
}

const STAFF_EMAIL = process.env.BREVO_SENDER_EMAIL || 'info@footcandle.org'
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://members.footcandle.org'
function easternToday(offsetDays = 0) {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }))
  d.setDate(d.getDate() + offsetDays)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Daily (from the renewal-reminders cron): give staff a week's notice of comps
// that are ending, and mark comps whose end date has passed as expired.
export async function runCompMaintenance() {
  const db = admin()
  const soon = easternToday(7), today = easternToday()

  const { data: ending } = await db.from('members').select('full_name,email,comp_until,comp_reason')
    .eq('membership_type', COMP_TYPE).eq('status', 'active').eq('comp_until', soon)
  let notified = 0
  if (ending?.length) {
    const lines = ending.map((m: any) => `• ${m.full_name}${m.email ? ` (${m.email})` : ''}${m.comp_reason ? ` — ${m.comp_reason}` : ''}`).join('\n')
    const body = `These complimentary memberships end in 7 days (${soon}):\n\n${lines}\n\nTo keep someone comped, extend their "Comp through" date (or clear it) in Admin → Members. Otherwise they'll be marked expired after that date.\n\n${SITE_URL}/admin/members`
    try {
      const id = await queueEmail({ email_type: 'comp_ending', recipient_email: STAFF_EMAIL, subject: `Comp memberships ending ${soon} (${ending.length})`, body, metadata: { auto: true } })
      await sendQueued(id)
      notified = ending.length
    } catch { /* notice is best-effort */ }
  }

  const { data: expired, error } = await db.from('members').select('id,comp_until')
    .eq('membership_type', COMP_TYPE).eq('status', 'active').lt('comp_until', today)
  if (error) throw new Error(error.message)
  for (const m of expired || []) {
    await db.from('members').update({ status: 'expired', expired_date: m.comp_until, updated_at: new Date().toISOString() }).eq('id', m.id)
  }
  return { endingSoon: notified, expired: (expired || []).length }
}
