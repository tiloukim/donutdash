'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'

const STORAGE_KEY = 'dd_cookie_consent'

export default function CookieConsent() {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    // Hide cookie banner in mobile app WebView
    if ((window as any).ReactNativeWebView) return
    const accepted = localStorage.getItem(STORAGE_KEY)
    if (!accepted) {
      setVisible(true)
    }
  }, [])

  const handleAccept = () => {
    localStorage.setItem(STORAGE_KEY, 'true')
    setVisible(false)
  }

  if (!visible) return null

  // A small floating pill rather than a full-width bar: on a phone the old
  // bar covered a third of the screen, right over the first Surprise Box.
  return (
    <div
      role="region"
      aria-label="Cookie notice"
      style={{
        position: 'fixed',
        left: 12,
        right: 12,
        bottom: 'calc(76px + env(safe-area-inset-bottom, 0px))',
        margin: '0 auto',
        maxWidth: 520,
        zIndex: 9999,
        background: '#1A1A2E',
        color: '#fff',
        padding: '10px 10px 10px 16px',
        borderRadius: 14,
        boxShadow: '0 8px 28px rgba(0,0,0,0.25)',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
      }}
    >
      <p style={{ margin: 0, fontSize: '0.82rem', lineHeight: 1.4, flex: 1 }}>
        We use cookies to improve your experience.{' '}
        <Link href="/privacy" style={{ color: '#FFB3D9', textDecoration: 'underline' }}>
          Learn more
        </Link>
      </p>
      <button
        onClick={handleAccept}
        style={{
          background: '#FF1493',
          color: '#fff',
          border: 'none',
          borderRadius: 10,
          padding: '8px 18px',
          fontSize: '0.85rem',
          fontWeight: 700,
          cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        OK
      </button>
    </div>
  )
}
