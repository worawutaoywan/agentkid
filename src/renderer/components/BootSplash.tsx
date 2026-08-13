import { useEffect, useRef } from 'react'
import { PANEL_FONT } from '../panelChrome'
import { BRAND } from '../brand'
import FoxMark from './FoxMark'

const FONT = PANEL_FONT

/** Minimum time the splash stays visible after it mounts (not after boot work starts). */
export const BOOT_SPLASH_MIN_MS = 3200

interface BootSplashProps {
  /** Fires once after the splash has been on screen for the branding dwell. */
  onMinDwell?: () => void
  minMs?: number
}

/** Cold-boot branding — dwell starts when this view mounts (when the user can see it). */
export default function BootSplash({
  onMinDwell,
  minMs = BOOT_SPLASH_MIN_MS
}: BootSplashProps) {
  const onMinDwellRef = useRef(onMinDwell)
  onMinDwellRef.current = onMinDwell

  // Dwell from mount only — do not reset when parent re-renders.
  useEffect(() => {
    const t = window.setTimeout(() => onMinDwellRef.current?.(), minMs)
    return () => window.clearTimeout(t)
  }, [minMs])

  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background:
          'radial-gradient(90% 70% at 50% 35%, rgba(196,165,116,0.12) 0%, transparent 55%), #141416',
        color: '#ececec',
        fontFamily: FONT,
        padding: 32,
        position: 'relative',
        overflow: 'hidden'
      }}
    >
      <style>{`
        @keyframes agentkid-mark-in {
          from { opacity: 0; transform: translateY(10px) scale(0.96); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes agentkid-bar {
          0% { transform: translateX(-45%); opacity: 0.35; }
          50% { opacity: 1; }
          100% { transform: translateX(45%); opacity: 0.35; }
        }
      `}</style>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          animation: 'agentkid-mark-in 700ms ease-out both'
        }}
      >
        <div
          style={{
            width: 88,
            height: 88,
            marginBottom: 26,
            borderRadius: 22,
            overflow: 'hidden',
            boxShadow: '0 18px 48px rgba(0,0,0,0.45), 0 0 0 1px rgba(255,255,255,0.04)'
          }}
        >
          <FoxMark size={88} variant="app" />
        </div>

        <div
          style={{
            fontSize: 32,
            fontWeight: 650,
            letterSpacing: '0.16em',
            color: '#f3efe6',
            marginBottom: 12
          }}
        >
          {BRAND.name}
        </div>

        <div
          style={{
            fontSize: 13.5,
            color: '#8a8a92',
            lineHeight: 1.5,
            maxWidth: 340,
            marginBottom: 32
          }}
        >
          กำลังเตรียมพื้นที่ทำงาน…
        </div>

        <div
          style={{
            width: 132,
            height: 2,
            borderRadius: 999,
            background: 'rgba(196,165,116,0.14)',
            overflow: 'hidden'
          }}
        >
          <div
            style={{
              width: '55%',
              height: '100%',
              borderRadius: 999,
              background: 'linear-gradient(90deg, transparent, #c4a574, transparent)',
              animation: 'agentkid-bar 1.4s ease-in-out infinite'
            }}
          />
        </div>
      </div>
    </div>
  )
}
