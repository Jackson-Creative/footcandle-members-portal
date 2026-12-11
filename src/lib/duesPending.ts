// ════════════════════════════════════════════════════════════════════
// "Dues pending" members: officially joined (active, on the list, at check-
// in) but haven't paid yet — e.g. the card reader was down at a screening.
// Admin → Members adds them with "Dues pending" ticked and can email these
// payment instructions (and resend them by hand). Paying online through the
// personal link settles the dues in the Stripe webhook without adding a
// second year; paying in person = "Mark dues paid". Server-only.
// supabase/dues-pending.sql adds members.dues_pending / dues_pending_since.
// ════════════════════════════════════════════════════════════════════
import { escapeHtml, queueEmail, renderEmail, sendQueued } from '@/lib/email'
import { nextMonthlyScreeningBlock } from '@/lib/invite'
import { signMember } from '@/lib/renewToken'
import { TIERS } from '@/lib/stripe'

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://members.footcandle.org'
const BRAND = '#2a5680'

type Row = { id: string; email?: string | null; first_name?: string | null; full_name?: string | null; membership_type?: string | null; renewal_date?: string | null }

function longDate(d: string) {
  return new Date(String(d).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
const firstName = (m: Row) => String(m.first_name || String(m.full_name || '').trim().split(/\s+/)[0] || 'there')
const isStudent = (m: Row) => /student/i.test(m.membership_type || '')
function duesLine(m: Row) {
  const t = isStudent(m) ? TIERS.student : TIERS.regular
  return `$${t.amount / 100} for a ${isStudent(m) ? 'Student' : 'Regular'} membership`
}

// Payment-instructions email, written for this one person (not household
// merge fields). Returns inner HTML for the queue plus a text version.
export async function duesPendingEmail(m: Row) {
  const first = firstName(m)
  const payUrl = `${SITE_URL}/renew?t=${signMember(m.id)}`
  const through = m.renewal_date ? longDate(m.renewal_date) : ''
  const block = await nextMonthlyScreeningBlock(
    'Prefer to pay in person? Bring your dues to any of these showings and pay at the door — we’ll mark you as paid.',
    'Prefer to pay in person? You can pay your dues at the door at any of our monthly screenings.',
  )
  const subject = 'Welcome to the Footcandle Film Society — paying your membership dues'
  const p = (t: string) => `<p style="margin:0 0 16px;">${t}</p>`
  const html =
    p(`Dear ${escapeHtml(first)},`) +
    p(`Welcome to the Footcandle Film Society, and thank you for joining us! We&rsquo;re delighted to have you as a member.`) +
    p(`We weren&rsquo;t able to take your payment when you joined, so here&rsquo;s how to take care of your annual dues &mdash; <strong>${escapeHtml(duesLine(m))}</strong>.`) +
    `<div style="font-size:13px;font-weight:bold;letter-spacing:0.07em;text-transform:uppercase;color:${BRAND};margin:20px 0 8px;">Pay online</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 6px;"><tr><td align="center"><a href="${payUrl}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-weight:bold;font-size:17px;padding:15px 34px;border-radius:8px;">Pay My Dues Online</a></td></tr></table>` +
    `<p style="margin:0 0 20px;text-align:center;font-size:13px;color:#6b7280;">It takes about a minute &mdash; no password needed. This link is just for you.</p>` +
    `<div style="font-size:13px;font-weight:bold;letter-spacing:0.07em;text-transform:uppercase;color:${BRAND};margin:20px 0 4px;">Or pay at our next screening</div>` +
    block.html +
    `<div style="height:14px;"></div>` +
    p(`Your membership is already active${through ? ` through <strong>${escapeHtml(through)}</strong>` : ''}, and you&rsquo;ll receive email invitations to all of our film screenings and events &mdash; including our monthly members-only screenings, which are free with your membership.`) +
    p(`Questions? Just reply to this email or write to us at info@footcandle.org.`) +
    `<p style="margin:0;">See you at the movies!<br/>&mdash; Footcandle Film Society</p>`
  const text =
    `Dear ${first},\n\nWelcome to the Footcandle Film Society, and thank you for joining us! We're delighted to have you as a member.\n\n` +
    `We weren't able to take your payment when you joined, so here's how to take care of your annual dues — ${duesLine(m)}.\n\n` +
    `PAY ONLINE (about a minute, no password needed): ${payUrl}\n\nOR PAY AT OUR NEXT SCREENING:\n${block.text}\n\n` +
    `Your membership is already active${through ? ` through ${through}` : ''}, and you'll receive email invitations to all of our film screenings and events.\n\n` +
    `Questions? Reply to this email or write to info@footcandle.org.\n\nSee you at the movies!\n— Footcandle Film Society`
  return { subject, html, text, preview: renderEmail(html) }
}

export async function sendDuesPendingEmail(m: Row) {
  if (!m.email) throw new Error('This member has no email address.')
  const e = await duesPendingEmail(m)
  const id = await queueEmail({ email_type: 'dues_pending', recipient_email: m.email, subject: e.subject, body: e.text, html_body: e.html, metadata: { auto: true, member_id: m.id } })
  await sendQueued(id)
}

// Thank-you after "Mark dues paid" (paid in person).
export function duesPaidThanksEmail(m: Row) {
  const through = m.renewal_date ? longDate(m.renewal_date) : ''
  return {
    subject: 'Thank you — your Footcandle Film Society dues are paid',
    body:
      `Dear ${firstName(m)},\n\n` +
      `Thank you for paying your Footcandle Film Society membership dues! You're all set${through ? ` — your membership runs through ${through}` : ''}.\n\n` +
      `You can see your membership anytime at ${SITE_URL}/dashboard (sign in with this email address).\n\n` +
      `See you at the movies!\n— Footcandle Film Society`,
  }
}
