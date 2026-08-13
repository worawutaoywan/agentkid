import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode
} from 'react'
import { PANEL, PANEL_FONT, SIDE_PANEL_WIDTH } from '../panelChrome'
import type { AddSourcesResult, KnowledgeSource } from '../types'
import { SourceThumb } from './SourceThumb'

interface SourcesPanelProps {
  open: boolean
  tabId: string
  cwd: string
  onClose: () => void
}

const FONT = PANEL_FONT
const C = PANEL

function shortPath(p: string): string {
  return p
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^C:\\Users\\[^\\]+/i, '~')
    .replace(/^\/home\/[^/]+/, '~')
}

function kindLabel(kind: KnowledgeSource['kind']): string {
  if (kind === 'directory') return 'โฟลเดอร์'
  if (kind === 'url') return 'ลิงก์'
  return 'ไฟล์'
}

function displaySourcePath(source: KnowledgeSource): string {
  if (source.kind === 'url') {
    return source.path.replace(/^https?:\/\//i, '')
  }
  return shortPath(source.path)
}

function SourceRow({
  source,
  onRemove
}: {
  source: KnowledgeSource
  onRemove: () => void
}) {
  const [hover, setHover] = useState(false)
  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'grid',
        gridTemplateColumns: '44px 1fr auto',
        gap: 12,
        alignItems: 'center',
        minHeight: 72,
        padding: '10px 12px',
        borderRadius: 10,
        border: `1px solid ${hover ? C.accentBorder : C.line}`,
        background: hover ? C.elevHover : C.elev,
        transition: 'border-color 140ms ease, background 140ms ease'
      }}
    >
      <SourceThumb source={source} />
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: C.text,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}
        >
          {source.label}
        </div>
        <div
          title={source.path}
          style={{
            marginTop: 3,
            fontSize: 11,
            color: C.mute,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}
        >
          {kindLabel(source.kind)} · {displaySourcePath(source)}
        </div>
      </div>
      <button
        type="button"
        title="ลบแหล่งข้อมูล"
        onClick={onRemove}
        style={{
          border: 'none',
          background: 'transparent',
          color: hover ? C.danger : C.mute,
          fontSize: 10,
          letterSpacing: '0.02em',
          fontWeight: 600,
          cursor: 'pointer',
          fontFamily: FONT,
          padding: '6px 4px',
          opacity: hover ? 1 : 0.55,
          transition: 'opacity 120ms ease, color 120ms ease'
        }}
      >
        ลบ
      </button>
    </div>
  )
}

function ActionBtn({
  children,
  onClick,
  primary
}: {
  children: ReactNode
  onClick: () => void
  primary?: boolean
}) {
  const [hover, setHover] = useState(false)
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        flex: 1,
        height: 36,
        borderRadius: 9,
        border: `1px solid ${primary ? C.accentBorder : C.line}`,
        background: primary
          ? hover
            ? 'rgba(196,165,116,0.2)'
            : C.accentDim
          : hover
            ? C.hover
            : 'transparent',
        color: primary ? C.accent : C.soft,
        fontFamily: FONT,
        fontSize: 12,
        fontWeight: 600,
        letterSpacing: '0.04em',
        cursor: 'pointer',
        transition: 'background 120ms ease, border-color 120ms ease'
      }}
    >
      {children}
    </button>
  )
}

function extractHttpUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"']+/gi) ?? []
  return matches.map((u) => u.replace(/[),.;]+$/g, ''))
}

function collectDroppedPaths(dt: DataTransfer): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (raw: string) => {
    const path = String(raw ?? '').trim()
    if (!path || seen.has(path)) return
    seen.add(path)
    out.push(path)
  }

  if (dt.items?.length) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i]
      if (!item || item.kind !== 'file') continue
      const file = item.getAsFile()
      if (!file) continue
      push(window.claia.sources.pathForFile(file))
    }
  }

  if (out.length === 0 && dt.files?.length) {
    for (const file of Array.from(dt.files)) {
      push(window.claia.sources.pathForFile(file))
    }
  }

  if (out.length === 0) {
    const uriList = dt.getData('text/uri-list')
    const plain = dt.getData('text/plain')
    for (const u of extractHttpUrls(`${uriList}\n${plain}`)) push(u)
  }

  return out
}

function DropZone({ active }: { active: boolean }) {
  return (
    <div
      style={{
        marginTop: 12,
        minHeight: 88,
        borderRadius: 12,
        border: `1px dashed ${active ? C.accentBorder : C.line}`,
        background: active ? C.accentDim : 'rgba(255,255,255,0.015)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        padding: '16px 14px',
        transition: 'border-color 140ms ease, background 140ms ease'
      }}
    >
      <div
        style={{
          fontSize: 12,
          letterSpacing: '0.02em',
          fontWeight: 650,
          color: active ? C.accent : C.soft
        }}
      >
        {active ? 'วางเพื่อเพิ่ม' : 'ลากมาวาง'}
      </div>
      <div
        style={{
          fontSize: 11.5,
          color: C.mute,
          textAlign: 'center',
          lineHeight: 1.45,
          maxWidth: 260
        }}
      >
        ลากไฟล์ โฟลเดอร์ หรือลิงก์ http(s) มาวางที่นี่
      </div>
    </div>
  )
}

export default function SourcesPanel({ open, tabId, cwd, onClose }: SourcesPanelProps) {
  const [items, setItems] = useState<KnowledgeSource[]>([])
  const [loading, setLoading] = useState(false)
  const [addingUrl, setAddingUrl] = useState(false)
  const [urlDraft, setUrlDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [rejectedNote, setRejectedNote] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)

  const applyAddResult = (result: AddSourcesResult) => {
    setItems(result.sources)
    if (result.rejected.length === 0) {
      setRejectedNote(null)
      return
    }
    const lines = result.rejected.slice(0, 4).map((r) => {
      const name = /^https?:\/\//i.test(r.path)
        ? r.path.replace(/^https?:\/\//i, '').slice(0, 48)
        : r.path.split(/[/\\]/).pop() || r.path
      return `${name} — ${r.reason}`
    })
    const more =
      result.rejected.length > 4 ? `\nและอีก ${result.rejected.length - 4} รายการ` : ''
    setRejectedNote(
      `ไม่รับเข้าแหล่งข้อมูล ${result.rejected.length} รายการ เพื่อรักษาความน่าเชื่อถือ\n${lines.join('\n')}${more}`
    )
  }

  const load = useCallback(async () => {
    if (!tabId || !cwd) return
    setLoading(true)
    setError(null)
    try {
      const list = (await window.claia.sources.list(tabId, cwd)) as KnowledgeSource[]
      setItems(list)
    } catch (e) {
      setError((e as Error).message || 'ไม่สามารถโหลดแหล่งข้อมูลได้')
      setItems([])
    } finally {
      setLoading(false)
    }
  }, [tabId, cwd])

  useEffect(() => {
    if (!open) {
      dragDepth.current = 0
      setDragging(false)
      return
    }
    void load()
  }, [open, load])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const addPaths = useCallback(
    async (paths: string[]) => {
      if (!paths.length || !tabId) return
      setError(null)
      setRejectedNote(null)
      const result = (await window.claia.sources.add(tabId, cwd, paths)) as AddSourcesResult
      applyAddResult(result)
    },
    [tabId, cwd]
  )

  useEffect(() => {
    if (!open || !tabId) return
    return window.claia.sources.onChanged((changedTabId) => {
      if (changedTabId === tabId) void load()
    })
  }, [open, tabId, load])

  if (!open) return null

  const addFiles = async () => {
    setError(null)
    setRejectedNote(null)
    const paths = await window.claia.sources.pickFiles()
    if (!paths?.length) return
    await addPaths(paths)
  }

  const addFolders = async () => {
    setError(null)
    setRejectedNote(null)
    const paths = await window.claia.sources.pickFolders()
    if (!paths?.length) return
    await addPaths(paths)
  }

  const addUrl = async () => {
    const raw = urlDraft.trim()
    if (!raw) return
    setError(null)
    setRejectedNote(null)
    setAddingUrl(true)
    try {
      const urls = extractHttpUrls(raw)
      const candidates = urls.length ? urls : [raw]
      await addPaths(candidates)
      if (urls.length || /^https?:\/\//i.test(raw)) setUrlDraft('')
    } finally {
      setAddingUrl(false)
    }
  }

  const dropTypes = (dt: DataTransfer) => [...dt.types]
  const isSourceDrag = (dt: DataTransfer) => {
    const types = dropTypes(dt)
    return (
      types.includes('Files') ||
      types.includes('text/uri-list') ||
      types.includes('text/plain')
    )
  }

  const onDragEnter = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!isSourceDrag(e.dataTransfer)) return
    dragDepth.current += 1
    setDragging(true)
  }

  const onDragOver = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!isSourceDrag(e.dataTransfer)) return
    e.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }

  const onDragLeave = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragging(false)
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepth.current = 0
    setDragging(false)
    const paths = collectDroppedPaths(e.dataTransfer)
    if (paths.length === 0) {
      setRejectedNote('ไม่สามารถอ่านเส้นทางจากรายการที่ลากวางได้')
      return
    }
    void addPaths(paths)
  }

  const remove = async (id: string) => {
    const list = (await window.claia.sources.remove(tabId, cwd, id)) as KnowledgeSource[]
    setItems(list)
  }

  const clearAll = async () => {
    const list = (await window.claia.sources.clear(tabId, cwd)) as KnowledgeSource[]
    setItems(list)
  }

  return (
    <aside
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      style={{
        width: SIDE_PANEL_WIDTH,
        background: C.bg,
        borderLeft: `1px solid ${C.line}`,
        display: 'flex',
        flexDirection: 'column',
        fontFamily: FONT,
        color: C.text,
        flexShrink: 0,
        position: 'relative'
      } as CSSProperties}
    >
      <div
        style={{
          padding: '18px 20px 16px',
          borderBottom: `1px solid ${C.line}`,
          flexShrink: 0
        }}
      >
        <div
          style={{
            fontSize: 11,
            letterSpacing: '0.14em',
            color: C.accent,
            fontWeight: 600,
            marginBottom: 4
          }}
        >
          ความรู้
        </div>
        <div style={{ fontSize: 18, fontWeight: 650, letterSpacing: '0.02em' }}>แหล่งข้อมูล</div>
        <div style={{ marginTop: 6, fontSize: 11, color: C.mute, lineHeight: 1.45 }}>
          เฉพาะแท็บนี้ · ไม่แชร์กับแท็บอื่น
        </div>
      </div>

      <div style={{ padding: '14px 20px 0', flexShrink: 0 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <ActionBtn primary onClick={() => void addFiles()}>
            + ไฟล์
          </ActionBtn>
          <ActionBtn primary onClick={() => void addFolders()}>
            + โฟลเดอร์
          </ActionBtn>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void addUrl()
          }}
          style={{ display: 'flex', gap: 8, marginTop: 8 }}
        >
          <input
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.target.value)}
            placeholder="https://…"
            spellCheck={false}
            disabled={addingUrl}
            style={{
              flex: 1,
              minWidth: 0,
              height: 36,
              borderRadius: 9,
              border: `1px solid ${C.line}`,
              background: C.elev,
              color: C.text,
              fontFamily: FONT,
              fontSize: 12,
              padding: '0 12px',
              outline: 'none'
            }}
          />
          <button
            type="submit"
            disabled={addingUrl || !urlDraft.trim()}
            style={{
              height: 36,
              padding: '0 14px',
              borderRadius: 9,
              border: `1px solid ${C.accentBorder}`,
              background: addingUrl ? 'rgba(196,165,116,0.1)' : C.accentDim,
              color: C.accent,
              fontFamily: FONT,
              fontSize: 12,
              fontWeight: 600,
              letterSpacing: '0.04em',
              cursor: addingUrl || !urlDraft.trim() ? 'default' : 'pointer',
              opacity: !urlDraft.trim() ? 0.45 : 1,
              flexShrink: 0
            }}
          >
            {addingUrl ? '…' : '+ ลิงก์'}
          </button>
        </form>
        <DropZone active={dragging} />
        <div
          title={cwd}
          style={{
            marginTop: 10,
            fontSize: 11.5,
            color: C.mute,
            lineHeight: 1.45
          }}
        >
          รับไฟล์ที่อ่านได้ (ข้อความ PDF Word Excel PowerPoint รูป) โฟลเดอร์ที่มีไฟล์ดังกล่าว และลิงก์ http(s)
          <div
            style={{
              marginTop: 4,
              color: C.soft,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {shortPath(cwd)}
          </div>
        </div>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '14px 20px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8
        }}
      >
        {error ? (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 8,
              border: '1px solid rgba(216,138,122,0.35)',
              background: 'rgba(216,138,122,0.08)',
              color: C.danger,
              fontSize: 12
            }}
          >
            {error}
          </div>
        ) : null}

        {rejectedNote ? (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 8,
              border: `1px solid ${C.accentBorder}`,
              background: C.accentDim,
              color: C.soft,
              fontSize: 11.5,
              lineHeight: 1.5,
              whiteSpace: 'pre-wrap'
            }}
          >
            {rejectedNote}
          </div>
        ) : null}

        {loading ? (
          <div style={{ padding: '28px 8px', textAlign: 'center', color: C.mute, fontSize: 12 }}>
            กำลังโหลด…
          </div>
        ) : items.length === 0 ? (
          <div
            style={{
              padding: '28px 16px',
              textAlign: 'center',
              color: C.mute,
              fontSize: 12.5,
              lineHeight: 1.55
            }}
          >
            <div style={{ color: C.soft, fontWeight: 600, marginBottom: 6 }}>ยังไม่มีแหล่งข้อมูล</div>
            ลากวางไฟล์ โฟลเดอร์ หรือเพิ่มไฟล์ / โฟลเดอร์ / ลิงก์ด้านบน
          </div>
        ) : (
          items.map((s) => (
            <SourceRow key={s.id} source={s} onRemove={() => void remove(s.id)} />
          ))
        )}
      </div>

      <div
        style={{
          padding: '12px 20px 14px',
          borderTop: `1px solid ${C.line}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexShrink: 0
        }}
      >
        <span style={{ fontSize: 10.5, color: C.mute, letterSpacing: '0.02em', lineHeight: 1.35 }}>
          {items.length} รายการ · แท็บนี้เท่านั้น · บันทึกใน ~/.agentkid
          {items.length > 0 ? (
            <span style={{ display: 'block', color: '#5a5a62' }}>
              ไฟล์อยู่นอกโปรเจกต์ได้ (เช่น Downloads) — กดเริ่มเซสชันใหม่เพื่อให้เอเจนต์โหลดรายการนี้
              (กฎของแท็บนี้เมื่อส่งข้อความ · ไม่พึ่ง ~/.claude/settings.json)
            </span>
          ) : null}
        </span>
        {items.length > 0 ? (
          <button
            type="button"
            onClick={() => void clearAll()}
            style={{
              border: 'none',
              background: 'transparent',
              color: C.mute,
              fontSize: 11,
              cursor: 'pointer',
              fontFamily: FONT,
              letterSpacing: '0.04em'
            }}
          >
            ล้างทั้งหมด
          </button>
        ) : null}
      </div>
    </aside>
  )
}
