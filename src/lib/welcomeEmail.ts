// ════════════════════════════════════════════════════════════════════
// Welcome email for members an admin adds who are already paid up (cash or
// check at the door) or comped — Admin → Members → Add Member with "Send a
// welcome email" ticked. (Dues-pending members get the payment-instructions
// email instead, which includes its own welcome; online joiners get the
// Stripe confirmation.) One email per inbox, greeting everyone added on it.
// Server-only.
// ════════════════════════════════════════════════════════════════════
import { escapeHtml, queueEmail, sendQueued } from '@/lib/email'
import { nextMonthlyScreeningBlock } from '@/lib/invite'
import { firstNameOf, joinNames } from '@/lib/household'

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://members.footcandle.org'
const BRAND = '#2a5680'

type Row = { id: string; email?: string | null; first_name?: string | null; full_name?: string | null; membership_type?: string | null; renewal_date?: string | null }

const isComp = (m: Row) => (m.membership_type || '') === 'Comp'
function longDate(d: string) {
  return new Date(String(d).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
function status(m: Row) {
  if (isComp(m)) return 'complimentary membership — no dues and nothing to renew'
  return m.renewal_date ? `active through ${longDate(m.renewal_date)}` : 'active'
}

// The welcome for one inbox: `people` are everyone just added on that address.
export async function welcomeEmail(people: Row[]) {
  const many = people.length > 1
  const names = joinNames(people.map((m) => firstNameOf(m) || 'there'))
  const allComp = people.every(isComp)
  const anyPaid = people.some((m) => !isComp(m))
  const block = await nextMonthlyScreeningBlock(
    'As a member you get in free — just give your name at the door.',
    'Our next monthly screening will be announced soon — watch your inbox!',
  )
  const membershipHtml = many
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border:1px solid #e6eaef;border-radius:10px;background:#f4f6f9;">` +
      people.map((m, i) => `<tr><td style="padding:10px 16px;${i < people.length - 1 ? 'border-bottom:1px solid #e6eaef;' : ''}font-size:15px;color:#1f2937;"><strong>${escapeHtml(String(m.full_name || ''))}</strong><br/><span style="color:#4b5563;">${escapeHtml(status(m))}</span></td></tr>`).join('') +
      `</table>`
    : `<p style="margin:0 0 16px;">${isComp(people[0])
        ? 'Your membership is <strong>complimentary</strong> &mdash; there are no dues to pay and nothing to renew.'
        : `Your membership is active${people[0].renewal_date ? ` through <strong>${escapeHtml(longDate(people[0].renewal_date))}</strong>` : ''}.`}</p>`
  const subject = 'Welcome to the Footcandle Film Society!'
  const p = (t: string) => `<p style="margin:0 0 16px;">${t}</p>`
  const html =
    p(`Dear ${escapeHtml(names)},`) +
    p(`Welcome to the Footcandle Film Society, and thank you for joining us! We&rsquo;re delighted to have you ${many ? 'as members' : 'as a member'}.`) +
    (many ? p(`Here&rsquo;s your membership information:`) : '') +
    membershipHtml +
    p(`You&rsquo;ll receive email invitations to all of our film screenings and events &mdash; including our monthly members-only screenings, which are free with your membership.`) +
    `<div style="font-size:13px;font-weight:bold;letter-spacing:0.07em;text-transform:uppercase;color:${BRAND};margin:20px 0 4px;">Your first screening as a member</div>` +
    block.html +
    `<div style="height:14px;"></div>` +
    (anyPaid && !allComp ? p(`We&rsquo;ll send ${many ? 'a reminder' : 'you a reminder'} before it&rsquo;s time to renew.`) : '') +
    p(`You can see your membership anytime at <a href="${SITE_URL}/dashboard" style="color:${BRAND};">${SITE_URL.replace(/^https?:\/\//, '')}/dashboard</a> (sign in with this email address). Questions? Just reply to this email.`) +
    `<p style="margin:0;">See you at the movies!<br/>&mdash; Footcandle Film Society</p>`
  const text =
    `Dear ${names},\n\nWelcome to the Footcandle Film Society, and thank you for joining us! We're delighted to have you ${many ? 'as members' : 'as a member'}.\n\n` +
    (many ? people.map((m) => `  - ${m.full_name}: ${status(m)}`).join('\n')
      : isComp(people[0]) ? 'Your membership is complimentary — there are no dues to pay and nothing to renew.' : `Your membership is ${status(people[0])}.`) + '\n\n' +
    `You'll receive email invitations to all of our film screenings and events — including our monthly members-only screenings, which are free with your membership.\n\n` +
    `YOUR FIRST SCREENING AS A MEMBER:\n${block.text}\n\n` +
    (anyPaid && !allComp ? `We'll send a reminder before it's time to renew.\n\n` : '') +
    `See your membership anytime at ${SITE_URL}/dashboard (sign in with this email address).\n\nSee you at the movies!\n— Footcandle Film Society`
  return { subject, html, text }
}

// One welcome per inbox across everyone just added (a household can share one).
export async function sendWelcomeEmails(members: Row[]) {
  const byEmail = new Map<string, Row[]>()
  for (const m of members) {
    const mail = (m.email || '').trim().toLowerCase()
    if (mail) byEmail.set(mail, [...(byEmail.get(mail) || []), m])
  }
  let sent = 0
  for (const [mail, people] of Array.from(byEmail.entries())) {
    const e = await welcomeEmail(people)
    const id = await queueEmail({ email_type: 'welcome', recipient_email: mail, subject: e.subject, body: e.text, html_body: e.html, metadata: { auto: true, member_ids: people.map((m) => m.id) } })
    await sendQueued(id)
    sent++
  }
  return sent
}
