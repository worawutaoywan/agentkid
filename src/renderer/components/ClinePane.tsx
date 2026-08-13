import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent
} from 'react'
import { BRAND } from '../brand'
import { resolveSlash, SLASH_SUGGESTIONS, type SlashAction } from '../lib/clineSlash'
import {
  collectFilePathsFromDataTransfer,
  capturePasteSync,
  resolvePromptPaste
} from '../lib/promptPaste'
import RichMarkdown from './RichMarkdown'
import { AttachmentChip } from './AttachmentChip'
import {
  IconArrowRight,
  IconCaret,
  IconCheck,
  IconChevronRight,
  IconClose,
  IconPaperclip
} from './icons'
import type { SessionSummary } from '../types'

export type ClineChatEvent =
  | { type: 'status'; message: string }
  | { type: 'user'; text: string; attachments?: Array<{ path: string; label: string }> }
  | { type: 'assistant-delta'; text: string }
  | { type: 'assistant-done'; text: string }
  | {
      type: 'tool'
      name: string
      phase: 'started' | 'finished'
      detail?: string
      teamAgentId?: string
    }
  | { type: 'tool-approval'; requestId: string; toolName: string; detail?: string }
  | { type: 'mode'; mode: 'act' | 'plan' }
  | { type: 'session'; sessionId: string | null }
  | { type: 'error'; message: string }
  | { type: 'idle' }
  | { type: 'busy' }
  | {
      type: 'checkpoints'
      items: Array<{ runCount: number; createdAt: number; ref?: string; kind?: string }>
      enabled: boolean
    }
  | {
      type: 'mcp'
      items: Array<{
        id: string
        name: string
        enabled: boolean
        description?: string
        toggleable: boolean
      }>
    }
  | { type: 'team'; teamName: string; lifecycle: string; summary?: string }
  | {
      type: 'history'
      messages: Array<{ role: 'user' | 'assistant'; text: string }>
    }

interface Line {
  id: string
  kind: 'status' | 'user' | 'assistant' | 'tool' | 'error' | 'approval' | 'team' | 'slash'
  text: string
  requestId?: string
  toolPhase?: 'started' | 'finished'
  toolName?: string
  teamAgentId?: string
  streaming?: boolean
  /** Show Continue on recoverable turn errors (e.g. output token limit). */
  canContinue?: boolean
  attachments?: Array<{ path: string; label: string }>
}

function isContinueWorthyError(message: string): boolean {
  const m = message.toLowerCase()
  return (
    m.includes('maximum output') ||
    m.includes('token limit') ||
    m.includes('max_tokens') ||
    m.includes('max tokens') ||
    m.includes('context length') ||
    m.includes('truncated') ||
    m.includes('incomplete') ||
    m.includes('หลุดกลางทาง') ||
    m.includes('มาไม่ครบ') ||
    m.includes('หมดเวลารอ') ||
    m.includes('connection closed') ||
    m.includes('json parsing') ||
    m.includes('timeout') ||
    m.includes('cannot connect') ||
    m.includes('จำกัดอัตรา')
  )
}

/** Mode / session lifecycle — never dump into the transcript. */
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

const CONTINUE_PROMPT =
  'ทำต่อจากที่ค้างไว้ — อย่าเริ่มงานใหม่ และอย่าทวนสรุปยาว ให้ทำส่วนที่เหลือต่อทันที'

type PromptAttach = { path: string; label: string }
type QueuedTurn = { text: string; attachments: PromptAttach[] }

interface ClinePaneProps {
  tabId: string
  cwd: string
  /** Model bound to this tab — passed through ensure/prompt. */
  modelId?: string | null
  active: boolean
  yolo?: boolean
  /** Archive resume — ensure loads this session id on mount. */
  resumeSessionId?: string | null
  onOpenSettings?: () => void
  onOpenSessions?: () => void
  onOpenSources?: () => void
  onRestart?: () => void
}

const UI_FONT =
  '"Söhne", "Avenir Next", "Segoe UI Variable", "Helvetica Neue", sans-serif'
const MONO = '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace'

const T = {
  bg: '#12110f',
  panel: '#1a1814',
  elev: '#221e18',
  line: '#3a342c',
  text: '#e8e6e1',
  soft: '#c4bfb6',
  mute: '#8a8680',
  accent: '#c4a574',
  accentDim: 'rgba(196, 165, 116, 0.14)',
  accentBorder: 'rgba(196, 165, 116, 0.4)',
  user: '#8eb4d8',
  userBg: 'rgba(142, 180, 216, 0.08)',
  ok: '#6fbf9a',
  warn: '#d4a574',
  danger: '#d88a7a',
  tool: '#9a8f7e',
  plan: '#b8a0d8'
} as const

let lineSeq = 0
function nextId(): string {
  lineSeq += 1
  return `c${lineSeq}`
}

function folderName(cwdPath: string): string {
  const parts = cwdPath.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || cwdPath || '—'
}

export default function ClinePane({
  tabId,
  cwd,
  modelId = null,
  active,
  yolo,
  resumeSessionId = null,
  onOpenSettings,
  onOpenSessions,
  onOpenSources,
  onRestart
}: ClinePaneProps) {
  const [lines, setLines] = useState<Line[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'act' | 'plan'>('act')
  const [readyError, setReadyError] = useState<string | null>(null)
  const [sessionReady, setSessionReady] = useState(false)
  const [liveSessionId, setLiveSessionId] = useState<string | null>(null)
  const [sourceCount, setSourceCount] = useState(0)
  const [archiveCount, setArchiveCount] = useState(0)
  const [sessionTitle, setSessionTitle] = useState('งานใหม่')
  const [projectName, setProjectName] = useState<string | null>(null)
  const [pendingApprovals, setPendingApprovals] = useState<
    Array<{ requestId: string; toolName: string; detail?: string }>
  >([])
  const [mcpItems, setMcpItems] = useState<
    Array<{ id: string; name: string; enabled: boolean; description?: string; toggleable: boolean }>
  >([])
  const [checkpoints, setCheckpoints] = useState<
    Array<{ runCount: number; createdAt: number; ref?: string; kind?: string }>
  >([])
  const [checkpointsEnabled, setCheckpointsEnabled] = useState(true)
  const [teamLabel, setTeamLabel] = useState<string | null>(null)
  const [showMeta, setShowMeta] = useState(false)
  const [slashPick, setSlashPick] = useState(0)
  const [pendingAttaches, setPendingAttaches] = useState<PromptAttach[]>([])
  const [promptDrop, setPromptDrop] = useState(false)
  const [queue, setQueue] = useState<QueuedTurn[]>([])
  const scrollRef = useRef<HTMLDivElement>(null)
  const streamingId = useRef<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const promptDragDepth = useRef(0)
  const queueRef = useRef<QueuedTurn[]>([])
  const busyRef = useRef(false)
  const flushingRef = useRef(false)
  const pendingAttachesRef = useRef<PromptAttach[]>([])
  const sessionAllowAllRef = useRef(false)
  const [sessionAllowAll, setSessionAllowAll] = useState(false)
  const liveSessionIdRef = useRef<string | null>(null)
  liveSessionIdRef.current = liveSessionId
  busyRef.current = busy
  pendingAttachesRef.current = pendingAttaches
  sessionAllowAllRef.current = sessionAllowAll

  const push = useCallback((line: Omit<Line, 'id'>) => {
    setLines((prev) => [...prev, { ...line, id: nextId() }])
  }, [])

  const syncQueue = useCallback((next: QueuedTurn[]) => {
    queueRef.current = next
    setQueue(next)
  }, [])

  const sendPrompt = useCallback(
    async (text: string, attachments: PromptAttach[] = []) => {
      const r = await window.claia.cline.prompt(tabId, text, {
        mode,
        attachments: attachments.map((a) => a.path),
        cwd,
        yolo,
        modelId: modelId || undefined
      })
      if (r.ok) {
        setSessionReady(true)
        setReadyError(null)
      } else if (r.error) {
        push({
          kind: 'error',
          text: r.error,
          canContinue: isContinueWorthyError(r.error)
        })
      }
      return r.ok
    },
    [tabId, mode, cwd, yolo, modelId, push]
  )

  const continueTurn = useCallback(async () => {
    if (busyRef.current) {
      push({ kind: 'status', text: 'รอให้รอบนี้จบก่อน — แล้วค่อยกดทำต่อ' })
      return
    }
    // Clear continue flags so the button doesn't stack
    setLines((prev) => prev.map((l) => (l.kind === 'error' ? { ...l, canContinue: false } : l)))
    push({ kind: 'status', text: 'ทำต่อจากที่ค้าง…' })
    await sendPrompt(CONTINUE_PROMPT)
  }, [push, sendPrompt])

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
    (text: string, attachments: PromptAttach[], opts?: { front?: boolean; label?: string }) => {
      const turn = { text, attachments }
      const next = opts?.front ? [turn, ...queueRef.current] : [...queueRef.current, turn]
      syncQueue(next)
      push({
        kind: 'user',
        text: text.trim() || (attachments.length ? 'วิเคราะห์ไฟล์ที่แนบมา' : ''),
        attachments: attachments.length ? attachments : undefined
      })
      if (opts?.label) {
        push({ kind: 'status', text: opts.label })
      }
    },
    [push, syncQueue]
  )

  const removeQueued = useCallback(
    (index: number) => {
      syncQueue(queueRef.current.filter((_, i) => i !== index))
    },
    [syncQueue]
  )

  /** Promote a queued turn to send immediately (abort current if busy). */
  const sendQueuedNow = useCallback(
    (index: number) => {
      const item = queueRef.current[index]
      if (!item) return
      const rest = queueRef.current.filter((_, i) => i !== index)
      syncQueue([item, ...rest])
      push({
        kind: 'status',
        text: `ส่งคิวทันที · คิวที่ ${index + 1} — ยกเลิกรอบนี้แล้วส่งข้อความนี้เลย`
      })
      if (busyRef.current) {
        window.claia.cline.abort(tabId)
        return
      }
      void flushQueueRef.current?.()
    },
    [push, syncQueue, tabId]
  )

  const slashHints = useMemo(() => {
    if (!input.startsWith('/')) return [] as string[]
    const q = input.trim().toLowerCase()
    return SLASH_SUGGESTIONS.filter((s) => s.startsWith(q) || (q.length > 1 && s.includes(q.slice(1))))
  }, [input])

  useEffect(() => {
    setSlashPick(0)
  }, [slashHints.length, input])

  useEffect(() => {
    let cancelled = false
    setLines([])
    setReadyError(null)
    setSessionReady(false)
    setPendingApprovals([])
    setMcpItems([])
    setCheckpoints([])
    setTeamLabel(null)
    setSessionAllowAll(false)
    sessionAllowAllRef.current = false
    streamingId.current = null
    setLiveSessionId(resumeSessionId?.trim() || null)
    const resumeId = resumeSessionId?.trim() || undefined
    void window.claia.cline
      .ensure(tabId, cwd, {
        yolo,
        mode,
        resumeSessionId: resumeId,
        modelId: modelId || undefined
      })
      .then((r) => {
        if (cancelled) return
        if (!r.ok) {
          if (r.error === 'cancelled') return
          setSessionReady(false)
          setReadyError(r.error || 'เปิดเซสชันไม่สำเร็จ')
          return
        }
        setSessionReady(true)
        setReadyError(null)
        if (r.sessionId) setLiveSessionId(r.sessionId)
        // Keep transcript empty so EmptyHint ("พร้อมรับงาน — พิมพ์…") shows.
        if (resumeId) {
          push({
            kind: 'status',
            text: `เปิดต่อจากประวัติ · ${resumeId.slice(0, 12)}…`
          })
        }
      })
    return () => {
      cancelled = true
      window.claia.cline.dispose(tabId)
    }
    // Remount (key) supplies a fresh resumeSessionId; do not re-ensure when App clears it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId, yolo, modelId, push])

  useEffect(() => {
    let cancelled = false
    const applySessionMeta = async (sessionId: string | null) => {
      if (!sessionId) {
        if (!cancelled) {
          setSessionTitle('งานใหม่')
          setProjectName(null)
        }
        return
      }
      try {
        const meta = await window.claia.sessions.getMeta(sessionId, 'cline-sdk')
        if (cancelled) return
        setSessionTitle((meta.displayTitle || '').trim() || 'งานใหม่')
        setProjectName(meta.projectName?.trim() || null)
      } catch {
        if (!cancelled) {
          setSessionTitle('งานใหม่')
          setProjectName(null)
        }
      }
    }
    const refreshContext = async () => {
      const [sources, sessions] = await Promise.all([
        window.claia.sources.list(tabId, cwd),
        window.claia.sessions.listForCwd(cwd, 'cline-sdk') as Promise<SessionSummary[]>
      ])
      if (cancelled) return
      setSourceCount(Array.isArray(sources) ? sources.length : 0)
      setArchiveCount(Array.isArray(sessions) ? sessions.length : 0)
      await applySessionMeta(liveSessionId)
    }
    void refreshContext()
    const offSources = window.claia.sources.onChanged((changedTabId) => {
      if (changedTabId === tabId) void refreshContext()
    })
    const offMeta = window.claia.sessions.onMetaChanged((payload) => {
      if (!payload?.id) return
      if (liveSessionIdRef.current && payload.id === liveSessionIdRef.current) {
        void applySessionMeta(payload.id)
      }
      // Archive count / grouping may have changed.
      void window.claia.sessions.listForCwd(cwd, 'cline-sdk').then((list) => {
        if (!cancelled) setArchiveCount(Array.isArray(list) ? list.length : 0)
      })
    })
    return () => {
      cancelled = true
      offSources()
      offMeta()
    }
  }, [tabId, cwd, liveSessionId])

  useEffect(() => {
    return window.claia.sessions.onResumed((id, sessionId) => {
      if (id !== tabId || !sessionId) return
      // Transcript hydrate arrives via `history` events from ensure(resume).
      setReadyError(null)
      setSessionReady(true)
      setLiveSessionId(sessionId)
      setPendingApprovals([])
      streamingId.current = null
      push({
        kind: 'status',
        text: `เปิดต่อจากประวัติ · ${sessionId.slice(0, 12)}…`
      })
    })
  }, [tabId, push])

  useEffect(() => {
    return window.claia.cline.onEvent((id, event) => {
      if (id !== tabId) return
      const e = event as ClineChatEvent
      if (e.type === 'busy') {
        setBusy(true)
        busyRef.current = true
        return
      }
      if (e.type === 'idle') {
        setBusy(false)
        busyRef.current = false
        streamingId.current = null
        setLines((prev) => prev.map((l) => (l.streaming ? { ...l, streaming: false } : l)))
        // Sources panel changes (explicit adds/removes), not chat attachments.
        void window.claia.sources.list(tabId, cwd).then((list) => {
          setSourceCount(Array.isArray(list) ? list.length : 0)
        })
        void window.claia.sessions.listForCwd(cwd, 'cline-sdk').then((list) => {
          setArchiveCount(Array.isArray(list) ? list.length : 0)
        })
        const sid = liveSessionIdRef.current
        if (sid) {
          void window.claia.sessions.getMeta(sid, 'cline-sdk').then((meta) => {
            setSessionTitle((meta.displayTitle || '').trim() || 'งานใหม่')
            setProjectName(meta.projectName?.trim() || null)
          })
        }
        // Steer queue: send next message after current turn finishes.
        queueMicrotask(() => {
          void flushQueueRef.current?.()
        })
        return
      }
      if (e.type === 'mode') {
        setMode(e.mode)
        return
      }
      if (e.type === 'session') {
        // Only promote readiness. Cleared sessionId (after ended) must not lock the prompt —
        // main-process prompt() auto-reopens the next turn.
        if (e.sessionId) {
          setLiveSessionId(e.sessionId)
          setSessionReady(true)
          setReadyError(null)
        } else {
          setLiveSessionId(null)
        }
        return
      }
      if (e.type === 'status') {
        const msg = String(e.message || '').trim()
        if (isEphemeralLifecycleStatus(msg)) return
        setLines((prev) => {
          const last = prev[prev.length - 1]
          if (last?.kind === 'status' && last.text === e.message) return prev
          return [...prev, { id: nextId(), kind: 'status', text: e.message }]
        })
        return
      }
      if (e.type === 'user') {
        setLines((prev) => {
          const text = e.text || (e.attachments?.length ? 'วิเคราะห์ไฟล์ที่แนบมา' : '')
          const cleaned = e.attachments?.filter((a) => a.path)
          const last = prev[prev.length - 1]
          if (last?.kind === 'user') {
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
              kind: 'user',
              text,
              attachments: cleaned
            }
          ]
        })
        return
      }
      if (e.type === 'error') {
        setBusy(false)
        busyRef.current = false
        streamingId.current = null
        push({
          kind: 'error',
          text: e.message,
          canContinue: isContinueWorthyError(e.message)
        })
        return
      }
      if (e.type === 'history') {
        const hydrated: Line[] = e.messages.map((m) => ({
          id: nextId(),
          kind: m.role === 'assistant' ? 'assistant' : 'user',
          text: m.text
        }))
        setLines((prev) => {
          // Keep any status/banner lines; replace prior chat turns.
          const keep = prev.filter((l) => l.kind === 'status' || l.kind === 'slash')
          return [...keep, ...hydrated]
        })
        return
      }
      if (e.type === 'tool') {
        push({
          kind: 'tool',
          text: e.detail || '',
          toolName: e.name,
          toolPhase: e.phase,
          teamAgentId: e.teamAgentId
        })
        return
      }
      if (e.type === 'checkpoints') {
        setCheckpoints(e.items || [])
        setCheckpointsEnabled(Boolean(e.enabled))
        return
      }
      if (e.type === 'mcp') {
        setMcpItems(e.items || [])
        return
      }
      if (e.type === 'team') {
        // Quiet status only — avoid dumping noisy team-XXXX · active into the transcript.
        setTeamLabel(`${e.teamName} · ${e.lifecycle}`)
        if (e.summary && e.lifecycle !== 'active') {
          push({
            kind: 'team',
            text: `**${e.teamName}** · ${e.lifecycle}\n${e.summary}`
          })
        }
        return
      }
      if (e.type === 'tool-approval') {
        // `a` = allow all for this session (skip further prompts)
        if (sessionAllowAllRef.current) {
          void window.claia.cline.approve(e.requestId, true)
          return
        }
        setPendingApprovals((prev) => [
          ...prev.filter((p) => p.requestId !== e.requestId),
          { requestId: e.requestId, toolName: e.toolName, detail: e.detail }
        ])
        push({
          kind: 'approval',
          text: e.detail || '',
          toolName: e.toolName,
          requestId: e.requestId
        })
        return
      }
      if (e.type === 'assistant-delta') {
        setLines((prev) => {
          const sid = streamingId.current
          if (sid) {
            return prev.map((l) =>
              l.id === sid ? { ...l, text: l.text + e.text, streaming: true } : l
            )
          }
          const nid = nextId()
          streamingId.current = nid
          return [...prev, { id: nid, kind: 'assistant', text: e.text, streaming: true }]
        })
        return
      }
      if (e.type === 'assistant-done') {
        if (e.text) {
          setLines((prev) => {
            const sid = streamingId.current
            if (sid) {
              return prev.map((l) =>
                l.id === sid ? { ...l, text: e.text, streaming: false } : l
              )
            }
            // Dedupe identical consecutive assistant bubbles (content_end + done).
            for (let i = prev.length - 1; i >= 0; i--) {
              if (prev[i].kind !== 'assistant') continue
              if (prev[i].text === e.text) {
                return prev.map((l, idx) =>
                  idx === i ? { ...l, streaming: false } : l
                )
              }
              break
            }
            return [...prev, { id: nextId(), kind: 'assistant', text: e.text }]
          })
        }
        streamingId.current = null
      }
    })
  }, [tabId, cwd, push])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [lines, pendingApprovals, busy, slashHints.length])

  useEffect(() => {
    if (active) inputRef.current?.focus()
  }, [active])

  // Grow prompt with wrapped text (not just newlines) up to ~12 lines.
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    const line = 22
    const max = line * 12
    el.style.height = `${line}px`
    el.style.height = `${Math.min(max, Math.max(line, el.scrollHeight))}px`
  }, [input, busy])

  const removePendingAttach = useCallback((path: string) => {
    setPendingAttaches((prev) => prev.filter((a) => a.path !== path))
  }, [])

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

  const setModeRemote = async (next: 'act' | 'plan') => {
    if (next === mode) return
    const prev = mode
    setMode(next)
    try {
      const r = await window.claia.cline.setMode(tabId, next)
      if (!r.ok) {
        setMode(prev)
        if (r.error) push({ kind: 'error', text: r.error })
      }
    } catch (e) {
      setMode(prev)
      push({
        kind: 'error',
        text: e instanceof Error ? e.message : 'สลับโหมดไม่สำเร็จ'
      })
    }
  }

  const abort = () => window.claia.cline.abort(tabId)

  const undoLatest = async () => {
    const latest = checkpoints[checkpoints.length - 1]
    if (!latest) {
      push({ kind: 'status', text: 'ยังไม่มีจุดบันทึกให้ย้อน' })
      return
    }
    const r = await window.claia.cline.restoreCheckpoint(tabId, latest.runCount)
    if (!r.ok && r.error) push({ kind: 'error', text: r.error })
    else {
      setLines([])
      push({ kind: 'status', text: `ย้อนจุดบันทึก #${latest.runCount} แล้ว` })
    }
  }

  const runSlashAction = async (action: SlashAction) => {
    switch (action.type) {
      case 'mode':
        await setModeRemote(action.mode)
        break
      case 'clear':
      case 'new':
        if (onRestart) onRestart()
        else {
          setLines([])
          push({
            kind: 'status',
            text: 'เซสชันถูกรีเซ็ตจาก UI — กด ⌘/Ctrl+Shift+R หากต้องการรีสตาร์ทเต็มรูปแบบ'
          })
        }
        break
      case 'undo':
        await undoLatest()
        break
      case 'abort':
        abort()
        break
      case 'mcp':
        setShowMeta((v) => !v)
        break
      case 'settings':
      case 'models':
        onOpenSettings?.()
        break
      case 'history':
        onOpenSessions?.()
        break
      case 'help':
        break
    }
  }

  const submit = async (e?: FormEvent, opts?: { sendNow?: boolean }) => {
    e?.preventDefault()
    const text = input.trim()
    const attachments = [...pendingAttachesRef.current]
    if (!text && attachments.length === 0) return

    if (text.startsWith('/')) {
      if (busy) {
        push({ kind: 'status', text: 'รอให้รอบนี้จบก่อนใช้คำสั่ง /' })
        return
      }
      const resolved = resolveSlash(text, { cwd, mode })
      setInput('')
      if (resolved.handled) {
        push({ kind: 'slash', text: text })
        if (resolved.message) push({ kind: 'status', text: resolved.message })
        if (resolved.action) await runSlashAction(resolved.action)
        return
      }
    }

    setInput('')
    setPendingAttaches([])
    pendingAttachesRef.current = []

    // Send now: abort current turn and put this message at the front of the queue.
    if (opts?.sendNow && busy) {
      enqueuePrompt(text, attachments, {
        front: true,
        label: 'ส่งทันที · ยกเลิกรอบนี้แล้วส่งข้อความถัดไป'
      })
      abort()
      return
    }

    // Steer: queue while busy; flush runs on idle.
    if (busy) {
      enqueuePrompt(text, attachments)
      return
    }

    push({
      kind: 'user',
      text: text || (attachments.length ? 'วิเคราะห์ไฟล์ที่แนบมา' : ''),
      attachments: attachments.length ? attachments : undefined
    })
    await sendPrompt(text, attachments)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // CLI-style y/n when an approval is waiting and the prompt is empty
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
        const first = pendingApprovals[0]
        void respondApproval(first.requestId, key === 'y')
        return
      }
    }
    if (e.key === 'Tab' && !e.shiftKey && !input.startsWith('/')) {
      e.preventDefault()
      void setModeRemote(mode === 'act' ? 'plan' : 'act')
      return
    }
    if (e.key === 'Escape' && busy) {
      e.preventDefault()
      // Escape while waiting for tool approval = reject that tool (not abort the whole turn).
      // Aborting here used to clearApprovals(false) + kill the session → "Tool was not approved".
      if (pendingApprovals.length > 0) {
        void respondApproval(pendingApprovals[0].requestId, false)
        return
      }
      abort()
      return
    }
    if (slashHints.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSlashPick((p) => (p + 1) % slashHints.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSlashPick((p) => (p - 1 + slashHints.length) % slashHints.length)
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && input === slashHints[slashPick])) {
        e.preventDefault()
        setInput(slashHints[slashPick] + ' ')
        return
      }
      if (e.key === 'Enter' && !e.shiftKey && input.startsWith('/') && !input.includes(' ')) {
        const hit = slashHints[slashPick]
        if (hit && hit.startsWith(input.trim().toLowerCase())) {
          e.preventDefault()
          setInput(hit)
          return
        }
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      const sendNow = e.metaKey || e.ctrlKey
      void submit(undefined, { sendNow })
    }
  }

  const respondApproval = async (requestId: string, approved: boolean) => {
    await window.claia.cline.approve(requestId, approved)
    setPendingApprovals((prev) => prev.filter((p) => p.requestId !== requestId))
    push({
      kind: 'status',
      text: approved ? 'อนุมัติเครื่องมือแล้ว' : 'ปฏิเสธเครื่องมือ'
    })
  }

  const approveAllSession = async () => {
    sessionAllowAllRef.current = true
    setSessionAllowAll(true)
    const pending = [...pendingApprovals]
    setPendingApprovals([])
    for (const p of pending) {
      await window.claia.cline.approve(p.requestId, true)
    }
    push({
      kind: 'status',
      text: 'อนุมัติทั้งหมดในเซสชันนี้ (a) — เครื่องมือถัดไปจะผ่านอัตโนมัติ'
    })
  }

  const toggleMcp = async (name: string, enabled: boolean) => {
    const r = await window.claia.cline.toggleMcp(tabId, name, enabled, cwd)
    if (!r.ok && r.error) push({ kind: 'error', text: r.error })
    else if (r.items) setMcpItems(r.items)
  }

  const latestCheckpoint = checkpoints.length ? checkpoints[checkpoints.length - 1] : null
  const mcpOn = mcpItems.filter((m) => m.enabled).length
  const visibleLines = lines.filter(
    (l) => !(l.kind === 'status' && isEphemeralLifecycleStatus(l.text))
  )
  const idleAtCursor =
    visibleLines.length === 0 && !readyError && sessionReady && !busy && !input.trim()

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: active ? 'flex' : 'none',
        flexDirection: 'column',
        background: `radial-gradient(1200px 500px at 10% -10%, rgba(196,165,116,0.07), transparent), ${T.bg}`,
        color: T.text,
        fontFamily: UI_FONT
      }}
    >
      {/* Controls — brand/path live in TitleBar */}
      <div
        style={{
          padding: '8px 16px',
          borderBottom: `1px solid ${T.line}`,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          flexShrink: 0,
          background: T.panel
        }}
      >
        <ModeSegment mode={mode} onChange={(m) => void setModeRemote(m)} />
        <div style={{ flex: 1 }} />
        <HeaderChip
          label="เครื่องมือ"
          value={`${mcpOn}/${mcpItems.length || 0}`}
          active={showMeta || mcpOn > 0}
          onClick={() => setShowMeta((v) => !v)}
          title="เซิร์ฟเวอร์เครื่องมือเพิ่มเติม"
        />
        {checkpointsEnabled && latestCheckpoint ? (
          <HeaderChip
            label="ย้อนกลับ"
            value={`#${latestCheckpoint.runCount}`}
            onClick={() => void undoLatest()}
            title="ย้อนไปจุดบันทึกล่าสุด"
          />
        ) : null}
      </div>

      {/* บริบทงาน — ให้รู้ว่ากำลังทำงานกับอะไร */}
      <div
        style={{
          padding: '6px 16px',
          borderBottom: `1px solid ${T.line}`,
          display: 'flex',
          alignItems: 'center',
          gap: 0,
          flexShrink: 0,
          background: 'rgba(0,0,0,0.18)',
          fontFamily: MONO,
          fontSize: 11,
          color: T.mute,
          overflow: 'hidden',
          minHeight: 30
        }}
        title={[
          projectName ? `โปรเจกต์ ${projectName}` : 'โปรเจกต์ ยังไม่จัดกลุ่ม',
          `หัวข้อ ${sessionTitle}`,
          `โฟลเดอร์ ${cwd}`,
          `แหล่งข้อมูลแท็บนี้ ${sourceCount}`,
          `ประวัติในโฟลเดอร์นี้ ${archiveCount}`,
          liveSessionId ? `เซสชัน ${liveSessionId}` : null
        ]
          .filter(Boolean)
          .join('\n')}
      >
        <ContextBit
          label="หัวข้อ"
          value={sessionTitle}
          onClick={onOpenSessions}
          accent
          wide
        />
        <StripSep />
        <ContextBit
          label="โปรเจกต์"
          value={projectName || 'ยังไม่จัดกลุ่ม'}
          onClick={onOpenSessions}
          active={Boolean(projectName)}
        />
        <StripSep />
        <ContextBit label="โฟลเดอร์" value={folderName(cwd)} />
        <StripSep />
        <ContextBit
          label="แหล่ง"
          value={String(sourceCount)}
          onClick={onOpenSources}
          active={sourceCount > 0}
          title="แหล่งข้อมูลของแท็บนี้เท่านั้น — ไม่แชร์ข้ามแท็บ"
        />
        <StripSep />
        <ContextBit
          label="ประวัติ"
          value={String(archiveCount)}
          onClick={onOpenSessions}
          active={archiveCount > 0}
        />
      </div>

      {/* Status — only when something is happening */}
      {(() => {
        const items: Array<{ color: string; label: string }> = []
        if (busy) items.push({ color: T.accent, label: 'กำลังทำงาน' })
        if (yolo) items.push({ color: T.warn, label: 'อัตโนมัติ' })
        else if (sessionAllowAll) items.push({ color: T.warn, label: 'อนุญาตทั้งหมด' })
        if (pendingApprovals.length > 0) {
          items.push({ color: T.warn, label: `รออนุมัติ ${pendingApprovals.length}` })
        }
        if (queue.length > 0) items.push({ color: T.ok, label: `คิว ${queue.length}` })
        if (teamLabel) items.push({ color: T.user, label: formatTeamLabel(teamLabel) })
        if (checkpointsEnabled && checkpoints.length > 0) {
          items.push({ color: T.soft, label: `จุดบันทึก ${checkpoints.length}` })
        }
        const showStrip = items.length > 0 || Boolean(onRestart)
        if (!showStrip) return null
        return (
          <div
            style={{
              padding: '5px 16px',
              borderBottom: `1px solid ${T.line}`,
              fontSize: 11,
              fontFamily: MONO,
              color: T.mute,
              display: 'flex',
              alignItems: 'center',
              gap: 0,
              background: T.panel,
              minHeight: 28
            }}
          >
            {items.map((it, i) => (
              <span key={`${it.label}-${i}`} style={{ display: 'inline-flex', alignItems: 'center' }}>
                {i > 0 ? <StripSep /> : null}
                <StripItem active color={it.color} label={it.label} />
              </span>
            ))}
            {pendingApprovals.length > 0 && !yolo && !sessionAllowAll ? (
              <button
                type="button"
                onClick={() => void approveAllSession()}
                title="อนุมัติเครื่องมือทั้งหมดในเซสชันนี้ (ปุ่มลัด a)"
                style={{
                  marginLeft: 'auto',
                  border: `1px solid ${T.accentBorder}`,
                  background: 'rgba(196,165,116,0.12)',
                  color: T.accent,
                  borderRadius: 8,
                  padding: '4px 10px',
                  cursor: 'pointer',
                  fontFamily: MONO,
                  fontSize: 11,
                  letterSpacing: '0.04em',
                  fontWeight: 700
                }}
              >
                อนุมัติทั้งหมด · a
              </button>
            ) : null}
            {onRestart ? (
              <button
                type="button"
                onClick={onRestart}
                title="เริ่มเซสชันใหม่ (Ctrl/Cmd+Shift+R)"
                style={{
                  marginLeft:
                    pendingApprovals.length > 0 && !yolo && !sessionAllowAll ? 8 : 'auto',
                  border: 'none',
                  background: 'transparent',
                  color: T.mute,
                  fontFamily: MONO,
                  fontSize: 11,
                  letterSpacing: '0.04em',
                  cursor: 'pointer',
                  padding: '3px 4px',
                  opacity: 0.5
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.opacity = '1'
                  e.currentTarget.style.color = T.danger
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.opacity = '0.5'
                  e.currentTarget.style.color = T.mute
                }}
              >
                เริ่มใหม่
              </button>
            ) : null}
          </div>
        )
      })()}

      {showMeta ? (
        <div
          style={{
            padding: '12px 14px',
            borderBottom: `1px solid ${T.line}`,
            background: T.elev,
            fontSize: 12,
            maxHeight: 170,
            overflowY: 'auto'
          }}
        >
          <div style={{ color: T.accent, marginBottom: 8, fontWeight: 650, letterSpacing: '0.06em' }}>
            เครื่องมือเพิ่มเติม
          </div>
          <div style={{ color: T.mute, marginBottom: 8, fontSize: 11, lineHeight: 1.4 }}>
            เปิด/ปิดมีผลเต็มที่เมื่อเริ่มเซสชันใหม่
          </div>
          {mcpItems.length === 0 ? (
            <div style={{ color: T.mute }}>ยังไม่มีรายการ — ตั้งค่าใน `.cursor/mcp.json`</div>
          ) : (
            mcpItems.map((m) => (
              <div
                key={m.id || m.name}
                style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}
              >
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 99,
                    background: m.enabled ? T.ok : T.mute
                  }}
                />
                <span style={{ flex: 1, fontFamily: MONO }}>
                  {m.name}
                  {m.description ? (
                    <span style={{ color: T.mute }}> · {m.description}</span>
                  ) : null}
                </span>
                {m.toggleable ? (
                  <button
                    type="button"
                    style={chipBtn}
                    onClick={() => void toggleMcp(m.name, !m.enabled)}
                  >
                    {m.enabled ? 'ปิด' : 'เปิด'}
                  </button>
                ) : null}
              </div>
            ))
          )}
        </div>
      ) : null}

      {readyError ? (
        <div
          style={{
            margin: 12,
            padding: 12,
            background: 'rgba(216,138,122,0.12)',
            border: `1px solid #5a3030`,
            borderRadius: 8,
            color: T.danger,
            fontSize: 13
          }}
        >
          {readyError}
        </div>
      ) : null}

      {/* Transcript */}
      <div
        ref={scrollRef}
        style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '14px 16px 20px' }}
      >
        {visibleLines.map((l) => (
          <MessageRow
            key={l.id}
            line={l}
            onContinue={
              l.kind === 'error' && l.canContinue ? () => void continueTurn() : undefined
            }
          />
        ))}
        {busy ? (
          <div
            style={{
              color: T.accent,
              fontSize: 12,
              fontFamily: MONO,
              marginTop: 8,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8
            }}
          >
            <IconCaret size={11} />
            กำลังคิด…
          </div>
        ) : null}
      </div>

      {pendingApprovals.length > 0 ? (
        <div
          style={{
            padding: '8px 16px',
            borderTop: `1px solid ${T.line}`,
            background: '#16140f',
            fontFamily: MONO,
            fontSize: 12
          }}
        >
          {pendingApprovals.map((p) => (
            <div key={p.requestId} style={{ marginBottom: 10 }}>
              <div style={{ color: T.warn, fontWeight: 650 }}>
                เครื่องมือขออนุญาต:{' '}
                <span style={{ color: T.accent }}>{p.toolName}</span>
              </div>
              {p.detail ? (
                <div
                  style={{
                    color: T.mute,
                    marginTop: 6,
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: `1px solid ${T.line}`,
                    background: 'rgba(0,0,0,0.25)',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    fontSize: 11
                  }}
                >
                  {p.detail.slice(0, 400)}
                </div>
              ) : null}
              <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  style={approveBtn}
                  onClick={() => void respondApproval(p.requestId, true)}
                >
                  อนุมัติ · y
                </button>
                <button
                  type="button"
                  style={denyBtn}
                  onClick={() => void respondApproval(p.requestId, false)}
                >
                  ปฏิเสธ · n
                </button>
                {pendingApprovals[0]?.requestId === p.requestId ? (
                  <button
                    type="button"
                    style={approveAllBtn}
                    onClick={() => void approveAllSession()}
                    title="อนุมัติเครื่องมือทั้งหมดในเซสชันนี้"
                  >
                    อนุมัติทั้งหมด · a
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {slashHints.length > 0 ? (
        <div
          style={{
            borderTop: `1px solid ${T.line}`,
            background: '#14120e',
            padding: '6px 16px 8px',
            fontFamily: MONO,
            fontSize: 12
          }}
        >
          <div style={{ color: '#5c574f', marginBottom: 4, fontSize: 10, letterSpacing: '0.08em' }}>
            คำสั่งลัด
          </div>
          {slashHints.map((s, i) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setInput(s + ' ')
                inputRef.current?.focus()
              }}
              style={{
                display: 'block',
                width: '100%',
                textAlign: 'left',
                border: 'none',
                background: i === slashPick ? 'rgba(196,165,116,0.12)' : 'transparent',
                color: i === slashPick ? T.accent : T.soft,
                padding: '3px 8px',
                cursor: 'pointer',
                fontFamily: MONO,
                fontSize: 12,
                borderRadius: 0
              }}
            >
              {i === slashPick ? (
                <span style={{ display: 'inline-flex', marginRight: 4, verticalAlign: 'middle' }}>
                  <IconChevronRight size={10} />
                </span>
              ) : (
                <span style={{ display: 'inline-block', width: 14 }} />
              )}
              {s}
            </button>
          ))}
        </div>
      ) : null}

      {/* CLI prompt — chips + drop zone like Cursor context */}
      <form
        onSubmit={(e) => void submit(e)}
        onDragEnter={onPromptDragEnter}
        onDragOver={onPromptDragOver}
        onDragLeave={onPromptDragLeave}
        onDrop={onPromptDrop}
        style={{
          borderTop: `1px solid ${promptDrop ? 'rgba(196,165,116,0.45)' : T.line}`,
          background: promptDrop ? 'rgba(196,165,116,0.06)' : '#0e0d0b',
          padding: '10px 16px 8px',
          flexShrink: 0,
          transition: 'background 120ms ease, border-color 120ms ease'
        }}
      >
        {pendingAttaches.length > 0 || promptDrop || queue.length > 0 ? (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              marginBottom: 10,
              marginLeft: 24,
              minHeight:
                promptDrop && pendingAttaches.length === 0 && queue.length === 0 ? 42 : undefined,
              alignItems: 'center'
            }}
          >
            {queue.map((q, i) => (
              <div
                key={`q-${i}-${q.text.slice(0, 24)}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  maxWidth: 320,
                  padding: '4px 4px 4px 8px',
                  borderRadius: 8,
                  border: '1px solid rgba(78,201,176,0.35)',
                  background: 'rgba(78,201,176,0.08)',
                  color: T.text,
                  fontFamily: MONO,
                  fontSize: 11
                }}
              >
                <button
                  type="button"
                  title="ส่งคิวนี้ทันที (ตัดรอบปัจจุบัน)"
                  onClick={() => sendQueuedNow(i)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    minWidth: 0,
                    flex: 1,
                    padding: '2px 4px',
                    border: 'none',
                    background: 'transparent',
                    color: 'inherit',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    fontSize: 'inherit',
                    textAlign: 'left'
                  }}
                >
                  <span style={{ color: '#4ec9b0', flexShrink: 0, fontSize: 10, letterSpacing: '0.06em' }}>
                    Q{i + 1}
                  </span>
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
                  <span
                    style={{
                      color: '#4ec9b0',
                      flexShrink: 0,
                      fontSize: 10,
                      letterSpacing: '0.04em',
                      fontWeight: 700
                    }}
                  >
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
                    color: T.mute,
                    cursor: 'pointer',
                    padding: '4px 6px',
                    display: 'inline-flex',
                    alignItems: 'center'
                  }}
                >
                  <IconClose size={11} />
                </button>
              </div>
            ))}
            {pendingAttaches.map((a) => (
              <AttachmentChip
                key={a.path}
                path={a.path}
                label={a.label}
                accent="pending"
                onRemove={() => removePendingAttach(a.path)}
              />
            ))}
            {promptDrop ? (
              <span
                style={{
                  fontSize: 11,
                  fontFamily: MONO,
                  color: T.accent,
                  letterSpacing: '0.04em'
                }}
              >
                วางเพื่อแนบรอบนี้ — Enter เพื่อส่ง
              </span>
            ) : null}
          </div>
        ) : null}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontFamily: MONO }}>
          <span
            style={{
              color: busy ? T.mute : T.accent,
              fontSize: 14,
              lineHeight: '22px',
              userSelect: 'none',
              flexShrink: 0,
              display: 'inline-flex',
              alignItems: 'center',
              height: 22
            }}
          >
            {busy ? <span style={{ letterSpacing: 0 }}>…</span> : <IconChevronRight size={12} />}
          </span>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPromptPaste}
            rows={1}
            placeholder={
              readyError
                ? 'เปิดเซสชันไม่สำเร็จ — ดูข้อความด้านบน'
                : !sessionReady
                  ? 'กำลังเตรียมเซสชัน… Enter จะเปิดให้อัตโนมัติ'
                  : busy
                    ? 'กำลังทำงาน — Enter คิว · ⌘/Ctrl+Enter ส่งทันที · Esc หยุด'
                    : pendingAttaches.length
                      ? 'พิมพ์คำสั่งแล้ว Enter — ไฟล์ที่แนบส่งเฉพาะรอบนี้'
                      : idleAtCursor
                        ? 'พร้อมรับงาน — พิมพ์คำสั่งแล้ว Enter'
                        : 'พิมพ์ข้อความ · Enter ส่ง · ลากหรือ ⌘V วางไฟล์เพื่อแนบ'
            }
            disabled={Boolean(readyError)}
            spellCheck={false}
            style={{
              flex: 1,
              resize: 'none',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              color: T.text,
              fontFamily: MONO,
              fontSize: 13.5,
              lineHeight: '22px',
              padding: 0,
              caretColor: T.accent,
              minHeight: 22,
              maxHeight: 22 * 12,
              overflowY: 'auto',
              overflowX: 'hidden',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word'
            }}
          />
          {busy ? (
            <button
              type="button"
              onClick={abort}
              title="หยุดรอบนี้ (Esc)"
              style={{
                ...abortBtn,
                flexShrink: 0,
                alignSelf: 'flex-start',
                marginTop: 0
              }}
            >
              หยุด
            </button>
          ) : null}
        </div>
        <div
          style={{
            marginTop: 6,
            marginLeft: 24,
            fontSize: 10,
            fontFamily: MONO,
            color: '#4a453e',
            letterSpacing: '0.03em',
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            flexWrap: 'wrap'
          }}
        >
          <span>
            {idleAtCursor ? (
              <>
                <span style={{ color: T.soft }}>/help</span>
                {' · Tab สลับโหมด · Esc หยุด'}
              </>
            ) : (
              <>
                Enter {busy ? 'คิว' : 'ส่ง'} · ⇧Enter บรรทัดใหม่ · Tab โหมด
                {busy ? ' · Esc หยุด' : ''}
                {pendingApprovals.length > 0 ? ' · y/n อนุมัติ' : ''}
                {queue.length > 0 ? ` · คิว ${queue.length}` : ''}
              </>
            )}
          </span>
        </div>
      </form>
    </div>
  )
}

function formatTeamLabel(raw: string): string {
  // "team-VdHYs · active" → "ทีม" (active is default; other lifecycles stay labeled)
  const parts = raw.split('·').map((s) => s.trim())
  const lifecycle = (parts[1] || '').toLowerCase()
  if (!lifecycle || lifecycle === 'active') return 'ทีม'
  const titled = lifecycle.charAt(0).toUpperCase() + lifecycle.slice(1)
  return `ทีม · ${titled}`
}

function ModeSegment({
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
        padding: 3,
        borderRadius: 10,
        background: 'rgba(0,0,0,0.35)',
        border: `1px solid ${T.line}`,
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.04)'
      }}
      title="สลับวางแผน / ลงมือทำ (Tab)"
    >
      {(['plan', 'act'] as const).map((m) => {
        const on = mode === m
        const plan = m === 'plan'
        return (
          <button
            key={m}
            type="button"
            onClick={() => onChange(m)}
            style={{
              border: 'none',
              borderRadius: 7,
              padding: '6px 14px',
              cursor: 'pointer',
              fontFamily: MONO,
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.02em',
              color: on ? (plan ? '#1a1420' : '#0f1a14') : T.mute,
              background: on
                ? plan
                  ? 'linear-gradient(180deg, #cbb4e8 0%, #a88fd0 100%)'
                  : 'linear-gradient(180deg, #8fd4b4 0%, #5faf8a 100%)'
                : 'transparent',
              boxShadow: on ? '0 1px 2px rgba(0,0,0,0.35)' : 'none',
              transition: 'background 120ms ease, color 120ms ease'
            }}
          >
            {plan ? 'วางแผน' : 'ลงมือทำ'}
          </button>
        )
      })}
    </div>
  )
}

function ContextBit({
  label,
  value,
  detail,
  onClick,
  accent,
  active,
  wide,
  title
}: {
  label: string
  value: string
  detail?: string
  onClick?: () => void
  accent?: boolean
  active?: boolean
  wide?: boolean
  title?: string
}) {
  const tip = title || `${label} ${value}${detail ? ` @ ${detail}` : ''}`
  const inner = (
    <>
      <span style={{ color: T.mute, flexShrink: 0 }}>{label}</span>
      <span
        style={{
          color: accent ? T.accent : active ? T.soft : T.text,
          fontWeight: accent || active ? 650 : 500,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          maxWidth: wide ? 200 : 140
        }}
      >
        {value}
      </span>
      {detail ? (
        <span style={{ color: T.mute, flexShrink: 0, opacity: 0.85 }}>@{detail}</span>
      ) : null}
    </>
  )
  if (!onClick) {
    return (
      <span title={tip} style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
        {inner}
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title={tip}
      style={{
        display: 'inline-flex',
        alignItems: 'baseline',
        gap: 6,
        minWidth: 0,
        border: 'none',
        background: 'transparent',
        padding: '2px 0',
        cursor: 'pointer',
        fontFamily: MONO,
        fontSize: 11,
        color: 'inherit'
      }}
    >
      {inner}
    </button>
  )
}

function HeaderChip({
  label,
  value,
  active,
  onClick,
  title
}: {
  label: string
  value?: string
  active?: boolean
  onClick?: () => void
  title?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        border: `1px solid ${active ? T.accentBorder : T.line}`,
        background: active
          ? 'linear-gradient(180deg, rgba(196,165,116,0.16) 0%, rgba(196,165,116,0.06) 100%)'
          : 'rgba(0,0,0,0.22)',
        color: active ? T.accent : T.soft,
        borderRadius: 10,
        padding: '7px 12px',
        cursor: onClick ? 'pointer' : 'default',
        fontFamily: MONO,
        fontSize: 11,
        letterSpacing: '0.04em',
        boxShadow: active ? '0 0 0 1px rgba(196,165,116,0.08)' : 'none'
      }}
    >
      <span
        style={{
          width: 6,
          height: 6,
          borderRadius: 99,
          background: active ? T.accent : '#5c574f',
          boxShadow: active ? '0 0 6px rgba(196,165,116,0.55)' : 'none'
        }}
      />
      <span style={{ fontWeight: 650 }}>{label}</span>
      {value != null ? <span style={{ color: T.mute, fontWeight: 500 }}>{value}</span> : null}
    </button>
  )
}

function StripItem({
  color,
  label,
  active = true,
  soft = false
}: {
  color: string
  label: string
  active?: boolean
  /** Baseline label (e.g. Approve) — readable but quieter than a live alert */
  soft?: boolean
}) {
  const lit = active || soft
  const c = active ? color : soft ? color : '#4a453e'
  const opacity = active ? 1 : soft ? 0.72 : 0.38
  return (
    <span
      style={{
        color: c,
        letterSpacing: '0.03em',
        opacity,
        transition: 'opacity 160ms ease, color 160ms ease'
      }}
    >
      <span
        style={{
          display: 'inline-block',
          width: 5,
          height: 5,
          borderRadius: 99,
          background: lit ? c : '#3a342c',
          marginRight: 7,
          verticalAlign: 'middle',
          opacity: active ? 0.95 : soft ? 0.55 : 0.35,
          transition: 'background 160ms ease, opacity 160ms ease'
        }}
      />
      {label}
    </span>
  )
}

function StripSep() {
  return (
    <span
      aria-hidden
      style={{
        width: 1,
        height: 12,
        margin: '0 12px',
        background: '#3a342c',
        display: 'inline-block',
        verticalAlign: 'middle'
      }}
    />
  )
}

function MessageRow({ line, onContinue }: { line: Line; onContinue?: () => void }) {
  if (line.kind === 'tool') {
    const done = line.toolPhase === 'finished'
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
          marginBottom: 8,
          padding: '8px 10px',
          borderRadius: 8,
          background: 'rgba(255,255,255,0.02)',
          border: `1px solid ${T.line}`
        }}
      >
        <span
          style={{
            fontFamily: MONO,
            fontSize: 11,
            color: done ? T.ok : T.warn,
            minWidth: 56,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            paddingTop: 1
          }}
        >
          {done ? <IconCheck size={11} /> : <IconArrowRight size={11} />}
          tool
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: MONO, fontSize: 12.5, color: T.accent }}>
            {line.toolName}
            {line.teamAgentId ? (
              <span style={{ color: T.user, marginLeft: 8 }}>{line.teamAgentId}</span>
            ) : null}
          </div>
          {line.text ? (
            <div
              style={{
                marginTop: 4,
                fontFamily: MONO,
                fontSize: 11,
                color: T.mute,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word'
              }}
            >
              {line.text.slice(0, 280)}
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  if (line.kind === 'user') {
    return (
      <div
        style={{
          marginBottom: 12,
          fontFamily: MONO,
          fontSize: 13,
          lineHeight: 1.55
        }}
      >
        {line.attachments && line.attachments.length > 0 ? (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              margin: '0 0 8px 24px'
            }}
          >
            {line.attachments.map((a) => (
              <AttachmentChip key={a.path} path={a.path} label={a.label} />
            ))}
          </div>
        ) : null}
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <span style={{ color: T.user, flexShrink: 0, display: 'inline-flex', marginTop: 2 }}>
            <IconChevronRight size={12} />
          </span>
          <span style={{ color: '#d5e6f5', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {line.text}
          </span>
        </div>
      </div>
    )
  }

  if (line.kind === 'assistant') {
    return (
      <div style={{ marginBottom: 16 }}>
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
              letterSpacing: '0.14em',
              color: T.accent,
              fontWeight: 700
            }}
          >
            {BRAND.name}
          </span>
          {line.streaming ? (
            <span style={{ fontSize: 10, color: T.mute, fontFamily: MONO }}>กำลังพิมพ์…</span>
          ) : null}
        </div>
        <RichMarkdown text={line.text} streaming={line.streaming} />
      </div>
    )
  }

  if (line.kind === 'error') {
    return (
      <div
        style={{
          marginBottom: 10,
          padding: '10px 12px',
          borderRadius: 8,
          background: 'rgba(216,138,122,0.1)',
          border: '1px solid #5a3030',
          color: T.danger,
          fontSize: 13,
          whiteSpace: 'pre-wrap',
          display: 'flex',
          gap: 12,
          alignItems: 'center'
        }}
      >
        <span style={{ flex: 1 }}>{line.text}</span>
        {onContinue ? (
          <button
            type="button"
            onClick={onContinue}
            style={{
              flexShrink: 0,
              background: '#c4a574',
              color: '#141416',
              border: 'none',
              borderRadius: 4,
              padding: '6px 12px',
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 600
            }}
            title="ส่งคำสั่งทำต่อในเซสชันเดิม — ไม่รีเซ็ต"
          >
            ทำต่อ
          </button>
        ) : null}
      </div>
    )
  }

  if (line.kind === 'slash') {
    return (
      <div
        style={{
          marginBottom: 8,
          fontFamily: MONO,
          fontSize: 12,
          color: T.accent,
          display: 'flex',
          alignItems: 'flex-start',
          gap: 8
        }}
      >
        <span style={{ display: 'inline-flex', marginTop: 1 }}>
          <IconChevronRight size={11} />
        </span>
        <span>{line.text}</span>
      </div>
    )
  }

  if (line.kind === 'approval') {
    return (
      <div
        style={{
          marginBottom: 8,
          fontFamily: MONO,
          fontSize: 12,
          color: T.warn
        }}
      >
        <span style={{ color: T.mute }}>$ </span>
        รออนุมัติ <span style={{ color: T.accent }}>{line.toolName}</span>
        {line.text ? (
          <div style={{ marginTop: 4, marginLeft: 14, color: T.mute, whiteSpace: 'pre-wrap' }}>
            {line.text.slice(0, 200)}
          </div>
        ) : null}
      </div>
    )
  }

  if (line.kind === 'team') {
    return (
      <div style={{ marginBottom: 10 }}>
        <div style={{ fontSize: 10, letterSpacing: '0.12em', color: T.user, fontWeight: 700, marginBottom: 4 }}>
          ทีม
        </div>
        <RichMarkdown text={line.text} />
      </div>
    )
  }

  // status
  return (
    <div
      style={{
        marginBottom: 8,
        fontSize: 12,
        color: T.mute,
        fontFamily: MONO,
        whiteSpace: 'pre-wrap',
        lineHeight: 1.5
      }}
    >
      <span style={{ color: T.accent }}>·</span> {line.text}
    </div>
  )
}

const chipBtn: CSSProperties = {
  border: `1px solid ${T.line}`,
  background: 'transparent',
  color: T.mute,
  borderRadius: 8,
  padding: '6px 10px',
  cursor: 'pointer',
  fontFamily: UI_FONT,
  fontSize: 11
}

const abortBtn: CSSProperties = {
  border: '1px solid rgba(216,138,122,0.45)',
  background: 'linear-gradient(180deg, rgba(216,138,122,0.18) 0%, rgba(216,138,122,0.06) 100%)',
  color: T.danger,
  borderRadius: 10,
  padding: '7px 14px',
  cursor: 'pointer',
  fontFamily: MONO,
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: '0.06em'
}

/** Terminal-style keychip for y/n/a approvals */
const cliKey: CSSProperties = {
  border: `1px solid ${T.line}`,
  background: '#1a1814',
  color: T.accent,
  borderRadius: 4,
  padding: '2px 10px',
  cursor: 'pointer',
  fontFamily: MONO,
  fontSize: 12,
  fontWeight: 700,
  minWidth: 28
}

const approveBtn: CSSProperties = {
  border: '1px solid rgba(125,186,138,0.45)',
  background: 'rgba(125,186,138,0.14)',
  color: '#7dba8a',
  borderRadius: 8,
  padding: '7px 12px',
  cursor: 'pointer',
  fontFamily: UI_FONT,
  fontSize: 12,
  fontWeight: 650
}

const denyBtn: CSSProperties = {
  border: '1px solid rgba(216,138,122,0.45)',
  background: 'rgba(216,138,122,0.1)',
  color: T.danger,
  borderRadius: 8,
  padding: '7px 12px',
  cursor: 'pointer',
  fontFamily: UI_FONT,
  fontSize: 12,
  fontWeight: 650
}

const approveAllBtn: CSSProperties = {
  border: `1px solid rgba(196,165,116,0.45)`,
  background: 'rgba(196,165,116,0.12)',
  color: T.accent,
  borderRadius: 8,
  padding: '7px 12px',
  cursor: 'pointer',
  fontFamily: UI_FONT,
  fontSize: 12,
  fontWeight: 650
}
