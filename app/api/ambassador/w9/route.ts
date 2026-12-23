// W-9 for ambassadors. DonutDash keeps one W-9 per person on dd_users
// (the same w9_* columns drivers use), so this is the driver endpoint:
// GET returns the form with the tax ID masked, POST saves it. Any signed-in
// account may use it; a W-9 is required before an ambassador payout.
export { GET, POST } from '@/app/api/driver/w9/route'
export const dynamic = 'force-dynamic'
