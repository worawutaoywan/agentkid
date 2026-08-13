import { useEffect, useState, type CSSProperties, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { IMAGE_EXTS, PathThumb, fileExt } from './SourceThumb'
import { IconClose } from './icons'

/** Fullscreen image preview — click backdrop or press Esc to close. */
export function ImageLightbox({
  src,
  label,
  onClose
}: {
  src: string
  label?: string
  onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label || 'ดูรูปภาพ'}
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10000,
        background: 'rgba(0,0,0,0.82)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        cursor: 'zoom-out'
      }}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="ปิด"
        style={{
          position: 'absolute',
          top: 16,
          right: 16,
          border: '1px solid rgba(255,255,255,0.2)',
          background: 'rgba(20,20,24,0.9)',
          color: '#f0ebe3',
          borderRadius: 8,
          padding: '8px 12px',
          fontSize: 12,
          fontWeight: 600,
          cursor: 'pointer'
        }}
      >
        ปิด · Esc
      </button>
      {label ? (
        <div
          style={{
            position: 'absolute',
            left: 16,
            bottom: 16,
            maxWidth: '70%',
            color: 'rgba(240,235,227,0.85)',
            fontSize: 12,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}
        >
          {label}
        </div>
      ) : null}
      <img
        src={src}
        alt={label || ''}
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 'min(96vw, 1200px)',
          maxHeight: '90vh',
          objectFit: 'contain',
          borderRadius: 10,
          boxShadow: '0 24px 64px rgba(0,0,0,0.55)',
          cursor: 'default'
        }}
      />
    </div>,
    document.body
  )
}

function useImageDataUrl(path: string | undefined) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    if (!path) {
      setSrc(null)
      return
    }
    let cancelled = false
    void window.claia.images.read(path).then((r) => {
      if (cancelled || !r?.base64Data) return
      setSrc(`data:${r.mimeType};base64,${r.base64Data}`)
    })
    return () => {
      cancelled = true
    }
  }, [path])
  return src
}

const CHIP: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  maxWidth: 280,
  padding: '4px 10px 4px 4px',
  borderRadius: 8,
  border: '1px solid rgba(141,180,216,0.35)',
  background: 'rgba(141,180,216,0.08)',
  color: '#d5e6f5',
  fontSize: 11,
  fontFamily: 'inherit',
  cursor: 'default',
  textAlign: 'left'
}

/** Chat attachment chip — images open a zoomable lightbox on click. */
export function AttachmentChip({
  path,
  label,
  compact,
  onRemove,
  accent
}: {
  path: string
  label: string
  compact?: boolean
  /** When set, shows an X control; main click still expands/opens. */
  onRemove?: () => void
  /** Pending-attach gold tint vs message blue tint. */
  accent?: 'pending' | 'message'
}) {
  const isImage = IMAGE_EXTS.has(fileExt(path))
  const src = useImageDataUrl(isImage ? path : undefined)
  const [open, setOpen] = useState(false)
  const pending = accent === 'pending'

  const openFile = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (isImage && src) {
      setOpen(true)
      return
    }
    void window.claia.openPath(path)
  }

  return (
    <>
      <div
        style={{
          ...CHIP,
          maxWidth: compact ? 200 : 280,
          padding: compact ? '4px 8px 4px 4px' : CHIP.padding,
          border: pending
            ? '1px solid rgba(196,165,116,0.35)'
            : CHIP.border,
          background: pending ? 'rgba(196,165,116,0.1)' : CHIP.background,
          color: pending ? '#f0ebe3' : CHIP.color,
          gap: 6
        }}
      >
        <button
          type="button"
          title={isImage ? `${path} · คลิกเพื่อขยาย` : path}
          onClick={openFile}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            minWidth: 0,
            flex: 1,
            border: 'none',
            background: 'transparent',
            color: 'inherit',
            font: 'inherit',
            fontSize: 11,
            padding: 0,
            cursor: isImage && src ? 'zoom-in' : 'pointer',
            textAlign: 'left'
          }}
        >
          <PathThumb path={path} size="sm" />
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              minWidth: 0
            }}
          >
            {label}
          </span>
        </button>
        {onRemove ? (
          <button
            type="button"
            title="ถอดออก"
            aria-label="ถอดออก"
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              onRemove()
            }}
            style={{
              border: 'none',
              background: 'transparent',
              color: 'rgba(240,235,227,0.55)',
              cursor: 'pointer',
              padding: 2,
              display: 'inline-flex',
              flexShrink: 0,
              lineHeight: 0
            }}
          >
            <IconClose size={10} />
          </button>
        ) : null}
      </div>
      {open && src ? (
        <ImageLightbox src={src} label={label} onClose={() => setOpen(false)} />
      ) : null}
    </>
  )
}
