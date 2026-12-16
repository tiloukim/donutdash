'use client'

/**
 * AKC rewards for shop owners. Shops earn AKC for every completed online
 * order (supabase/akc-shop-rewards.sql); it spends at DonutDash checkout like
 * any AKC and is never withdrawable. Khmer + English via the portal's toggle.
 */

import { useEffect, useState } from 'react'
import { useShopLang } from '@/lib/shop-lang-context'

interface AkcData {
  balance: number
  in_app_usd: number
  market_usd_per_1000: number | null
  rate: number
  shop_total: number
  shop_this_month: number
  shop_orders_this_month: number
  history: { id: string; transaction_type: string; amount: number; description: string | null; created_at: string }[]
}

const T = {
  title: { en: 'AKC Rewards', km: 'រង្វាន់ AKC' },
  subtitle: {
    en: (r: string) => `Your shop earns ${r} for every online order it completes.`,
    km: (r: string) => `ហាងរបស់អ្នកទទួលបាន ${r} សម្រាប់ការបញ្ជាទិញតាមអនឡាញនីមួយៗដែលបានបញ្ចប់។`,
  },
  yourAkc: { en: 'Your AKC', km: 'AKC របស់អ្នក' },
  inApp: { en: 'In DonutDash', km: 'នៅក្នុង DonutDash' },
  offFees: { en: (u: string) => `${u} off fees`, km: (u: string) => `បញ្ចុះថ្លៃសេវា ${u}` },
  market: { en: 'On the market today', km: 'នៅលើទីផ្សារថ្ងៃនេះ' },
  about: { en: (u: string) => `about ${u}`, km: (u: string) => `ប្រហែល ${u}` },
  veryLittle: { en: 'very little', km: 'តិចតួចណាស់' },
  thisMonth: { en: 'Shop rewards this month', km: 'រង្វាន់ហាងខែនេះ' },
  orders: { en: (n: number) => `from ${n} orders`, km: (n: number) => `ពីការបញ្ជាទិញ ${n}` },
  allTime: { en: 'All-time shop rewards', km: 'រង្វាន់ហាងសរុប' },
  howTitle: { en: 'How to use it', km: 'របៀបប្រើ' },
  how: {
    en: 'Order on DonutDash and tick “AKC Rewards” at checkout: 1,000 AKC = $1 off delivery and service fees.',
    km: 'បញ្ជាទិញនៅលើ DonutDash ហើយធីក “AKC Rewards” ពេលទូទាត់៖ 1,000 AKC = $1 បញ្ចុះថ្លៃដឹកជញ្ជូន និងថ្លៃសេវា។',
  },
  note: {
    en: 'AKC is a thank-you bonus, not an investment. Shop rewards stay inside DonutDash and can’t be withdrawn. Your payouts are still paid in dollars.',
    km: 'AKC គឺជាប្រាក់រង្វាន់អរគុណ មិនមែនជាការវិនិយោគទេ។ រង្វាន់ហាងនៅក្នុង DonutDash ហើយមិនអាចដកចេញបានទេ។ ប្រាក់ទូទាត់របស់អ្នកនៅតែបង់ជាដុល្លារ។',
  },
  history: { en: 'History', km: 'ប្រវត្តិ' },
  empty: {
    en: 'No AKC yet. Rewards show up here after your next completed online order.',
    km: 'មិនទាន់មាន AKC ទេ។ រង្វាន់នឹងបង្ហាញនៅទីនេះ បន្ទាប់ពីការបញ្ជាទិញតាមអនឡាញបន្ទាប់របស់អ្នកបានបញ្ចប់។',
  },
  loading: { en: 'Loading…', km: 'កំពុងផ្ទុក…' },
  error: { en: 'Could not load your AKC.', km: 'មិនអាចផ្ទុក AKC របស់អ្នកបានទេ។' },
} as const

const TYPE: Record<string, { en: string; km: string }> = {
  SHOP_EARN: { en: 'Shop reward', km: 'រង្វាន់ហាង' },
  SHOP_REVERSAL: { en: 'Shop reward reversed (order cancelled or refunded)', km: 'រង្វាន់ហាងត្រូវបានដកវិញ' },
  EARN: { en: 'Earned on your own order', km: 'ទទួលបានពីការបញ្ជាទិញរបស់អ្នក' },
  REDEEM: { en: 'Used at checkout', km: 'បានប្រើពេលទូទាត់' },
  REDEEM_RESTORE: { en: 'Returned (order cancelled)', km: 'បានប្រគល់វិញ' },
  REFUND_REVERSAL: { en: 'Reversed after a refund', km: 'ដកវិញក្រោយការសងប្រាក់' },
  CONVERSION: { en: 'Converted from points', km: 'ប្តូរពីពិន្ទុ' },
  ADMIN_ADJUSTMENT: { en: 'Bonus from DonutDash', km: 'ប្រាក់រង្វាន់ពី DonutDash' },
  WITHDRAW: { en: 'Moved to wallet', km: 'ផ្ទេរទៅកាបូប' },
  WITHDRAW_REVERSAL: { en: 'Withdrawal returned', km: 'ការផ្ទេរត្រូវបានប្រគល់វិញ' },
}

const n = (x: number) => Math.round(x).toLocaleString('en-US')
const usd = (x: number) => (x >= 0.01 || x === 0 ? `$${x.toFixed(2)}` : `$${x.toPrecision(2)}`)

export default function ShopAkcPage() {
  const { lang } = useShopLang()
  const [data, setData] = useState<AkcData | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    fetch('/api/shop/akc')
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setData)
      .catch(() => setFailed(true))
  }, [])

  const km = lang === 'km'
  const font = km ? "'Noto Sans Khmer', system-ui, sans-serif" : undefined
  if (failed) return <div style={{ padding: 24, color: '#DC2626' }}>{T.error[lang]}</div>
  if (!data) return <div style={{ padding: 24, color: '#888' }}>{T.loading[lang]}</div>

  const marketUsd = data.market_usd_per_1000 != null ? (data.balance / 1000) * data.market_usd_per_1000 : null
  const card = { background: '#fff', borderRadius: 16, padding: '18px 20px', border: '1px solid #FFE4EF', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' } as const

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', fontFamily: font }}>
      <h1 style={{ fontSize: 24, fontWeight: 800, color: '#1A1A2E', margin: '0 0 4px' }}>{T.title[lang]}</h1>
      <p style={{ fontSize: 14, color: '#666', margin: '0 0 20px' }}>{T.subtitle[lang](`${n(data.rate)} AKC`)}</p>

      <div style={{ background: '#1A1A2E', color: '#fff', borderRadius: 20, padding: '22px 24px', marginBottom: 16 }}>
        <div style={{ fontSize: 14, color: '#D6D3E8', marginBottom: 6 }}>{T.yourAkc[lang]}</div>
        <div style={{ fontSize: 40, fontWeight: 800, lineHeight: 1.1 }}>
          {n(data.balance)} <span style={{ fontSize: 18, color: '#F9A8D4' }}>AKC</span>
        </div>
        <div style={{ display: 'grid', gap: 8, marginTop: 16, paddingTop: 14, borderTop: '1px solid #34345A', fontSize: 15 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <span style={{ color: '#D6D3E8' }}>{T.inApp[lang]}</span>
            <strong>{T.offFees[lang](usd(data.in_app_usd))}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <span style={{ color: '#D6D3E8' }}>{T.market[lang]}</span>
            <strong style={{ color: '#FCD34D' }}>{marketUsd != null ? T.about[lang](usd(marketUsd)) : T.veryLittle[lang]}</strong>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
        <div style={card}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#888', marginBottom: 4 }}>{T.thisMonth[lang]}</div>
          <div style={{ fontSize: 26, fontWeight: 800, color: '#FF1493' }}>+{n(data.shop_this_month)} AKC</div>
          <div style={{ fontSize: 12, color: '#888', marginTop: 4 }}>{T.orders[lang](data.shop_orders_this_month)}</div>
        </div>
        <div style={card}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#888', marginBottom: 4 }}>{T.allTime[lang]}</div>
          <div style={{ fontSize: 26, fontWeight: 800, color: '#1A1A2E' }}>{n(data.shop_total)} AKC</div>
        </div>
      </div>

      <div style={{ ...card, marginBottom: 16 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: '#1A1A2E', marginBottom: 6 }}>{T.howTitle[lang]}</div>
        <p style={{ fontSize: 14, color: '#444', lineHeight: 1.6, margin: 0 }}>{T.how[lang]}</p>
        <p style={{ fontSize: 13, color: '#888', lineHeight: 1.6, margin: '10px 0 0' }}>{T.note[lang]}</p>
      </div>

      <div style={card}>
        <div style={{ fontSize: 15, fontWeight: 700, color: '#1A1A2E', marginBottom: 10 }}>{T.history[lang]}</div>
        {data.history.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 24, color: '#999', fontSize: 14 }}>{T.empty[lang]}</div>
        ) : data.history.map((h) => (
          <div key={h.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '10px 0', borderTop: '1px solid #FFF0F6' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: '#1A1A2E' }}>{TYPE[h.transaction_type]?.[lang] ?? h.transaction_type}</div>
              <div style={{ fontSize: 12, color: '#888' }}>
                {new Date(h.created_at).toLocaleDateString('en-US')}
                {h.transaction_type === 'SHOP_EARN' && h.description ? ` · ${h.description.replace(/^Shop reward: /, '')}` : ''}
              </div>
            </div>
            <div style={{ fontSize: 15, fontWeight: 700, whiteSpace: 'nowrap', color: h.amount > 0 ? '#047857' : '#1A1A2E' }}>
              {h.amount > 0 ? '+' : '−'}{n(Math.abs(h.amount))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
