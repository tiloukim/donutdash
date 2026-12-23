'use client'

import type { CSSProperties, ReactNode } from 'react'

export const ACCENT = '#6366F1'

export const card: CSSProperties = { background: '#fff', border: '1px solid #E5E7EB', borderRadius: 12, padding: 16 }
export const th: CSSProperties = { textAlign: 'left', fontSize: 12, color: '#6B7280', fontWeight: 700, padding: '8px 10px', whiteSpace: 'nowrap' }
export const td: CSSProperties = { padding: '9px 10px', fontSize: 13, borderTop: '1px solid #F3F4F6', verticalAlign: 'top' }
export const inputStyle: CSSProperties = { padding: '8px 10px', borderRadius: 8, border: '1px solid #D1D5DB', fontSize: 13, background: '#fff', boxSizing: 'border-box' }

export function btn(kind: 'primary' | 'danger' | 'ghost' | 'success' = 'primary', disabled = false): CSSProperties {
  const bg = { primary: ACCENT, danger: '#DC2626', ghost: '#fff', success: '#059669' }[kind]
  return {
    padding: '7px 12px', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: disabled ? 'not-allowed' : 'pointer',
    background: disabled ? '#E5E7EB' : bg, color: kind === 'ghost' ? '#374151' : disabled ? '#9CA3AF' : '#fff',
    border: kind === 'ghost' ? '1px solid #D1D5DB' : 'none', whiteSpace: 'nowrap',
  }
}

export function money(cents: number | string | null | undefined): string {
  const n = Math.round(Number(cents ?? 0))
  const s = (Math.abs(n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${n < 0 ? '-' : ''}$${s}`
}

export function when(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export const STATUS_COLORS: Record<string, [string, string]> = {
  pending: ['#FEF3C7', '#92400E'], approved: ['#D1FAE5', '#065F46'], rejected: ['#FEE2E2', '#991B1B'],
  suspended: ['#E5E7EB', '#374151'], available: ['#D1FAE5', '#065F46'], paid: ['#DBEAFE', '#1E40AF'],
  reversed: ['#F3F4F6', '#6B7280'], cancelled: ['#F3F4F6', '#6B7280'], processing: ['#E0E7FF', '#3730A3'],
}

export function Pill({ status, label }: { status: string; label?: string }) {
  const [bg, fg] = STATUS_COLORS[status] ?? ['#F3F4F6', '#374151']
  return <span style={{ background: bg, color: fg, fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 999, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label ?? status}</span>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div style={{ padding: '28px 12px', textAlign: 'center', color: '#6B7280', fontSize: 14 }}>{children}</div>
}

export function Notice({ kind, children }: { kind: 'error' | 'ok'; children: ReactNode }) {
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} style={{
      padding: '10px 12px', borderRadius: 8, fontSize: 13, margin: '0 0 12px',
      background: kind === 'error' ? '#FEF2F2' : '#ECFDF5', color: kind === 'error' ? '#991B1B' : '#065F46',
      border: `1px solid ${kind === 'error' ? '#FECACA' : '#A7F3D0'}`,
    }}>{children}</div>
  )
}

/** fetch → JSON, throwing the server's error message on failure. */
export async function api<T = unknown>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.json !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string; reason?: string }).error || (data as { reason?: string }).reason || `Request failed (${res.status})`)
  return data as T
}

export const KIND_LABEL: Record<string, string> = {
  first_order: 'First order', repeat_order: 'Repeat order', merchant_active: 'New merchant',
  merchant_pos_paid: 'POS merchant', level_bonus: 'Level bonus', challenge_bonus: 'Challenge bonus', clawback: 'Clawback', adjustment: 'Adjustment',
}
