// Thank-you email after an in-person renewal (cash/check at a screening),
// sent from Admin → Members' Renew / Reactivate buttons via /api/members.
// "Welcome back" if their membership had lapsed, otherwise "Thank you for
// renewing" — either way with the new renewal date. Written for this one
// person rather than household merge fields, so a spouse on a shared inbox
// isn't thanked for a renewal they didn't make.
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://members.footcandle.org'

function longDate(d: string) {
  return new Date(String(d).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

type Row = { first_name?: string | null; full_name?: string | null; renewal_date?: string | null; status?: string | null }

export function inPersonThanksEmail(m: Row, prev: Row | null) {
  const today = new Date().toISOString().slice(0, 10)
  const lapsed = (prev?.status ?? null) !== 'active' || (!!prev?.renewal_date && String(prev.renewal_date).slice(0, 10) < today)
  const first = String(m.first_name || String(m.full_name || '').trim().split(/\s+/)[0] || 'there')
  const through = m.renewal_date ? longDate(m.renewal_date) : ''
  const subject = lapsed ? 'Welcome back to the Footcandle Film Society!' : 'Thank you for renewing your Footcandle Film Society membership'
  const body = lapsed
    ? `Dear ${first},\n\n` +
      `Thank you for re-joining the Footcandle Film Society! We're so glad to have you back.\n\n` +
      `Your membership is active again${through ? ` and runs through ${through}` : ''}. We'll send you a reminder when it's time to renew.\n\n` +
      `You'll receive email invitations to all of our film screenings and events — including our monthly members-only screenings, which are free with your membership.\n\n` +
      `You can see your membership anytime at ${SITE_URL}/dashboard (sign in with this email address).\n\n` +
      `See you at the movies!\n— Footcandle Film Society`
    : `Dear ${first},\n\n` +
      `Thank you for renewing your Footcandle Film Society membership in person!\n\n` +
      `Your membership now runs through ${through}. We'll send you a reminder when it's time to renew again.\n\n` +
      `You can see your membership anytime at ${SITE_URL}/dashboard (sign in with this email address).\n\n` +
      `See you at the movies!\n— Footcandle Film Society`
  return { subject, body, lapsed }
}
