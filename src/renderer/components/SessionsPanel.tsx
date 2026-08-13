import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react'
import { PANEL, PANEL_FONT, SIDE_PANEL_WIDTH } from '../panelChrome'
import type { ArchiveProject, SessionSummary } from '../types'
import type { AgentEngine } from '../../shared/engine'
import ConfirmDialog from './ConfirmDialog'
import { IconChevronDown, IconChevronRight } from './icons'

interface SessionsPanelProps {
  open: boolean
  cwd: string
  /** When engine switches, reload the matching archive store. */
  engine?: AgentEngine
  onClose: () => void
  onResume: (session: SessionSummary) => void | Promise<void>
}

type Scope = 'folder' | 'recent'

const FONT = PANEL_FONT
const C = PANEL

function shortPath(cwd: string): string {
  return cwd
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^C:\\Users\\[^\\]+/i, '~')
    .replace(/^\/home\/[^/]+/, '~')
}

function formatWhen(iso: string | null, mtimeMs: number): string {
  const t = iso ? Date.parse(iso) : mtimeMs
  if (!Number.isFinite(t) || t <= 0) return '—'
  const abs = new Date(t).toLocaleString('th-TH', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
  const diff = Date.now() - t
  if (!Number.isFinite(diff) || diff < 0) return abs
  const min = Math.floor(diff / 60_000)
  let rel = 'เมื่อสักครู่'
  if (min >= 1 && min < 60) rel = `${min} นาทีที่แล้ว`
  else if (min >= 60) {
    const hr = Math.floor(min / 60)
    if (hr < 24) rel = `${hr} ชม.ที่แล้ว`
    else {
      const day = Math.floor(hr / 24)
      if (day < 14) rel = `${day} วันที่แล้ว`
      else return abs
    }
  }
  return `${abs} · ${rel}`
}

function matchesQuery(session: SessionSummary, raw: string, projectName?: string): boolean {
  const q = raw.trim().toLowerCase()
  if (!q) return true
  const hay = [
    session.title,
    session.preview,
    session.cwd,
    shortPath(session.cwd),
    session.id,
    session.id.slice(0, 8),
    projectName || ''
  ]
    .join('\n')
    .toLowerCase()
  return hay.includes(q)
}

const miniBtn: CSSProperties = {
  border: `1px solid ${C.line}`,
  background: 'transparent',
  color: C.mute,
  borderRadius: 6,
  padding: '3px 8px',
  fontSize: 10,
  fontFamily: FONT,
  cursor: 'pointer',
  letterSpacing: '0.02em'
}

function SessionRow({
  session,
  busy,
  projects,
  onResume,
  onDelete,
  onRename,
  onMove,
  onMakeProject
}: {
  session: SessionSummary
  busy: boolean
  projects: ArchiveProject[]
  onResume: () => void
  onDelete: () => void
  onRename: (title: string) => Promise<void>
  onMove: (projectId: string | null) => Promise<void>
  onMakeProject: () => void
}) {
  const [hover, setHover] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(session.title)

  useEffect(() => {
    if (!editing) setDraft(session.title)
  }, [session.title, editing])

  const saveTitle = async () => {
    setEditing(false)
    const next = draft.trim()
    if (next === session.title.trim()) return
    await onRename(next)
  }

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        width: '100%',
        boxSizing: 'border-box',
        border: `1px solid ${hover ? C.accentBorder : C.line}`,
        borderRadius: 10,
        padding: 12,
        background: hover ? C.elevHover : C.elev,
        color: C.text,
        fontFamily: FONT,
        display: 'grid',
        gridTemplateColumns: '3px minmax(0, 1fr) auto',
        columnGap: 10,
        alignItems: 'start',
        transition: 'border-color 140ms ease, background 140ms ease',
        opacity: busy ? 0.65 : 1
      }}
    >
      <div
        style={{
          width: 3,
          alignSelf: 'stretch',
          borderRadius: 2,
          background: hover ? C.accent : C.line,
          minHeight: 42
        }}
      />
      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {editing ? (
          <input
            autoFocus
            value={draft}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => void saveTitle()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void saveTitle()
              }
              if (e.key === 'Escape') {
                setDraft(session.title)
                setEditing(false)
              }
            }}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              border: `1px solid ${C.accentBorder}`,
              borderRadius: 6,
              background: '#101012',
              color: C.text,
              fontFamily: FONT,
              fontSize: 13,
              fontWeight: 600,
              padding: '5px 8px',
              outline: 'none'
            }}
          />
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={onResume}
            onDoubleClick={(e) => {
              e.preventDefault()
              setEditing(true)
            }}
            title={`${session.title}\nดับเบิลคลิกเพื่อตั้งชื่อ`}
            style={{
              minWidth: 0,
              border: 'none',
              background: 'transparent',
              padding: 0,
              margin: 0,
              textAlign: 'left',
              color: 'inherit',
              fontFamily: FONT,
              cursor: busy ? 'wait' : 'pointer'
            }}
          >
            <div
              style={{
                fontSize: 13,
                fontWeight: 600,
                letterSpacing: '0.01em',
                lineHeight: 1.3,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              {session.title}
            </div>
          </button>
        )}
        <div
          style={{
            fontSize: 11,
            color: C.mute,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}
        >
          {formatWhen(session.updatedAt, session.mtimeMs)}
          <span style={{ color: C.line }}> · </span>
          {session.preview}
        </div>
        <div
          title={session.cwd}
          style={{
            fontSize: 10.5,
            color: C.soft,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap'
          }}
        >
          {shortPath(session.cwd)}
          <span style={{ color: C.mute }}> · {session.id.slice(0, 8)}</span>
        </div>
        {hover || editing ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
            <button type="button" disabled={busy} style={miniBtn} onClick={() => setEditing(true)}>
              ตั้งชื่อ
            </button>
            <button
              type="button"
              disabled={busy}
              style={miniBtn}
              onClick={() => void onMakeProject()}
              title="สร้างโปรเจกต์ใหม่แล้วใส่เซสชันนี้เข้าไป"
            >
              + โปรเจกต์
            </button>
            <select
              disabled={busy}
              value={session.archiveProjectId || ''}
              onChange={(e) => void onMove(e.target.value || null)}
              title="ย้ายเข้าโปรเจกต์"
              style={{
                ...miniBtn,
                maxWidth: 140,
                paddingRight: 4,
                color: C.text
              }}
            >
              <option value="">ไม่จัดกลุ่ม</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          flexShrink: 0
        }}
      >
        <button
          type="button"
          disabled={busy}
          onClick={onResume}
          style={{
            ...miniBtn,
            borderColor: hover ? C.accentBorder : C.line,
            color: hover ? C.accent : C.mute,
            fontWeight: 650,
            letterSpacing: '0.02em',
            minWidth: 64
          }}
        >
          เปิด
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onDelete}
          style={{
            ...miniBtn,
            color: hover ? C.danger : C.mute,
            borderColor: hover ? 'rgba(216,138,122,0.45)' : C.line,
            fontWeight: 650,
            letterSpacing: '0.02em',
            minWidth: 64
          }}
        >
          ลบ
        </button>
      </div>
    </div>
  )
}

function ProjectHeader({
  name,
  count,
  onRename,
  onDelete,
  collapsed,
  onToggle
}: {
  name: string
  count: number
  onRename: (name: string) => Promise<void>
  onDelete: () => void
  collapsed: boolean
  onToggle: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  useEffect(() => {
    if (!editing) setDraft(name)
  }, [name, editing])

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '4px 2px 2px',
        marginTop: 6
      }}
    >
      <button
        type="button"
        onClick={onToggle}
        style={{
          border: 'none',
          background: 'transparent',
          color: C.accent,
          cursor: 'pointer',
          fontFamily: FONT,
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: '0.06em',
          padding: 0,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          minWidth: 0,
          flex: 1,
          textAlign: 'left'
        }}
      >
        <span style={{ opacity: 0.7, display: 'inline-flex' }}>
          {collapsed ? <IconChevronRight size={11} /> : <IconChevronDown size={11} />}
        </span>
        {editing ? (
          <input
            autoFocus
            value={draft}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              setEditing(false)
              const next = draft.trim()
              if (next && next !== name) void onRename(next)
            }}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') {
                ;(e.target as HTMLInputElement).blur()
              }
              if (e.key === 'Escape') {
                setDraft(name)
                setEditing(false)
              }
            }}
            style={{
              flex: 1,
              minWidth: 0,
              border: `1px solid ${C.accentBorder}`,
              borderRadius: 6,
              background: '#101012',
              color: C.text,
              fontFamily: FONT,
              fontSize: 12,
              fontWeight: 650,
              padding: '3px 6px',
              outline: 'none'
            }}
          />
        ) : (
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {name}
            <span style={{ color: C.mute, fontWeight: 500 }}> · {count}</span>
          </span>
        )}
      </button>
      <button
        type="button"
        style={miniBtn}
        onClick={() => setEditing(true)}
        title="เปลี่ยนชื่อโปรเจกต์"
      >
        ชื่อ
      </button>
      <button type="button" style={miniBtn} onClick={onDelete} title="ลบโปรเจกต์ (เซสชันยังอยู่)">
        ลบกล่อง
      </button>
    </div>
  )
}

function ScopeTab({
  active,
  onClick,
  children
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: 1,
        border: 'none',
        borderRadius: 8,
        padding: '8px 10px',
        fontFamily: FONT,
        fontSize: 12,
        fontWeight: active ? 650 : 500,
        letterSpacing: '0.02em',
        cursor: 'pointer',
        color: active ? C.accent : C.mute,
        background: active ? C.accentDim : 'transparent',
        boxShadow: active ? `inset 0 0 0 1px ${C.accentBorder}` : 'none',
        transition: 'background 120ms ease, color 120ms ease'
      }}
    >
      {children}
    </button>
  )
}

export default function SessionsPanel({ open, cwd, engine, onClose, onResume }: SessionsPanelProps) {
  const [scope, setScope] = useState<Scope>('folder')
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<SessionSummary[]>([])
  const [projects, setProjects] = useState<ArchiveProject[]>([])
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resumingId, setResumingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<SessionSummary | null>(null)
  const [pendingDeleteProject, setPendingDeleteProject] = useState<ArchiveProject | null>(null)
  const [nameDialog, setNameDialog] = useState<null | {
    mode: 'empty' | 'from-session'
    session?: SessionSummary
    draft: string
  }>(null)
  const [nameBusy, setNameBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [list, projs] = await Promise.all([
        scope === 'folder'
          ? (window.claia.sessions.listForCwd(cwd, engine) as Promise<SessionSummary[]>)
          : (window.claia.sessions.listRecent(engine) as Promise<SessionSummary[]>),
        window.claia.archive.listProjects() as Promise<ArchiveProject[]>
      ])
      setItems(list)
      setProjects(projs)
    } catch (e) {
      setError((e as Error).message || 'ไม่สามารถโหลดคลังเซสชันได้')
      setItems([])
      setProjects([])
    } finally {
      setLoading(false)
    }
  }, [cwd, scope, engine])

  useEffect(() => {
    if (!open) {
      setResumingId(null)
      setDeletingId(null)
      setPendingDelete(null)
      setPendingDeleteProject(null)
      return
    }
    void load()
  }, [open, load])

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of projects) map.set(p.id, p.name)
    return map
  }, [projects])

  const filtered = useMemo(() => {
    const list = items.filter((s) =>
      matchesQuery(s, query, s.archiveProjectId ? projectNameById.get(s.archiveProjectId) : undefined)
    )
    list.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0))
    return list
  }, [items, query, projectNameById])

  const grouped = useMemo(() => {
    const byProject = new Map<string, SessionSummary[]>()
    const ungrouped: SessionSummary[] = []
    for (const s of filtered) {
      const pid = s.archiveProjectId || null
      if (!pid || !projectNameById.has(pid)) {
        ungrouped.push(s)
        continue
      }
      const arr = byProject.get(pid) || []
      arr.push(s)
      byProject.set(pid, arr)
    }
    const projectBlocks = projects
      .filter((p) => byProject.has(p.id))
      .map((p) => ({ project: p, sessions: byProject.get(p.id)! }))
    // Projects with no matching sessions in current filter still show when query empty
    if (!query.trim()) {
      for (const p of projects) {
        if (!byProject.has(p.id)) {
          projectBlocks.push({ project: p, sessions: [] })
        }
      }
    }
    return { projectBlocks, ungrouped }
  }, [filtered, projects, projectNameById, query])

  const resume = async (session: SessionSummary) => {
    setResumingId(session.id)
    setError(null)
    try {
      await onResume(session)
      onClose()
    } catch (e) {
      setError((e as Error).message || 'ไม่สามารถเปิดเซสชันได้')
      setResumingId(null)
    }
  }

  const confirmRemove = async () => {
    const session = pendingDelete
    if (!session) return
    setDeletingId(session.id)
    setError(null)
    try {
      const result = await window.claia.sessions.delete(session.projectKey, session.id, engine)
      if (!result?.ok) {
        setError(result?.error || 'ลบเซสชันไม่สำเร็จ')
        return
      }
      setItems((prev) =>
        prev.filter((s) => !(s.id === session.id && s.projectKey === session.projectKey))
      )
      setPendingDelete(null)
    } catch (e) {
      setError((e as Error).message || 'ลบเซสชันไม่สำเร็จ')
    } finally {
      setDeletingId(null)
    }
  }

  const renameSession = async (session: SessionSummary, title: string) => {
    const r = await window.claia.sessions.setTitle(session.id, title, engine)
    if (!r.ok) {
      setError(r.error || 'ตั้งชื่อไม่สำเร็จ')
      return
    }
    setItems((prev) =>
      prev.map((s) => (s.id === session.id ? { ...s, title: title.trim() || s.title } : s))
    )
  }

  const moveSession = async (session: SessionSummary, projectId: string | null) => {
    const r = await window.claia.sessions.setProject(session.id, projectId, engine)
    if (!r.ok) {
      setError(r.error || 'ย้ายโปรเจกต์ไม่สำเร็จ')
      return
    }
    setItems((prev) =>
      prev.map((s) => (s.id === session.id ? { ...s, archiveProjectId: projectId } : s))
    )
    const projs = (await window.claia.archive.listProjects()) as ArchiveProject[]
    setProjects(projs)
  }

  const makeProjectFromSession = (session: SessionSummary) => {
    setNameDialog({
      mode: 'from-session',
      session,
      draft: session.title.slice(0, 48) || 'โปรเจกต์ใหม่'
    })
  }

  const createEmptyProject = () => {
    setNameDialog({ mode: 'empty', draft: 'โปรเจกต์ใหม่' })
  }

  const submitNameDialog = async () => {
    if (!nameDialog) return
    const name = nameDialog.draft.trim() || 'โปรเจกต์ใหม่'
    setNameBusy(true)
    setError(null)
    try {
      if (nameDialog.mode === 'from-session' && nameDialog.session) {
        const session = nameDialog.session
        const project = await window.claia.archive.createProject(name, {
          sessionId: session.id,
          engine
        })
        setProjects((prev) => [project, ...prev.filter((p) => p.id !== project.id)])
        setItems((prev) =>
          prev.map((s) => (s.id === session.id ? { ...s, archiveProjectId: project.id } : s))
        )
      } else {
        const project = await window.claia.archive.createProject(name, { engine })
        setProjects((prev) => [project, ...prev.filter((p) => p.id !== project.id)])
      }
      setNameDialog(null)
    } catch (e) {
      setError((e as Error).message || 'สร้างโปรเจกต์ไม่สำเร็จ')
    } finally {
      setNameBusy(false)
    }
  }

  const renameProject = async (id: string, name: string) => {
    const r = await window.claia.archive.renameProject(id, name)
    if (!r.ok) {
      setError(r.error || 'เปลี่ยนชื่อโปรเจกต์ไม่สำเร็จ')
      return
    }
    if (r.project) {
      setProjects((prev) => prev.map((p) => (p.id === id ? r.project! : p)))
    }
  }

  const confirmDeleteProject = async () => {
    const project = pendingDeleteProject
    if (!project) return
    const r = await window.claia.archive.deleteProject(project.id)
    if (!r.ok) {
      setError(r.error || 'ลบโปรเจกต์ไม่สำเร็จ')
      return
    }
    setProjects((prev) => prev.filter((p) => p.id !== project.id))
    setItems((prev) =>
      prev.map((s) =>
        s.archiveProjectId === project.id ? { ...s, archiveProjectId: null } : s
      )
    )
    setPendingDeleteProject(null)
  }

  if (!open) return null

  const renderSession = (s: SessionSummary) => (
    <SessionRow
      key={`${s.projectKey}:${s.id}`}
      session={s}
      busy={resumingId === s.id || deletingId === s.id}
      projects={projects}
      onResume={() => void resume(s)}
      onDelete={() => setPendingDelete(s)}
      onRename={(title) => renameSession(s, title)}
      onMove={(projectId) => moveSession(s, projectId)}
      onMakeProject={() => makeProjectFromSession(s)}
    />
  )

  return (
    <>
      <aside
        style={{
          width: SIDE_PANEL_WIDTH,
          background: C.bg,
          borderLeft: `1px solid ${C.line}`,
          display: 'flex',
          flexDirection: 'column',
          fontFamily: FONT,
          color: C.text,
          flexShrink: 0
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
            ประวัติ
          </div>
          <div style={{ fontSize: 18, fontWeight: 650, letterSpacing: '0.02em' }}>
            เซสชันที่ผ่านมา
          </div>
        </div>

        <div style={{ padding: '14px 20px 0', flexShrink: 0 }}>
          <div
            style={{
              display: 'flex',
              gap: 4,
              padding: 4,
              borderRadius: 10,
              background: '#101012',
              border: `1px solid ${C.line}`
            }}
          >
            <ScopeTab active={scope === 'folder'} onClick={() => setScope('folder')}>
              โฟลเดอร์นี้
            </ScopeTab>
            <ScopeTab active={scope === 'recent'} onClick={() => setScope('recent')}>
              ล่าสุดทั้งหมด
            </ScopeTab>
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ค้นหาชื่อ / โปรเจกต์ / โฟลเดอร์"
                spellCheck={false}
                style={{
                  width: '100%',
                  height: 36,
                  boxSizing: 'border-box',
                  borderRadius: 9,
                  border: `1px solid ${C.line}`,
                  background: C.elev,
                  color: C.text,
                  fontFamily: FONT,
                  fontSize: 12.5,
                  padding: '0 12px',
                  outline: 'none'
                }}
              />
            </div>
            <button
              type="button"
              onClick={createEmptyProject}
              style={{
                ...miniBtn,
                height: 36,
                padding: '0 12px',
                color: C.accent,
                borderColor: C.accentBorder,
                flexShrink: 0
              }}
              title="สร้างโปรเจกต์ว่าง"
            >
              + โปรเจกต์
            </button>
          </div>

          <div
            title={scope === 'folder' ? cwd : undefined}
            style={{
              marginTop: 10,
              fontSize: 11.5,
              color: C.mute,
              lineHeight: 1.4,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {scope === 'folder' ? shortPath(cwd) : 'เรียงตามเวลา · จัดกลุ่มตามโปรเจกต์'}
            {!loading && items.length > 0 ? (
              <span style={{ color: C.soft }}>
                {' '}
                · {query.trim() ? `${filtered.length}/${items.length}` : items.length} เซสชัน
                {projects.length ? ` · ${projects.length} โปรเจกต์` : ''}
              </span>
            ) : null}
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
                fontSize: 12,
                lineHeight: 1.45
              }}
            >
              {error}
            </div>
          ) : null}

          {loading ? (
            <div style={{ padding: '28px 8px', textAlign: 'center', color: C.mute, fontSize: 12 }}>
              กำลังโหลดคลังเซสชัน…
            </div>
          ) : items.length === 0 && projects.length === 0 ? (
            <div
              style={{
                padding: '36px 16px',
                textAlign: 'center',
                color: C.mute,
                fontSize: 12.5,
                lineHeight: 1.55
              }}
            >
              <div style={{ color: C.soft, fontWeight: 600, marginBottom: 6 }}>
                ยังไม่มีเซสชันในคลัง
              </div>
              เริ่มสนทนา แล้วตั้งชื่อ / สร้างโปรเจกต์จากประวัติได้
            </div>
          ) : filtered.length === 0 && query.trim() ? (
            <div
              style={{
                padding: '36px 16px',
                textAlign: 'center',
                color: C.mute,
                fontSize: 12.5,
                lineHeight: 1.55
              }}
            >
              <div style={{ color: C.soft, fontWeight: 600, marginBottom: 6 }}>ไม่พบผลลัพธ์</div>
              ไม่มีเซสชันที่ตรงกับ “{query.trim()}”
            </div>
          ) : (
            <>
              {grouped.projectBlocks.map(({ project, sessions }) => {
                const isCollapsed = Boolean(collapsed[project.id])
                return (
                  <div key={project.id} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <ProjectHeader
                      name={project.name}
                      count={sessions.length}
                      collapsed={isCollapsed}
                      onToggle={() =>
                        setCollapsed((prev) => ({ ...prev, [project.id]: !prev[project.id] }))
                      }
                      onRename={(name) => renameProject(project.id, name)}
                      onDelete={() => setPendingDeleteProject(project)}
                    />
                    {!isCollapsed
                      ? sessions.length
                        ? sessions.map(renderSession)
                        : (
                            <div style={{ fontSize: 11, color: C.mute, padding: '2px 8px 8px' }}>
                              ยังไม่มีเซสชันในโปรเจกต์นี้ — ใช้เมนู “ย้าย” จากเซสชันอื่น
                            </div>
                          )
                      : null}
                  </div>
                )
              })}

              {grouped.ungrouped.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {(grouped.projectBlocks.length > 0 || projects.length > 0) && (
                    <div
                      style={{
                        marginTop: 8,
                        fontSize: 11,
                        letterSpacing: '0.08em',
                        color: C.mute,
                        fontWeight: 650
                      }}
                    >
                      ยังไม่จัดกลุ่ม · {grouped.ungrouped.length}
                    </div>
                  )}
                  {grouped.ungrouped.map(renderSession)}
                </div>
              ) : null}
            </>
          )}
        </div>

        <div
          style={{
            padding: '12px 20px 14px',
            borderTop: `1px solid ${C.line}`,
            fontSize: 10.5,
            color: C.mute,
            letterSpacing: '0.02em',
            flexShrink: 0,
            lineHeight: 1.45
          }}
        >
          ดับเบิลคลิกชื่อเซสชันเพื่อตั้งชื่อ · โปรเจกต์เก็บที่ ~/.agentkid/archive-projects.json
          <br />
          เซสชัน: ~/.agentkid · {window.claia.platform === 'darwin' ? '⌘⇧H' : 'Ctrl+Shift+H'}
        </div>
      </aside>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        eyebrow="ประวัติ"
        title="ลบเซสชันนี้ออกจากคลังถาวร?"
        detail={
          pendingDelete ? (
            <>
              <div
                style={{
                  color: C.text,
                  fontWeight: 600,
                  marginBottom: 6,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                {pendingDelete.title}
              </div>
              การกระทำนี้กู้คืนไม่ได้
            </>
          ) : null
        }
        cancelLabel="ยกเลิก"
        confirmLabel="ลบถาวร"
        danger
        busy={Boolean(pendingDelete && deletingId === pendingDelete.id)}
        onCancel={() => {
          if (!deletingId) setPendingDelete(null)
        }}
        onConfirm={() => void confirmRemove()}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteProject)}
        eyebrow="โปรเจกต์"
        title="ลบกล่องโปรเจกต์นี้?"
        detail={
          pendingDeleteProject ? (
            <>
              <div style={{ color: C.text, fontWeight: 600, marginBottom: 6 }}>
                {pendingDeleteProject.name}
              </div>
              เซสชันภายใต้โปรเจกต์จะไม่ถูกลบ — แค่กลับไปอยู่กลุ่ม “ยังไม่จัดกลุ่ม”
            </>
          ) : null
        }
        cancelLabel="ยกเลิก"
        confirmLabel="ลบกล่อง"
        danger
        onCancel={() => setPendingDeleteProject(null)}
        onConfirm={() => void confirmDeleteProject()}
      />

      {nameDialog ? (
        <div
          role="presentation"
          onClick={() => {
            if (!nameBusy) setNameDialog(null)
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            background: 'rgba(8, 8, 10, 0.72)',
            backdropFilter: 'blur(6px)'
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 380,
              borderRadius: 12,
              border: `1px solid ${C.line}`,
              background: C.elev,
              padding: 18,
              boxShadow: '0 24px 60px rgba(0,0,0,0.45)'
            }}
          >
            <div
              style={{
                fontSize: 11,
                letterSpacing: '0.12em',
                color: C.accent,
                fontWeight: 650,
                marginBottom: 6
              }}
            >
              โปรเจกต์
            </div>
            <div style={{ fontSize: 16, fontWeight: 650, marginBottom: 12 }}>
              {nameDialog.mode === 'from-session' ? 'สร้างโปรเจกต์จากเซสชัน' : 'สร้างโปรเจกต์ใหม่'}
            </div>
            <input
              autoFocus
              value={nameDialog.draft}
              disabled={nameBusy}
              onChange={(e) =>
                setNameDialog((prev) => (prev ? { ...prev, draft: e.target.value } : prev))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void submitNameDialog()
                }
                if (e.key === 'Escape' && !nameBusy) setNameDialog(null)
              }}
              placeholder="ชื่อโปรเจกต์"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                height: 40,
                borderRadius: 8,
                border: `1px solid ${C.accentBorder}`,
                background: '#101012',
                color: C.text,
                fontFamily: FONT,
                fontSize: 13,
                padding: '0 12px',
                outline: 'none',
                marginBottom: 14
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                disabled={nameBusy}
                onClick={() => setNameDialog(null)}
                style={{
                  ...miniBtn,
                  height: 34,
                  padding: '0 14px',
                  color: C.mute
                }}
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={nameBusy}
                onClick={() => void submitNameDialog()}
                style={{
                  ...miniBtn,
                  height: 34,
                  padding: '0 14px',
                  color: '#141416',
                  background: C.accent,
                  borderColor: C.accent,
                  fontWeight: 650
                }}
              >
                {nameBusy ? 'กำลังสร้าง…' : 'สร้าง'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
