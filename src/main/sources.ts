import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  statSync,
  unlinkSync,
  accessSync,
  constants,
  readdirSync
} from 'fs'
import { dirname, join, basename, extname } from 'path'
import { randomUUID } from 'crypto'
import {
  AGENTKID_SOURCES_FILE,
  LEGACY_SOURCES_FILE,
  migrateLegacyFile
} from './agentkidPaths'

export type SourceKind = 'file' | 'directory' | 'url'

export interface KnowledgeSource {
  id: string
  /** Absolute filesystem path, or http(s) URL when kind === 'url' */
  path: string
  kind: SourceKind
  label: string
  addedAt: string
}

export interface RejectedSource {
  path: string
  reason: string
}

export interface AddSourcesResult {
  sources: KnowledgeSource[]
  added: KnowledgeSource[]
  rejected: RejectedSource[]
}

interface SourcesStore {
  /** Per-tab sources (authoritative). */
  byTabId: Record<string, KnowledgeSource[]>
  /** Legacy workspace-scoped list — copied into a tab on first access. */
  byCwd?: Record<string, KnowledgeSource[]>
}

function sourcesStorePath(): string {
  migrateLegacyFile(LEGACY_SOURCES_FILE, AGENTKID_SOURCES_FILE())
  return AGENTKID_SOURCES_FILE()
}

const RULES_REL = join('.claude', 'rules', 'agentkid-sources.md')
/** Cline / AGENTKID SDK loads workspace rules from `.clinerules/`. */
const CLINE_RULES_REL = join('.clinerules', 'agentkid-sources.md')

/** Hard cap — oversized files are unreliable as in-session sources. */
const MAX_FILE_BYTES = 20 * 1024 * 1024

/**
 * Allowlist only. Unknown / binary / media types are rejected so the assistant
 * is never asked to use material it cannot reliably read.
 */
const TEXT_EXT = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.text',
  '.csv',
  '.tsv',
  '.json',
  '.jsonl',
  '.yaml',
  '.yml',
  '.toml',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.less',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.vue',
  '.svelte',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.swift',
  '.c',
  '.cc',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.rb',
  '.php',
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.ps1',
  '.sql',
  '.log',
  '.ini',
  '.cfg',
  '.conf',
  '.env',
  '.rst',
  '.tex',
  '.rtf',
  '.gitignore',
  '.dockerignore',
  '.editorconfig'
])

const DOC_EXT = new Set([
  '.pdf',
  // Microsoft Word
  '.doc',
  '.docx',
  '.dot',
  '.dotx',
  // Microsoft Excel
  '.xls',
  '.xlsx',
  '.xlsm',
  '.xlsb',
  // Microsoft PowerPoint
  '.ppt',
  '.pptx',
  '.pps',
  '.ppsx',
  // OpenDocument (optional companion formats)
  '.odt',
  '.ods',
  '.odp'
])

const IMAGE_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.jfif',
  '.jfi',
  '.jpe',
  '.gif',
  '.webp',
  '.bmp',
  '.svg',
  '.tif',
  '.tiff'
])

export const ALLOWED_SOURCE_EXTENSIONS = [...TEXT_EXT, ...DOC_EXT, ...IMAGE_EXT].sort()

/** True when path looks like an image source the agent may try to read visually. */
export function isImageSourcePath(filePath: string): boolean {
  const base = filePath.split(/[?#]/)[0] || filePath
  const ext = extname(base).toLowerCase()
  return IMAGE_EXT.has(ext)
}

const OFFICE_MIME = new Set([
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  'application/vnd.ms-excel.sheet.macroenabled.12',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation'
])

function emptyStore(): SourcesStore {
  return { byTabId: {}, byCwd: {} }
}

function loadStore(): SourcesStore {
  try {
    const file = sourcesStorePath()
    if (!existsSync(file)) return emptyStore()
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as Partial<SourcesStore>
    return {
      byTabId: raw.byTabId && typeof raw.byTabId === 'object' ? raw.byTabId : {},
      byCwd: raw.byCwd && typeof raw.byCwd === 'object' ? raw.byCwd : {}
    }
  } catch {
    return emptyStore()
  }
}

function saveStore(store: SourcesStore): void {
  const file = sourcesStorePath()
  const dir = dirname(file)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(file, JSON.stringify(store, null, 2), 'utf-8')
}

/** First access for a tab: start empty. Do NOT seed from byCwd — that made every
 *  new tab on the same folder look like shared/merged sources. Legacy byCwd is
 *  kept on disk unused (one-time historical) until cleared by vacuumLegacyByCwd. */
function ensureTabSources(
  store: SourcesStore,
  tabId: string,
  _cwd?: string
): KnowledgeSource[] {
  if (!store.byTabId) store.byTabId = {}
  if (Object.prototype.hasOwnProperty.call(store.byTabId, tabId)) {
    return store.byTabId[tabId] ?? []
  }
  store.byTabId[tabId] = []
  saveStore(store)
  return []
}

/** Drop legacy cwd-keyed lists so they cannot be reintroduced by old builds. */
export function vacuumLegacyByCwd(): void {
  const store = loadStore()
  if (!store.byCwd || Object.keys(store.byCwd).length === 0) return
  store.byCwd = {}
  saveStore(store)
}

function sanitizeSourcesList(list: KnowledgeSource[]): {
  kept: KnowledgeSource[]
  changed: boolean
} {
  const kept: KnowledgeSource[] = []
  let changed = false
  for (const s of list) {
    if (s.kind === 'url') {
      const url = normalizeHttpUrl(s.path)
      if (!url) {
        changed = true
        continue
      }
      if (url !== s.path) {
        kept.push({ ...s, path: url })
        changed = true
      } else {
        kept.push(s)
      }
      continue
    }
    const v = validateSourcePath(s.path)
    if (!v.ok || v.kind !== s.kind) {
      changed = true
      continue
    }
    kept.push(s)
  }
  return { kept, changed }
}

function shortLabel(path: string): string {
  return basename(path.replace(/[/\\]+$/, '')) || path
}

function isHttpUrl(raw: string): boolean {
  return /^https?:\/\//i.test(String(raw ?? '').trim())
}

function normalizeHttpUrl(raw: string): string | null {
  const t = String(raw ?? '').trim()
  if (!isHttpUrl(t)) return null
  try {
    const u = new URL(t)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    u.hash = ''
    return u.toString()
  } catch {
    return null
  }
}

function labelForUrl(url: string): string {
  try {
    const u = new URL(url)
    const segs = u.pathname.replace(/\/+$/, '').split('/').filter(Boolean)
    const last = segs.length ? decodeURIComponent(segs[segs.length - 1]!) : ''
    if (last && last.length <= 64) return last
    return u.hostname
  } catch {
    return url
  }
}

const URL_FETCH_MS = 10_000

function contentTypeAllowed(ct: string | null): boolean {
  if (!ct) return true
  const base = ct.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!base) return true
  if (base.startsWith('text/')) return true
  if (base === 'application/json' || base.endsWith('+json')) return true
  if (base === 'application/xml' || base.endsWith('+xml')) return true
  if (base === 'application/pdf') return true
  if (OFFICE_MIME.has(base)) return true
  if (base === 'application/javascript' || base === 'application/xhtml+xml') return true
  if (base === 'application/octet-stream') return true
  if (base.startsWith('image/')) return true
  return false
}

/** Validate an http(s) URL and lightly probe reachability / content type. */
export async function validateSourceUrl(
  raw: string
): Promise<{ ok: true; url: string } | { ok: false; reason: string }> {
  const url = normalizeHttpUrl(raw)
  if (!url) return { ok: false, reason: 'รองรับเฉพาะลิงก์ http หรือ https' }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), URL_FETCH_MS)
  try {
    let res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { Accept: 'text/*,application/pdf,application/json,application/vnd.openxmlformats-officedocument.*,application/msword,application/vnd.ms-*,*/*;q=0.1' }
    })
    // Some hosts reject HEAD — fall back to a short GET.
    if (res.status === 405 || res.status === 501 || res.status === 403) {
      res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          Accept: 'text/*,application/pdf,application/json,*/*;q=0.1',
          Range: 'bytes=0-1023'
        }
      })
    }
    if (res.status >= 400) {
      return { ok: false, reason: `ลิงก์ตอบกลับ ${res.status} — เข้าไม่ถึง` }
    }
    const ct = res.headers.get('content-type')
    if (!contentTypeAllowed(ct)) {
      return {
        ok: false,
        reason: `ชนิดเนื้อหา ${ct?.split(';')[0]?.trim() || 'unknown'} ไม่เหมาะเป็นแหล่งอ้างอิง`
      }
    }
    const len = Number(res.headers.get('content-length') || 0)
    if (Number.isFinite(len) && len > MAX_FILE_BYTES) {
      return {
        ok: false,
        reason: `เนื้อหาใหญ่เกิน ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB`
      }
    }
    return { ok: true, url }
  } catch (e) {
    const name = (e as Error)?.name
    if (name === 'AbortError') {
      return { ok: false, reason: 'หมดเวลาเชื่อมต่อลิงก์' }
    }
    return { ok: false, reason: 'ไม่สามารถเข้าถึงลิงก์นี้ได้' }
  } finally {
    clearTimeout(timer)
  }
}

function rulesPathForCwd(cwd: string): string {
  return join(cwd, RULES_REL)
}

function clineRulesPathForCwd(cwd: string): string {
  return join(cwd, CLINE_RULES_REL)
}

function writeOrRemoveRulesFile(target: string, body: string | null): void {
  if (!body) {
    try {
      if (existsSync(target)) unlinkSync(target)
    } catch {
      /* ignore */
    }
    return
  }
  const dir = dirname(target)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(target, body, 'utf-8')
}

export function syncSourcesRules(
  cwd: string,
  _sources: KnowledgeSource[],
  opts?: { forClaudeCode?: boolean }
): void {
  if (!cwd || !existsSync(cwd)) return
  // Per-tab sources are injected via formatSourcesPromptBlock on each turn.
  // Never write a shared .clinerules file — multiple tabs can share one cwd and
  // would overwrite each other's source list (looks "merged").
  writeOrRemoveRulesFile(clineRulesPathForCwd(cwd), null)
  if (opts?.forClaudeCode) {
    writeOrRemoveRulesFile(rulesPathForCwd(cwd), null)
  }
}

function extensionOf(path: string): string {
  const base = basename(path)
  if (base.startsWith('.') && !base.includes('.', 1)) return base.toLowerCase()
  return extname(path).toLowerCase()
}

function isAllowedFileExt(ext: string): boolean {
  return TEXT_EXT.has(ext) || DOC_EXT.has(ext) || IMAGE_EXT.has(ext)
}

function directoryHasReadableCandidate(dir: string, depth = 0): boolean {
  if (depth > 3) return false
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return false
  }
  for (const name of entries) {
    if (name === 'node_modules' || name === '.git' || name === 'dist' || name === 'build') continue
    const full = join(dir, name)
    let st
    try {
      st = statSync(full)
    } catch {
      continue
    }
    if (st.isFile()) {
      if (isAllowedFileExt(extensionOf(full)) && st.size > 0 && st.size <= MAX_FILE_BYTES) {
        try {
          accessSync(full, constants.R_OK)
          return true
        } catch {
          continue
        }
      }
    } else if (st.isDirectory() && directoryHasReadableCandidate(full, depth + 1)) {
      return true
    }
  }
  return false
}

/** Validate a candidate path before it becomes a registered source. */
export function validateSourcePath(path: string): { ok: true; kind: SourceKind } | { ok: false; reason: string } {
  const p = String(path ?? '').trim()
  if (!p) return { ok: false, reason: 'ไม่พบเส้นทางไฟล์' }
  if (!existsSync(p)) return { ok: false, reason: 'ไม่พบไฟล์หรือโฟลเดอร์นี้' }

  let st
  try {
    st = statSync(p)
  } catch {
    return { ok: false, reason: 'ไม่สามารถเข้าถึงเส้นทางนี้ได้' }
  }

  try {
    accessSync(p, constants.R_OK)
  } catch {
    return { ok: false, reason: 'ไม่มีสิทธิ์อ่าน' }
  }

  if (st.isDirectory()) {
    if (!directoryHasReadableCandidate(p)) {
      return {
        ok: false,
        reason: 'โฟลเดอร์ไม่มีไฟล์ที่ระบบรองรับให้อ่านได้อย่างน่าเชื่อถือ'
      }
    }
    return { ok: true, kind: 'directory' }
  }

  if (!st.isFile()) {
    return { ok: false, reason: 'รองรับเฉพาะไฟล์หรือโฟลเดอร์' }
  }

  if (st.size <= 0) {
    return { ok: false, reason: 'ไฟล์ว่างเปล่า' }
  }

  if (st.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      reason: `ไฟล์ใหญ่เกิน ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB`
    }
  }

  const ext = extensionOf(p)
  if (!ext) {
    return { ok: false, reason: 'ไม่รองรับไฟล์ที่ไม่มีนามสกุล' }
  }
  if (!isAllowedFileExt(ext)) {
    return {
      ok: false,
      reason: `นามสกุล ${ext} ไม่ได้อยู่ในรายการที่รับประกันการอ่านได้`
    }
  }

  return { ok: true, kind: 'file' }
}

function renderRulesMarkdown(cwd: string, sources: KnowledgeSource[]): string {
  const lines = [
    '# AGENTKID Sources (reference list — not a folder name)',
    '',
    'IMPORTANT: "Sources", "Knowledge Sources", "knowledge source", "แหล่งอ้างอิง", or "เอกสารใน Sources"',
    'refers to **this registered list**, not a directory named `knowledge` or `knowledge source` inside the workspace.',
    'Do **not** run `find` for a folder with that name. Open the absolute paths / URLs listed below.',
    '',
    'These paths and URLs were attached by the user in the AGENTKID Sources panel for **this tab only**.',
    'When answering questions, analysing events, proposing actions, or drafting reports,',
    'consult these sources first and cite the specific file, directory, or URL used.',
    'Prefer facts from these sources over general assumptions when they conflict.',
    '',
    `Workspace (cwd): \`${cwd}\``,
    ''
  ]

  if (sources.length === 0) {
    lines.push('_No sources are registered for this workspace._')
    lines.push('')
    return lines.join('\n')
  }

  lines.push(`## Registered sources (${sources.length})`)
  lines.push('')
  for (const s of sources) {
    const kind =
      s.kind === 'directory' ? 'directory' : s.kind === 'url' ? 'url' : 'file'
    lines.push(`- **${s.label}** (${kind})`)
    if (s.kind === 'url') {
      lines.push(`  - URL: ${s.path}`)
    } else {
      lines.push(`  - Absolute path: \`${s.path}\``)
    }
  }
  lines.push('')
  lines.push('## Operating guidance')
  lines.push('')
  lines.push('1. Read the absolute paths above with Read / appropriate tools — do not search the workspace for a "knowledge source" folder.')
  lines.push('2. If a source is a directory, search within that directory for the most relevant documents.')
  lines.push(
    '3. For image sources (.png, .jpg, .jpeg, .jfif, .webp, …): if the active model supports vision, inspect the image; otherwise treat the absolute path as a reference and describe from context/OCR tools — do not claim you read binary pixels as plain text.'
  )
  lines.push(
    '4. For PDF files: prefer MCP tools `extract_pdf_text` / `extract_pdf_metadata` / `get_pdf_page_count` with the absolute path (or URL). Do not claim you cannot read PDFs solely because they are binary.'
  )
  lines.push(
    '5. For Office documents (.docx, .xlsx, .xls, …) and HTML pages: prefer MCP `convert_to_markdown` (markitdown) with the absolute path or URL. Prefer the absolute path given — do not re-search Desktop/Downloads for the filename alone.'
  )
  lines.push(
    '6. For live web pages and interactive browser tasks: use Playwright MCP tools and/or `fetch_web_content` / `convert_to_markdown` on the URL. Cite the URL; do not invent contents from the title alone.'
  )
  lines.push(
    '7. For URL sources that are direct PDF links, `extract_pdf_text` with `url` is preferred.'
  )
  lines.push(
    '8. Sources often live outside the workspace (e.g. `~/Downloads`); that is intentional — use the absolute path as given.'
  )
  lines.push('9. If required information is missing from the sources, state the gap explicitly.')
  lines.push('')
  return lines.join('\n')
}

export function formatSourcesPromptBlock(
  tabId: string,
  cwd: string,
  extraPaths?: string[]
): string {
  const registered = listSources(tabId, cwd)
  const extras = (extraPaths || [])
    .map((p) => String(p ?? '').trim())
    .filter(Boolean)
    .filter((p) => !registered.some((s) => s.path === p))

  if (!registered.length && !extras.length) return ''

  const lines = [
    registered.length && extras.length
      ? '[AGENTKID Sources + turn attachments]'
      : extras.length
        ? '[AGENTKID — files attached for this turn only]'
        : '[AGENTKID Sources — this tab]',
    'Open these paths/URLs directly. Do not search Desktop/Downloads by filename alone.',
    extras.length
      ? 'Turn attachments (paths listed below that are not in Sources) are for this message only — not permanent knowledge.'
      : 'These are Sources registered for this tab only (not shared with other tabs).',
    `Workspace cwd: ${cwd}`
  ]
  for (const s of registered) {
    if (s.kind === 'url') {
      lines.push(`- ${s.label} (url): ${s.path}`)
    } else if (s.kind === 'directory') {
      lines.push(`- ${s.label} (directory): ${s.path}`)
    } else {
      lines.push(`- ${s.label} (file): ${s.path}`)
    }
  }
  for (const path of extras) {
    const label = path.split(/[/\\]/).pop() || path
    lines.push(`- ${label} (file): ${path}`)
  }
  lines.push('')
  return lines.join('\n')
}

export function listSources(tabId: string, cwd?: string): KnowledgeSource[] {
  const tid = String(tabId ?? '').trim()
  if (!tid) return []
  const store = loadStore()
  const list = ensureTabSources(store, tid, cwd)
  const { kept, changed } = sanitizeSourcesList(list)
  if (changed) {
    store.byTabId[tid] = kept
    saveStore(store)
  }
  // Do not sync shared .clinerules here — multiple tabs may share a cwd.
  // Rules are synced from the prompting tab in clineEngine / add-remove.
  return kept
}

export async function addSources(
  tabId: string,
  cwd: string,
  paths: string[]
): Promise<AddSourcesResult> {
  const tid = String(tabId ?? '').trim()
  if (!tid) return { sources: [], added: [], rejected: [] }
  const store = loadStore()
  const current = [...ensureTabSources(store, tid, cwd)]
  const existing = new Set(current.map((s) => s.path))
  const added: KnowledgeSource[] = []
  const rejected: RejectedSource[] = []

  for (const raw of paths) {
    const path = String(raw ?? '').trim()
    if (!path) continue

    if (isHttpUrl(path)) {
      const v = await validateSourceUrl(path)
      if (!v.ok) {
        rejected.push({ path, reason: v.reason })
        continue
      }
      if (existing.has(v.url)) {
        rejected.push({ path: v.url, reason: 'มีอยู่ในรายการแล้ว' })
        continue
      }
      const entry: KnowledgeSource = {
        id: randomUUID(),
        path: v.url,
        kind: 'url',
        label: labelForUrl(v.url),
        addedAt: new Date().toISOString()
      }
      current.push(entry)
      added.push(entry)
      existing.add(v.url)
      continue
    }

    if (existing.has(path)) {
      rejected.push({ path, reason: 'มีอยู่ในรายการแล้ว' })
      continue
    }
    const v = validateSourcePath(path)
    if (!v.ok) {
      rejected.push({ path, reason: v.reason })
      continue
    }
    const entry: KnowledgeSource = {
      id: randomUUID(),
      path,
      kind: v.kind,
      label: shortLabel(path),
      addedAt: new Date().toISOString()
    }
    current.push(entry)
    added.push(entry)
    existing.add(path)
  }

  store.byTabId[tid] = current
  saveStore(store)
  if (cwd) syncSourcesRules(cwd, current)
  return { sources: current, added, rejected }
}

export function removeSource(tabId: string, cwd: string, id: string): KnowledgeSource[] {
  const tid = String(tabId ?? '').trim()
  if (!tid) return []
  const store = loadStore()
  const current = ensureTabSources(store, tid, cwd)
  const next = current.filter((s) => s.id !== id)
  store.byTabId[tid] = next
  saveStore(store)
  if (cwd) syncSourcesRules(cwd, next)
  return next
}

export function clearSources(tabId: string, cwd?: string): KnowledgeSource[] {
  const tid = String(tabId ?? '').trim()
  if (!tid) return []
  const store = loadStore()
  ensureTabSources(store, tid, cwd)
  store.byTabId[tid] = []
  saveStore(store)
  if (cwd) syncSourcesRules(cwd, [])
  return []
}

/** Drop per-tab sources when the tab is closed. */
export function deleteTabSources(tabId: string): void {
  const tid = String(tabId ?? '').trim()
  if (!tid) return
  const store = loadStore()
  if (!store.byTabId || !Object.prototype.hasOwnProperty.call(store.byTabId, tid)) return
  delete store.byTabId[tid]
  saveStore(store)
}
