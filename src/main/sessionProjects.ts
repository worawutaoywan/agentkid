/**
 * Archive projects + session titles — AGENTKID overlay on top of engine session stores.
 * Does not depend on Claude Code paths.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { randomUUID } from 'crypto'
import { AGENTKID_ARCHIVE_PROJECTS_FILE, ensureAgentkidHome } from './agentkidPaths'
import type { SessionSummary } from './sessionTypes'
import type { AgentEngine } from '../shared/engine'
import { normalizeAgentEngine } from '../shared/engine'

export interface ArchiveProject {
  id: string
  name: string
  createdAt: string
  updatedAt: string
}

export interface SessionOverlay {
  title?: string
  projectId?: string | null
}

interface ArchiveStore {
  projects: ArchiveProject[]
  /** key = engine::sessionId */
  sessions: Record<string, SessionOverlay>
}

function storePath(): string {
  ensureAgentkidHome()
  return AGENTKID_ARCHIVE_PROJECTS_FILE()
}

function emptyStore(): ArchiveStore {
  return { projects: [], sessions: {} }
}

function loadStore(): ArchiveStore {
  try {
    const file = storePath()
    if (!existsSync(file)) return emptyStore()
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as Partial<ArchiveStore>
    return {
      projects: Array.isArray(raw.projects) ? raw.projects : [],
      sessions: raw.sessions && typeof raw.sessions === 'object' ? raw.sessions : {}
    }
  } catch {
    return emptyStore()
  }
}

function saveStore(store: ArchiveStore): void {
  const file = storePath()
  const dir = dirname(file)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(file, JSON.stringify(store, null, 2), 'utf-8')
}

export function sessionArchiveKey(engine: AgentEngine | string, sessionId: string): string {
  const eng = normalizeAgentEngine(engine)
  return `${eng}::${String(sessionId || '').trim()}`
}

export function listArchiveProjects(): ArchiveProject[] {
  const store = loadStore()
  return [...store.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function createArchiveProject(
  name: string,
  opts?: { engine?: AgentEngine | string; sessionId?: string }
): ArchiveProject {
  const trimmed = String(name || '').trim() || 'โปรเจกต์ใหม่'
  const now = new Date().toISOString()
  const project: ArchiveProject = {
    id: randomUUID(),
    name: trimmed.slice(0, 80),
    createdAt: now,
    updatedAt: now
  }
  const store = loadStore()
  store.projects.unshift(project)
  if (opts?.sessionId && opts.engine) {
    const key = sessionArchiveKey(opts.engine, opts.sessionId)
    store.sessions[key] = {
      ...store.sessions[key],
      projectId: project.id
    }
  }
  saveStore(store)
  return project
}

export function renameArchiveProject(
  id: string,
  name: string
): { ok: true; project: ArchiveProject } | { ok: false; error: string } {
  const store = loadStore()
  const idx = store.projects.findIndex((p) => p.id === id)
  if (idx < 0) return { ok: false, error: 'ไม่พบโปรเจกต์' }
  const trimmed = String(name || '').trim()
  if (!trimmed) return { ok: false, error: 'ชื่อว่างไม่ได้' }
  store.projects[idx] = {
    ...store.projects[idx],
    name: trimmed.slice(0, 80),
    updatedAt: new Date().toISOString()
  }
  saveStore(store)
  return { ok: true, project: store.projects[idx] }
}

export function deleteArchiveProject(
  id: string
): { ok: true } | { ok: false; error: string } {
  const store = loadStore()
  if (!store.projects.some((p) => p.id === id)) {
    return { ok: false, error: 'ไม่พบโปรเจกต์' }
  }
  store.projects = store.projects.filter((p) => p.id !== id)
  for (const key of Object.keys(store.sessions)) {
    if (store.sessions[key]?.projectId === id) {
      store.sessions[key] = { ...store.sessions[key], projectId: null }
    }
  }
  saveStore(store)
  return { ok: true }
}

export function setSessionTitle(
  engine: AgentEngine | string,
  sessionId: string,
  title: string
): { ok: true; title: string } | { ok: false; error: string } {
  const id = String(sessionId || '').trim()
  if (!id) return { ok: false, error: 'ไม่มีรหัสเซสชัน' }
  const trimmed = String(title || '').trim()
  const store = loadStore()
  const key = sessionArchiveKey(engine, id)
  const next: SessionOverlay = { ...store.sessions[key] }
  if (!trimmed) delete next.title
  else next.title = trimmed.slice(0, 96)
  if (!next.title && (next.projectId == null || next.projectId === undefined)) {
    delete store.sessions[key]
  } else {
    store.sessions[key] = next
  }
  saveStore(store)
  return { ok: true, title: trimmed || '' }
}

export function setSessionArchiveProject(
  engine: AgentEngine | string,
  sessionId: string,
  projectId: string | null
): { ok: true } | { ok: false; error: string } {
  const id = String(sessionId || '').trim()
  if (!id) return { ok: false, error: 'ไม่มีรหัสเซสชัน' }
  const store = loadStore()
  if (projectId && !store.projects.some((p) => p.id === projectId)) {
    return { ok: false, error: 'ไม่พบโปรเจกต์' }
  }
  const key = sessionArchiveKey(engine, id)
  const next: SessionOverlay = { ...store.sessions[key], projectId: projectId || null }
  if (!next.title && !next.projectId) delete store.sessions[key]
  else store.sessions[key] = next
  if (projectId) {
    const p = store.projects.find((x) => x.id === projectId)
    if (p) p.updatedAt = new Date().toISOString()
  }
  saveStore(store)
  return { ok: true }
}

export function clearSessionOverlay(
  engine: AgentEngine | string,
  sessionId: string
): void {
  const store = loadStore()
  const key = sessionArchiveKey(engine, sessionId)
  if (!(key in store.sessions)) return
  delete store.sessions[key]
  saveStore(store)
}

export type EnrichedSessionSummary = SessionSummary & {
  archiveProjectId: string | null
  displayTitle: string
}

export function enrichSessions(
  engine: AgentEngine | string,
  sessions: SessionSummary[]
): EnrichedSessionSummary[] {
  const store = loadStore()
  return sessions.map((s) => {
    const overlay = store.sessions[sessionArchiveKey(engine, s.id)]
    const custom = overlay?.title?.trim()
    return {
      ...s,
      title: custom || s.title,
      archiveProjectId: overlay?.projectId || null,
      displayTitle: custom || s.title
    }
  })
}

/** Sync peek for companion / chrome — overlay title + archive project name. */
export function peekSessionArchiveMeta(
  engine: AgentEngine | string,
  sessionId: string | null | undefined
): { title: string | null; projectName: string | null; projectId: string | null } {
  const id = String(sessionId || '').trim()
  if (!id) return { title: null, projectName: null, projectId: null }
  const store = loadStore()
  const overlay = store.sessions[sessionArchiveKey(engine, id)]
  const projectId = overlay?.projectId || null
  const project = projectId ? store.projects.find((p) => p.id === projectId) : null
  return {
    title: overlay?.title?.trim() || null,
    projectName: project?.name?.trim() || null,
    projectId
  }
}

/**
 * Context-bar meta: user abstract title (if any), readable fallback title, archive project.
 * `historyTitle` should be the engine/archive auto title (first prompt / readable sentence).
 */
export function resolveSessionContextMeta(
  engine: AgentEngine | string,
  sessionId: string | null | undefined,
  historyTitle?: string | null
): {
  /** Prefer for หัวข้อ: custom abstract, else readable history, else null (= งานใหม่). */
  displayTitle: string | null
  customTitle: string | null
  projectName: string | null
  projectId: string | null
} {
  const overlay = peekSessionArchiveMeta(engine, sessionId)
  const customTitle = overlay.title
  const readable = String(historyTitle || '').trim() || null
  // Avoid showing raw session-id style placeholders as the abstract title.
  const looksLikeId =
    !!readable &&
    (/^เซสชัน\s+/i.test(readable) || /^session\s+/i.test(readable) || readable === String(sessionId || '').trim())
  const displayTitle = customTitle || (looksLikeId ? null : readable)
  return {
    displayTitle,
    customTitle,
    projectName: overlay.projectName,
    projectId: overlay.projectId
  }
}
