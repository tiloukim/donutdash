// Who may do what in /admin/ambassadors. Pure, so it is unit-tested.
//
//   view   — see applications, ambassadors, performance, campaigns, audit;
//            approve / reject / suspend; manage campaigns.
//            Admin always; a manager only when Role Access grants them the
//            /admin/ambassadors page (dd_role_permissions).
//   money  — change commission rules and levels, create / record / cancel
//            payouts, confirm POS merchants, export earnings.
//            Admin, or a general manager who can view the page.

export const AMBASSADOR_ADMIN_PAGE = '/admin/ambassadors'

const MANAGER_ROLES = ['general_manager', 'field_manager', 'marketing_manager'] as const

export interface AmbassadorAdminAccess {
  view: boolean
  money: boolean
}

export function ambassadorAdminAccess(
  role: string | null | undefined,
  rolesGrantedThePage: readonly string[],
): AmbassadorAdminAccess {
  if (role === 'admin') return { view: true, money: true }
  const isManager = (MANAGER_ROLES as readonly string[]).includes(role ?? '')
  const view = isManager && rolesGrantedThePage.includes(role as string)
  return { view, money: view && role === 'general_manager' }
}
