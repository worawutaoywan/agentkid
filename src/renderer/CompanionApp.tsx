import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent
} from 'react'
import { BRAND } from './brand'
import FoxMark from './components/FoxMark'
import RichMarkdown from './components/RichMarkdown'
import { AttachmentChip } from './components/AttachmentChip'
import { IconClose, IconExpand, IconPaperclip, IconSendUp, IconStop, IconChevronRight } from './components/icons'
import {
  collectFilePathsFromDataTransfer,
  capturePasteSync,
  resolvePromptPaste
} from './lib/promptPaste'

type Snapshot = {
  cwd: string | null
  modelAlias: string | null
  modelId: string | null
  modelHost?: string | null
  engineLabel: string | null
  status: string
  tabId: string | null
  mode: 'act' | 'plan'
  engine: string | null
  presentation?: 'workspace' | 'floating'
  sourcesCount?: number
  sessionsCount?: number
  sessionId?: string | null
  sessionTitle?: string | null
  projectName?: string | null
}

type ChatLine = {
  id: string
  role: 'user' | 'assistant' | 'status' | 'error'
  text: string
  streaming?: boolean
  attachments?: PromptAttach[]
}

type PromptAttach = { path: string; label: string }
type QueuedTurn = { text: string; attachments: PromptAttach[] }

/** SDK / mode lifecycle — show in chrome if needed, never as chat pills. */
function isEphemeralLifecycleStatus(msg: string): boolean {
  const t = msg.trim()
  if (/^(pending|running|idle|ready|starting|busy|active|completed|done|waiting)$/i.test(t)) {
    return true
  }
  if (/^เซสชันจบแล้ว/.test(t)) return true
  if (/^สลับเป็น/.test(t)) return true
  if (/^ตั้งเป็นโหมด/.test(t)) return true
  if (/^ตั้งเป็น (Plan|Act)/.test(t)) return true
  if (/^(เปิด|ปิด)\s*เครื่องมือเพิ่มเติม/.test(t)) return true
  if (t === 'แผงเครื่องมือเพิ่มเติม') return true
  if (t === 'พร้อมรับงาน') return true
  return false
}

const C = {
  bg: '#161618',
  panel: '#1c1c1f',
  line: '#2a2a2e',
  text: '#ececec',
  soft: '#b8b8be',
  mute: '#8a8a90',
  accent: '#c4a574',
  ok: '#6fbf9a',
  danger: '#e07a6a',
  plan: '#8eb4d8'
}

const FONT = '"Avenir Next", "Segoe UI Variable", "Segoe UI", "Helvetica Neue", sans-serif'
const MONO = '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace'

function shortPath(cwd: string): string {
  return cwd
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^C:\\Users\\[^\\]+/i, '~')
    .replace(/^\/home\/[^/]+/, '~')
}

function displayModel(alias: string | null, model: string | null): string {
  const raw = (alias || model || '').trim()
  return raw || 'ยังไม่มีโมเดล'
}

let lineSeq = 0
function nextId(): string {
  lineSeq += 1
  return `c${lineSeq}`
}

export default function CompanionApp() {
  const [snap, setSnap] = useState<Snapshot>({
    cwd: null,
    modelAlias: null,
    modelId: null,
    modelHost: null,
    engineLabel: null,
    status: 'idle',
    tabId: null,
    mode: 'act',
    engine: null,
    sourcesCount: 0,
    sessionsCount: 0
  })
  const [sessionsCount, setSessionsCount] = useState(0)
  const [mode, setMode] = useState<'act' | 'plan'>('act')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const [lines, setLines] = useState<ChatLine[]>([])
  const [pendingApprovals, setPendingApprovals] = useState<
    Array<{ requestId: string; toolName: string; detail?: string }>
  >([])
  const [sessionAllowAll, setSessionAllowAll] = useState(false)
  const [queue, setQueue] = useState<QueuedTurn[]>([])
  const [pendingAttaches, setPendingAttaches] = useState<PromptAttach[]>([])
  const [promptDrop, setPromptDrop] = useState(false)
  const streamId = useRef<string | null>(null)
  const tabIdRef = useRef<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const sessionAllowAllRef = useRef(false)
  const busyRef = useRef(false)
  const queueRef = useRef<QueuedTurn[]>([])
  const pendingAttachesRef = useRef<PromptAttach[]>([])
  const pendingApprovalsRef = useRef(pendingApprovals)
  const flushingRef = useRef(false)
  const promptDragDepth = useRef(0)
  const modeRef = useRef(mode)
  sessionAllowAllRef.current = sessionAllowAll
  busyRef.current = busy
  modeRef.current = mode
  pendingAttachesRef.current = pendingAttaches
  pendingApprovalsRef.current = pendingApprovals

  const [starting, setStarting] = useState(false)

  const syncQueue = useCallback((next: QueuedTurn[]) => {
    queueRef.current = next
    setQueue(next)
  }, [])

  const appendUserTurn = useCallback((text: string, attachments: PromptAttach[]) => {
    const display =
      text.trim() || (attachments.length ? 'วิเคราะห์ไฟล์ที่แนบมา' : '')
    if (!display && !attachments.length) return
    setLines((prev) => [
      ...prev,
      {
        id: nextId(),
        role: 'user',
        text: display,
        attachments: attachments.length ? attachments : undefined
      }
    ])
  }, [])

  const sendPrompt = useCallback(async (text: string, attachments: PromptAttach[] = []) => {
    const r = await window.claia.companion.prompt(
      text,
      modeRef.current,
      attachments.map((a) => a.path)
    )
    if (!r.ok) {
      setBusy(false)
      busyRef.current = false
      setHint(r.error || 'ส่งไม่สำเร็จ')
      setLines((prev) => [
        ...prev,
        { id: nextId(), role: 'error', text: r.error || 'ส่งไม่สำเร็จ' }
      ])
      return false
    }
    return true
  }, [])

  const flushQueue = useCallback(async () => {
    if (flushingRef.current || busyRef.current) return
    const next = queueRef.current[0]
    if (!next) return
    flushingRef.current = true
    syncQueue(queueRef.current.slice(1))
    try {
      await sendPrompt(next.text, next.attachments)
    } finally {
      flushingRef.current = false
    }
  }, [sendPrompt, syncQueue])

  const flushQueueRef = useRef(flushQueue)
  flushQueueRef.current = flushQueue

  const enqueuePrompt = useCallback(
    (text: string, attachments: PromptAttach[], _opts?: { front?: boolean; label?: string }) => {
      const turn = { text, attachments }
      const next = _opts?.front ? [turn, ...queueRef.current] : [...queueRef.current, turn]
      syncQueue(next)
      // Show in transcript immediately so it feels like it entered the inbox.
      appendUserTurn(text, attachments)
    },
    [syncQueue, appendUserTurn]
  )

  const removeQueued = useCallback(
    (index: number) => {
      syncQueue(queueRef.current.filter((_, i) => i !== index))
    },
    [syncQueue]
  )

  const sendQueuedNow = useCallback(
    (index: number) => {
      const item = queueRef.current[index]
      if (!item) return
      const rest = queueRef.current.filter((_, i) => i !== index)
      syncQueue([item, ...rest])
      if (busyRef.current) {
        void window.claia.companion.abort()
        return
      }
      void flushQueueRef.current()
    },
    [syncQueue]
  )

  const addPromptPaths = useCallback(async (paths: string[]) => {
    if (!paths.length) return
    setPendingAttaches((prev) => {
      const seen = new Set(prev.map((a) => a.path))
      const next = [...prev]
      for (const path of paths) {
        if (!path || seen.has(path)) continue
        seen.add(path)
        next.push({ path, label: path.split(/[/\\]/).pop() || path })
      }
      return next
    })
  }, [])

  const removePendingAttach = useCallback((path: string) => {
    setPendingAttaches((prev) => prev.filter((a) => a.path !== path))
  }, [])

  const pickAttachFiles = useCallback(async () => {
    const paths = await window.claia.sources.pickFiles()
    if (paths?.length) void addPromptPaths(paths)
  }, [addPromptPaths])

  const collectPromptDropPaths = (dt: DataTransfer): string[] =>
    collectFilePathsFromDataTransfer(dt)

  const onPromptDragEnter = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (![...e.dataTransfer.types].includes('Files')) return
    promptDragDepth.current += 1
    setPromptDrop(true)
  }

  const onPromptDragOver = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (![...e.dataTransfer.types].includes('Files')) return
    e.dataTransfer.dropEffect = 'copy'
    setPromptDrop(true)
  }

  const onPromptDragLeave = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    promptDragDepth.current = Math.max(0, promptDragDepth.current - 1)
    if (promptDragDepth.current === 0) setPromptDrop(false)
  }

  const onPromptDrop = (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    promptDragDepth.current = 0
    setPromptDrop(false)
    const paths = collectPromptDropPaths(e.dataTransfer)
    if (paths.length) void addPromptPaths(paths)
  }

  const onPromptPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const target = e.currentTarget
    const start = target.selectionStart ?? 0
    const end = target.selectionEnd ?? 0
    // Must read clipboardData before preventDefault/await — it is cleared after.
    const sync = capturePasteSync(e.clipboardData)
    e.preventDefault()
    void (async () => {
      const result = await resolvePromptPaste(e.clipboardData, sync)
      if (result.kind === 'files') {
        await addPromptPaths(result.paths)
        return
      }
      if (result.kind !== 'text') return
      const text = result.text
      setInput((prev) => prev.slice(0, start) + text + prev.slice(end))
      queueMicrotask(() => {
        const pos = start + text.length
        target.focus()
        try {
          target.setSelectionRange(pos, pos)
        } catch {
          /* ignore */
        }
      })
    })()
  }

  useEffect(() => {
    void window.claia.companion.getSnapshot().then((s) => {
      setSnap(s)
      setMode(s.mode || 'act')
      tabIdRef.current = s.tabId
    })
    return window.claia.companion.onSnapshot((s) => {
      setSnap(s)
      if (s.mode) setMode(s.mode)
      tabIdRef.current = s.tabId
    })
  }, [])

  useEffect(() => {
    const sid = snap.sessionId?.trim()
    if (!sid) return
    let cancelled = false
    const refresh = () => {
      void window.claia.sessions.getMeta(sid, 'cline-sdk').then((meta) => {
        if (cancelled) return
        setSnap((prev) => ({
          ...prev,
          sessionTitle: (meta.displayTitle || '').trim() || prev.sessionTitle || 'งานใหม่',
          projectName: meta.projectName?.trim() || null
        }))
      })
    }
    refresh()
    const off = window.claia.sessions.onMetaChanged((payload) => {
      if (payload?.id === sid) refresh()
    })
    return () => {
      cancelled = true
      off()
    }
  }, [snap.sessionId])

  useEffect(() => {
    const cwd = snap.cwd?.trim()
    if (!cwd) {
      setSessionsCount(0)
      return
    }
    let cancelled = false
    void window.claia.sessions.listForCwd(cwd, 'cline-sdk').then((list) => {
      if (!cancelled) setSessionsCount(Array.isArray(list) ? list.length : 0)
    })
    return () => {
      cancelled = true
    }
  }, [snap.cwd])

  const startSession = useCallback(async () => {
    setStarting(true)
    setHint(null)
    try {
      const r = await window.claia.companion.startSession()
      if (!r.ok) {
        setHint(r.error || 'ยังไม่พร้อม')
        return false
      }
      if (r.tabId) tabIdRef.current = r.tabId
      return true
    } finally {
      setStarting(false)
    }
  }, [])

  // Open → session ready (no extra "start session" step).
  useEffect(() => {
    void startSession()
    return window.claia.companion.onAutoReady(() => {
      // Avoid re-ensure mid-turn / while approvals are open (was hanging mode toggles).
      if (busyRef.current || pendingApprovalsRef.current.length > 0) return
      void startSession()
    })
  }, [startSession])

  const switchMode = useCallback(async (next: 'act' | 'plan') => {
    if (next === modeRef.current) return
    const prev = modeRef.current
    setMode(next)
    modeRef.current = next
    try {
      const r = await window.claia.companion.setMode(next)
      if (!r.ok) {
        setMode(prev)
        modeRef.current = prev
        setHint(r.error || 'สลับโหมดไม่สำเร็จ')
      }
    } catch {
      setMode(prev)
      modeRef.current = prev
      setHint('สลับโหมดไม่สำเร็จ')
    }
  }, [])

  const respondApproval = useCallback(async (requestId: string, approved: boolean) => {
    await window.claia.cline.approve(requestId, approved)
    setPendingApprovals((prev) => prev.filter((p) => p.requestId !== requestId))
    setLines((prev) => [
      ...prev,
      {
        id: nextId(),
        role: 'status',
        text: approved ? 'อนุมัติแล้ว' : 'ปฏิเสธแล้ว'
      }
    ])
  }, [])

  const approveAllSession = useCallback(async () => {
    sessionAllowAllRef.current = true
    setSessionAllowAll(true)
    const pending = [...pendingApprovals]
    setPendingApprovals([])
    for (const p of pending) {
      await window.claia.cline.approve(p.requestId, true)
    }
    setLines((prev) => [
      ...prev,
      {
        id: nextId(),
        role: 'status',
        text: 'อนุมัติทั้งหมดในเซสชันนี้ — เครื่องมือถัดไปจะผ่านอัตโนมัติ'
      }
    ])
  }, [pendingApprovals])

  const send = useCallback(
    async (opts?: { sendNow?: boolean }) => {
      const text = input.trim()
      const attachments = [...pendingAttachesRef.current]
      if (!text && attachments.length === 0) return
      setHint(null)
      setInput('')
      setPendingAttaches([])
      pendingAttachesRef.current = []

      // Send now: abort current turn and put this message at the front.
      if (opts?.sendNow && busyRef.current) {
        enqueuePrompt(text, attachments, {
          front: true,
          label: 'ส่งทันที — ยกเลิกรอบนี้แล้วส่งข้อความนี้'
        })
        void window.claia.companion.abort()
        return
      }

      // Steer: queue while busy; flush runs on idle.
      if (busyRef.current) {
        enqueuePrompt(text, attachments)
        return
      }

      // Optimistic inbox: show user turn (+ chips) before the engine echoes.
      appendUserTurn(text, attachments)
      setBusy(true)
      busyRef.current = true
      await sendPrompt(text, attachments)
    },
    [input, enqueuePrompt, sendPrompt, appendUserTurn]
  )

  useEffect(() => {
    return window.claia.cline.onEvent((tabId, event) => {
      if (!tabIdRef.current || tabId !== tabIdRef.current) return
      const e = event as {
        type: string
        text?: string
        message?: string
        mode?: 'act' | 'plan'
        requestId?: string
        toolName?: string
        detail?: string
      }
      if (e.type === 'busy') {
        setBusy(true)
        busyRef.current = true
        return
      }
      if (e.type === 'idle') {
        setBusy(false)
        busyRef.current = false
        streamId.current = null
        setLines((prev) => prev.map((l) => (l.streaming ? { ...l, streaming: false } : l)))
        queueMicrotask(() => {
          void flushQueueRef.current()
        })
        return
      }
      if (e.type === 'mode' && (e.mode === 'act' || e.mode === 'plan')) {
        setMode(e.mode)
        return
      }
      if (e.type === 'tool-approval' && e.requestId && e.toolName) {
        if (sessionAllowAllRef.current) {
          void window.claia.cline.approve(e.requestId, true)
          return
        }
        setPendingApprovals((prev) => [
          ...prev.filter((p) => p.requestId !== e.requestId),
          { requestId: e.requestId!, toolName: e.toolName!, detail: e.detail }
        ])
        return
      }
      if (e.type === 'user') {
        const attachments = Array.isArray(
          (e as { attachments?: PromptAttach[] }).attachments
        )
          ? ((e as { attachments?: PromptAttach[] }).attachments || []).map((a) => ({
              path: String(a.path || ''),
              label: String(a.label || a.path || 'file')
            }))
          : undefined
        const text = e.text || (attachments?.length ? 'วิเคราะห์ไฟล์ที่แนบมา' : '')
        if (!text && !attachments?.length) return
        const cleaned = attachments?.filter((a) => a.path)
        setLines((prev) => {
          // Dedupe optimistic bubble we already appended on send.
          const last = prev[prev.length - 1]
          if (last?.role === 'user') {
            const sameText = last.text === text
            const lastPaths = (last.attachments || []).map((a) => a.path).join('\0')
            const nextPaths = (cleaned || []).map((a) => a.path).join('\0')
            if (sameText && lastPaths === nextPaths) {
              if (!last.attachments?.length && cleaned?.length) {
                return prev.map((l, i) =>
                  i === prev.length - 1 ? { ...l, attachments: cleaned } : l
                )
              }
              return prev
            }
          }
          return [
            ...prev,
            {
              id: nextId(),
              role: 'user',
              text,
              attachments: cleaned
            }
          ]
        })
        return
      }
      if (e.type === 'assistant-delta' && e.text) {
        setLines((prev) => {
          const sid = streamId.current
          if (sid) {
            return prev.map((l) =>
              l.id === sid ? { ...l, text: l.text + e.text!, streaming: true } : l
            )
          }
          const nid = nextId()
          streamId.current = nid
          return [...prev, { id: nid, role: 'assistant', text: e.text!, streaming: true }]
        })
        return
      }
      if (e.type === 'assistant-done') {
        const text = e.text || ''
        setLines((prev) => {
          const sid = streamId.current
          streamId.current = null
          if (sid) {
            return prev.map((l) =>
              l.id === sid ? { ...l, text: text || l.text, streaming: false } : l
            )
          }
          if (!text) return prev
          for (let i = prev.length - 1; i >= 0; i--) {
            if (prev[i].role !== 'assistant') continue
            if (prev[i].text === text) {
              return prev.map((l, idx) =>
                idx === i ? { ...l, streaming: false } : l
              )
            }
            break
          }
          return [...prev, { id: nextId(), role: 'assistant', text }]
        })
        return
      }
      if (e.type === 'error' && e.message) {
        setBusy(false)
        busyRef.current = false
        setLines((prev) => [...prev, { id: nextId(), role: 'error', text: e.message! }])
        return
      }
      if (e.type === 'status' && e.message) {
        const msg = e.message.trim()
        if (isEphemeralLifecycleStatus(msg)) return
        setLines((prev) => {
          const last = prev[prev.length - 1]
          if (last?.role === 'status' && last.text === msg) return prev
          return [...prev, { id: nextId(), role: 'status', text: msg }]
        })
      }
    })
  }, [])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [lines, busy, pendingApprovals.length, queue.length])

  // Grow CLI prompt with wrapped / multi-line text (cap ~8 lines).
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    const max = LINE_H * 8
    el.style.height = `${LINE_H}px`
    el.style.height = `${Math.min(max, Math.max(LINE_H, el.scrollHeight))}px`
  }, [input, busy])

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      pendingApprovals.length > 0 &&
      !input.trim() &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      const key = e.key.toLowerCase()
      if (key === 'y' || key === 'n' || key === 'a') {
        e.preventDefault()
        if (key === 'a') {
          void approveAllSession()
          return
        }
        void respondApproval(pendingApprovals[0].requestId, key === 'y')
        return
      }
    }
    if (e.key === 'Escape' && busy) {
      e.preventDefault()
      if (pendingApprovals.length > 0) {
        void respondApproval(pendingApprovals[0].requestId, false)
        return
      }
      void window.claia.companion.abort()
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      const sendNow = e.metaKey || e.ctrlKey
      void send({ sendNow })
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    void send()
  }

  const waitingApprove = pendingApprovals.length > 0
  const isActive = busy || snap.status === 'running' || snap.status === 'busy'
  const statusColor = waitingApprove
    ? C.accent
    : isActive
      ? C.ok
      : snap.status === 'error' || snap.status === 'exited'
        ? C.danger
        : C.mute
  // Top-only status: ทำงาน / พร้อม (+ exceptions). No duplicate under input.
  const statusLabel = waitingApprove
    ? `รออนุมัติ · ${pendingApprovals.length}`
    : snap.status === 'error' || snap.status === 'exited'
      ? 'มีปัญหา'
      : snap.status === 'starting'
        ? 'เตรียม'
        : queue.length > 0
          ? isActive
            ? `ทำงาน · คิว ${queue.length}`
            : `พร้อม · คิว ${queue.length}`
          : isActive
            ? 'ทำงาน'
            : sessionAllowAll
              ? 'พร้อม · อัตโนมัติ'
              : 'พร้อม'

  const visibleLines = lines.filter(
    (l) => !(l.role === 'status' && isEphemeralLifecycleStatus(l.text))
  )

  return (
    <div
      style={{
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: C.bg,
        color: C.text,
        fontFamily: FONT,
        border: `1px solid ${C.line}`,
        boxSizing: 'border-box'
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '10px 12px 8px',
          WebkitAppRegion: 'drag',
          userSelect: 'none'
        } as CSSProperties}
      >
        <FoxMark size={26} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.14em', color: C.accent }}>
            {BRAND.name}
          </div>
          <div
            style={{
              fontSize: 11,
              color: C.mute,
              fontFamily: MONO,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              marginTop: 2
            }}
            title={snap.cwd || undefined}
          >
            {snap.cwd ? shortPath(snap.cwd) : 'พร้อมทำงาน'}
          </div>
        </div>
        <div style={{ WebkitAppRegion: 'no-drag', flexShrink: 0, width: 120 } as CSSProperties}>
          <ModeSeg mode={mode} onChange={(m) => void switchMode(m)} />
        </div>
      </header>

      {/* Meta rail: บริบทงานสั้นๆ */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '7px 12px 9px',
          borderTop: `1px solid ${C.line}`,
          borderBottom: `1px solid ${C.line}`,
          background: 'rgba(0,0,0,0.2)',
          fontFamily: MONO,
          fontSize: 11,
          minWidth: 0,
          overflow: 'hidden'
        }}
        title={[
          snap.projectName ? `โปรเจกต์ ${snap.projectName}` : 'โปรเจกต์ ยังไม่จัดกลุ่ม',
          `หัวข้อ ${snap.sessionTitle || 'งานใหม่'}`,
          `แหล่ง ${(snap.sourcesCount ?? 0)}`,
          `ประวัติ ${sessionsCount}`,
          `โมเดล ${displayModel(snap.modelAlias, snap.modelId)}${snap.modelHost ? ` @ ${snap.modelHost}` : ''}`,
          `สถานะ ${statusLabel}`
        ].join('\n')}
      >
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            overflow: 'hidden'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
            <span style={{ color: C.mute, flexShrink: 0 }}>หัวข้อ</span>
            <span
              style={{
                color: C.accent,
                fontWeight: 600,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                minWidth: 0
              }}
            >
              {snap.sessionTitle || 'งานใหม่'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
            <span style={{ color: C.mute, flexShrink: 0 }}>โปรเจกต์</span>
            <span
              style={{
                color: snap.projectName ? C.soft : C.mute,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                minWidth: 0
              }}
            >
              {snap.projectName || 'ยังไม่จัดกลุ่ม'}
            </span>
            <span style={{ color: C.mute, flexShrink: 0 }}>·</span>
            <span style={{ color: C.mute, flexShrink: 0 }}>
              แหล่ง <span style={{ color: C.soft }}>{snap.sourcesCount ?? 0}</span>
            </span>
            <span style={{ color: C.mute, flexShrink: 0 }}>
              ประวัติ <span style={{ color: C.soft }}>{sessionsCount}</span>
            </span>
          </div>
        </div>
        <div
          style={{
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            gap: 2,
            maxWidth: '42%'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
            <span style={{ color: C.mute, flexShrink: 0 }}>โมเดล</span>
            <span
              title={displayModel(snap.modelAlias, snap.modelId)}
              style={{
                color: C.accent,
                fontWeight: 650,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: 140
              }}
            >
              {displayModel(snap.modelAlias, snap.modelId)}
              {snap.modelHost ? (
                <span style={{ color: C.mute, fontWeight: 500 }}> @{snap.modelHost}</span>
              ) : null}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span style={{ color: C.mute, flexShrink: 0 }}>สถานะ</span>
            <span
              style={{
                color: statusColor,
                fontWeight: 650,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: 72
              }}
            >
              {statusLabel}
            </span>
          </div>
        </div>
      </div>

      <div
        ref={listRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '14px 14px 18px',
          background:
            'radial-gradient(120% 80% at 50% -10%, rgba(196,165,116,0.06), transparent 55%)',
          WebkitAppRegion: 'no-drag',
          userSelect: 'text'
        } as CSSProperties}
      >
        {visibleLines.length === 0 ? (
          <div
            style={{
              color: C.mute,
              padding: '28px 8px 12px',
              textAlign: 'center',
              fontSize: 13,
              lineHeight: 1.6
            }}
          >
            <div style={{ color: C.soft, fontWeight: 600, marginBottom: 8, fontSize: 15 }}>
              พร้อมรับงาน
            </div>
            มอบหมายงานในโฟลเดอร์นี้ได้เลย — วิเคราะห์ แก้ไฟล์ หรือรันคำสั่ง
            <br />
            ขั้นตอนที่กระทบระบบจะขออนุมัติจากคุณก่อนเสมอ
            {starting && !snap.tabId ? (
              <div style={{ marginTop: 12, color: C.accent, fontSize: 12 }}>กำลังเตรียม…</div>
            ) : null}
            {hint ? (
              <div style={{ marginTop: 12, color: C.danger, fontSize: 12 }}>{hint}</div>
            ) : null}
          </div>
        ) : (
          visibleLines.map((l) => <ChatBubble key={l.id} line={l} />)
        )}
      </div>

      {pendingApprovals.length > 0 ? (
        <div
          style={{
            padding: '8px 14px 10px',
            borderTop: `1px solid ${C.line}`,
            background: '#141416',
            fontFamily: MONO,
            fontSize: 12,
            WebkitAppRegion: 'no-drag'
          } as CSSProperties}
        >
          {pendingApprovals.map((p) => (
            <div key={p.requestId} style={{ marginBottom: 8 }}>
              <div style={{ color: C.accent, fontWeight: 650 }}>
                ขออนุญาต: <span style={{ color: C.text }}>{p.toolName}</span>
              </div>
              {p.detail ? (
                <div
                  style={{
                    color: C.mute,
                    marginTop: 4,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    maxHeight: 64,
                    overflow: 'auto',
                    fontSize: 11
                  }}
                >
                  {p.detail.slice(0, 200)}
                </div>
              ) : null}
              <div
                style={{
                  marginTop: 8,
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                  flexWrap: 'wrap'
                }}
              >
                <button
                  type="button"
                  style={{ ...cliKey, borderColor: 'rgba(125,186,138,0.45)', color: '#7dba8a' }}
                  onClick={() => void respondApproval(p.requestId, true)}
                >
                  อนุมัติ
                </button>
                <button
                  type="button"
                  style={{ ...cliKey, borderColor: 'rgba(216,138,122,0.45)', color: C.danger }}
                  onClick={() => void respondApproval(p.requestId, false)}
                >
                  ปฏิเสธ
                </button>
                {pendingApprovals[0]?.requestId === p.requestId ? (
                  <button
                    type="button"
                    style={cliKey}
                    onClick={() => void approveAllSession()}
                    title="อนุมัติทั้งหมดในเซสชันนี้"
                  >
                    ทั้งหมด
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {queue.length > 0 ? (
        <div
          style={{
            padding: '8px 14px',
            borderTop: `1px solid ${C.line}`,
            background: '#141416',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            WebkitAppRegion: 'no-drag'
          } as CSSProperties}
        >
          <div
            style={{
              fontSize: 10,
              color: C.mute,
              letterSpacing: '0.06em',
              fontFamily: MONO
            }}
          >
            คิว · คลิกส่งเลย · Esc หยุดรอบนี้
          </div>
          {queue.map((q, i) => (
            <div
              key={`${i}-${q.text.slice(0, 24)}-${q.attachments.length}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                border: `1px solid ${C.line}`,
                borderRadius: 8,
                background: 'rgba(255,255,255,0.03)',
                overflow: 'hidden'
              }}
            >
              <button
                type="button"
                title="ส่งคิวนี้ทันที"
                onClick={() => sendQueuedNow(i)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  border: 'none',
                  background: 'transparent',
                  color: C.text,
                  cursor: 'pointer',
                  padding: '7px 8px',
                  fontFamily: MONO,
                  fontSize: 11,
                  textAlign: 'left'
                }}
              >
                <span style={{ color: C.ok, flexShrink: 0, fontWeight: 700 }}>Q{i + 1}</span>
                <span
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    minWidth: 0,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4
                  }}
                >
                  {q.attachments.length ? (
                    <>
                      <IconPaperclip size={11} />
                      <span>{q.attachments.length}</span>
                      <span>·</span>
                    </>
                  ) : null}
                  {q.text || 'วิเคราะห์ไฟล์ที่แนบมา'}
                </span>
                <span style={{ color: C.ok, flexShrink: 0, fontWeight: 700, fontSize: 10 }}>
                  ส่งเลย
                </span>
              </button>
              <button
                type="button"
                title="ถอดออกจากคิว"
                onClick={() => removeQueued(i)}
                style={{
                  flexShrink: 0,
                  border: 'none',
                  background: 'transparent',
                  color: C.mute,
                  cursor: 'pointer',
                  padding: '6px 8px',
                  display: 'inline-flex'
                }}
              >
                <IconClose size={11} />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <form
        onSubmit={onSubmit}
        onDragEnter={onPromptDragEnter}
        onDragOver={onPromptDragOver}
        onDragLeave={onPromptDragLeave}
        onDrop={onPromptDrop}
        style={{
          display: 'flex',
          flexDirection: 'column',
          padding: '12px 14px 14px',
          gap: 8,
          borderTop: `1px solid ${promptDrop ? 'rgba(196,165,116,0.45)' : C.line}`,
          background: promptDrop
            ? 'linear-gradient(180deg, rgba(196,165,116,0.12), rgba(12,12,14,0.7))'
            : 'linear-gradient(180deg, rgba(22,22,24,0) 0%, rgba(12,12,14,0.55) 100%)',
          WebkitAppRegion: 'no-drag'
        } as CSSProperties}
      >
        {pendingAttaches.length > 0 || promptDrop ? (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 6,
              minHeight: promptDrop && pendingAttaches.length === 0 ? 36 : undefined,
              alignItems: 'center'
            }}
          >
            {pendingAttaches.map((a) => (
              <AttachmentChip
                key={a.path}
                path={a.path}
                label={a.label}
                compact
                accent="pending"
                onRemove={() => removePendingAttach(a.path)}
              />
            ))}
            {promptDrop ? (
              <span style={{ fontSize: 11, color: C.accent, fontFamily: MONO }}>
                วางเพื่อแนบรอบนี้
              </span>
            ) : null}
          </div>
        ) : null}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            minHeight: COMPOSER_H,
            borderRadius: 6,
            border: `1px solid ${input.trim() || busy ? 'rgba(196,165,116,0.45)' : C.line}`,
            background: '#121214',
            overflow: 'hidden',
            fontFamily: MONO,
            padding: '9px 0'
          }}
        >
          <span
            aria-hidden
            style={{
              flexShrink: 0,
              width: 28,
              height: LINE_H,
              display: 'grid',
              placeItems: 'center',
              color: busy ? C.mute : C.accent
            }}
          >
            {busy ? (
              <span style={{ fontSize: 14, letterSpacing: 0 }}>…</span>
            ) : (
              <IconChevronRight size={12} />
            )}
          </span>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPromptPaste}
            rows={1}
            placeholder={
              busy
                ? 'เข้าคิว…'
                : pendingAttaches.length
                  ? 'Enter ส่งไฟล์…'
                  : 'พิมพ์ข้อความ หรือวางไฟล์'
            }
            spellCheck={false}
            style={{
              flex: 1,
              minWidth: 0,
              height: LINE_H,
              margin: 0,
              boxSizing: 'border-box',
              resize: 'none',
              border: 'none',
              borderRadius: 0,
              background: 'transparent',
              color: C.text,
              padding: '0 8px 0 0',
              fontFamily: MONO,
              fontSize: 13,
              lineHeight: `${LINE_H}px`,
              outline: 'none',
              overflowY: 'auto'
            }}
          />
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              alignSelf: 'stretch',
              flexShrink: 0,
              paddingRight: 2
            }}
          >
            <button
              type="button"
              title="แนบไฟล์"
              onClick={() => void pickAttachFiles()}
              style={{
                ...composerFab,
                width: 36,
                height: LINE_H,
                background: 'transparent',
                color: pendingAttaches.length ? C.accent : C.mute
              }}
            >
              <IconPaperclip size={13} />
            </button>
            <div
              style={{
                width: 1,
                height: 16,
                background: C.line,
                flexShrink: 0
              }}
            />
            {busy ? (
              <button
                type="button"
                title="หยุด"
                onClick={() => void window.claia.companion.abort()}
                style={{
                  ...composerFab,
                  width: 40,
                  height: LINE_H,
                  background: 'transparent',
                  color: C.danger
                }}
              >
                <IconStop />
              </button>
            ) : (
              <button
                type="submit"
                title="ส่ง · Enter"
                disabled={!input.trim() && pendingAttaches.length === 0}
                style={{
                  ...composerFab,
                  width: 40,
                  height: LINE_H,
                  background: 'transparent',
                  color: input.trim() || pendingAttaches.length ? C.accent : C.mute,
                  cursor: input.trim() || pendingAttaches.length ? 'pointer' : 'default',
                  opacity: input.trim() || pendingAttaches.length ? 1 : 0.55
                }}
              >
                <IconSendUp />
              </button>
            )}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            minHeight: 28
          }}
        >
          {hint ? (
            <div style={{ flex: 1, fontSize: 11, color: C.danger }}>{hint}</div>
          ) : (
            <div
              style={{
                flex: 1,
                fontSize: 10,
                color: C.mute,
                letterSpacing: '0.03em',
                opacity: 0.85
              }}
            >
              ⌘⇧Space สลับมุมมอง · Enter {busy ? 'คิว' : 'ส่ง'} · ⇧Enter บรรทัดใหม่
              {busy ? ' · Esc หยุด' : ''}
              {queue.length > 0 ? ` · คิว ${queue.length}` : ''}
            </div>
          )}
          <button
            type="button"
            title="ขยายเป็นหน้าต่างเต็ม"
            onClick={() => void window.claia.companion.setPresentation('workspace')}
            style={expandIconBtn}
          >
            <IconExpand />
          </button>
        </div>
      </form>
    </div>
  )
}

function ChatBubble({ line }: { line: ChatLine }) {
  if (line.role === 'status') {
    return (
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          margin: '10px 0'
        }}
      >
        <span
          style={{
            fontSize: 11,
            color: C.mute,
            padding: '4px 10px',
            borderRadius: 999,
            background: 'rgba(255,255,255,0.04)',
            border: `1px solid ${C.line}`
          }}
        >
          {line.text}
        </span>
      </div>
    )
  }

  if (line.role === 'error') {
    return (
      <div
        style={{
          marginBottom: 12,
          padding: '10px 12px',
          borderRadius: 12,
          background: 'rgba(224,122,106,0.1)',
          border: '1px solid rgba(224,122,106,0.35)',
          color: C.danger,
          fontSize: 13,
          lineHeight: 1.5,
          whiteSpace: 'pre-wrap'
        }}
      >
        {line.text}
      </div>
    )
  }

  if (line.role === 'user') {
    return (
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
        <div style={{ maxWidth: '92%' }}>
          <div
            style={{
              fontSize: 10,
              letterSpacing: '0.08em',
              color: C.plan,
              fontWeight: 650,
              marginBottom: 5,
              textAlign: 'right'
            }}
          >
            คุณ
          </div>
          {line.attachments && line.attachments.length > 0 ? (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 6,
                justifyContent: 'flex-end',
                marginBottom: 6
              }}
            >
              {line.attachments.map((a) => (
                <AttachmentChip
                  key={a.path}
                  path={a.path}
                  label={a.label}
                  compact
                />
              ))}
            </div>
          ) : null}
          {line.text ? (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '14px 14px 4px 14px',
                background: 'rgba(142,180,216,0.14)',
                border: '1px solid rgba(142,180,216,0.28)',
                color: C.text,
                fontSize: 13.5,
                lineHeight: 1.55,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word'
              }}
            >
              {line.text}
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div style={{ marginBottom: 16, maxWidth: '100%' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          marginBottom: 6
        }}
      >
        <span
          style={{
            fontSize: 10,
            letterSpacing: '0.12em',
            color: C.accent,
            fontWeight: 700
          }}
        >
          {BRAND.name}
        </span>
        {line.streaming ? (
          <span style={{ fontSize: 10, color: C.mute, fontFamily: MONO }}>กำลังพิมพ์…</span>
        ) : null}
      </div>
      <div
        style={{
          padding: '2px 2px 4px',
          borderRadius: 12
        }}
      >
        <RichMarkdown text={line.text} streaming={line.streaming} />
      </div>
    </div>
  )
}

function ModeSeg({
  mode,
  onChange
}: {
  mode: 'act' | 'plan'
  onChange: (m: 'act' | 'plan') => void
}) {
  return (
    <div
      style={{
        display: 'inline-flex',
        width: '100%',
        boxSizing: 'border-box',
        padding: 2,
        borderRadius: 8,
        background: 'rgba(0,0,0,0.35)',
        border: `1px solid ${C.line}`,
        WebkitAppRegion: 'no-drag'
      } as CSSProperties}
    >
      {(['plan', 'act'] as const).map((m) => {
        const on = mode === m
        return (
          <button
            key={m}
            type="button"
            onClick={() => onChange(m)}
            style={{
              flex: 1,
              border: 'none',
              borderRadius: 6,
              padding: '5px 8px',
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: '0.06em',
              cursor: 'pointer',
              background: on
                ? m === 'plan'
                  ? 'rgba(142,180,216,0.25)'
                  : 'rgba(111,191,154,0.25)'
                : 'transparent',
              color: on ? (m === 'plan' ? C.plan : C.ok) : C.mute,
              fontFamily: MONO
            }}
          >
            {m === 'plan' ? 'วางแผน' : 'ลงมือทำ'}
          </button>
        )
      })}
    </div>
  )
}

const expandIconBtn: CSSProperties = {
  flexShrink: 0,
  width: 28,
  height: 28,
  display: 'grid',
  placeItems: 'center',
  border: `1px solid ${C.line}`,
  background: 'rgba(255,255,255,0.03)',
  color: C.soft,
  borderRadius: 8,
  padding: 0,
  cursor: 'pointer'
}

const cliKey: CSSProperties = {
  border: `1px solid ${C.line}`,
  background: '#1a1a1e',
  color: C.accent,
  borderRadius: 4,
  padding: '2px 10px',
  cursor: 'pointer',
  fontFamily: MONO,
  fontSize: 12,
  fontWeight: 700,
  minWidth: 28
}

/** CLI prompt row — chevron + mono line, vertically centered. */
const LINE_H = 22
const COMPOSER_H = 40

const composerFab: CSSProperties = {
  flexShrink: 0,
  height: '100%',
  border: 'none',
  borderRadius: 0,
  display: 'grid',
  placeItems: 'center',
  padding: 0,
  boxSizing: 'border-box'
}
