'use client'

import { useState, useEffect } from 'react'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export default function InstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [show, setShow] = useState(false)

  useEffect(() => {
    // Don't show if already installed (standalone mode)
    if (window.matchMedia('(display-mode: standalone)').matches) return
    // Don't show if previously dismissed
    if (localStorage.getItem('pwa-install-dismissed')) return
    // Ask returning visitors only, and never alongside the cookie notice —
    // on a first visit the two stacked up over the bottom menu.
    let visits = 0
    try {
      if (!sessionStorage.getItem('dd_visit_counted')) {
        sessionStorage.setItem('dd_visit_counted', '1')
        localStorage.setItem('dd_visits', String(Number(localStorage.getItem('dd_visits') || 0) + 1))
      }
      visits = Number(localStorage.getItem('dd_visits') || 0)
    } catch { return }
    if (visits < 2 || !localStorage.getItem('dd_cookie_consent')) return

    const handler = (e: Event) => {
      e.preventDefault()
      setDeferredPrompt(e as BeforeInstallPromptEvent)
      setShow(true)
    }

    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])

  const handleInstall = async () => {
    if (!deferredPrompt) return
    deferredPrompt.prompt()
    const { outcome } = await deferredPrompt.userChoice
    if (outcome === 'accepted') {
      setShow(false)
    }
    setDeferredPrompt(null)
  }

  const handleDismiss = () => {
    setShow(false)
    localStorage.setItem('pwa-install-dismissed', '1')
  }

  if (!show) return null

  return (
    <div style={{
      position: 'fixed',
      left: 12,
      right: 12,
      bottom: 'calc(76px + env(safe-area-inset-bottom, 0px))',
      margin: '0 auto',
      maxWidth: 520,
      borderRadius: 14,
      zIndex: 9998,
      padding: '10px 10px 10px 16px',
      background: '#1A1A2E',
      color: '#fff',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      fontSize: 14,
      boxShadow: '0 8px 28px rgba(0,0,0,0.25)',
    }}>
      <span style={{ flex: 1 }}>
        Add DonutDash to your home screen for a better experience
      </span>
      <button
        onClick={handleInstall}
        style={{
          background: '#FF1493',
          color: '#fff',
          border: 'none',
          padding: '8px 16px',
          borderRadius: 10,
          fontWeight: 700,
          fontSize: 14,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
      >
        Install
      </button>
      <button
        onClick={handleDismiss}
        style={{
          background: 'none',
          color: 'rgba(255,255,255,0.6)',
          border: 'none',
          padding: '8px',
          cursor: 'pointer',
          fontSize: 18,
          lineHeight: 1,
        }}
        aria-label="Dismiss"
      >
        &times;
      </button>
    </div>
  )
}
