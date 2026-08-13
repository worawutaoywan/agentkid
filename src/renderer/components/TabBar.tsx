import { useState, type CSSProperties } from 'react'
import { PANEL, PANEL_FONT } from '../panelChrome'

export type TabStatus = 'starting' | 'running' | 'exited' | 'error'

export interface WorkTabInfo {
  id: string
  title: string
  subtitle?: string
  status: TabStatus
}

interface TabBarProps {
  tabs: WorkTabInfo[]
  activeId: string
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onNew: () => void
}

const C = PANEL
const FONT = PANEL_FONT

function statusDot(status: TabStatus): string {
  if (status === 'running') return C.ok
  if (status === 'error' || status === 'exited') return C.danger
  if (status === 'starting') return C.accent
  return C.mute
}

function TabChip({
  tab,
  active,
  canClose,
  onSelect,
  onClose
}: {
  tab: WorkTabInfo
  active: boolean
  canClose: boolean
  onSelect: () => void
  onClose: () => void
}) {
  const [hover, setHover] = useState(false)
  const [closeHover, setCloseHover] = useState(false)

  return (
    <div
      role="tab"
      aria-selected={active}
      onClick={onSelect}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        maxWidth: 200,
        minWidth: 108,
        height: 34,
        padding: '0 10px 0 12px',
        borderRadius: 0,
        cursor: 'pointer',
        fontFamily: FONT,
        background: active
          ? 'linear-gradient(180deg, #1a1a1e 0%, #141416 100%)'
          : hover
            ? 'rgba(255,255,255,0.03)'
            : 'transparent',
        color: active ? C.text : C.mute,
        transition: 'background 140ms ease, color 140ms ease',
        flexShrink: 0,
        borderRight: `1px solid ${C.line}`
      }}
    >
      {/* Active gold underline */}
      <span
        aria-hidden
        style={{
          position: 'absolute',
          left: 10,
          right: 10,
          bottom: 0,
          height: 2,
          borderRadius: 1,
          background: active ? C.accent : 'transparent',
          boxShadow: active ? '0 0 10px rgba(196,165,116,0.35)' : 'none',
          transition: 'background 140ms ease, box-shadow 140ms ease'
        }}
      />
      <span
        style={{
          width: 5,
          height: 5,
          borderRadius: '50%',
          background: statusDot(tab.status),
          boxShadow: tab.status === 'running' ? `0 0 6px ${C.ok}` : 'none',
          flexShrink: 0,
          opacity: active ? 1 : 0.75
        }}
      />
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 12,
            fontWeight: active ? 650 : 500,
            letterSpacing: active ? '0.02em' : '0.01em',
            color: active ? C.text : hover ? C.soft : C.mute,
            lineHeight: 1.2
          }}
        >
          {tab.title}
        </span>
        {tab.subtitle ? (
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontSize: 9.5,
              letterSpacing: '0.04em',
              color: active ? 'rgba(196,165,116,0.75)' : '#55555c',
              lineHeight: 1.1
            }}
          >
            {tab.subtitle}
          </span>
        ) : null}
      </div>
      {canClose ? (
        <button
          type="button"
          title="ปิดแท็บ"
          aria-label="ปิดแท็บ"
          onClick={(e) => {
            e.stopPropagation()
            onClose()
          }}
          onMouseEnter={() => setCloseHover(true)}
          onMouseLeave={() => setCloseHover(false)}
          style={{
            width: 18,
            height: 18,
            border: 'none',
            borderRadius: 4,
            padding: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: closeHover ? 'rgba(255,255,255,0.08)' : 'transparent',
            color: closeHover ? C.text : C.mute,
            cursor: 'pointer',
            flexShrink: 0,
            opacity: hover || active ? 1 : 0,
            transition: 'opacity 120ms ease, background 120ms ease'
          }}
        >
          <svg width="8" height="8" viewBox="0 0 10 10" fill="none">
            <path d="M2 2l6 6M8 2L2 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      ) : null}
    </div>
  )
}

export default function TabBar({
  tabs,
  activeId,
  onSelect,
  onClose,
  onNew
}: TabBarProps) {
  const [plusHover, setPlusHover] = useState(false)

  return (
    <div
      role="tablist"
      style={{
        height: 40,
        background: 'linear-gradient(180deg, #161618 0%, #121214 100%)',
        borderBottom: `1px solid ${C.line}`,
        display: 'flex',
        alignItems: 'stretch',
        padding: '0 12px 0 4px',
        gap: 0,
        flexShrink: 0,
        fontFamily: FONT,
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.03)'
      } as CSSProperties}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'stretch',
          flex: 1,
          minWidth: 0,
          overflowX: 'auto',
          overflowY: 'hidden'
        }}
      >
        {tabs.map((tab) => (
          <TabChip
            key={tab.id}
            tab={tab}
            active={tab.id === activeId}
            canClose={tabs.length > 1}
            onSelect={() => onSelect(tab.id)}
            onClose={() => onClose(tab.id)}
          />
        ))}
        {/* Sit beside tabs (browser-style) — not under TitleBar actions on the right */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: '0 6px 0 8px',
            flexShrink: 0
          }}
        >
          <button
            type="button"
            title="แท็บใหม่ (Ctrl/Cmd+T)"
            aria-label="แท็บใหม่"
            onClick={onNew}
            onMouseEnter={() => setPlusHover(true)}
            onMouseLeave={() => setPlusHover(false)}
            style={{
              height: 26,
              minWidth: 26,
              padding: '0 9px',
              border: `1px solid ${plusHover ? C.accentBorder : 'transparent'}`,
              borderRadius: 6,
              background: plusHover ? C.accentDim : 'transparent',
              color: plusHover ? C.accent : C.mute,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5,
              fontFamily: FONT,
              fontSize: 11,
              letterSpacing: '0.06em',
              fontWeight: 600,
              transition: 'background 120ms ease, color 120ms ease, border-color 120ms ease'
            }}
          >
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden>
              <path d="M6 2v8M2 6h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <span>ใหม่</span>
          </button>
        </div>
      </div>
    </div>
  )
}
