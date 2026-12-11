export interface Member {
  id: string
  eventive_id: string | null
  full_name: string
  first_name: string | null
  last_name: string | null
  email: string | null
  status: 'active' | 'expired' | 'canceled' | null
  renewal_date: string | null
  expired_date: string | null
  autorenew: boolean
  membership_type: string | null
  // Join date (supabase/member-join-dates.sql). joined_on_approx: moved into
  // Eventive with the Aug 2020 batch, so they joined then or earlier.
  joined_on?: string | null
  joined_on_approx?: boolean
  // Comped (free) membership: membership_type 'Comp' (supabase/comp-members.sql).
  // comp_until blank = open-ended; comp_reason e.g. Founders, Board.
  comp_until?: string | null
  comp_reason?: string | null
  // Joined but hasn't paid yet (supabase/dues-pending.sql).
  dues_pending?: boolean
  dues_pending_since?: string | null
  // Couples/families (up to 4) share this id: they can pay together.
  household_id?: string | null
  updated_at: string
}

export interface CommunityEvent {
  id: string
  title: string
  description: string | null
  poster_url: string | null
  event_date: string
  event_time: string | null
  venue: string | null
  location_city: string | null
  address: string | null
  host_org: string | null
  link_url: string | null
  published: boolean
  created_at: string
}

export interface Event {
  id: string
  title: string
  date: string
  venue: string | null
  location_city: string | null
  created_at: string
}

export interface CheckIn {
  id: string
  event_id: string
  member_id: string
  checked_in_at: string
}

export interface Announcement {
  id: string
  body: string
  audience: string
  starts_at: string
  expires_at: string | null
  created_by: string
  created_at: string
}
