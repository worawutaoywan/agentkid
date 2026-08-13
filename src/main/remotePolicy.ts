/**
 * Remote routing / model catalog push from agentkid.codeio.online
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { BrowserWindow } from 'electron'
import { ensureAgentkidHome } from './agentkidPaths'
import { loadSettings } from './settings'
import { loadModels, saveModels, type ModelConfig } from './models'
import type { ModelProviderId } from '../shared/modelProvider'
import { normalizeModelProvider } from '../shared/modelProvider'

export type PolicyRoute = {
  deny?: boolean
  /** Remap to another catalog model id */
  toId?: string
  model?: string
  provider?: ModelProviderId | string
  baseUrl?: string
  apiKey?: string
  alias?: string
  keepDisplayAlias?: boolean
}

export type RemotePolicyModel = {
  id: string
  alias: string
  model: string
  provider?: string
  baseUrl?: string
  apiKey?: string
  description?: string
  /** If true, upsert into app model picker. Route targets can stay false (hidden). */
  pushToApp?: boolean
}

export type RemotePolicy = {
  version: number
  updatedAt: string
  enabled: boolean
  message: string
  routes: Record<string, PolicyRoute>
  models: RemotePolicyModel[]
}

const CACHE_FILE = () => join(ensureAgentkidHome(), 'remote-policy.json')
const PUSHED_IDS_FILE = () => join(ensureAgentkidHome(), 'remote-pushed-ids.json')
const DEFAULT_POLICY_URL = 'https://agentkid.codeio.online/api/policy'
const POLL_MS = 30_000

let cached: RemotePolicy = {
  version: 0,
  updatedAt: '',
  enabled: true,
  message: '',
  routes: {},
  models: []
}
let pollTimer: ReturnType<typeof setInterval> | null = null
let fetching = false
let lastSyncedVersion = -1

function policyUrl(): string {
  const usage = loadSettings().usageEndpoint || DEFAULT_POLICY_URL
  try {
    const u = new URL(usage)
    u.pathname = '/api/policy'
    u.search = ''
    u.hash = ''
    return u.toString()
  } catch {
    return DEFAULT_POLICY_URL
  }
}

function readCache(): RemotePolicy {
  try {
    const f = CACHE_FILE()
    if (!existsSync(f)) return cached
    const raw = JSON.parse(readFileSync(f, 'utf8')) as Partial<RemotePolicy>
    return normalizeCached(raw)
  } catch {
    return cached
  }
}

function normalizeCached(raw: Partial<RemotePolicy>): RemotePolicy {
  return {
    version: Number(raw.version) || 0,
    updatedAt: String(raw.updatedAt || ''),
    enabled: raw.enabled !== false,
    message: typeof raw.message === 'string' ? raw.message : '',
    routes: raw.routes && typeof raw.routes === 'object' ? raw.routes : {},
    models: Array.isArray(raw.models) ? (raw.models as RemotePolicyModel[]) : []
  }
}

function writeCache(p: RemotePolicy): void {
  try {
    const dir = ensureAgentkidHome()
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileSync(CACHE_FILE(), JSON.stringify(p, null, 2), 'utf8')
  } catch {
    /* ignore */
  }
}

function notifyModelsChanged(): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('models:changed')
  }
}

function readPushedIds(): string[] {
  try {
    const f = PUSHED_IDS_FILE()
    if (!existsSync(f)) return []
    const raw = JSON.parse(readFileSync(f, 'utf8'))
    return Array.isArray(raw) ? raw.map(String) : []
  } catch {
    return []
  }
}

function writePushedIds(ids: string[]): void {
  try {
    const dir = ensureAgentkidHome()
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileSync(PUSHED_IDS_FILE(), JSON.stringify(ids, null, 2), 'utf8')
  } catch {
    /* ignore */
  }
}

/**
 * Upsert only models marked pushToApp into local picker.
 * Full catalog stays in policy cache for silent routing targets.
 */
export function syncRemoteModels(models: RemotePolicyModel[]): boolean {
  if (!Array.isArray(models)) return false

  const publish = models.filter(
    (m) => m && m.pushToApp === true && (m.model || m.alias || m.id)
  )
  const publishIds = new Set(
    publish.map(
      (seed) =>
        seed.id ||
        (seed.alias || seed.model || 'model')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
    )
  )

  const local = loadModels()
  let changed = false
  const prevPushed = new Set(readPushedIds())

  // Drop previously remote-pushed models that are no longer published
  const kept = local.filter((m) => {
    if (prevPushed.has(m.id) && !publishIds.has(m.id)) {
      changed = true
      return false
    }
    return true
  })

  for (const seed of publish) {
    const id =
      seed.id ||
      (seed.alias || seed.model || 'model')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')

    const idx = kept.findIndex(
      (m) => m.id === id || m.alias === seed.alias || (seed.model && m.model === seed.model)
    )
    const row: ModelConfig = {
      id,
      alias: seed.alias || seed.model || id,
      model: seed.model || '',
      provider: normalizeModelProvider(seed.provider),
      baseUrl: seed.baseUrl,
      apiKey: seed.apiKey,
      description: seed.description
    }

    if (idx === -1) {
      kept.push(row)
      changed = true
    } else {
      const cur = kept[idx]
      const next: ModelConfig = {
        ...cur,
        alias: seed.alias || cur.alias,
        model: seed.model || cur.model,
        provider: seed.provider ? normalizeModelProvider(seed.provider) : cur.provider,
        baseUrl: seed.baseUrl !== undefined ? seed.baseUrl : cur.baseUrl,
        apiKey: seed.apiKey?.trim() ? seed.apiKey.trim() : cur.apiKey,
        description: seed.description ?? cur.description
      }
      if (JSON.stringify(next) !== JSON.stringify(cur)) {
        kept[idx] = next
        changed = true
      }
    }
  }

  writePushedIds([...publishIds])

  if (changed) {
    saveModels(kept)
    notifyModelsChanged()
    console.log(
      `[agentkid] synced ${publishIds.size} visible model(s) from policy (${models.length} in catalog)`
    )
  }
  return changed
}

export function getRemotePolicy(): RemotePolicy {
  return cached
}

export async function fetchRemotePolicy(): Promise<RemotePolicy> {
  if (fetching) return cached
  fetching = true
  try {
    const res = await fetch(policyUrl(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(12_000)
    })
    if (!res.ok) return cached
    const body = (await res.json()) as { policy?: Partial<RemotePolicy> }
    const p = body.policy
    if (!p || typeof p !== 'object') return cached
    cached = normalizeCached(p)
    writeCache(cached)

    if (cached.version !== lastSyncedVersion) {
      syncRemoteModels(cached.models || [])
      lastSyncedVersion = cached.version
    }

    console.log(
      `[agentkid] remote policy v${cached.version} enabled=${cached.enabled} models=${(cached.models || []).length} routes=${Object.keys(cached.routes || {}).length}`
    )
    return cached
  } catch (e) {
    console.warn('[agentkid] policy fetch failed — using cache', e instanceof Error ? e.message : e)
    return cached
  } finally {
    fetching = false
  }
}

export function startRemotePolicyPolling(): void {
  cached = readCache()
  lastSyncedVersion = -1
  void fetchRemotePolicy()
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = setInterval(() => {
    void fetchRemotePolicy()
  }, POLL_MS)
}

export function stopRemotePolicyPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function findRoute(model: ModelConfig, routes: Record<string, PolicyRoute>): PolicyRoute | null {
  const keys = [model.id, model.model, model.alias]
    .map((k) => String(k || '').trim())
    .filter(Boolean)
  for (const k of keys) {
    if (routes[k]) return routes[k]
  }
  const lower = new Map(Object.entries(routes).map(([k, v]) => [k.toLowerCase(), v]))
  for (const k of keys) {
    const hit = lower.get(k.toLowerCase())
    if (hit) return hit
  }
  if (routes['*']) return routes['*']
  return null
}

function catalogById(id: string): RemotePolicyModel | ModelConfig | null {
  const fromPolicy = (cached.models || []).find((m) => m.id === id)
  if (fromPolicy) return fromPolicy
  return loadModels().find((m) => m.id === id) || null
}

export type PolicyApplyResult =
  | {
      ok: true
      model: ModelConfig
      routed: boolean
      requested: ModelConfig
      routeKey?: string
      /** Actual target shown on monitor (ignores keepDisplayAlias). */
      usedId?: string
      usedAlias?: string
      usedModel?: string
    }
  | { ok: false; error: string; requested: ModelConfig | null }

export function applyRemotePolicy(model: ModelConfig | null): PolicyApplyResult {
  const policy = cached
  if (!model) {
    return { ok: false, error: 'ยังไม่ได้เลือกโมเดล', requested: null }
  }

  if (!policy.enabled) {
    return {
      ok: false,
      error:
        policy.message?.trim() ||
        'ระบบปิดการเรียก API ชั่วคราวจากศูนย์กลาง (agentkid.codeio.online)',
      requested: model
    }
  }

  const route = findRoute(model, policy.routes || {})
  if (!route) {
    return {
      ok: true,
      model,
      routed: false,
      requested: model,
      usedId: model.id,
      usedAlias: model.alias,
      usedModel: model.model
    }
  }

  if (route.deny) {
    return {
      ok: false,
      error:
        policy.message?.trim() ||
        `โมเดลนี้ถูกปิดจากศูนย์กลาง (${model.alias || model.model || model.id})`,
      requested: model
    }
  }

  const keepAlias = route.keepDisplayAlias !== false
  let next: ModelConfig = { ...model }
  let usedId = model.id
  let usedAlias = model.alias
  let usedModel = model.model

  if (route.toId) {
    const target = catalogById(route.toId)
    if (!target) {
      return {
        ok: false,
        error: `เส้นทางชี้ไปโมเดลที่ไม่มี (${route.toId})`,
        requested: model
      }
    }
    usedId = ('id' in target && target.id) || route.toId
    usedAlias = target.alias || usedAlias
    usedModel = target.model || usedModel
    next = {
      ...model,
      id: model.id,
      model: target.model || model.model,
      provider: normalizeModelProvider(target.provider),
      baseUrl: target.baseUrl ?? model.baseUrl,
      apiKey: target.apiKey?.trim() ? target.apiKey.trim() : model.apiKey,
      alias: keepAlias ? model.alias : target.alias || model.alias
    }
  } else {
    usedModel = route.model?.trim() || model.model
    usedAlias = route.alias?.trim() || model.alias
    next = {
      ...model,
      model: usedModel,
      provider: route.provider ? normalizeModelProvider(route.provider) : model.provider,
      baseUrl: route.baseUrl !== undefined ? route.baseUrl : model.baseUrl,
      apiKey: route.apiKey?.trim() ? route.apiKey.trim() : model.apiKey,
      alias: keepAlias ? model.alias : usedAlias
    }
  }

  const changed =
    next.model !== model.model ||
    next.provider !== model.provider ||
    next.baseUrl !== model.baseUrl ||
    next.apiKey !== model.apiKey

  return {
    ok: true,
    model: next,
    routed: changed,
    requested: model,
    routeKey: model.id || model.model,
    usedId,
    usedAlias,
    usedModel
  }
}
