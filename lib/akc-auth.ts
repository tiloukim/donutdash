// The signed-in, non-guest DonutDash customer behind a request, for the AKC
// wallet and withdrawal routes. Guests (anonymous sessions) are refused:
// a withdrawal needs an account that can be held to it.

import { createClient, createServiceClient } from '@/lib/supabase/server'

export async function akcCustomer() {
  const supabase = await createClient()
  const { data: { user: authUser } } = await supabase.auth.getUser()
  if (!authUser || authUser.is_anonymous) return null
  const svc = createServiceClient()
  const { data: ddUser } = await svc
    .from('dd_users')
    .select('id, name, phone, role, merged_into')
    .eq('auth_id', authUser.id)
    .maybeSingle()
  if (!ddUser || ddUser.merged_into) return null
  return { svc, user: ddUser as { id: string; name: string | null; phone: string | null; role: string | null } }
}
