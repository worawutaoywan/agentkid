import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { PANEL, PANEL_FONT } from '../panelChrome'

const FONT = PANEL_FONT
const C = PANEL

export interface ConfirmDialogProps {
  open: boolean
  eyebrow?: string
  title: string
  detail?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** Destructive styling for the confirm action */
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export default function ConfirmDialog({
  open,
  eyebrow = 'ยืนยัน',
  title,
  detail,
  confirmLabel = 'ยืนยัน',
  cancelLabel = 'ยกเลิก',
  danger = false,
  busy = false,
  onConfirm,
  onCancel
}: ConfirmDialogProps) {
  const [enter, setEnter] = useState(false)

  useEffect(() => {
    if (!open) {
      setEnter(false)
      return
    }
    const id = requestAnimationFrame(() => setEnter(true))
    return () => cancelAnimationFrame(id)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busy, onCancel])

  if (!open) return null

  return (
    <div
      role="presentation"
      onClick={() => {
        if (!busy) onCancel()
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        background: enter ? 'rgba(8, 8, 10, 0.72)' : 'rgba(8, 8, 10, 0)',
        backdropFilter: enter ? 'blur(6px)' : 'blur(0px)',
        transition: 'background 180ms ease, backdrop-filter 180ms ease'
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="agentkid-confirm-title"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 360,
          borderRadius: 14,
          border: `1px solid ${danger ? 'rgba(216,138,122,0.35)' : C.accentBorder}`,
          background: 'linear-gradient(165deg, #1e1e22 0%, #16161a 100%)',
          boxShadow: '0 24px 64px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.04)',
          fontFamily: FONT,
          color: C.text,
          padding: '22px 22px 18px',
          transform: enter ? 'translateY(0) scale(1)' : 'translateY(8px) scale(0.98)',
          opacity: enter ? 1 : 0,
          transition: 'transform 180ms ease, opacity 180ms ease'
        } as CSSProperties}
      >
        <div
          style={{
            fontSize: 10.5,
            letterSpacing: '0.16em',
            color: danger ? C.danger : C.accent,
            fontWeight: 650,
            marginBottom: 10
          }}
        >
          {eyebrow}
        </div>

        <div
          id="agentkid-confirm-title"
          style={{
            fontSize: 16,
            fontWeight: 650,
            letterSpacing: '0.01em',
            lineHeight: 1.4,
            color: '#f2eee6',
            marginBottom: detail ? 12 : 22
          }}
        >
          {title}
        </div>

        {detail ? (
          <div
            style={{
              fontSize: 12.5,
              lineHeight: 1.55,
              color: C.soft,
              marginBottom: 22
            }}
          >
            {detail}
          </div>
        ) : null}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            style={{
              height: 34,
              padding: '0 14px',
              border: 'none',
              borderRadius: 8,
              background: 'transparent',
              color: C.mute,
              fontFamily: FONT,
              fontSize: 12.5,
              fontWeight: 600,
              cursor: busy ? 'default' : 'pointer',
              letterSpacing: '0.02em'
            }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            style={{
              height: 34,
              padding: '0 16px',
              borderRadius: 8,
              border: 'none',
              background: danger
                ? 'rgba(216,138,122,0.16)'
                : 'rgba(196,165,116,0.16)',
              color: danger ? C.danger : C.accent,
              fontFamily: FONT,
              fontSize: 12.5,
              fontWeight: 650,
              cursor: busy ? 'wait' : 'pointer',
              letterSpacing: '0.02em',
              opacity: busy ? 0.7 : 1
            }}
          >
            {busy ? 'กำลังดำเนินการ…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
