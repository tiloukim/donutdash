import type { Metadata } from 'next'
import AmbassadorLanding from './AmbassadorLanding'

export const metadata: Metadata = {
  title: 'DonutDash Ambassadors — share donuts, earn rewards',
  description: 'Become a DonutDash ambassador: invite friends and local donut shops with your own link and earn for every new customer and shop you bring in.',
  alternates: { canonical: '/ambassador' },
}

export default function AmbassadorPage() {
  return <AmbassadorLanding />
}
