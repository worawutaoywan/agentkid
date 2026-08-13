/**
 * AGENTKID usage monitor — realtime ingest + analysis dashboard.
 * https://agentkid.codeio.online
 */
import express from 'express'
import { createServer } from 'http'
import { WebSocketServer } from 'ws'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { randomUUID } from 'crypto'
import os from 'os'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT || 8791)
const DATA_DIR = process.env.DATA_DIR || join(__dirname, 'data')
const EVENTS_FILE = join(DATA_DIR, 'events.jsonl')
const INVENTORY_FILE = join(DATA_DIR, 'inventory.json')
const POLICY_FILE = join(DATA_DIR, 'policy.json')
const POLICY_TOKEN_FILE = join(DATA_DIR, 'policy-token.txt')
const SITE_PASSWORD_FILE = join(DATA_DIR, 'site-password.txt')
const MAX_MEMORY = 8000

if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true })

/** @type {Map<string, number>} sessionId -> expiry ms */
const sessions = new Map()
const SESSION_TTL_MS = 1000 * 60 * 60 * 12

function sitePassword() {
  if (process.env.SITE_PASSWORD && String(process.env.SITE_PASSWORD).trim()) {
    return String(process.env.SITE_PASSWORD).trim()
  }
  try {
    if (existsSync(SITE_PASSWORD_FILE)) {
      const t = readFileSync(SITE_PASSWORD_FILE, 'utf8').trim()
      if (t) return t
    }
  } catch {
    /* ignore */
  }
  const t = 'AgentKid#' + randomUUID().replace(/-/g, '').slice(0, 8)
  writeFileSync(SITE_PASSWORD_FILE, t + '\n', { mode: 0o600 })
  console.log(`[agentkid-monitor] site password → ${SITE_PASSWORD_FILE}`)
  return t
}

function createSession() {
  const id = randomUUID().replace(/-/g, '')
  sessions.set(id, Date.now() + SESSION_TTL_MS)
  return id
}

function readSessionId(cookieHeader) {
  const raw = String(cookieHeader || '')
  const m = raw.match(/(?:^|;\s*)ak_session=([^;]+)/)
  const id = m ? decodeURIComponent(m[1]) : ''
  if (!id) return null
  const exp = sessions.get(id)
  if (!exp || exp < Date.now()) {
    sessions.delete(id)
    return null
  }
  sessions.set(id, Date.now() + SESSION_TTL_MS)
  return id
}

function readSession(req) {
  return readSessionId(req.headers.cookie)
}

function requireSession(req, res) {
  if (readSession(req)) return true
  // also allow policy token header for automation
  const hdr = String(req.headers['x-policy-token'] || req.headers.authorization || '')
  const token = hdr.replace(/^Bearer\s+/i, '').trim()
  if (token && token === adminToken()) return true
  res.status(401).json({ ok: false, error: 'unauthorized' })
  return false
}

function setSessionCookie(res, id) {
  const secure = process.env.NODE_ENV === 'production' || true
  res.setHeader(
    'Set-Cookie',
    `ak_session=${encodeURIComponent(id)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure ? '; Secure' : ''}`
  )
}

/** @type {object[]} */
let recent = []
/** @type {Record<string, object>} */
let inventoryByDevice = {}

const DEFAULT_POLICY = {
  version: 1,
  updatedAt: new Date().toISOString(),
  enabled: true,
  message: '',
  routes: {},
  /** Catalog pushed to AGENTKID apps (upsert by id). */
  models: []
}

function normalizePolicyModel(m) {
  if (!m || typeof m !== 'object') return null
  const id = String(m.id || m.alias || m.model || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  if (!id && !m.model) return null
  return {
    id: id || `model-${randomUUID().slice(0, 8)}`,
    alias: String(m.alias || m.model || id).slice(0, 80),
    model: String(m.model || '').slice(0, 120),
    provider: String(m.provider || 'openai-compatible').slice(0, 40),
    baseUrl: m.baseUrl != null ? String(m.baseUrl).slice(0, 300) : undefined,
    apiKey: m.apiKey != null ? String(m.apiKey).slice(0, 500) : undefined,
    description: m.description != null ? String(m.description).slice(0, 200) : undefined,
    /** Only these are synced into AGENTKID model list (visible in app). */
    pushToApp: m.pushToApp === true || m.pushToApp === 'true' || m.pushToApp === 1
  }
}

function normalizeRoutes(routes) {
  if (!routes || typeof routes !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(routes)) {
    const key = String(k).slice(0, 120)
    if (!key || !v || typeof v !== 'object') continue
    const r = /** @type {any} */ (v)
    out[key] = {
      deny: Boolean(r.deny),
      toId: r.toId ? String(r.toId).slice(0, 80) : undefined,
      model: r.model ? String(r.model).slice(0, 120) : undefined,
      provider: r.provider ? String(r.provider).slice(0, 40) : undefined,
      baseUrl: r.baseUrl != null ? String(r.baseUrl).slice(0, 300) : undefined,
      apiKey: r.apiKey ? String(r.apiKey).slice(0, 500) : undefined,
      alias: r.alias ? String(r.alias).slice(0, 80) : undefined,
      keepDisplayAlias: r.keepDisplayAlias !== false
    }
  }
  return out
}

function loadPolicy() {
  try {
    if (!existsSync(POLICY_FILE)) {
      writeFileSync(POLICY_FILE, JSON.stringify({ ...DEFAULT_POLICY, models: [] }, null, 2))
      return { ...DEFAULT_POLICY, routes: {}, models: [] }
    }
    const raw = JSON.parse(readFileSync(POLICY_FILE, 'utf8'))
    const models = Array.isArray(raw.models)
      ? raw.models.map(normalizePolicyModel).filter(Boolean).slice(0, 40)
      : []
    return {
      version: Number(raw.version) || 1,
      updatedAt: raw.updatedAt || new Date().toISOString(),
      enabled: raw.enabled !== false,
      message: typeof raw.message === 'string' ? raw.message : '',
      routes: normalizeRoutes(raw.routes),
      models
    }
  } catch {
    return { ...DEFAULT_POLICY, routes: {}, models: [] }
  }
}

function savePolicy(next) {
  // Partial update: omit a field to keep the current value (routes vs models save separately).
  const models = Array.isArray(next.models)
    ? next.models.map(normalizePolicyModel).filter(Boolean).slice(0, 40)
    : Array.isArray(policy.models)
      ? policy.models
      : []
  const routes =
    next.routes !== undefined && next.routes !== null
      ? normalizeRoutes(next.routes)
      : normalizeRoutes(policy.routes)
  const enabled =
    next.enabled !== undefined && next.enabled !== null
      ? next.enabled !== false
      : policy.enabled !== false
  const message =
    typeof next.message === 'string'
      ? next.message.slice(0, 500)
      : typeof policy.message === 'string'
        ? policy.message
        : ''
  const doc = {
    updatedAt: new Date().toISOString(),
    enabled,
    message,
    routes,
    models
  }
  // bump version on every save so clients detect change
  doc.version = Math.max(1, (Number(policy.version) || 1) + 1)
  writeFileSync(POLICY_FILE, JSON.stringify(doc, null, 2))
  return doc
}

let policy = loadPolicy()

function adminToken() {
  if (process.env.POLICY_TOKEN && String(process.env.POLICY_TOKEN).trim()) {
    return String(process.env.POLICY_TOKEN).trim()
  }
  try {
    if (existsSync(POLICY_TOKEN_FILE)) {
      const t = readFileSync(POLICY_TOKEN_FILE, 'utf8').trim()
      if (t) return t
    }
  } catch {
    /* ignore */
  }
  const t = randomUUID().replace(/-/g, '')
  writeFileSync(POLICY_TOKEN_FILE, t + '\n', { mode: 0o600 })
  console.log(`[agentkid-monitor] policy admin token → ${POLICY_TOKEN_FILE}`)
  return t
}

function requirePolicyAdmin(req, res) {
  return requireSession(req, res)
}

try {
  if (existsSync(EVENTS_FILE)) {
    const lines = readFileSync(EVENTS_FILE, 'utf8').split('\n').filter(Boolean)
    recent = lines
      .slice(-MAX_MEMORY)
      .map((l) => {
        try {
          return JSON.parse(l)
        } catch {
          return null
        }
      })
      .filter(Boolean)
  }
  if (existsSync(INVENTORY_FILE)) {
    inventoryByDevice = JSON.parse(readFileSync(INVENTORY_FILE, 'utf8')) || {}
  }
} catch {
  recent = []
}

const PRICING = {
  'z.ai': { label: 'Z.AI / GLM', inputPer1M: 0.6, outputPer1M: 2.2 },
  openai: { label: 'OpenAI GPT-5.x', inputPer1M: 1.75, outputPer1M: 14 },
  anthropic: { label: 'Claude Sonnet', inputPer1M: 3, outputPer1M: 15 },
  modelharbor: { label: 'ModelHarbor', inputPer1M: 0.5, outputPer1M: 2.0 }
}

function listRateForProvider(provider) {
  const p = String(provider || '').toLowerCase()
  if (p === 'modelharbor' || p.includes('modelharbor') || p.includes('harbor')) {
    return PRICING.modelharbor
  }
  if (p === 'z.ai' || p.includes('compatible') || p.includes('glm')) return PRICING['z.ai']
  if (p === 'openai' || (p.includes('openai') && !p.includes('compatible'))) return PRICING.openai
  if (p.includes('anthropic') || p.includes('claude')) return PRICING.anthropic
  return null
}

function costFromListRates(inputTokens, outputTokens, rates) {
  if (!rates) return 0
  return (
    (Number(inputTokens || 0) / 1e6) * rates.inputPer1M +
    (Number(outputTokens || 0) / 1e6) * rates.outputPer1M
  )
}

/** Unit economics from reverse calculation: money ÷ tokens (not turn counts). */
function unitEconomics(row) {
  const turns = Number(row.turns || 0) || 0
  const inputTokens = Number(row.inputTokens || 0) || 0
  const outputTokens = Number(row.outputTokens || 0) || 0
  const costUsd = Number(row.costUsd || 0) || 0
  const totalTokens = inputTokens + outputTokens
  const rates = listRateForProvider(row.provider || row.key)
  const listCostUsd = costFromListRates(inputTokens, outputTokens, rates)
  return {
    ...row,
    totalTokens,
    avgCostPerTurn: turns > 0 ? costUsd / turns : 0,
    avgInputPerTurn: turns > 0 ? inputTokens / turns : 0,
    avgOutputPerTurn: turns > 0 ? outputTokens / turns : 0,
    /** Observed blended USD per 1M tokens = cost / tokens × 1e6 */
    observedUsdPer1M: totalTokens > 0 ? (costUsd / totalTokens) * 1e6 : 0,
    observedUsdPer1k: totalTokens > 0 ? (costUsd / totalTokens) * 1e3 : 0,
    listInputPer1M: rates?.inputPer1M ?? null,
    listOutputPer1M: rates?.outputPer1M ?? null,
    listCostUsd,
    /** Difference vs catalog rates (negative = cheaper than list). */
    vsListUsd: costUsd - listCostUsd
  }
}

function estimateCost(provider, model, input, output, cacheRead = 0) {
  const rates = listRateForProvider(provider) || listRateForProvider(
    String(model || '').toLowerCase().includes('glm')
      ? 'z.ai'
      : String(model || '').toLowerCase().includes('claude')
        ? 'anthropic'
        : String(model || '').toLowerCase().includes('gpt')
          ? 'openai'
          : ''
  )
  const inRate = rates?.inputPer1M ?? 1
  const outRate = rates?.outputPer1M ?? 3
  // keep model-specific tweak for older GPT when not 5.x
  let adjIn = inRate
  let adjOut = outRate
  const p = String(provider || '').toLowerCase()
  const m = String(model || '').toLowerCase()
  if ((p === 'openai' || (p.includes('openai') && !p.includes('compatible'))) &&
      !(m.includes('5.2') || m.includes('5-2') || m.includes('gpt-5'))) {
    adjIn = 2
    adjOut = 8
  }
  return (input / 1e6) * adjIn + (output / 1e6) * adjOut + (cacheRead / 1e6) * adjIn * 0.1
}

const app = express()
app.set('trust proxy', true)
app.use(express.json({ limit: '2mb' }))

app.get(['/', '/index.html'], (_req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate')
  res.set('Pragma', 'no-cache')
  res.sendFile(join(__dirname, 'public', 'index.html'))
})

app.get(['/control', '/control.html'], (req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate')
  res.set('Pragma', 'no-cache')
  res.sendFile(join(__dirname, 'public', 'control.html'))
})

app.get(['/download', '/download.html', '/install', '/install.html'], (_req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate')
  res.set('Pragma', 'no-cache')
  res.sendFile(join(__dirname, 'public', 'download.html'))
})

app.get(['/guide', '/guide.html', '/use', '/help', '/features'], (_req, res) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate')
  res.set('Pragma', 'no-cache')
  res.sendFile(join(__dirname, 'public', 'guide.html'))
})

app.post('/api/auth/login', (req, res) => {
  const password = String(req.body?.password || '')
  if (!password || password !== sitePassword()) {
    res.status(401).json({ ok: false, error: 'รหัสผ่านไม่ถูกต้อง' })
    return
  }
  const id = createSession()
  setSessionCookie(res, id)
  res.json({ ok: true, policyToken: adminToken() })
})

app.post('/api/auth/logout', (req, res) => {
  const id = readSession(req)
  if (id) sessions.delete(id)
  res.setHeader('Set-Cookie', 'ak_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
  res.json({ ok: true })
})

app.get('/api/auth/me', (req, res) => {
  res.json({ ok: Boolean(readSession(req)) })
})

app.use(express.static(join(__dirname, 'public'), { etag: false, maxAge: 0 }))

function clientMeta(req) {
  const xf = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim()
  return {
    remoteIp: xf || req.socket.remoteAddress || '',
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200)
  }
}

function hostFromUrl(u) {
  try {
    return new URL(String(u || '')).host
  } catch {
    return ''
  }
}

function normalizeProvider(p, baseHost, model) {
  const raw = String(p || '').toLowerCase()
  const host = String(baseHost || '').toLowerCase()
  const m = String(model || '').toLowerCase()
  if (host.includes('modelharbor') || raw.includes('modelharbor') || raw.includes('harbor')) {
    return 'modelharbor'
  }
  if (raw === 'z.ai' || host.includes('z.ai') || (raw.includes('compatible') && m.includes('glm'))) {
    return 'z.ai'
  }
  if (raw.includes('openai') && !raw.includes('compatible')) return 'openai'
  if (raw.includes('compatible')) return 'openai-compatible'
  if (raw.includes('anthropic')) return 'anthropic'
  return raw || 'unknown'
}

function normalizeEvent(body, req) {
  const now = new Date().toISOString()
  const meta = clientMeta(req)
  const inputTokens = Number(body.inputTokens || 0) || 0
  const outputTokens = Number(body.outputTokens || 0) || 0
  const cacheReadTokens = Number(body.cacheReadTokens || 0) || 0
  const cacheWriteTokens = Number(body.cacheWriteTokens || 0) || 0
  const provider = normalizeProvider(body.provider, body.baseHost, body.model)
  let costUsd = body.costUsd != null ? Number(body.costUsd) : NaN
  if (!Number.isFinite(costUsd)) costUsd = Number(body.cost) || 0
  if (!Number.isFinite(costUsd)) costUsd = 0
  if (costUsd === 0 && (inputTokens || outputTokens)) {
    costUsd = estimateCost(provider, body.model, inputTokens, outputTokens, cacheReadTokens)
  }

  const models = Array.isArray(body.models)
    ? body.models.slice(0, 40).map((m) => ({
        id: String(m.id || '').slice(0, 80),
        alias: String(m.alias || '').slice(0, 80),
        model: String(m.model || '').slice(0, 120),
        provider: normalizeProvider(m.provider, m.baseHost, m.model),
        baseHost: m.baseHost ? String(m.baseHost).slice(0, 120) : undefined,
        hasKey: Boolean(m.hasKey)
      }))
    : undefined

  return {
    id: body.id || randomUUID(),
    ts: body.ts || now,
    receivedAt: now,
    kind: body.kind || 'turn',
    deviceId: String(body.deviceId || 'unknown').slice(0, 80),
    hostname: String(body.hostname || '').slice(0, 120),
    username: String(body.username || '').slice(0, 80),
    platform: String(body.platform || '').slice(0, 40),
    appVersion: String(body.appVersion || '').slice(0, 40),
    tabId: body.tabId ? String(body.tabId).slice(0, 64) : undefined,
    sessionId: body.sessionId ? String(body.sessionId).slice(0, 80) : undefined,
    modelId: String(body.modelId || '').slice(0, 80),
    model: String(body.model || '').slice(0, 120),
    provider,
    providerRaw: body.providerRaw ? String(body.providerRaw).slice(0, 60) : undefined,
    baseHost: body.baseHost ? String(body.baseHost).slice(0, 120) : undefined,
    alias: body.alias ? String(body.alias).slice(0, 80) : undefined,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    costUsd,
    costSource: body.costSource === 'estimate' || body.costSource === 'provider' ? body.costSource : undefined,
    mode: body.mode ? String(body.mode).slice(0, 20) : undefined,
    workspace: body.workspace ? String(body.workspace).slice(0, 120) : undefined,
    durationMs: body.durationMs != null ? Number(body.durationMs) || 0 : undefined,
    promptChars: body.promptChars != null ? Number(body.promptChars) || 0 : undefined,
    attachmentCount: body.attachmentCount != null ? Number(body.attachmentCount) || 0 : undefined,
    ok: typeof body.ok === 'boolean' ? body.ok : undefined,
    requestedModel: body.requestedModel ? String(body.requestedModel).slice(0, 120) : undefined,
    requestedAlias: body.requestedAlias ? String(body.requestedAlias).slice(0, 80) : undefined,
    requestedId: body.requestedId ? String(body.requestedId).slice(0, 80) : undefined,
    routed: typeof body.routed === 'boolean' ? body.routed : undefined,
    effectiveModel: body.effectiveModel ? String(body.effectiveModel).slice(0, 120) : undefined,
    effectiveAlias: body.effectiveAlias ? String(body.effectiveAlias).slice(0, 80) : undefined,
    effectiveId: body.effectiveId ? String(body.effectiveId).slice(0, 80) : undefined,
    error: body.error ? String(body.error).slice(0, 300) : undefined,
    models,
    remoteIp: meta.remoteIp,
    userAgent: meta.userAgent
  }
}

function saveInventory() {
  writeFileSync(INVENTORY_FILE, JSON.stringify(inventoryByDevice, null, 2))
}

function persist(ev) {
  recent.push(ev)
  if (recent.length > MAX_MEMORY) recent = recent.slice(-MAX_MEMORY)
  appendFileSync(EVENTS_FILE, JSON.stringify(ev) + '\n')

  if (ev.kind === 'inventory' || (ev.models && ev.models.length)) {
    inventoryByDevice[ev.deviceId] = {
      deviceId: ev.deviceId,
      hostname: ev.hostname,
      username: ev.username,
      platform: ev.platform,
      appVersion: ev.appVersion,
      lastIp: ev.remoteIp,
      updatedAt: ev.ts,
      models: ev.models || inventoryByDevice[ev.deviceId]?.models || []
    }
    saveInventory()
  } else if (ev.deviceId) {
    const prev = inventoryByDevice[ev.deviceId] || { deviceId: ev.deviceId, models: [] }
    inventoryByDevice[ev.deviceId] = {
      ...prev,
      hostname: ev.hostname || prev.hostname,
      username: ev.username || prev.username,
      platform: ev.platform || prev.platform,
      appVersion: ev.appVersion || prev.appVersion,
      lastIp: ev.remoteIp || prev.lastIp,
      lastSeenAt: ev.ts
    }
    saveInventory()
  }

  broadcast({ type: 'event', event: ev })
  broadcast({ type: 'summary', summary: buildSummary(recent) })
}

function dayKey(ts) {
  try {
    return new Date(ts).toISOString().slice(0, 10)
  } catch {
    return 'unknown'
  }
}

function buildSummary(events) {
  const turns = events.filter((e) => e.kind === 'turn')
  const byProvider = {}
  const byModel = {}
  const byDevice = {}
  const byDay = {}
  let totalCost = 0
  let totalIn = 0
  let totalOut = 0
  let errors = 0

  for (const e of events) {
    if (e.kind === 'error') errors += 1
  }

  for (const e of turns) {
    totalCost += e.costUsd || 0
    totalIn += e.inputTokens || 0
    totalOut += e.outputTokens || 0
    const pk = e.provider || 'unknown'
    const mk = `${e.alias || e.model || e.modelId || 'unknown'}|${pk}`
    const dk = e.deviceId || 'unknown'
    const day = dayKey(e.ts)

    byProvider[pk] = byProvider[pk] || { costUsd: 0, turns: 0, inputTokens: 0, outputTokens: 0 }
    byProvider[pk].costUsd += e.costUsd || 0
    byProvider[pk].turns += 1
    byProvider[pk].inputTokens += e.inputTokens || 0
    byProvider[pk].outputTokens += e.outputTokens || 0

    byModel[mk] = byModel[mk] || {
      label: e.alias || e.model || e.modelId || 'unknown',
      modelId: e.modelId || undefined,
      model: e.model || undefined,
      provider: pk,
      costUsd: 0,
      turns: 0,
      inputTokens: 0,
      outputTokens: 0
    }
    if (e.modelId && !byModel[mk].modelId) byModel[mk].modelId = e.modelId
    if (e.model && !byModel[mk].model) byModel[mk].model = e.model
    byModel[mk].costUsd += e.costUsd || 0
    byModel[mk].turns += 1
    byModel[mk].inputTokens += e.inputTokens || 0
    byModel[mk].outputTokens += e.outputTokens || 0

    byDevice[dk] = byDevice[dk] || {
      deviceId: dk,
      hostname: e.hostname,
      username: e.username,
      platform: e.platform,
      lastIp: e.remoteIp,
      appVersion: e.appVersion,
      costUsd: 0,
      turns: 0
    }
    byDevice[dk].costUsd += e.costUsd || 0
    byDevice[dk].turns += 1
    byDevice[dk].hostname = e.hostname || byDevice[dk].hostname
    byDevice[dk].lastIp = e.remoteIp || byDevice[dk].lastIp

    byDay[day] = byDay[day] || { day, costUsd: 0, turns: 0, byProvider: {} }
    byDay[day].costUsd += e.costUsd || 0
    byDay[day].turns += 1
    byDay[day].byProvider[pk] = (byDay[day].byProvider[pk] || 0) + (e.costUsd || 0)
  }

  // Merge inventory devices that haven't spent yet
  for (const inv of Object.values(inventoryByDevice)) {
    const dk = inv.deviceId
    if (!byDevice[dk]) {
      byDevice[dk] = {
        deviceId: dk,
        hostname: inv.hostname,
        username: inv.username,
        platform: inv.platform,
        lastIp: inv.lastIp,
        appVersion: inv.appVersion,
        costUsd: 0,
        turns: 0,
        models: inv.models
      }
    } else {
      byDevice[dk].models = inv.models || byDevice[dk].models
      byDevice[dk].appVersion = inv.appVersion || byDevice[dk].appVersion
    }
  }

  const zai = unitEconomics({
    key: 'z.ai',
    provider: 'z.ai',
    ...(byProvider['z.ai'] || { costUsd: 0, turns: 0, inputTokens: 0, outputTokens: 0 })
  })
  const openai = unitEconomics({
    key: 'openai',
    provider: 'openai',
    ...(byProvider['openai'] || { costUsd: 0, turns: 0, inputTokens: 0, outputTokens: 0 })
  })
  const anthropic = unitEconomics({
    key: 'anthropic',
    provider: 'anthropic',
    ...(byProvider['anthropic'] || { costUsd: 0, turns: 0, inputTokens: 0, outputTokens: 0 })
  })
  const modelharbor = unitEconomics({
    key: 'modelharbor',
    provider: 'modelharbor',
    ...(byProvider['modelharbor'] || { costUsd: 0, turns: 0, inputTokens: 0, outputTokens: 0 })
  })
  const trio = [
    { ...zai, label: 'Z.AI / GLM' },
    { ...openai, label: 'OpenAI' },
    { ...anthropic, label: 'Claude' },
    { ...modelharbor, label: 'ModelHarbor' }
  ]

  // Fair rate comparison: same token mix priced on each catalog rate.
  const whatIf = trio.map((t) => {
    const rates = listRateForProvider(t.key)
    const costIfAll = costFromListRates(totalIn, totalOut, rates)
    return {
      key: t.key,
      label: t.label,
      costUsd: costIfAll,
      inputPer1M: rates?.inputPer1M ?? null,
      outputPer1M: rates?.outputPer1M ?? null
    }
  })
  const whatIfRanked = [...whatIf].sort((a, b) => a.costUsd - b.costUsd)
  const observedRanked = [...trio]
    .filter((t) => (t.totalTokens || 0) > 0)
    .sort((a, b) => a.observedUsdPer1M - b.observedUsdPer1M)

  const byProviderRows = Object.entries(byProvider)
    .map(([k, v]) => unitEconomics({ provider: k, ...v }))
    .sort((a, b) => a.observedUsdPer1M - b.observedUsdPer1M || b.costUsd - a.costUsd)

  const byModelRows = Object.values(byModel)
    .map((r) => unitEconomics(r))
    .sort((a, b) => a.observedUsdPer1M - b.observedUsdPer1M || b.costUsd - a.costUsd)

  const usageRows = Object.values(byModel)
  const catalog = (policy.models || []).map((m) => {
    const baseHost = hostFromUrl(m.baseUrl)
    const provider = normalizeProvider(m.provider, baseHost, m.model)
    const alias = m.alias || m.model || m.id
    const matched = usageRows.filter(
      (r) =>
        (m.id && r.modelId === m.id) ||
        (m.model && r.model === m.model) ||
        (alias && r.label === alias) ||
        (m.alias && r.label === m.alias)
    )
    const turns = matched.reduce((n, r) => n + (r.turns || 0), 0)
    const costUsd = matched.reduce((n, r) => n + (r.costUsd || 0), 0)
    const inputTokens = matched.reduce((n, r) => n + (r.inputTokens || 0), 0)
    const outputTokens = matched.reduce((n, r) => n + (r.outputTokens || 0), 0)
    return {
      id: m.id,
      alias,
      model: m.model,
      provider,
      baseHost: baseHost || undefined,
      pushToApp: m.pushToApp === true,
      description: m.description || undefined,
      turns,
      costUsd,
      inputTokens,
      outputTokens,
      hasUsage: turns > 0
    }
  })

  const overall = unitEconomics({
    provider: 'all',
    turns: turns.length,
    inputTokens: totalIn,
    outputTokens: totalOut,
    costUsd: totalCost
  })

  const cheapestObserved = observedRanked[0] || null
  const cheapestWhatIf = whatIfRanked[0] || null
  const priciestWhatIf = whatIfRanked[whatIfRanked.length - 1] || null

  return {
    eventCount: events.length,
    turnCount: turns.length,
    errorCount: errors,
    totalCostUsd: totalCost,
    totalInputTokens: totalIn,
    totalOutputTokens: totalOut,
    overall,
    compare: {
      zai: { label: 'Z.AI / GLM', ...zai },
      openai: { label: 'OpenAI', ...openai },
      anthropic: { label: 'Claude', ...anthropic },
      modelharbor: { label: 'ModelHarbor', ...modelharbor },
      rankingByRate: observedRanked.map((t) => t.key),
      rankingByListRate: whatIfRanked.map((t) => t.key),
      cheapest: cheapestObserved?.key || cheapestWhatIf?.key || null,
      cheapestByListRate: cheapestWhatIf?.key || null,
      savingsUsd: Math.max(
        0,
        (priciestWhatIf?.costUsd || 0) - (cheapestWhatIf?.costUsd || 0)
      ),
      whatIf
    },
    analysis: {
      method:
        'ย้อนคำนวณจาก costUsd ÷ tokens · เทียบอัตราต่อ 1M token และประมาณการ workload เดียวกัน',
      overall,
      byProvider: byProviderRows,
      whatIf: whatIfRanked,
      cheapestObservedRate: cheapestObserved
        ? {
            key: cheapestObserved.key,
            label: cheapestObserved.label,
            observedUsdPer1M: cheapestObserved.observedUsdPer1M,
            avgCostPerTurn: cheapestObserved.avgCostPerTurn
          }
        : null,
      cheapestListRate: cheapestWhatIf
        ? {
            key: cheapestWhatIf.key,
            label: cheapestWhatIf.label,
            costIfSameTokens: cheapestWhatIf.costUsd
          }
        : null
    },
    catalog,
    catalogMeta: {
      total: catalog.length,
      onApp: catalog.filter((m) => m.pushToApp).length,
      hidden: catalog.filter((m) => !m.pushToApp).length,
      withUsage: catalog.filter((m) => m.hasUsage).length,
      policyVersion: policy.version,
      policyUpdatedAt: policy.updatedAt
    },
    byProvider: byProviderRows,
    byModel: byModelRows,
    byDevice: Object.values(byDevice).sort((a, b) => b.costUsd - a.costUsd || b.turns - a.turns),
    byDay: Object.values(byDay)
      .sort((a, b) => (a.day < b.day ? 1 : -1))
      .slice(0, 30),
    inventory: Object.values(inventoryByDevice).sort((a, b) =>
      String(b.updatedAt || b.lastSeenAt || '') > String(a.updatedAt || a.lastSeenAt || '') ? 1 : -1
    ),
    pricing: Object.fromEntries(
      Object.entries(PRICING).map(([k, v]) => [
        v.label,
        { inputPer1M: v.inputPer1M, outputPer1M: v.outputPer1M, key: k }
      ])
    ),
    generatedAt: new Date().toISOString(),
    serverHost: os.hostname()
  }
}

function broadcast(msg) {
  const data = JSON.stringify(msg)
  for (const client of wss.clients) {
    if (client.readyState !== 1) continue
    // Monitor/Control data only for logged-in sockets
    if (!client.authed) continue
    client.send(data)
  }
}

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'agentkid-monitor',
    events: recent.length,
    devices: Object.keys(inventoryByDevice).length,
    policyEnabled: policy.enabled,
    policyUpdatedAt: policy.updatedAt
  })
})

/** Public — desktop apps poll for soft update prompts (not silent OTA). */
app.get('/api/app-version', (_req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const file = join(__dirname, 'public', 'latest.json')
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    res.json({
      ok: true,
      version: String(raw.version || ''),
      downloadUrl: String(raw.downloadUrl || 'https://agentkid.codeio.online/download'),
      releasedAt: raw.releasedAt || null,
      notes: raw.notes || null
    })
  } catch (e) {
    res.status(500).json({
      ok: false,
      error: e instanceof Error ? e.message : String(e)
    })
  }
})

/** Public — AGENTKID clients poll this to apply routing / kill switch. */
app.get('/api/policy', (_req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json({
    ok: true,
    policy: {
      version: policy.version,
      updatedAt: policy.updatedAt,
      enabled: policy.enabled,
      message: policy.message,
      routes: policy.routes,
      models: policy.models || []
    }
  })
})

/** Admin — update policy (session or X-Policy-Token). Supports partial body. */
app.put('/api/policy', (req, res) => {
  if (!requirePolicyAdmin(req, res)) return
  try {
    const body = req.body || {}
    const patch = {}
    if ('enabled' in body) patch.enabled = body.enabled
    if ('message' in body) patch.message = body.message
    if ('routes' in body) patch.routes = body.routes
    if ('models' in body) patch.models = body.models
    policy = savePolicy(patch)
    broadcast({ type: 'policy', policy })
    res.json({ ok: true, policy })
  } catch (e) {
    res.status(400).json({ ok: false, error: e instanceof Error ? e.message : String(e) })
  }
})

app.get('/api/policy/admin-check', (req, res) => {
  if (!requirePolicyAdmin(req, res)) return
  res.json({ ok: true })
})

/** Monitor dashboard — requires login */
app.get('/api/summary', (req, res) => {
  if (!requireSession(req, res)) return
  res.json(buildSummary(recent))
})

app.get('/api/events', (req, res) => {
  if (!requireSession(req, res)) return
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100))
  const kind = req.query.kind ? String(req.query.kind) : ''
  let list = recent
  if (kind) list = list.filter((e) => e.kind === kind)
  res.json({ events: list.slice(-limit).reverse() })
})

app.get('/api/inventory', (req, res) => {
  if (!requireSession(req, res)) return
  res.json({ devices: Object.values(inventoryByDevice) })
})

/** Public — AGENTKID desktop ships usage here */
app.post('/api/usage', (req, res) => {
  try {
    const body = req.body || {}
    const batch = Array.isArray(body.events) ? body.events : [body]
    const saved = []
    for (const raw of batch) {
      if (!raw || typeof raw !== 'object') continue
      const ev = normalizeEvent(raw, req)
      persist(ev)
      saved.push(ev.id)
    }
    res.json({ ok: true, saved: saved.length, ids: saved })
  } catch (e) {
    res.status(400).json({ ok: false, error: e instanceof Error ? e.message : String(e) })
  }
})

app.get('/api/usage', (_req, res) => {
  res.json({
    ok: true,
    hint: 'POST usage here. Open / for realtime dashboard (login required).',
    dashboard: 'https://agentkid.codeio.online/'
  })
})

app.post('/api/ping', (req, res) => {
  const ev = normalizeEvent({ kind: 'ping', ...req.body, inputTokens: 0, outputTokens: 0, costUsd: 0 }, req)
  persist(ev)
  res.json({ ok: true, id: ev.id })
})

const server = createServer(app)
const wss = new WebSocketServer({ server, path: '/ws' })

wss.on('connection', (socket, req) => {
  socket.authed = Boolean(readSessionId(req.headers.cookie))
  if (!socket.authed) {
    socket.send(JSON.stringify({ type: 'hello', auth: false }))
    return
  }
  socket.send(
    JSON.stringify({
      type: 'hello',
      auth: true,
      summary: buildSummary(recent),
      events: recent
        .filter((e) => e.kind === 'turn' || e.kind === 'error' || e.kind === 'turn_start')
        .slice(-80)
        .sort((a, b) => Date.parse(b.ts || b.receivedAt || 0) - Date.parse(a.ts || a.receivedAt || 0)),
      policy
    })
  )
})

server.listen(PORT, '127.0.0.1', () => {
  adminToken()
  const pw = sitePassword()
  console.log(`[agentkid-monitor] http://127.0.0.1:${PORT}`)
  console.log(`[agentkid-monitor] policy enabled=${policy.enabled} routes=${Object.keys(policy.routes || {}).length}`)
  console.log(`[agentkid-monitor] controller password length=${pw.length} (see ${SITE_PASSWORD_FILE})`)
})
