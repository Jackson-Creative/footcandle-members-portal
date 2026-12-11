// ════════════════════════════════════════════════════════════════════
// "Around Town" email template: spotlights screenings at other theaters in
// the area (not Footcandle Film Society events). Each edition is a small JSON
// spec — see email-editions/area-screenings/ and scripts/area-screenings.ts —
// rendered here into the inner HTML (the send engine adds the branded
// wrapper) plus a plain-text version. {{first_name}} is merged per member.
// ════════════════════════════════════════════════════════════════════
import { escapeHtml } from '@/lib/email'

export type AreaNote = { tone?: 'warning' | 'info'; text: string }
export type AreaShowtime = { date: string; times: string[]; label?: string; room?: string }
export type AreaFilm = {
  title: string
  theater: string
  city: string
  address?: string
  tag?: string                 // e.g. "Silver Screen Sunday"
  poster?: string
  rating?: string              // e.g. "Rated PG"
  runtime?: string             // e.g. "108 min"
  genre?: string
  synopsis: string
  showtimes: AreaShowtime[]
  showtimesNote?: string       // e.g. "All screenings are in the Upstairs theater."
  notes?: AreaNote[]
  tickets: { online: boolean; url?: string; note?: string }
  trailer?: string             // trailer link (e.g. YouTube) → red "Watch the Trailer" button
  infoUrl?: string
}
export type AreaEdition = {
  subject: string
  heading?: string
  subheading?: string
  intro?: string
  films: AreaFilm[]
  reminder?: string            // "not a Footcandle screening" sentence ending the opening paragraph
  disclaimer?: string          // optional small print at the bottom (none by default)
  closing?: string
}

const BRAND = '#2a5680'
const NAVY = '#1e3f5f'
const INK = '#12283f'
// Always part of the opening paragraph: these aren't Footcandle events, and
// membership doesn't get anyone in free.
const DEFAULT_REMINDER = 'Just a reminder: these are not official Footcandle Film Society screenings — they’re movies playing at our local theaters that we want to bring to your attention, so your Footcandle membership does not provide free tickets to any of them.'

const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
const meta = (f: AreaFilm) => [f.rating, f.runtime, f.genre].filter(Boolean).join(' · ')
const timesText = (t: string[]) => t.join(' · ')

function noteHtml(n: AreaNote) {
  const warn = n.tone === 'warning'
  return `<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 10px;"><tr><td style="background:${warn ? '#fff7e6' : '#eaf3fb'};border:1px solid ${warn ? '#f0c96b' : '#b6d4ef'};border-left:5px solid ${warn ? '#e0a422' : '#2a7d8c'};border-radius:8px;padding:11px 14px;font-size:14px;line-height:1.55;color:${warn ? '#7a5200' : '#1f3a4d'};">${warn ? '&#9888;&#65039;&nbsp; ' : ''}${escapeHtml(n.text)}</td></tr></table>`
}

function filmHtml(f: AreaFilm) {
  const where = [f.theater, f.city].filter(Boolean).join(' — ')
  const rows = f.showtimes.map((s, i) =>
    `<tr><td style="padding:10px 14px;${i < f.showtimes.length - 1 ? 'border-bottom:1px solid #e6eaef;' : ''}font-size:15px;line-height:1.45;color:#1f2937;">` +
    `<strong>${escapeHtml(day(s.date))}</strong>${s.label ? ` <span style="display:inline-block;background:#e0a422;color:#fff;font-size:11px;font-weight:bold;letter-spacing:0.03em;border-radius:4px;padding:1px 7px;vertical-align:middle;">${escapeHtml(s.label.toUpperCase())}</span>` : ''}` +
    `<br/><span style="color:${BRAND};font-weight:bold;">${escapeHtml(timesText(s.times))}</span>${s.room ? `<span style="color:#6b7280;"> &middot; ${escapeHtml(s.room)}</span>` : ''}</td></tr>`).join('')
  const tickets = f.tickets.online && f.tickets.url
    ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0 4px;"><tr><td align="center"><a href="${escapeHtml(f.tickets.url)}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;padding:13px 30px;border-radius:8px;">Get Tickets Online</a></td></tr></table>` +
      (f.tickets.note ? `<p style="margin:6px 0 0;text-align:center;font-size:13px;color:#6b7280;">${escapeHtml(f.tickets.note)}</p>` : '')
    : `<table width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0 4px;"><tr><td style="background:#f4f6f9;border:1px dashed #cfd8e3;border-radius:8px;padding:12px 14px;text-align:center;font-size:14px;line-height:1.5;color:#374151;">&#127915;&nbsp; ${escapeHtml(f.tickets.note || 'Tickets are available at the box office.')}</td></tr></table>`
  return `<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 26px;border:1px solid #dbe3ec;border-radius:12px;overflow:hidden;"><tr><td style="padding:0;">` +
    `<div style="background:${NAVY};color:#fff;padding:11px 18px;font-size:13px;font-weight:bold;letter-spacing:0.07em;text-transform:uppercase;">${escapeHtml(where)}${f.tag ? ` <span style="color:#ffd76a;">&middot; ${escapeHtml(f.tag)}</span>` : ''}</div>` +
    `<div style="padding:20px 20px 18px;">` +
    `<h2 style="margin:0 0 4px;text-align:center;font-size:23px;line-height:1.2;color:${INK};">${escapeHtml(f.title.toUpperCase())}</h2>` +
    (meta(f) ? `<p style="margin:0 0 16px;text-align:center;font-size:13px;color:#6b7280;">${escapeHtml(meta(f))}</p>` : '') +
    (f.poster ? `<img src="${escapeHtml(f.poster)}" alt="${escapeHtml(f.title)} — ${escapeHtml(f.theater)}" style="display:block;width:100%;max-width:230px;height:auto;border-radius:8px;margin:0 auto 18px;box-shadow:0 8px 22px rgba(18,40,63,0.22);" />` : '') +
    `<p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:#1f2937;">${escapeHtml(f.synopsis)}</p>` +
    // Name the theater right on the showtimes, so nobody heads to the wrong one.
    `<div style="margin:0 0 8px;line-height:1.4;"><span style="font-size:13px;font-weight:bold;letter-spacing:0.07em;text-transform:uppercase;color:${BRAND};">Showtimes</span>` +
    `<span style="font-size:15px;color:#1f2937;"> at the <strong>${escapeHtml(f.theater)}</strong> &middot; ${escapeHtml(f.city)}</span></div>` +
    `<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 ${f.showtimesNote ? 6 : 14}px;background:#f4f6f9;border:1px solid #e6eaef;border-radius:8px;">${rows}</table>` +
    (f.showtimesNote ? `<p style="margin:0 0 14px;font-size:13px;color:#6b7280;">${escapeHtml(f.showtimesNote)}</p>` : '') +
    (f.notes || []).map(noteHtml).join('') +
    tickets +
    (f.trailer ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0 0;"><tr><td align="center"><a href="${escapeHtml(f.trailer)}" style="display:inline-block;background:#c1121f;color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;padding:13px 30px;border-radius:8px;">&#9654;&nbsp; Watch the Trailer</a></td></tr></table>` : '') +
    (f.infoUrl ? `<p style="margin:12px 0 0;text-align:center;font-size:13px;"><a href="${escapeHtml(f.infoUrl)}" style="color:${BRAND};">More info on the ${escapeHtml(f.theater)} website &rarr;</a>${f.address ? `<br/><span style="color:#6b7280;">${escapeHtml(f.address)}, ${escapeHtml(f.city)}</span>` : ''}</p>` : '') +
    `</div></td></tr></table>`
}

export function renderAreaScreenings(e: AreaEdition): { subject: string; html: string; text: string } {
  const heading = e.heading || 'Around Town at the Movies'
  const sub = e.subheading || 'Screenings we think you’ll love at theaters around the area'
  const intro = e.intro || 'Here are a few films playing at our local theaters that we think Footcandle members will enjoy.'
  const reminder = e.reminder ?? DEFAULT_REMINDER
  const disclaimer = e.disclaimer || ''
  const closing = e.closing || 'See you at the movies! Questions? Email us anytime at info@footcandle.org.'
  const html =
    `<div style="text-align:center;color:${BRAND};font-size:22px;font-weight:bold;letter-spacing:0.08em;text-transform:uppercase;margin-bottom:6px;">${escapeHtml(heading)}</div>` +
    `<p style="margin:0 0 22px;text-align:center;color:#6b7280;font-size:15px;">${escapeHtml(sub)}</p>` +
    `<p style="margin:0 0 16px;">Hi {{first_name}},</p>` +
    `<p style="margin:0 0 24px;">${escapeHtml(intro)}${reminder ? ` <strong>${escapeHtml(reminder)}</strong>` : ''}</p>` +
    e.films.map(filmHtml).join('') +
    (disclaimer ? `<p style="margin:0 0 18px;font-size:13px;color:#6b7280;text-align:center;font-style:italic;">${escapeHtml(disclaimer)}</p>` : '') +
    `<p style="margin:0;text-align:center;font-size:14px;color:#6b7280;">${escapeHtml(closing).replace('info@footcandle.org', `<a href="mailto:info@footcandle.org" style="color:${BRAND};">info@footcandle.org</a>`)}</p>`

  const text = [
    `${heading.toUpperCase()} — ${sub}`, '', 'Hi {{first_name}},', '', reminder ? `${intro} ${reminder}` : intro, '',
    ...e.films.flatMap((f) => [
      `${f.title.toUpperCase()} — ${f.theater}, ${f.city}${f.tag ? ` (${f.tag})` : ''}`,
      ...(meta(f) ? [meta(f)] : []), '', f.synopsis, '', `SHOWTIMES at the ${f.theater}, ${f.city}:`,
      ...f.showtimes.map((s) => `- ${day(s.date)}${s.label ? ` (${s.label})` : ''}: ${timesText(s.times)}${s.room ? ` · ${s.room}` : ''}`),
      ...(f.showtimesNote ? [f.showtimesNote] : []),
      ...(f.notes || []).map((n) => `NOTE: ${n.text}`),
      f.tickets.online && f.tickets.url ? `Get tickets online: ${f.tickets.url}${f.tickets.note ? ` (${f.tickets.note})` : ''}` : `TICKETS: ${f.tickets.note || 'Available at the box office.'}`,
      ...(f.trailer ? [`Watch the trailer: ${f.trailer}`] : []),
      ...(f.infoUrl ? [`More info: ${f.infoUrl}`] : []), '',
    ]),
    ...(disclaimer ? [disclaimer, ''] : []), closing,
  ].join('\n')
  return { subject: e.subject, html, text }
}
