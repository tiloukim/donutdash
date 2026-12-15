'use client'

import { Fragment, useEffect, useState } from 'react'
import Link from 'next/link'
import { SHOP_COMMISSION_RATE, MIN_COMMISSION_RATE, MAX_COMMISSION_RATE, SERVICE_FEE_RATE } from '@/lib/constants'

interface Shop {
  id: string
  shop_number: number
  name: string
  city: string
  is_active: boolean
  is_claimed?: boolean
  payout_ready?: boolean
  pos_enabled?: boolean
  surprise_only?: boolean
  rewards_enabled?: boolean
  rating: number
  review_count: number
  commission_pct: number
  service_fee_pct: number
  delivery_fee: number
  pos_card_fee: number
  /** Percentage the processor charges the shop on card volume (merchant
   *  cost, not DonutDash revenue). Pairs with the flat pos_card_fee. */
  pos_card_fee_pct?: number
  min_order: number
  tax_rate: number
  cash_discount_pct: number
  pricing_mode: 'standard' | 'cash_discount' | 'dual_pricing'
  /** Customer-facing card surcharge. Optional because the API strips both
   *  fields for non-admin viewers — managers never receive them. */
  card_surcharge_pct?: number
  card_surcharge_mode?: 'none' | 'terminal' | 'pos'
  is_sponsored?: boolean
  sponsor_rank?: number
  sponsor_headline?: string | null
  sponsor_banner_url?: string | null
  sponsor_expires_at?: string | null
  created_at: string
  owner: { id: string; name: string; email: string; phone: string | null } | null
}

const EDITABLE_FIELDS = ['commission_pct', 'service_fee_pct', 'tax_rate', 'cash_discount_pct', 'pos_card_fee', 'pos_card_fee_pct', 'pricing_mode', 'card_surcharge_pct', 'card_surcharge_mode', 'delivery_fee', 'min_order', 'is_sponsored', 'sponsor_rank', 'sponsor_headline', 'sponsor_banner_url', 'sponsor_expires_at'] as const

type ShopAccess = 'pos' | 'online' | 'surprise'

function accessOf(shop?: Pick<Shop, 'pos_enabled' | 'surprise_only'>): ShopAccess {
  if (shop?.surprise_only) return 'surprise'
  return shop?.pos_enabled === false ? 'online' : 'pos'
}

const ACCESS_LABEL: Record<ShopAccess, string> = {
  pos: 'Full POS',
  online: 'Online only',
  surprise: 'Surprise Boxes only',
}
const ACCESS_BG: Record<ShopAccess, string> = { pos: '#EEF2FF', online: '#F0FDF4', surprise: '#FFF0F7' }
const ACCESS_FG: Record<ShopAccess, string> = { pos: '#4338CA', online: '#15803D', surprise: '#DB2777' }

export default function AdminShops() {
  const [shops, setShops] = useState<Shop[]>([])
  const [originalShops, setOriginalShops] = useState<Shop[]>([])
  const [loading, setLoading] = useState(true)
  const [toggling, setToggling] = useState<string | null>(null)
  const [togglingPos, setTogglingPos] = useState<string | null>(null)
  const [togglingRewards, setTogglingRewards] = useState<string | null>(null)
  const [savingAll, setSavingAll] = useState(false)
  const [uploadingBanner, setUploadingBanner] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [search, setSearch] = useState('')
  // True only for dd_users.role === 'admin'. Managers never see the
  // customer-facing card surcharge at all.
  const [viewerIsAdmin, setViewerIsAdmin] = useState(false)
  // Which shop's fee/config panel is expanded (only one open at a time).
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')
  const [newShop, setNewShop] = useState({
    name: '', address: '', city: '', state: 'TX', zip: '', phone: '',
    description: '', delivery_fee: '3.99', min_order: '10', tax_rate: '8.25',
    service_fee_pct: String(SERVICE_FEE_RATE * 100),
    commission_pct: String(SHOP_COMMISSION_RATE * 100),
    lat: '', lng: '',
  })

  useEffect(() => {
    fetch('/api/admin/shops')
      .then(r => r.json())
      .then(data => {
        const list = data.shops || []
        setShops(list)
        setOriginalShops(list)
        // Card-surcharge controls are admin-only. The API already strips the
        // values for managers; this hides the inputs so they aren't shown a
        // control that would 403 on save.
        setViewerIsAdmin(!!data.viewer_is_admin)
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const dirtyShops = shops
    .map(s => {
      const orig = originalShops.find(o => o.id === s.id)
      if (!orig) return null
      const changes: Record<string, number | string | boolean | null> = {}
      for (const f of EDITABLE_FIELDS) {
        if (s[f] !== orig[f]) changes[f] = s[f] as number | string | boolean | null
      }
      return Object.keys(changes).length ? { id: s.id, name: s.name, changes } : null
    })
    .filter((x): x is { id: string; name: string; changes: Record<string, number | string | boolean | null> } => x !== null)

  const hasChanges = dirtyShops.length > 0

  const discardChanges = () => {
    setShops(originalShops)
    setSaveError('')
  }

  const saveAllChanges = async () => {
    setSavingAll(true)
    setSaveError('')
    const failures: string[] = []
    for (const d of dirtyShops) {
      try {
        const res = await fetch('/api/admin/shops', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: d.id, ...d.changes }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          failures.push(`${d.name}: ${body.error || res.statusText}`)
        }
      } catch {
        failures.push(`${d.name}: network error`)
      }
    }
    if (failures.length === 0) {
      setOriginalShops(shops)
    } else {
      setSaveError(failures.join(' • '))
      // Sync originals for shops that DID save successfully so the dirty
      // bar only shows the remaining failures.
      const failedIds = new Set(
        failures.map(f => dirtyShops.find(d => f.startsWith(d.name + ':'))?.id).filter(Boolean) as string[]
      )
      setOriginalShops(prev => shops.map(s => failedIds.has(s.id) ? (prev.find(o => o.id === s.id) ?? s) : s))
    }
    setSavingAll(false)
  }

  // Upload a sponsor banner image → returns a public URL we drop into
  // sponsor_banner_url (still saved via the normal "Save changes" bar).
  const uploadBanner = async (shopId: string, file: File) => {
    setUploadError('')
    setUploadingBanner(shopId)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('type', 'sponsor')
      const res = await fetch('/api/upload', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok || !data.url) {
        setUploadError(data.error || 'Upload failed')
        return
      }
      setShops(prev => prev.map(s => s.id === shopId ? { ...s, sponsor_banner_url: data.url } : s))
    } catch {
      setUploadError('Upload failed — please try again.')
    } finally {
      setUploadingBanner(null)
    }
  }

  const toggleShop = async (id: string, currentActive: boolean) => {
    // Deactivating hides the shop from the marketplace and blocks both its
    // delivery orders and POS (via the server-side is_active gate). Confirm
    // first; activating needs no prompt.
    if (currentActive) {
      const shopName = shops.find(s => s.id === id)?.name || 'this shop'
      const ok = window.confirm(
        `Deactivate ${shopName}?\n\n` +
        `The shop will be hidden from the marketplace and can't take delivery orders or POS sales until it's reactivated.`
      )
      if (!ok) return
    }
    setToggling(id)
    try {
      const res = await fetch('/api/admin/shops', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, is_active: !currentActive }),
      })
      if (res.ok) {
        setShops(prev => prev.map(s => s.id === id ? { ...s, is_active: !currentActive } : s))
        setOriginalShops(prev => prev.map(s => s.id === id ? { ...s, is_active: !currentActive } : s))
      }
    } catch { /* ignore */ }
    setToggling(null)
  }

  // DonutDash Cash entitlement, per shop.
  //
  // Defaults to OFF, the opposite of pos_enabled: a shop that has never been
  // asked has not agreed to fund rewards out of its own margin, and an
  // undefined value must not read as consent. The shop owner has the same
  // switch on their own settings page; this is the platform-side override.
  const toggleRewards = async (id: string, currentEnabled: boolean) => {
    const shopName = shops.find(s => s.id === id)?.name || 'this shop'
    if (currentEnabled) {
      const ok = window.confirm(
        `Turn off DonutDash Cash for ${shopName}?\n\n` +
        `Customers stop earning and stop being able to spend their balance at this shop. ` +
        `Balances already earned are kept and become spendable again if you turn it back on.`
      )
      if (!ok) return
    }
    setTogglingRewards(id)
    try {
      const res = await fetch('/api/admin/shops', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, rewards_enabled: !currentEnabled }),
      })
      if (res.ok) {
        setShops(prev => prev.map(s => s.id === id ? { ...s, rewards_enabled: !currentEnabled } : s))
        setOriginalShops(prev => prev.map(s => s.id === id ? { ...s, rewards_enabled: !currentEnabled } : s))
      } else {
        const d = await res.json().catch(() => ({}))
        alert(d.error || 'Could not change rewards for this shop.')
      }
    } catch {
      alert('Network error — rewards not changed.')
    }
    setTogglingRewards(null)
  }

  // Portal/POS access, one of three plans:
  //   pos      — pos_enabled on: register + full shop portal
  //   online   — pos_enabled off: delivery/online shop, portal without POS pages
  //   surprise — surprise_only on (and POS off): Surprise Boxes only
  // pos_enabled is enforced server-side in authorizeForShop (an undefined
  // value, pre-migration, is treated as enabled); the portal trims its menu
  // from both flags (lib/shop-plan-context).
  const setAccess = async (id: string, next: ShopAccess) => {
    const shop = shops.find(s => s.id === id)
    const current = accessOf(shop)
    if (!shop || next === current) return
    // Leaving POS is disruptive — it blocks the shop's register from taking
    // any sales or card payments. Confirm first.
    if (current === 'pos') {
      const ok = window.confirm(
        `Switch ${shop.name} to ${ACCESS_LABEL[next]}?\n\n` +
        `The register will immediately stop taking sales and card payments, and the POS pages leave the shop's portal. Online orders are unaffected.`
      )
      if (!ok) return
    }
    const fields = { pos_enabled: next === 'pos', surprise_only: next === 'surprise' }
    setTogglingPos(id)
    try {
      const res = await fetch('/api/admin/shops', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...fields }),
      })
      if (res.ok) {
        setShops(prev => prev.map(s => s.id === id ? { ...s, ...fields } : s))
        setOriginalShops(prev => prev.map(s => s.id === id ? { ...s, ...fields } : s))
      } else {
        const data = await res.json().catch(() => ({} as { error?: string }))
        alert(`Couldn't change access: ${data.error || res.statusText}`)
      }
    } catch {
      alert('Network error — could not update access.')
    }
    setTogglingPos(null)
  }

  const handleCreateShop = async () => {
    if (!newShop.name.trim() || !newShop.address.trim() || !newShop.city.trim() || !newShop.zip.trim()) {
      setCreateError('Name, address, city, and ZIP are required')
      return
    }
    setCreating(true)
    setCreateError('')
    try {
      const res = await fetch('/api/admin/shops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newShop.name.trim(),
          address: newShop.address.trim(),
          city: newShop.city.trim(),
          state: newShop.state.trim(),
          zip: newShop.zip.trim(),
          phone: newShop.phone.trim(),
          description: newShop.description.trim(),
          delivery_fee: parseFloat(newShop.delivery_fee) || 3.99,
          min_order: parseFloat(newShop.min_order) || 10,
          tax_rate: parseFloat(newShop.tax_rate) || 8.25,
          service_fee_pct: parseFloat(newShop.service_fee_pct) || SERVICE_FEE_RATE * 100,
          commission_pct: parseFloat(newShop.commission_pct) || SHOP_COMMISSION_RATE * 100,
          lat: newShop.lat ? parseFloat(newShop.lat) : null,
          lng: newShop.lng ? parseFloat(newShop.lng) : null,
        }),
      })
      const data = await res.json()
      if (res.ok) {
        const created = { ...data.shop, owner: null }
        setShops(prev => [created, ...prev])
        setOriginalShops(prev => [created, ...prev])
        setShowCreate(false)
        setNewShop({ name: '', address: '', city: '', state: 'TX', zip: '', phone: '', description: '', delivery_fee: '3.99', min_order: '10', tax_rate: '8.25', service_fee_pct: String(SERVICE_FEE_RATE * 100), commission_pct: String(SHOP_COMMISSION_RATE * 100), lat: '', lng: '' })
      } else {
        setCreateError(data.error || 'Failed to create shop')
      }
    } catch {
      setCreateError('Failed to create shop')
    }
    setCreating(false)
  }

  if (loading) return <div style={{ textAlign: 'center', padding: 40, color: '#666' }}>Loading shops...</div>

  const filteredShops = shops.filter(s => {
    if (!search) return true
    const q = search.toLowerCase().trim()
    // Allow searching the shop ID with or without a leading "#".
    const idQ = q.replace(/^#/, '')
    // Digits only, and only when the query HAS digits: '' is a substring of
    // every string, so an unguarded phone match would return every shop with
    // an owner the moment anyone typed a letter.
    const qDigits = idQ.replace(/\D/g, '')
    const phoneDigits = (s.owner?.phone || '').replace(/\D/g, '')
    const phoneHit = qDigits.length >= 3 && phoneDigits.includes(qDigits)
    return (
      String(s.shop_number).includes(idQ) ||
      s.name.toLowerCase().includes(q) ||
      s.city.toLowerCase().includes(q) ||
      (s.owner?.name || '').toLowerCase().includes(q) ||
      (s.owner?.email || '').toLowerCase().includes(q) ||
      phoneHit
    )
  })

  const ownerLink: React.CSSProperties = {
    fontSize: 11.5, color: '#6366F1', textDecoration: 'none',
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 190,
  }

  const inputStyle: React.CSSProperties = { width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #D1D5DB', fontSize: 14, outline: 'none', boxSizing: 'border-box' }

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, marginBottom: 16, alignItems: 'center' }}>
        <input
          type="text"
          placeholder="Search shops by ID (#1001), name, city, owner, email, or phone..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{
            flex: 1, padding: '10px 14px', borderRadius: 10,
            border: '1.5px solid #ddd', fontSize: 14, outline: 'none',
          }}
          onFocus={e => e.currentTarget.style.borderColor = '#6366F1'}
          onBlur={e => e.currentTarget.style.borderColor = '#ddd'}
        />
        <button
          onClick={() => setShowCreate(true)}
          style={{
            padding: '10px 20px', borderRadius: 10, border: 'none',
            background: '#6366F1', color: '#fff', fontSize: 14, fontWeight: 700,
            cursor: 'pointer', whiteSpace: 'nowrap',
          }}
        >
          + Add Shop
        </button>
      </div>

      {/* Create Shop Modal */}
      {showCreate && (
        <div onClick={() => setShowCreate(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '1rem' }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 16, padding: 28, maxWidth: 560, width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 20 }}>Add New Shop</h3>
            {createError && <div style={{ background: '#FEE2E2', borderRadius: 8, padding: '10px 14px', marginBottom: 16, color: '#DC2626', fontSize: 14 }}>{createError}</div>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Shop Name *</label>
                <input style={inputStyle} placeholder="e.g. Happy Donuts" value={newShop.name} onChange={e => setNewShop(p => ({ ...p, name: e.target.value }))} />
              </div>
              <div>
                <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Address *</label>
                <input style={inputStyle} placeholder="123 Main St" value={newShop.address} onChange={e => setNewShop(p => ({ ...p, address: e.target.value }))} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px 100px', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>City *</label>
                  <input style={inputStyle} placeholder="Tyler" value={newShop.city} onChange={e => setNewShop(p => ({ ...p, city: e.target.value }))} />
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>State</label>
                  <input style={inputStyle} placeholder="TX" value={newShop.state} onChange={e => setNewShop(p => ({ ...p, state: e.target.value }))} />
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>ZIP *</label>
                  <input style={inputStyle} placeholder="75703" value={newShop.zip} onChange={e => setNewShop(p => ({ ...p, zip: e.target.value }))} />
                </div>
              </div>
              <div>
                <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Phone</label>
                <input style={inputStyle} placeholder="(903) 555-1234" value={newShop.phone} onChange={e => setNewShop(p => ({ ...p, phone: e.target.value }))} />
              </div>
              <div>
                <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Description</label>
                <input style={inputStyle} placeholder="Fresh donuts made daily" value={newShop.description} onChange={e => setNewShop(p => ({ ...p, description: e.target.value }))} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Latitude</label>
                  <input style={inputStyle} placeholder="32.3513" value={newShop.lat} onChange={e => setNewShop(p => ({ ...p, lat: e.target.value }))} />
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Longitude</label>
                  <input style={inputStyle} placeholder="-95.3011" value={newShop.lng} onChange={e => setNewShop(p => ({ ...p, lng: e.target.value }))} />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Delivery Fee</label>
                  <input style={inputStyle} type="number" step="0.50" value={newShop.delivery_fee} onChange={e => setNewShop(p => ({ ...p, delivery_fee: e.target.value }))} />
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Min Order</label>
                  <input style={inputStyle} type="number" step="1" value={newShop.min_order} onChange={e => setNewShop(p => ({ ...p, min_order: e.target.value }))} />
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Tax %</label>
                  <input style={inputStyle} type="number" step="0.25" value={newShop.tax_rate} onChange={e => setNewShop(p => ({ ...p, tax_rate: e.target.value }))} />
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Service Fee %</label>
                  <input style={inputStyle} type="number" step="0.5" value={newShop.service_fee_pct} onChange={e => setNewShop(p => ({ ...p, service_fee_pct: e.target.value }))} />
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Commission %</label>
                  <input style={inputStyle} type="number" step="0.5" min={MIN_COMMISSION_RATE * 100} max={MAX_COMMISSION_RATE * 100} value={newShop.commission_pct} onChange={e => setNewShop(p => ({ ...p, commission_pct: e.target.value }))} />
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
              <button onClick={handleCreateShop} disabled={creating}
                style={{ flex: 1, padding: '12px', borderRadius: 8, border: 'none', background: creating ? '#ccc' : '#6366F1', color: '#fff', fontSize: 15, fontWeight: 700, cursor: creating ? 'not-allowed' : 'pointer' }}>
                {creating ? 'Creating...' : 'Create Shop'}
              </button>
              <button onClick={() => { setShowCreate(false); setCreateError('') }}
                style={{ padding: '12px 20px', borderRadius: 8, border: '1px solid #D1D5DB', background: '#fff', fontSize: 14, cursor: 'pointer' }}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
      <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #E5E7EB', overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid #E5E7EB' }}>
                {['ID', 'Shop', 'Owner', 'City', 'Rating', 'Status', 'Fees', 'Actions', 'Pitch'].map(h => (
                  <th key={h} style={{ padding: '9px 10px', textAlign: 'left', fontSize: 12, fontWeight: 600, color: '#6B7280', textTransform: 'uppercase', letterSpacing: 0.5 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredShops.map(shop => {
                const isDirty = dirtyShops.some(d => d.id === shop.id)
                const isExpanded = expandedId === shop.id
                const access = accessOf(shop)
                // Off unless explicitly on — see toggleRewards.
                const rewardsOn = shop.rewards_enabled === true
                const numStyle: React.CSSProperties = { width: 64, padding: '5px 8px', border: '1px solid #E5E7EB', borderRadius: 6, fontSize: 13, textAlign: 'center' }
                const cfgLabel: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, fontWeight: 700, color: '#6B7280', textTransform: 'uppercase', letterSpacing: 0.4 }
                return (
                <Fragment key={shop.id}>
                <tr style={{ borderBottom: isExpanded ? 'none' : '1px solid #F3F4F6', background: isDirty ? '#FFFBEB' : undefined }}>
                  <td style={{ padding: '9px 10px', fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                    {/* Both the id and the name open the shop. They already
                        looked like links; now they are. */}
                    <Link href={`/admin/shops/${shop.id}`} style={{ color: '#6366F1', textDecoration: 'none' }}>
                      #{shop.shop_number}
                    </Link>
                  </td>
                  <td style={{ padding: '9px 10px', fontWeight: 600, fontSize: 14 }}>
                    <Link href={`/admin/shops/${shop.id}`} style={{ color: 'inherit', textDecoration: 'none' }} title="Manage this shop">
                      {shop.name}
                    </Link>
                    {isDirty && <span style={{ marginLeft: 6, display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: '#F59E0B' }} title="Unsaved changes" />}
                    {shop.is_active && shop.is_claimed !== false && shop.payout_ready === false && (
                      <div title="This shop's owner hasn't entered payout details — you can't pay them yet" style={{
                        display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 8,
                        background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA',
                        borderRadius: 6, padding: '1px 6px', fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap',
                      }}>
                        ⚠️ No payout info
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '9px 10px', fontSize: 13, color: '#6B7280' }}>
                    {shop.owner ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                        <span style={{ color: '#111827', fontWeight: 600 }}>{shop.owner.name || '—'}</span>
                        {/* The name alone is the one detail an admin can't act
                            on. Mail and tel links so chasing a shop is a click
                            rather than a trip to the users table. */}
                        {shop.owner.email && (
                          <a href={`mailto:${shop.owner.email}`} style={ownerLink} title={shop.owner.email}>
                            {shop.owner.email}
                          </a>
                        )}
                        {shop.owner.phone && (
                          <a href={`tel:${shop.owner.phone}`} style={ownerLink}>{shop.owner.phone}</a>
                        )}
                      </div>
                    ) : (
                      /* Scraped listings have no owner until someone claims
                         them — that's a claim to chase, not missing data. */
                      <span title="Unclaimed — no owner account yet">Unclaimed</span>
                    )}
                  </td>
                  <td style={{ padding: '9px 10px', fontSize: 13, color: '#6B7280' }}>{shop.city}</td>
                  <td style={{ padding: '9px 10px', fontSize: 13, whiteSpace: 'nowrap' }}>⭐ {shop.rating} ({shop.review_count})</td>
                  <td style={{ padding: '9px 10px' }}>
                    <span style={{
                      display: 'inline-block', padding: '3px 10px', borderRadius: 20, fontSize: 12, fontWeight: 600,
                      background: shop.is_active ? '#D1FAE5' : '#FEE2E2',
                      color: shop.is_active ? '#065F46' : '#991B1B',
                    }}>
                      {shop.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td style={{ padding: '9px 10px' }}>
                    <button
                      onClick={() => setExpandedId(isExpanded ? null : shop.id)}
                      title="Edit commission, fees, tax, pricing mode, delivery fee, and min order"
                      style={{
                        padding: '5px 12px', borderRadius: 6, border: `1px solid ${isExpanded ? '#6366F1' : '#E5E7EB'}`,
                        background: isExpanded ? '#EEF2FF' : '#fff', color: '#4F46E5',
                        cursor: 'pointer', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap',
                      }}
                    >
                      Fees {isExpanded ? '▲' : '▾'}
                    </button>
                  </td>
                  <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>
                    <button
                      onClick={() => toggleShop(shop.id, shop.is_active)}
                      disabled={toggling === shop.id}
                      style={{
                        padding: '5px 10px', borderRadius: 6, border: '1px solid #E5E7EB',
                        background: shop.is_active ? '#FEF2F2' : '#F0FDF4',
                        color: shop.is_active ? '#DC2626' : '#16A34A',
                        cursor: 'pointer', fontSize: 13, fontWeight: 500,
                        opacity: toggling === shop.id ? 0.5 : 1,
                      }}
                    >
                      {shop.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                    <select
                      value={access}
                      onChange={e => setAccess(shop.id, e.target.value as ShopAccess)}
                      disabled={togglingPos === shop.id}
                      title="What this shop can use: the register + full portal, online orders only, or Surprise Boxes only"
                      style={{
                        marginLeft: 8,
                        padding: '5px 8px', borderRadius: 6, border: '1px solid #E5E7EB',
                        background: ACCESS_BG[access], color: ACCESS_FG[access],
                        cursor: 'pointer', fontSize: 13, fontWeight: 600,
                        opacity: togglingPos === shop.id ? 0.5 : 1,
                      }}
                    >
                      {(['pos', 'online', 'surprise'] as const).map(a => (
                        <option key={a} value={a}>{ACCESS_LABEL[a]}</option>
                      ))}
                    </select>
                    <button
                      onClick={() => toggleRewards(shop.id, rewardsOn)}
                      disabled={togglingRewards === shop.id}
                      title={rewardsOn
                        ? 'Stop this shop earning and redeeming DonutDash Cash'
                        : 'Let this shop earn and redeem DonutDash Cash'}
                      style={{
                        marginLeft: 8,
                        padding: '5px 10px', borderRadius: 6, border: '1px solid #E5E7EB',
                        background: rewardsOn ? '#FEF2F2' : '#F0FDF4',
                        color: rewardsOn ? '#DC2626' : '#16A34A',
                        cursor: 'pointer', fontSize: 13, fontWeight: 500,
                        opacity: togglingRewards === shop.id ? 0.5 : 1,
                      }}
                    >
                      {rewardsOn ? 'Disable Rewards' : 'Enable Rewards'}
                    </button>
                  </td>
                  <td style={{ padding: '9px 10px' }}>
                    <Link
                      href={`/admin/shops/${shop.id}/pitch`}
                      style={{
                        padding: '5px 10px', borderRadius: 6, border: '1px solid #E5E7EB',
                        background: '#EEF2FF', color: '#4F46E5',
                        textDecoration: 'none', fontSize: 13, fontWeight: 600,
                        display: 'inline-block',
                      }}
                    >
                      Pitch →
                    </Link>
                  </td>
                </tr>
                {isExpanded && (
                <tr style={{ borderBottom: '1px solid #F3F4F6', background: '#FAFAFC' }}>
                  <td colSpan={9} style={{ padding: '2px 16px 16px' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-end' }}>
                      <label style={cfgLabel}>Commission %
                        <span>
                          <input type="number" step="0.5" min={MIN_COMMISSION_RATE * 100} max={MAX_COMMISSION_RATE * 100} value={shop.commission_pct ?? SHOP_COMMISSION_RATE * 100}
                            onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, commission_pct: parseFloat(e.target.value) || 0 } : s))}
                            title={`Allowed range: ${MIN_COMMISSION_RATE * 100}% – ${MAX_COMMISSION_RATE * 100}%`}
                            style={numStyle}
                          /> %
                        </span>
                      </label>
                      <label style={cfgLabel}>Service Fee %
                        <span>
                          <input type="number" step="0.5" min="0" max="50" value={shop.service_fee_pct}
                            onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, service_fee_pct: parseFloat(e.target.value) || 0 } : s))}
                            style={numStyle}
                          /> %
                        </span>
                      </label>
                      <label style={cfgLabel}>Tax Rate %
                        <span>
                          <input type="number" step="0.25" min="0" max="15" value={shop.tax_rate}
                            onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, tax_rate: parseFloat(e.target.value) || 0 } : s))}
                            style={numStyle}
                          /> %
                        </span>
                      </label>
                      <label style={cfgLabel}>Cash Discount %
                        <span>
                          <input type="number" step="0.25" min="0" max="10" value={shop.cash_discount_pct ?? 0}
                            onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, cash_discount_pct: parseFloat(e.target.value) || 0 } : s))}
                            title="0 = feature off. Set e.g. 3 to give a 3% cash discount at the POS."
                            style={numStyle}
                          /> %
                        </span>
                      </label>
                      <label style={cfgLabel}>Pricing Mode
                        <select
                          value={shop.pricing_mode ?? 'standard'}
                          onChange={e => {
                            const next = e.target.value as Shop['pricing_mode']
                            setShops(prev => prev.map(s => s.id === shop.id ? { ...s, pricing_mode: next } : s))
                          }}
                          style={{ padding: '5px 8px', border: '1px solid #E5E7EB', borderRadius: 6, fontSize: 13, background: '#fff', cursor: 'pointer' }}
                          title="standard = no popup. cash_discount = popup at checkout. dual_pricing = both prices on every menu item upfront."
                        >
                          <option value="standard">standard</option>
                          <option value="cash_discount">cash_discount</option>
                          <option value="dual_pricing">dual_pricing</option>
                        </select>
                      </label>
                      <label style={cfgLabel}>Delivery Fee
                        <span>
                          $ <input type="number" step="0.50" min="0" value={shop.delivery_fee}
                            onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, delivery_fee: parseFloat(e.target.value) || 0 } : s))}
                            style={numStyle}
                          />
                        </span>
                      </label>
                      {/* ── Customer-facing card surcharge — ADMIN ONLY ──
                          Changes what the cardholder is actually charged at
                          the register, so it's gated to role === 'admin' both
                          here and in the PATCH handler. Managers never receive
                          the values from the API at all. */}
                      {viewerIsAdmin ? (
                        <>
                          <label style={cfgLabel}>Card Surcharge %
                            <span>
                              <input type="number" step="0.25" min="0" max="4" value={shop.card_surcharge_pct ?? 0}
                                onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, card_surcharge_pct: parseFloat(e.target.value) || 0 } : s))}
                                title="Charged TO THE CUSTOMER on card sales. 0 = off. Visa caps surcharges at 3%, Mastercard at 4%. Not the same as POS Card Fee, which the shop pays."
                                style={numStyle}
                              /> %
                            </span>
                          </label>
                          <label style={cfgLabel}>Surcharge Mode
                            <select
                              value={shop.card_surcharge_mode ?? 'none'}
                              onChange={e => {
                                const next = e.target.value as NonNullable<Shop['card_surcharge_mode']>
                                setShops(prev => prev.map(s => s.id === shop.id ? { ...s, card_surcharge_mode: next } : s))
                              }}
                              style={{ padding: '5px 8px', border: '1px solid #E5E7EB', borderRadius: 6, fontSize: 13, background: '#fff', cursor: 'pointer' }}
                              title="none = no fee. pos = the POS adds the fee and sends the final total to the terminal. terminal = the processor's own fee program adds it (only if the TPN is configured for it — otherwise the POS quotes a fee nobody collects)."
                            >
                              <option value="none">none</option>
                              <option value="pos">pos</option>
                              <option value="terminal">terminal</option>
                            </select>
                          </label>
                        </>
                      ) : null}
                      <label style={cfgLabel}>POS Card Fee
                        <span>
                          $ <input type="number" step="0.01" min="0" max="5" value={shop.pos_card_fee ?? 0.15}
                            onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, pos_card_fee: parseFloat(e.target.value) || 0 } : s))}
                            title="Flat fee billed to the shop owner per in-store card transaction (not charged to the customer)."
                            style={numStyle}
                          /> / card
                        </span>
                      </label>
                      <label style={cfgLabel}>Processor Rate %
                        <span>
                          <input type="number" step="0.25" min="0" max="10" value={shop.pos_card_fee_pct ?? 0}
                            onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, pos_card_fee_pct: parseFloat(e.target.value) || 0 } : s))}
                            title="Percentage the PROCESSOR charges the shop on card volume, deducted from the deposit. Pairs with POS Card Fee (the flat half). Reporting only — drives Net Sales. Not charged to the customer."
                            style={numStyle}
                          /> %
                        </span>
                      </label>
                      <label style={cfgLabel}>Min Order
                        <span>
                          $ <input type="number" step="1" min="0" value={shop.min_order}
                            onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, min_order: parseFloat(e.target.value) || 0 } : s))}
                            style={numStyle}
                          />
                        </span>
                      </label>
                    </div>

                    {/* Sponsored / featured placement */}
                    <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #eee' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13, fontWeight: 600, color: '#B45309', cursor: 'pointer' }}>
                        <input type="checkbox" checked={!!shop.is_sponsored}
                          onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, is_sponsored: e.target.checked } : s))}
                        />
                        ⭐ Feature this shop — front-page banner, top placement &amp; “Sponsored” badge
                      </label>
                      {shop.is_sponsored && (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
                          <label style={cfgLabel}>Priority (higher shows first)
                            <input type="number" step="1" value={shop.sponsor_rank ?? 0}
                              onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, sponsor_rank: parseInt(e.target.value) || 0 } : s))}
                              style={numStyle}
                            />
                          </label>
                          <label style={cfgLabel}>Ends (blank = no expiry)
                            <input type="date" value={(shop.sponsor_expires_at || '').slice(0, 10)}
                              onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, sponsor_expires_at: e.target.value ? new Date(`${e.target.value}T23:59:59`).toISOString() : null } : s))}
                              style={inputStyle}
                            />
                          </label>
                          <label style={{ ...cfgLabel, gridColumn: '1 / -1' }}>Banner headline
                            <input type="text" maxLength={120} placeholder="Fresh hot donuts — 20% off your first order!" value={shop.sponsor_headline ?? ''}
                              onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, sponsor_headline: e.target.value } : s))}
                              style={inputStyle}
                            />
                          </label>
                          <div style={{ ...cfgLabel, gridColumn: '1 / -1' }}>
                            Banner image (optional — falls back to the shop banner)
                            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginTop: 4, textTransform: 'none', letterSpacing: 0 }}>
                              {/* Preview */}
                              <div style={{
                                width: 132, height: 66, flexShrink: 0, borderRadius: 8, overflow: 'hidden',
                                border: '1px solid #E5E7EB', background: shop.sponsor_banner_url
                                  ? `linear-gradient(90deg, rgba(0,0,0,0.5), rgba(0,0,0,0.1)), url(${shop.sponsor_banner_url}) center/cover no-repeat`
                                  : '#F3F4F6',
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                color: '#9CA3AF', fontSize: 11, fontWeight: 600,
                              }}>
                                {!shop.sponsor_banner_url && 'No image'}
                              </div>
                              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                                <div style={{ display: 'flex', gap: 8 }}>
                                  <label style={{
                                    padding: '8px 14px', borderRadius: 8, background: '#111827', color: '#fff',
                                    fontSize: 13, fontWeight: 600, cursor: uploadingBanner === shop.id ? 'default' : 'pointer',
                                    opacity: uploadingBanner === shop.id ? 0.6 : 1, whiteSpace: 'nowrap',
                                  }}>
                                    {uploadingBanner === shop.id ? 'Uploading…' : '⬆ Upload image'}
                                    <input type="file" accept="image/*" style={{ display: 'none' }}
                                      disabled={uploadingBanner === shop.id}
                                      onChange={e => { const f = e.target.files?.[0]; if (f) uploadBanner(shop.id, f); e.target.value = '' }}
                                    />
                                  </label>
                                  {shop.sponsor_banner_url && (
                                    <button type="button"
                                      onClick={() => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, sponsor_banner_url: null } : s))}
                                      style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #E5E7EB', background: '#fff', color: '#6B7280', fontSize: 13, cursor: 'pointer' }}
                                    >
                                      Remove
                                    </button>
                                  )}
                                </div>
                                <input type="text" placeholder="…or paste an image URL" value={shop.sponsor_banner_url ?? ''}
                                  onChange={e => setShops(prev => prev.map(s => s.id === shop.id ? { ...s, sponsor_banner_url: e.target.value } : s))}
                                  style={{ ...inputStyle, fontSize: 12 }}
                                />
                                <span style={{ fontSize: 11, color: '#9CA3AF' }}>Wide image works best (~1200×400). JPG/PNG/WebP, max 5MB.</span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                      {uploadError && <div style={{ marginTop: 8, fontSize: 12, color: '#DC2626' }}>{uploadError}</div>}
                    </div>
                  </td>
                </tr>
                )}
                </Fragment>
                )
              })}
              {shops.length === 0 && (
                <tr><td colSpan={9} style={{ padding: 32, textAlign: 'center', color: '#9CA3AF' }}>No shops found</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {hasChanges && (
        <div style={{
          position: 'sticky', bottom: 16, marginTop: 16, zIndex: 50,
          background: '#111827', color: '#fff', borderRadius: 12,
          padding: '14px 20px', display: 'flex', alignItems: 'center', gap: 16,
          boxShadow: '0 10px 25px rgba(0,0,0,0.25)',
        }}>
          <div style={{ flex: 1, fontSize: 14 }}>
            <strong>{dirtyShops.length}</strong> shop{dirtyShops.length === 1 ? '' : 's'} with unsaved changes
            {saveError && <div style={{ marginTop: 4, color: '#FCA5A5', fontSize: 12 }}>{saveError}</div>}
          </div>
          <button
            onClick={discardChanges}
            disabled={savingAll}
            style={{
              padding: '8px 16px', borderRadius: 8, border: '1px solid #4B5563',
              background: 'transparent', color: '#fff', fontSize: 14, fontWeight: 600,
              cursor: savingAll ? 'not-allowed' : 'pointer', opacity: savingAll ? 0.5 : 1,
            }}
          >
            Discard
          </button>
          <button
            onClick={saveAllChanges}
            disabled={savingAll}
            style={{
              padding: '8px 20px', borderRadius: 8, border: 'none',
              background: savingAll ? '#6B7280' : '#10B981', color: '#fff',
              fontSize: 14, fontWeight: 700,
              cursor: savingAll ? 'not-allowed' : 'pointer',
            }}
          >
            {savingAll ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      )}
    </div>
  )
}
