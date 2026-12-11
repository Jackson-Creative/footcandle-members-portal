// Identify who's renewing / paying, so the /renew page can show them — and
// everyone in their household — without a login when they came from an email.
//   GET ?t=<signed member token>              (renewal / dues email links)
//   GET with Authorization: Bearer <session>  (signed in to the portal)
// Returns the member plus their household (public fields only).
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { verifyToken } from '@/lib/renewToken'
import { admin } from '@/lib/email'
import { SUPABASE_URL, SUPABASE_ANON } from '@/lib/supabaseConfig'
import { payableFor, publicView } from '@/lib/household'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return NextResponse.json({ error: 'Server not configured.' }, { status: 500 })
  const t = new URL(req.url).searchParams.get('t')
  let member: any = null
  if (t) {
    const id = verifyToken(t)
    if (!id) return NextResponse.json({ error: 'This renewal link is invalid or expired.' }, { status: 401 })
    const { data } = await admin().from('members').select('*').eq('id', id).maybeSingle()
    member = data
  } else {
    const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
    const { data: u } = bearer ? await createClient(SUPABASE_URL, SUPABASE_ANON).auth.getUser(bearer) : { data: { user: null } }
    const mail = u.user?.email?.trim().toLowerCase()
    if (!mail) return NextResponse.json({ error: 'Please sign in to renew.' }, { status: 401 })
    const { data } = await admin().from('members').select('*').eq('email', mail).order('renewal_date', { ascending: false, nullsFirst: false }).limit(1)
    member = data?.[0] || null
    if (!member) return NextResponse.json({ email: mail, member: null, household: [] })
  }
  if (!member?.email) return NextResponse.json({ error: 'We could not find that membership.' }, { status: 404 })
  const household = (await payableFor(member)).map(publicView)
  return NextResponse.json({ email: member.email, member: publicView(member), household })
}
