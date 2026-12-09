'use client'

import { useRef, useState } from 'react'

/**
 * "Slide to collect" — drag the knob to the end to confirm. A slide instead of
 * a button so it can't be done by a stray tap in a pocket. Pointer events
 * cover mouse and touch.
 */
export default function SlideToCollect({
  label = 'Slide to collect',
  disabled = false,
  onComplete,
}: {
  label?: string
  disabled?: boolean
  onComplete: () => void | Promise<void>
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const startX = useRef(0)
  const [x, setX] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [done, setDone] = useState(false)
  const KNOB = 56

  const max = () => (trackRef.current ? trackRef.current.clientWidth - KNOB - 8 : 0)

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || done) return
    e.currentTarget.setPointerCapture(e.pointerId)
    startX.current = e.clientX - x
    setDragging(true)
  }
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return
    setX(Math.min(Math.max(0, e.clientX - startX.current), max()))
  }
  const onUp = async () => {
    if (!dragging) return
    setDragging(false)
    if (x >= max() * 0.9) {
      setX(max())
      setDone(true)
      try {
        await onComplete()
      } catch {
        setDone(false)
        setX(0)
      }
    } else {
      setX(0)
    }
  }

  return (
    <div
      ref={trackRef}
      style={{
        position: 'relative', height: KNOB + 8, borderRadius: 999,
        background: disabled ? '#E5E7EB' : 'linear-gradient(90deg, #FF1493, #FF69B4)',
        userSelect: 'none', touchAction: 'none', overflow: 'hidden',
      }}
    >
      <div style={{
        position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: disabled ? '#9CA3AF' : 'white', fontWeight: 800, fontSize: 17, letterSpacing: 0.3,
        paddingLeft: KNOB, opacity: Math.max(0, 1 - x / Math.max(1, max())),
      }}>
        {done ? 'Collecting…' : `${label} →`}
      </div>
      <div
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        role="slider"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round((x / Math.max(1, max())) * 100)}
        style={{
          position: 'absolute', top: 4, left: 4 + x, width: KNOB, height: KNOB, borderRadius: '50%',
          background: 'white', boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 26,
          cursor: disabled ? 'not-allowed' : 'grab',
          transition: dragging ? 'none' : 'left 0.25s ease',
        }}
      >
        🎁
      </div>
    </div>
  )
}
