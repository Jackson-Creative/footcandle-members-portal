// ════════════════════════════════════════════════════════════════════
// Households: up to MAX_HOUSEHOLD members linked by members.household_id
// (couples/families). Each person stays an individual member — own type,
// email (shared or not), check-in and renewal date; the household only lets
// them pay together and get one payment email per inbox. Server-only.
// ════════════════════════════════════════════════════════════════════
import { admin } from '@/lib/email'

export const MAX_HOUSEHOLD = 4

export type Tier = 'regular' | 'student'
export const tierOf = (m: { membership_type?: string | null }): Tier => (/student/i.test(m.membership_type || '') ? 'student' : 'regular')
export const isCompMember = (m: { membership_type?: string | null }) => (m.membership_type || '') === 'Comp'

// The member's household (including them), or just them if unlinked.
export async function householdOf(m: any): Promise<any[]> {
  if (!m?.household_id) return m ? [m] : []
  const { data } = await admin().from('members').select('*').eq('household_id', m.household_id)
  const list = data && data.length ? data : [m]
  return list.sort((a: any, b: any) => (a.id === m.id ? -1 : b.id === m.id ? 1 : String(a.full_name || '').localeCompare(String(b.full_name || ''))))
}

// Everyone a renewal-page visitor may pay for: the household of their record,
// plus any other records on the same email address (shared inboxes).
export async function payableFor(m: any): Promise<any[]> {
  const people = new Map<string, any>()
  for (const x of await householdOf(m)) people.set(x.id, x)
  const mail = String(m?.email || '').trim().toLowerCase()
  if (mail) {
    const { data } = await admin().from('members').select('*').eq('email', mail)
    for (const x of data || []) if (!people.has(x.id)) for (const y of await householdOf(x)) people.set(y.id, y)
  }
  return Array.from(people.values()).slice(0, MAX_HOUSEHOLD * 2)
}

// What the renewal page may show about each person (no Stripe ids etc.).
export function publicView(m: any) {
  return {
    id: m.id, full_name: m.full_name, email: m.email || null, membership_type: m.membership_type || null,
    renewal_date: m.renewal_date || null, status: m.status || null, dues_pending: !!m.dues_pending, comp: isCompMember(m),
  }
}

// "Nancy", "Nancy and Robert", "Ann, Bob and Cy"
export function joinNames(names: string[]) {
  const n = names.filter(Boolean)
  return n.length <= 1 ? (n[0] || '') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`
}
export const firstNameOf = (m: any) => String(m.first_name || String(m.full_name || '').trim().split(/\s+/)[0] || '')
