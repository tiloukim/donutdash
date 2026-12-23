import type { Metadata } from 'next'
import AmbassadorDashboard from './AmbassadorDashboard'

export const metadata: Metadata = {
  title: 'Ambassador dashboard — DonutDash',
  robots: { index: false, follow: false },
}

export default function Page() {
  return <AmbassadorDashboard />
}
