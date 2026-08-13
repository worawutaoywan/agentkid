import { useState, type CSSProperties, type ReactNode } from 'react'
import { BRAND } from '../brand'

interface TitleBarProps {
  cwd: string
  onPickFolder: () => void
}

interface SideToolsProps {
  onOpenModels: () => void
  onOpenSessions?: () => void
  onOpenSources?: () => void
  onEnterFloating?: () => void
}

const FONT = '"Avenir Next", "Segoe UI Variable", "Segoe UI", "Helvetica Neue", sans-serif'

const COLORS = {
  bg: '#161618',
  line: '#2a2a2e',
  text: '#ececec',
  mute: '#8a8a90',
  soft: '#b8b8be',
  accent: '#c4a574',
  hover: 'rgba(255,255,255,0.06)'
}

function shortPath(cwd: string): string {
  return cwd
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^C:\\Users\\[^\\]+/i, '~')
    .replace(/^\/home\/[^/]+/, '~')
}

function IconBtn({
  title,
  onClick,
  children
}: {
  title: string
  onClick: () => void
  children: ReactNode
}) {
  const [hover, setHover] = useState(false)
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        width: 34,
        height: 34,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: 'none',
        borderRadius: 8,
        background: hover ? COLORS.hover : 'transparent',
        color: hover ? COLORS.text : COLORS.soft,
        cursor: 'pointer',
        transition: 'background 120ms ease, color 120ms ease'
      }}
    >
      {children}
    </button>
  )
}

function FolderIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M2.5 4.5h4l1.2 1.3H13.5v6.2a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Settings — cog (NTI uses sliders; keep AGENTKID distinct). */
function SettingsIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
      <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.35" />
      <path
        d="M8 1.6l.55 1.55a4.9 4.9 0 0 1 1.55.64l1.55-.55.95.95-.55 1.55c.28.48.5 1 .64 1.55L14.4 8l-1.55.55a4.9 4.9 0 0 1-.64 1.55l.55 1.55-.95.95-1.55-.55a4.9 4.9 0 0 1-1.55.64L8 14.4l-.55-1.55a4.9 4.9 0 0 1-1.55-.64l-1.55.55-.95-.95.55-1.55a4.9 4.9 0 0 1-.64-1.55L1.6 8l1.55-.55c.14-.55.36-1.07.64-1.55l-.55-1.55.95-.95 1.55.55c.48-.28 1-.5 1.55-.64L8 1.6Z"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** History — chat turns (not NTI timeline ticks / not archive box). */
function ArchiveIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M3.2 3.2h7.2a1.4 1.4 0 0 1 1.4 1.4v3.6a1.4 1.4 0 0 1-1.4 1.4H7.1L4.8 11.8V9.6H3.2A1.4 1.4 0 0 1 1.8 8.2V4.6A1.4 1.4 0 0 1 3.2 3.2Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M7.4 6.6h5.4A1.2 1.2 0 0 1 14 7.8v3a1.2 1.2 0 0 1-1.2 1.2h-1.1v1.7L9.7 12H7.4A1.2 1.2 0 0 1 6.2 10.8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
        opacity="0.85"
      />
    </svg>
  )
}

/** Sources — open book (not NTI stacked trays). */
function SourcesIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M8 4.1c-1.1-.7-2.5-1-4.1-.9A1.1 1.1 0 0 0 2.8 4.3v7.1c1.5-.15 3-.05 4.2.7.4.25.8.25 1.2 0 1.2-.75 2.7-.85 4.2-.7V4.3a1.1 1.1 0 0 0-1.1-1.1c-1.6-.1-3 .2-4.1.9Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M8 4.2v8.1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  )
}

/** Companion — floating card with pin (not dual overlapping windows). */
function FloatingIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
      <rect
        x="3.2"
        y="4.2"
        width="9.6"
        height="8.2"
        rx="2.2"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <circle cx="8" cy="3.1" r="1.15" fill="currentColor" />
      <path d="M8 4.2V5.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path
        d="M5.6 8.2h4.8M5.6 10.2h3.2"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        opacity="0.75"
      />
    </svg>
  )
}



/** Top chrome — brand + folder only. */
export default function TitleBar({ cwd, onPickFolder }: TitleBarProps) {
  const platform = window.claia.platform
  // mac traffic lights left · Windows caption overlay right (min/max/close)
  const padLeft = platform === 'darwin' ? 78 : 14
  const padRight = platform === 'win32' ? 138 : 14
  const [folderHover, setFolderHover] = useState(false)
  const path = shortPath(cwd)
  const folderName = path.split(/[/\\]/).filter(Boolean).pop() || path

  return (
    <div
      style={{
        height: 44,
        background: COLORS.bg,
        borderBottom: `1px solid ${COLORS.line}`,
        display: 'flex',
        alignItems: 'center',
        padding: `0 ${padRight}px 0 ${padLeft}px`,
        fontFamily: FONT,
        color: COLORS.text,
        WebkitAppRegion: 'drag',
        WebkitUserSelect: 'none',
        flexShrink: 0
      } as CSSProperties}
    >
      <div
        title={BRAND.name}
        style={{
          display: 'flex',
          alignItems: 'center',
          marginRight: 18,
          WebkitAppRegion: 'no-drag'
        } as CSSProperties}
      >
        <span
          style={{
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: '0.14em',
            color: COLORS.text,
            lineHeight: 1
          }}
        >
          {BRAND.name}
        </span>
      </div>

      <div style={{ width: 1, height: 18, background: COLORS.line, marginRight: 14 }} />

      <button
        type="button"
        onClick={onPickFolder}
        title={cwd}
        onMouseEnter={() => setFolderHover(true)}
        onMouseLeave={() => setFolderHover(false)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          maxWidth: 420,
          minWidth: 0,
          padding: '5px 9px',
          borderRadius: 8,
          border: 'none',
          background: folderHover ? COLORS.hover : 'transparent',
          color: COLORS.text,
          cursor: 'pointer',
          fontFamily: FONT,
          WebkitAppRegion: 'no-drag',
          transition: 'background 120ms ease'
        } as CSSProperties}
      >
        <span style={{ color: COLORS.accent, display: 'flex' }}>
          <FolderIcon />
        </span>
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 12,
            fontWeight: 600
          }}
        >
          {folderName}
        </span>
        <span
          style={{
            fontSize: 10,
            color: COLORS.mute,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            maxWidth: 180
          }}
        >
          {path === folderName ? '' : path}
        </span>
      </button>

      <div style={{ flex: 1 }} />
    </div>
  )
}

/** Right vertical tool rail — sources / archive / settings. */
export function SideTools({
  onOpenModels,
  onOpenSessions,
  onOpenSources,
  onEnterFloating
}: SideToolsProps) {
  return (
    <aside
      style={{
        width: 52,
        flexShrink: 0,
        background: COLORS.bg,
        borderLeft: `1px solid ${COLORS.line}`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '12px 0',
        gap: 6,
        fontFamily: FONT
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 4
        }}
      >
        {onEnterFloating ? (
          <IconBtn title="หน้าต่าง Companion (Ctrl/Cmd+Shift+Space)" onClick={onEnterFloating}>
            <FloatingIcon />
          </IconBtn>
        ) : null}
        {onOpenSources ? (
          <IconBtn title="แหล่งข้อมูล (Ctrl/Cmd+Shift+S)" onClick={onOpenSources}>
            <SourcesIcon />
          </IconBtn>
        ) : null}
        {onOpenSessions ? (
          <IconBtn title="ประวัติเซสชัน (Ctrl/Cmd+Shift+H)" onClick={onOpenSessions}>
            <ArchiveIcon />
          </IconBtn>
        ) : null}
        <IconBtn title="การตั้งค่า" onClick={onOpenModels}>
          <SettingsIcon />
        </IconBtn>
      </div>
    </aside>
  )
}
