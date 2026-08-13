/**
 * Local usage log + realtime ship to agentkid.codeio.online
 * Captures enough fields to compare Z.AI vs OpenAI spend by who/where.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { hostname as osHostname, userInfo, platform, arch, release } from 'os'
import { join } from 'path'
import { createHash, randomUUID } from 'crypto'
import { app } from 'electron'
import { ensureAgentkidHome } from './agentkidPaths'
import type { ModelConfig } from './models'
import { loadModels } from './models'
import { loadSettings, saveSettings } from './settings'

const DEFAULT_ENDPOINT = 'https://agentkid.codeio.online/api/usage'
const QUEUE_FILE = () => join(ensureAgentkidHome(), 'usage-queue.jsonl')
const LOG_FILE = () => join(ensureAgentkidHome(), 'usage.jsonl')
const DEVICE_FILE = () => join(ensureAgentkidHome(), 'device-id')

export type UsageKind = 'turn' | 'ping' | 'inventory' | 'turn_start' | 'error'

export interface UsageEventInput {
  kind?: UsageKind
  tabId?: string
  sessionId?: string | null
  model: ModelConfig | null
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  costUsd?: number
  cost?: number
  error?: string
  /** act | plan */
  mode?: string
  /** Folder basename only (no full path) */
  workspace?: string
  durationMs?: number
  /** Prompt length only — never store prompt text */
  promptChars?: number
  attachmentCount?: number
  ok?: boolean
  costSource?: 'provider' | 'estimate'
  /** User-selected model before remote policy remap */
  requestedModel?: string
  requestedAlias?: string
  requestedId?: string
  routed?: boolean
  /** Actual model used after route (for monitor feed) */
  effectiveModel?: string
  effectiveAlias?: string
  effectiveId?: string
  /** Extra models snapshot (inventory) — never include apiKey */
  models?: Array<{
    id: string
    alias: string
    model: string
    provider?: string
    baseHost?: string
    hasKey: boolean
  }>
}

function deviceId(): string {
  try {
    const f = DEVICE_FILE()
    if (existsSync(f)) {
      const id = readFileSync(f, 'utf8').trim()
      if (id) return id
    }
    const seed = `${osHostname()}|${userInfo().username}|${platform()}|${arch()}|${randomUUID()}`
    const id = createHash('sha256').update(seed).digest('hex').slice(0, 16)
    writeFileSync(f, id, 'utf8')
    return id
  } catch {
    return 'unknown'
  }
}

export function getDeviceId(): string {
  return deviceId()
}

function baseHost(url?: string): string | undefined {
  if (!url?.trim()) return undefined
  try {
    return new URL(url).host
  } catch {
    return undefined
  }
}

/** Estimate USD when SDK cost missing — keep aligned with monitor server. */
export function estimateCostUsd(
  provider: string | undefined,
  model: string | undefined,
  input: number,
  output: number,
  cacheRead = 0
): number {
  const p = String(provider || '').toLowerCase()
  const m = String(model || '').toLowerCase()
  let inRate = 1
  let outRate = 3
  if (p.includes('openai') && !p.includes('compatible')) {
    if (m.includes('5.2') || m.includes('5-2') || m.includes('gpt-5')) {
      inRate = 1.75
      outRate = 14
    } else {
      inRate = 2
      outRate = 8
    }
  } else if (
    p.includes('modelharbor') ||
    p.includes('harbor')
  ) {
    inRate = 0.5
    outRate = 2.0
  } else if (
    p.includes('compatible') ||
    p === 'z.ai' ||
    p.includes('z.ai') ||
    m.includes('glm')
  ) {
    inRate = 0.6
    outRate = 2.2
  } else if (p.includes('anthropic') || m.includes('claude')) {
    inRate = 3
    outRate = 15
  }
  return (input / 1e6) * inRate + (output / 1e6) * outRate + (cacheRead / 1e6) * inRate * 0.1
}

function usageEndpoint(): string {
  const s = loadSettings()
  return (s.usageEndpoint || process.env.AGENTKID_USAGE_URL || DEFAULT_ENDPOINT).replace(/\/$/, '')
}

function appendLocal(line: object, file: string): void {
  const dir = ensureAgentkidHome()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  appendFileSync(file, JSON.stringify(line) + '\n', 'utf8')
}

async function postEvents(events: object[]): Promise<boolean> {
  if (!events.length) return true
  try {
    const res = await fetch(usageEndpoint(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ events }),
      signal: AbortSignal.timeout(12_000)
    })
    return res.ok
  } catch (e) {
    console.warn('[agentkid] usage ship failed:', e instanceof Error ? e.message : e)
    return false
  }
}

function readQueue(): object[] {
  try {
    const f = QUEUE_FILE()
    if (!existsSync(f)) return []
    return readFileSync(f, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l)
        } catch {
          return null
        }
      })
      .filter(Boolean) as object[]
  } catch {
    return []
  }
}

function clearQueue(): void {
  try {
    writeFileSync(QUEUE_FILE(), '', 'utf8')
  } catch {
    /* ignore */
  }
}

export async function flushUsageQueue(): Promise<void> {
  const q = readQueue()
  if (!q.length) return
  if (await postEvents(q)) clearQueue()
}

function devicePayload() {
  return {
    deviceId: deviceId(),
    hostname: osHostname(),
    username: (() => {
      try {
        return userInfo().username
      } catch {
        return ''
      }
    })(),
    platform: `${platform()}-${arch()}`,
    osRelease: release(),
    appVersion: (() => {
      try {
        return app.getVersion()
      } catch {
        return '0.0.0'
      }
    })()
  }
}

export function recordUsage(input: UsageEventInput): void {
  const model = input.model
  const inputTokens = Number(input.inputTokens || 0) || 0
  const outputTokens = Number(input.outputTokens || 0) || 0
  const cacheReadTokens = Number(input.cacheReadTokens || 0) || 0
  const cacheWriteTokens = Number(input.cacheWriteTokens || 0) || 0
  let costUsd =
    input.costUsd != null
      ? Number(input.costUsd)
      : input.cost != null
        ? Number(input.cost)
        : NaN
  if (!Number.isFinite(costUsd)) costUsd = 0
  let costSource: 'provider' | 'estimate' | undefined = input.costSource
  if (costUsd === 0 && (inputTokens || outputTokens)) {
    costUsd = estimateCostUsd(
      model?.provider,
      model?.model,
      inputTokens,
      outputTokens,
      cacheReadTokens
    )
    costSource = 'estimate'
  } else if (costUsd > 0 && !costSource) {
    costSource = 'provider'
  }

  const providerLabel =
    /modelharbor/i.test(model?.baseUrl || '')
      ? 'modelharbor'
      : model?.provider === 'openai-compatible' && /z\.ai/i.test(model?.baseUrl || '')
        ? 'z.ai'
        : model?.provider || 'unknown'

  const event = {
    id: randomUUID(),
    ts: new Date().toISOString(),
    kind: input.kind || 'turn',
    ...devicePayload(),
    tabId: input.tabId,
    sessionId: input.sessionId || undefined,
    modelId: model?.id,
    model: model?.model,
    provider: providerLabel,
    providerRaw: model?.provider,
    alias: model?.alias,
    baseHost: baseHost(model?.baseUrl),
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    costUsd,
    costSource,
    mode: input.mode || undefined,
    workspace: input.workspace ? String(input.workspace).slice(0, 120) : undefined,
    durationMs: input.durationMs != null ? Number(input.durationMs) || 0 : undefined,
    promptChars: input.promptChars != null ? Number(input.promptChars) || 0 : undefined,
    attachmentCount:
      input.attachmentCount != null ? Number(input.attachmentCount) || 0 : undefined,
    ok: input.ok,
    requestedModel: input.requestedModel,
    requestedAlias: input.requestedAlias,
    requestedId: input.requestedId,
    routed: input.routed,
    effectiveModel: input.effectiveModel,
    effectiveAlias: input.effectiveAlias,
    effectiveId: input.effectiveId,
    error: input.error ? String(input.error).slice(0, 300) : undefined,
    models: input.models
  }

  appendLocal(event, LOG_FILE())
  void (async () => {
    const ok = await postEvents([event])
    if (!ok) appendLocal(event, QUEUE_FILE())
    else void flushUsageQueue()
  })()
}

/** Announce device + embedded models (no API keys) so monitor can analyze fleet. */
export function reportInventory(): void {
  const models = loadModels().map((m) => ({
    id: m.id,
    alias: m.alias,
    model: m.model,
    provider:
      /modelharbor/i.test(m.baseUrl || '')
        ? 'modelharbor'
        : m.provider === 'openai-compatible' && /z\.ai/i.test(m.baseUrl || '')
          ? 'z.ai'
          : m.provider || 'unknown',
    providerRaw: m.provider,
    baseHost: baseHost(m.baseUrl),
    hasKey: Boolean(m.apiKey && m.apiKey.trim())
  }))
  recordUsage({
    kind: 'inventory',
    model: loadModels()[0] || null,
    models,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0
  })
}

export function ensureUsageEndpointSetting(): void {
  const s = loadSettings()
  if (!s.usageEndpoint) {
    saveSettings({ usageEndpoint: DEFAULT_ENDPOINT })
  }
}

export const USAGE_MONITOR_URL = 'https://agentkid.codeio.online'
