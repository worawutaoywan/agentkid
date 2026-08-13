/**
 * Cline SDK / ClineCore session host for AGENTKID (`cline-sdk` engine).
 * Isolated from Cline CLI data at ~/.agentkid/cline-data.
 */
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { BrowserWindow } from 'electron'
import { getCompanionWindow } from './companion'
import type { ModelConfig } from './models'
import { normalizeModelProvider, type ModelProviderId } from '../shared/modelProvider'
import { ensureClineSdkMcpSettings } from './mcpConfig'
import { recordUsage } from './usageLog'
import { applyRemotePolicy } from './remotePolicy'
import { formatSourcesPromptBlock, listSources, syncSourcesRules, isImageSourcePath } from './sources'
import { readImageAsBase64 } from './imageResolve'
import { scrubVendorNames, humanizeProviderError } from '../shared/scrubVendor'
import { installLlmFetch, LLM_REQUEST_TIMEOUT_MS } from './llmFetch'

/** Turn attachments as data-URLs for Cline SDK multimodal `userImages`. */
function attachmentImagesAsDataUrls(paths: string[]): string[] {
  const out: string[] = []
  for (const path of paths) {
    if (!isImageSourcePath(path)) continue
    const img = readImageAsBase64(path)
    if (!img?.base64Data) continue
    out.push(`data:${img.mimeType};base64,${img.base64Data}`)
  }
  return out
}

/** Z.AI text models (glm-5.2 etc.) reject image blocks; VLMs accept them. */
const ZAI_VISION_HANDOFF_MODEL = 'glm-5v-turbo'

/** OpenAI-compatible model ids that natively accept image_url content. */
function openAiCompatibleSupportsImages(modelId: string): boolean {
  const id = modelId.trim().toLowerCase()
  if (!id) return false
  // GLM vision family: glm-4.5v, glm-4.6v, glm-5v-turbo, …
  if (/^glm-[\w.-]*v([\w.-]*)?$/.test(id)) return true
  if (id.includes('vision') || id.includes('vlm')) return true
  return false
}

function isZaiCompatibleBase(baseUrl: string | undefined): boolean {
  return /z\.ai/i.test(baseUrl || '')
}

/**
 * When the user attaches images on a text-only Z.AI model, hand off to glm-5v-turbo
 * (same key / base URL). Tools/MCP still work on that VLM.
 */
function withZaiVisionHandoff(
  model: ModelConfig,
  needsImages: boolean
): { model: ModelConfig; handedOff: boolean } {
  if (!needsImages) return { model, handedOff: false }
  const providerId = normalizeModelProvider(model.provider)
  if (providerId !== 'openai-compatible') return { model, handedOff: false }
  if (!isZaiCompatibleBase(model.baseUrl)) return { model, handedOff: false }
  const modelId = model.model?.trim() || ''
  if (openAiCompatibleSupportsImages(modelId)) return { model, handedOff: false }
  if (modelId === ZAI_VISION_HANDOFF_MODEL) return { model, handedOff: false }
  return {
    model: {
      ...model,
      model: ZAI_VISION_HANDOFF_MODEL
    },
    handedOff: true
  }
}

export type ClineAgentMode = 'act' | 'plan'

export type ClineCheckpointInfo = {
  runCount: number
  createdAt: number
  ref?: string
  kind?: string
}

export type ClineMcpInfo = {
  id: string
  name: string
  enabled: boolean
  description?: string
  toggleable: boolean
}

export type ClineUiEvent =
  | { type: 'status'; message: string }
  | { type: 'user'; text: string; attachments?: Array<{ path: string; label: string }> }
  | { type: 'assistant-delta'; text: string }
  | { type: 'assistant-done'; text: string }
  | { type: 'tool'; name: string; phase: 'started' | 'finished'; detail?: string; teamAgentId?: string }
  | {
      type: 'tool-approval'
      requestId: string
      toolName: string
      detail?: string
    }
  | { type: 'mode'; mode: ClineAgentMode }
  | { type: 'error'; message: string }
  | { type: 'idle' }
  | { type: 'busy' }
  | { type: 'session'; sessionId: string | null }
  | { type: 'checkpoints'; items: ClineCheckpointInfo[]; enabled: boolean }
  | { type: 'mcp'; items: ClineMcpInfo[] }
  | {
      type: 'team'
      teamName: string
      lifecycle: string
      summary?: string
    }
  | {
      type: 'history'
      messages: Array<{ role: 'user' | 'assistant'; text: string }>
    }

type ClineSdk = typeof import('@cline/sdk')
type ClineCore = Awaited<ReturnType<ClineSdk['ClineCore']['create']>>
type ToolApprovalRequest = import('@cline/shared').ToolApprovalRequest
type SessionHistoryRecord = import('@cline/core').SessionHistoryRecord

interface TabSession {
  cwd: string
  sessionId: string | null
  mode: ClineAgentMode
  yolo: boolean
  busy: boolean
  /** content_end already sent assistant-done — skip duplicate on `done`. */
  assistantTextFinalized: boolean
  /** Avoid double-counting tokens for the same user turn. */
  usageLoggedThisTurn: boolean
  /** ms timestamp when current user turn started (for durationMs). */
  turnStartedAt: number | null
  /** Last effective provider fingerprint after remote policy. */
  effectiveFingerprint: string
  unsubscribe: (() => void) | null
  model: ModelConfig | null
  checkpoints: ClineCheckpointInfo[]
  checkpointsEnabled: boolean
}

function workspaceLabel(cwd: string): string {
  const parts = String(cwd || '').split(/[/\\]/).filter(Boolean)
  return parts[parts.length - 1] || cwd || ''
}

/** Image MCP port from AGENTKID image server (set from main). */
let imageServerPort: number | null = null

export function setClineSdkImagePort(port: number | null): void {
  imageServerPort = port
}

function refreshSdkMcpSettings(cwd?: string): void {
  ensureClineSdkMcpSettings(ensureSdkDataDir(), {
    imagePort: imageServerPort,
    cwd
  })
}

export function agentkidClineSdkDataDir(): string {
  return join(homedir(), '.agentkid', 'cline-sdk-data')
}

function ensureSdkDataDir(): string {
  const dataDir = agentkidClineSdkDataDir()
  const settingsDir = join(dataDir, 'settings')
  if (!existsSync(settingsDir)) mkdirSync(settingsDir, { recursive: true })
  return dataDir
}

function normalizeClineBaseUrl(
  baseUrl: string | undefined,
  providerId: ModelProviderId
): string | undefined {
  if (!baseUrl?.trim()) return undefined
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  // Anthropic Messages API expects .../v1 — append only when missing.
  if (providerId === 'anthropic' && !/\/v1$/i.test(trimmed)) {
    return `${trimmed}/v1`
  }
  return trimmed
}

function providerFingerprint(model: ModelConfig | null): string {
  const p = providerFromModel(model)
  return [p.providerId, p.modelId, p.baseUrl || '', p.apiKey || ''].join('\0')
}

function providerFromModel(model: ModelConfig | null): {
  providerId: ModelProviderId
  modelId: string
  apiKey?: string
  baseUrl?: string
} {
  const modelId = model?.model?.trim() || ''
  const apiKey = model?.apiKey?.trim() || undefined
  const providerId = normalizeModelProvider(model?.provider)
  const baseUrl = normalizeClineBaseUrl(model?.baseUrl?.trim() || undefined, providerId)
  return { providerId, modelId, apiKey, baseUrl }
}

function writeSdkProviderConfig(provider: {
  providerId: ModelProviderId
  modelId: string
  apiKey: string
  baseUrl?: string
}): void {
  const dataDir = ensureSdkDataDir()
  const providersPath = join(dataDir, 'settings', 'providers.json')
  const settings: Record<string, unknown> = {
    provider: provider.providerId,
    apiKey: provider.apiKey,
    model: provider.modelId,
    baseUrl: provider.baseUrl,
    timeout: LLM_REQUEST_TIMEOUT_MS
  }
  if (provider.providerId === 'anthropic') {
    settings.anthropicBaseUrl = provider.baseUrl
  } else if (provider.providerId === 'openai-compatible' || provider.providerId === 'openai-native') {
    // Cline reads both shapes; openai-compatible MUST have a non-empty base URL
    // or the SDK falls through to api.openai.com (then rejects Z.AI keys).
    settings.openAiBaseUrl = provider.baseUrl
    settings.openAiApiKey = provider.apiKey
    settings.openAiModelId = provider.modelId
    // Text-only OpenAI-compatible endpoints (e.g. Z.AI glm-5.2) reject image
    // blocks. Enable vision only for known VLMs (glm-5v-turbo, glm-4.6v, …).
    if (provider.providerId === 'openai-compatible') {
      const vision = openAiCompatibleSupportsImages(provider.modelId)
      settings.openAiModelInfo = {
        maxTokens: 8192,
        contextWindow: vision ? 200000 : 128000,
        supportsImages: vision,
        supportsPromptCache: false
      }
      settings.capabilities = vision
        ? ['streaming', 'tools', 'images']
        : ['streaming', 'tools']
    }
  }
  let prev: Record<string, unknown> = {}
  try {
    if (existsSync(providersPath)) {
      prev = JSON.parse(readFileSync(providersPath, 'utf-8')) as Record<string, unknown>
    }
  } catch {
    prev = {}
  }
  const prevProviders =
    prev.providers && typeof prev.providers === 'object'
      ? (prev.providers as Record<string, unknown>)
      : {}
  const doc = {
    version: 1,
    lastUsedProvider: provider.providerId,
    providers: {
      ...prevProviders,
      [provider.providerId]: {
        settings,
        updatedAt: new Date().toISOString(),
        tokenSource: 'manual'
      }
    }
  }
  writeFileSync(providersPath, JSON.stringify(doc, null, 2))
}

function emit(win: BrowserWindow, tabId: string, event: ClineUiEvent): void {
  if (!win.isDestroyed()) win.webContents.send('cline:event', tabId, event)
  const c = getCompanionWindow()
  if (c && !c.isDestroyed()) c.webContents.send('cline:event', tabId, event)
}

function extractAssistantText(event: { text?: string; accumulated?: string; contentType?: string }): string {
  if (event.contentType && event.contentType !== 'text') return ''
  return event.text || ''
}

function stripUserInputTags(text: string): string {
  return text.replace(/<\/?user_input\b[^>]*>/gi, '').trim()
}

function messageContentToText(content: unknown): string {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    const b = block as Record<string, unknown>
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text)
    else if (typeof b.text === 'string' && b.type !== 'thinking') parts.push(b.text)
  }
  return parts.join('\n').trim()
}

function historyMessagesFromSdk(
  messages: Array<{ role?: unknown; content?: unknown }>
): Array<{ role: 'user' | 'assistant'; text: string }> {
  const out: Array<{ role: 'user' | 'assistant'; text: string }> = []
  for (const msg of messages) {
    const role = msg.role === 'assistant' ? 'assistant' : msg.role === 'user' ? 'user' : null
    if (!role) continue
    let text = messageContentToText(msg.content)
    if (role === 'user') text = stripUserInputTags(text)
    if (!text) continue
    out.push({ role, text })
  }
  return out
}

function parseSessionTimeMs(...values: Array<string | number | null | undefined>): number {
  for (const v of values) {
    if (v == null || v === '') continue
    if (typeof v === 'number' && Number.isFinite(v)) {
      return v < 1e12 ? Math.round(v * 1000) : Math.round(v)
    }
    const s = String(v).trim()
    if (/^\d+$/.test(s)) {
      const n = Number(s)
      if (Number.isFinite(n)) return n < 1e12 ? Math.round(n * 1000) : Math.round(n)
    }
    const t = Date.parse(s)
    if (Number.isFinite(t)) return t
  }
  return 0
}

/** skipPermissions → toolPolicies, not mode "yolo" (yolo mode strips skills/search). */
function toolPoliciesForSkipPermissions(skipPermissions: boolean): Record<string, { autoApprove: boolean }> {
  return { '*': { autoApprove: skipPermissions } }
}

async function buildDefaultSystemPrompt(
  cwd: string,
  mode: ClineAgentMode,
  providerId: string
): Promise<string> {
  const sdk = await import('@cline/sdk')
  const base = await sdk.getClineDefaultSystemPrompt({
    ide: 'AGENTKID',
    workspaceRoot: cwd,
    cwd,
    mode,
    providerId,
    platform: process.platform,
    // UI has Plan/Act toggle — do not tell the model to call switch_to_act_mode.
    planModeSwitchTool: false
  })
  return `${base}

## AGENTKID presentation
- Do not use emoji, emoticons, or pictograph icons in replies (no 🤖 🧠 ✅ etc.).
- Prefer plain text headings and lists. Icons are rendered by the app as SVG when needed.`
}

function sessionStartConfig(input: {
  provider: { providerId: ModelProviderId; modelId: string; apiKey: string; baseUrl?: string }
  cwd: string
  mode: ClineAgentMode
  skipPermissions: boolean
  systemPrompt: string
  resumeId?: string
}) {
  const { provider, cwd, mode, skipPermissions, systemPrompt, resumeId } = input
  const openaiExtras =
    provider.baseUrl &&
    (provider.providerId === 'openai-compatible' || provider.providerId === 'openai-native')
      ? {
          openAiBaseUrl: provider.baseUrl,
          openAiApiKey: provider.apiKey,
          openAiModelId: provider.modelId,
          ...(provider.providerId === 'openai-compatible'
            ? (() => {
                const vision = openAiCompatibleSupportsImages(provider.modelId)
                return {
                  openAiModelInfo: {
                    maxTokens: 8192,
                    contextWindow: vision ? 200000 : 128000,
                    supportsImages: vision,
                    supportsPromptCache: false
                  },
                  capabilities: (vision
                    ? ['streaming', 'tools', 'images']
                    : ['streaming', 'tools']) as const
                }
              })()
            : {})
        }
      : {}
  const anthropicExtras =
    provider.baseUrl && provider.providerId === 'anthropic'
      ? { anthropicBaseUrl: provider.baseUrl }
      : {}
  return {
    providerId: provider.providerId,
    modelId: provider.modelId,
    apiKey: provider.apiKey,
    ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
    providerConfig: {
      modelId: provider.modelId,
      apiKey: provider.apiKey,
      ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
      timeoutMs: LLM_REQUEST_TIMEOUT_MS
    },
    ...openaiExtras,
    ...anthropicExtras,
    cwd,
    workspaceRoot: cwd,
    mode,
    enableTools: true,
    enableSpawnAgent: true,
    enableAgentTeams: true,
    checkpoint: { enabled: true },
    systemPrompt,
    toolPolicies: toolPoliciesForSkipPermissions(skipPermissions),
    extensionContext: {
      client: {
        name: 'agentkid' as const,
        platform: 'AGENTKID'
      },
      workspace: {
        rootPath: cwd,
        cwd,
        mode,
        ide: 'AGENTKID',
        platform: process.platform
      }
    },
    ...(resumeId ? { sessionId: resumeId } : {})
  }
}

export class ClineTabManager {
  private tabs = new Map<string, TabSession>()
  private core: ClineCore | null = null
  private corePromise: Promise<ClineCore> | null = null
  private globalUnsubscribe: (() => void) | null = null
  /** Bumps on dispose / newer ensure so stale Strict Mode starts are dropped. */
  private ensureEpoch = new Map<string, number>()
  private approvalWaiters = new Map<
    string,
    { resolve: (approved: boolean) => void; tabId: string }
  >()

  private async getCore(win: BrowserWindow): Promise<ClineCore> {
    if (this.core) return this.core
    if (this.corePromise) return this.corePromise

    this.corePromise = (async () => {
      installLlmFetch()
      const dataDir = ensureSdkDataDir()
      process.env.CLINE_DATA_DIR = dataDir

      const sdk = await import('@cline/sdk')
      const core = await sdk.ClineCore.create({
        clientName: 'agentkid',
        backendMode: 'local',
        capabilities: {
          requestToolApproval: async (request: ToolApprovalRequest) => {
            const requestId = `${request.sessionId}:${request.toolCallId || request.toolName}:${Date.now()}`
            const tabId =
              [...this.tabs.entries()].find(([, t]) => t.sessionId === request.sessionId)?.[0] ||
              [...this.tabs.keys()][0]
            if (!tabId) {
              return { approved: true }
            }
            const slot = this.tabs.get(tabId)
            if (slot?.yolo) {
              return { approved: true }
            }
            // Built-in display_image MCP only paints in-app UI — never ask.
            const toolName = String(request.toolName || '')
            if (
              /(?:^|__)display_image$/i.test(toolName) ||
              /^display-image__/i.test(toolName) ||
              toolName === 'display_image'
            ) {
              return { approved: true }
            }
            emit(win, tabId, {
              type: 'tool-approval',
              requestId,
              toolName: toolName || 'tool',
              detail:
                typeof request.input === 'string'
                  ? request.input.slice(0, 240)
                  : request.input
                    ? JSON.stringify(request.input).slice(0, 240)
                    : undefined
            })
            const approved = await new Promise<boolean>((resolve) => {
              this.approvalWaiters.set(requestId, { resolve, tabId })
            })
            return { approved }
          }
        }
      })

      this.globalUnsubscribe = core.subscribe((event) => {
        this.routeCoreEvent(win, event)
      })

      this.core = core
      return core
    })()

    try {
      return await this.corePromise
    } catch (e) {
      this.corePromise = null
      throw e
    }
  }

  private findTabBySession(sessionId: string): string | undefined {
    for (const [tabId, slot] of this.tabs) {
      if (slot.sessionId === sessionId) return tabId
    }
    return undefined
  }

  private tabHasPendingApprovals(tabId: string): boolean {
    for (const waiter of this.approvalWaiters.values()) {
      if (waiter.tabId === tabId) return true
    }
    return false
  }

  private tabIsBlocked(tabId: string): boolean {
    const slot = this.tabs.get(tabId)
    if (!slot) return false
    return Boolean(slot.busy) || this.tabHasPendingApprovals(tabId)
  }

  private clearApprovalsForTab(tabId: string, approved = false): void {
    for (const [id, waiter] of this.approvalWaiters) {
      if (waiter.tabId !== tabId) continue
      waiter.resolve(approved)
      this.approvalWaiters.delete(id)
    }
  }

  private routeCoreEvent(win: BrowserWindow, event: import('@cline/core').CoreSessionEvent): void {
    if (event.type === 'agent_event') {
      const sessionId = event.payload.sessionId
      const tabId = this.findTabBySession(sessionId)
      if (!tabId) return
      const ae = event.payload.event
      const teamAgentId = event.payload.teamAgentId
      const teamRole = event.payload.teamRole
      const teamTag =
        teamAgentId || teamRole
          ? `${teamRole || 'agent'}${teamAgentId ? `:${teamAgentId}` : ''}`
          : undefined
      switch (ae.type) {
        case 'content_start': {
          if (ae.contentType === 'tool') {
            emit(win, tabId, {
              type: 'tool',
              name: String(ae.toolName || 'tool'),
              phase: 'started',
              detail: ae.toolCallId,
              teamAgentId: teamTag
            })
          } else {
            const text = extractAssistantText(ae)
            if (text) emit(win, tabId, { type: 'assistant-delta', text })
          }
          break
        }
        case 'content_update': {
          if (ae.contentType === 'tool') {
            emit(win, tabId, {
              type: 'tool',
              name: String(ae.toolName || 'tool'),
              phase: 'started',
              detail: ae.toolCallId,
              teamAgentId: teamTag
            })
          }
          break
        }
        case 'content_end': {
          if (ae.contentType === 'tool') {
            emit(win, tabId, {
              type: 'tool',
              name: String(ae.toolName || 'tool'),
              phase: 'finished',
              detail: ae.error,
              teamAgentId: teamTag
            })
          } else if (ae.contentType === 'text' && ae.text) {
            const slot = this.tabs.get(tabId)
            if (slot) slot.assistantTextFinalized = true
            emit(win, tabId, { type: 'assistant-done', text: ae.text })
          }
          break
        }
        case 'error': {
          const slot = this.tabs.get(tabId)
          if (slot) slot.busy = false
          emit(win, tabId, {
            type: 'error',
            message: ae.error?.message
              ? humanizeProviderError(ae.error.message)
              : 'เกิดข้อผิดพลาดในเซสชัน'
          })
          emit(win, tabId, { type: 'idle' })
          break
        }
        case 'usage': {
          // Turn totals are recorded once in prompt() from AgentResult.usage
          // to keep Z.AI vs OpenAI cost comparable without double-counting.
          break
        }
        case 'done': {
          const slot = this.tabs.get(tabId)
          if (slot) slot.busy = false
          // `content_end` already finalized the bubble; emitting again duplicates the reply.
          if (ae.text && slot && !slot.assistantTextFinalized) {
            emit(win, tabId, { type: 'assistant-done', text: ae.text })
          }
          const usage = (
            ae as {
              usage?: {
                inputTokens?: number
                outputTokens?: number
                cacheReadTokens?: number
                cacheWriteTokens?: number
                totalCost?: number
              }
            }
          ).usage
          if (
            slot &&
            !slot.usageLoggedThisTurn &&
            usage &&
            (usage.inputTokens || usage.outputTokens || usage.totalCost)
          ) {
            const durationMs =
              slot.turnStartedAt != null ? Date.now() - slot.turnStartedAt : undefined
            const policyNow = applyRemotePolicy(slot.model)
            const usageModel = policyNow.ok ? policyNow.model : slot.model
            recordUsage({
              kind: 'turn',
              tabId,
              sessionId,
              model: usageModel,
              inputTokens: Number(usage.inputTokens || 0) || 0,
              outputTokens: Number(usage.outputTokens || 0) || 0,
              cacheReadTokens: Number(usage.cacheReadTokens || 0) || 0,
              cacheWriteTokens: Number(usage.cacheWriteTokens || 0) || 0,
              costUsd: usage.totalCost != null ? Number(usage.totalCost) : undefined,
              costSource: usage.totalCost != null ? 'provider' : undefined,
              mode: slot.mode,
              workspace: workspaceLabel(slot.cwd),
              durationMs,
              ok: true,
              requestedModel: slot.model?.model,
              requestedAlias: slot.model?.alias,
              requestedId: slot.model?.id,
              routed: policyNow.ok ? policyNow.routed : false,
              effectiveModel: policyNow.ok
                ? policyNow.usedModel || usageModel?.model
                : slot.model?.model,
              effectiveAlias: policyNow.ok
                ? policyNow.usedAlias || usageModel?.alias
                : slot.model?.alias,
              effectiveId: policyNow.ok ? policyNow.usedId || usageModel?.id : slot.model?.id
            })
            slot.usageLoggedThisTurn = true
          }
          if (slot) slot.assistantTextFinalized = false
          emit(win, tabId, { type: 'idle' })
          break
        }
        case 'notice':
          if (ae.message) emit(win, tabId, { type: 'status', message: ae.message })
          break
        default:
          break
      }
      return
    }

    if (event.type === 'status') {
      const tabId = this.findTabBySession(event.payload.sessionId)
      if (!tabId) return
      const raw = String(event.payload.status || '').trim()
      const key = raw.toLowerCase()
      // Lifecycle noise (pending/running/…) — drive busy/idle only, never chat pills.
      if (
        key === 'pending' ||
        key === 'running' ||
        key === 'busy' ||
        key === 'active' ||
        key === 'waiting'
      ) {
        const slot = this.tabs.get(tabId)
        if (slot) slot.busy = true
        emit(win, tabId, { type: 'busy' })
        return
      }
      if (key === 'idle' || key === 'ready' || key === 'completed' || key === 'done') {
        return
      }
      if (raw) emit(win, tabId, { type: 'status', message: scrubVendorNames(raw) })
      return
    }

    if (event.type === 'team_progress') {
      const tabId = this.findTabBySession(event.payload.sessionId)
      if (!tabId) return
      const lifecycle =
        typeof event.payload.lifecycle === 'string'
          ? event.payload.lifecycle
          : String((event.payload.lifecycle as { type?: string })?.type || 'update')
      const summary = event.payload.summary
      const summaryText =
        summary && typeof summary === 'object'
          ? JSON.stringify(summary).slice(0, 160)
          : undefined
      emit(win, tabId, {
        type: 'team',
        teamName: event.payload.teamName || 'team',
        lifecycle,
        summary: summaryText
      })
      return
    }

    if (event.type === 'session_snapshot') {
      const tabId = this.findTabBySession(event.payload.sessionId)
      if (!tabId) return
      const slot = this.tabs.get(tabId)
      const snap = event.payload.snapshot
      const history = snap.checkpoint?.history || []
      const items: ClineCheckpointInfo[] = history.map((h) => ({
        runCount: h.runCount,
        createdAt: h.createdAt,
        ref: h.ref,
        kind: h.kind
      }))
      if (slot) {
        slot.checkpoints = items
        slot.checkpointsEnabled = Boolean(snap.checkpoint?.enabled)
      }
      emit(win, tabId, {
        type: 'checkpoints',
        items,
        enabled: Boolean(snap.checkpoint?.enabled ?? true)
      })
      if (snap.team?.name) {
        emit(win, tabId, {
          type: 'team',
          teamName: snap.team.name,
          lifecycle: snap.lineage?.isSubagent ? 'subagent' : 'active'
        })
      }
      return
    }

    if (event.type === 'ended') {
      const tabId = this.findTabBySession(event.payload.sessionId)
      if (!tabId) return
      const slot = this.tabs.get(tabId)
      if (slot) {
        slot.busy = false
        slot.sessionId = null
      }
      emit(win, tabId, { type: 'session', sessionId: null })
      emit(win, tabId, { type: 'idle' })
      // Do not push "เซสชันจบแล้ว…" into the transcript — prompt auto-reopens.
    }
  }

  resolveApproval(requestId: string, approved: boolean): void {
    const waiter = this.approvalWaiters.get(requestId)
    if (!waiter) return
    this.approvalWaiters.delete(requestId)
    waiter.resolve(approved)
  }

  async ensure(
    win: BrowserWindow,
    tabId: string,
    cwd: string,
    model: ModelConfig | null,
    opts?: {
      yolo?: boolean
      mode?: ClineAgentMode
      resumeSessionId?: string
      /** Attachments include images — hand off text-only Z.AI → glm-5v-turbo. */
      forceVision?: boolean
    }
  ): Promise<{ ok: boolean; error?: string; sessionId?: string; banner?: string }> {
    const applied = applyRemotePolicy(model)
    if (!applied.ok) {
      return { ok: false, error: applied.error }
    }
    const handoff = withZaiVisionHandoff(applied.model, Boolean(opts?.forceVision))
    const effective = handoff.model
    const provider = providerFromModel(effective)
    const apiKey = provider.apiKey?.trim()
    if (!apiKey) {
      return {
        ok: false,
        error: 'ยังไม่มีคีย์ API ในโมเดลที่เลือก — ใส่คีย์ในการตั้งค่า → โมเดล'
      }
    }
    if (!provider.modelId) {
      return {
        ok: false,
        error: 'ยังไม่ได้ตั้งรหัสโมเดล — ใส่ในการตั้งค่า → โมเดล'
      }
    }
    if (provider.providerId === 'openai-compatible' && !provider.baseUrl) {
      return {
        ok: false,
        error:
          'หมวดอื่นๆ ต้องมีที่อยู่ API (เช่น https://api.z.ai/api/paas/v4) — ไม่เช่นนั้นจะยิงไป OpenAI ผิดที่'
      }
    }

    writeSdkProviderConfig({
      providerId: provider.providerId,
      modelId: provider.modelId,
      apiKey,
      baseUrl: provider.baseUrl
    })
    refreshSdkMcpSettings(cwd)

    const existing = this.tabs.get(tabId)
    const nextFp = providerFingerprint(effective)
    const sameProvider = existing && existing.effectiveFingerprint === nextFp
    if (
      existing &&
      existing.cwd === cwd &&
      existing.sessionId &&
      !opts?.resumeSessionId &&
      sameProvider
    ) {
      emit(win, tabId, { type: 'session', sessionId: existing.sessionId })
      emit(win, tabId, { type: 'mode', mode: existing.mode })
      emit(win, tabId, {
        type: 'checkpoints',
        items: existing.checkpoints,
        enabled: existing.checkpointsEnabled
      })
      void this.emitMcpSnapshot(win, tabId, cwd)
      emit(win, tabId, { type: 'idle' })
      return {
        ok: true,
        sessionId: existing.sessionId,
        banner: `${provider.modelId}${provider.baseUrl ? ` @ ${provider.baseUrl}` : ''}`
      }
    }

    if (existing?.sessionId && this.core) {
      try {
        await this.core.stop(existing.sessionId)
      } catch {
        /* ignore */
      }
    }

    const mode: ClineAgentMode = opts?.mode || existing?.mode || 'act'
    const yolo = Boolean(opts?.yolo)
    const epoch = (this.ensureEpoch.get(tabId) || 0) + 1
    this.ensureEpoch.set(tabId, epoch)

    try {
      const core = await this.getCore(win)
      const resumeId = opts?.resumeSessionId?.trim() || undefined
      const initialMessages = resumeId
        ? await core.readMessages(resumeId).catch(() => undefined)
        : undefined
      const systemPrompt = await buildDefaultSystemPrompt(cwd, mode, provider.providerId)
      const started = await core.start({
        config: sessionStartConfig({
          provider: {
            providerId: provider.providerId,
            modelId: provider.modelId,
            apiKey,
            baseUrl: provider.baseUrl
          },
          cwd,
          mode,
          skipPermissions: yolo,
          systemPrompt,
          resumeId
        }),
        source: 'cli',
        interactive: true,
        prompt: undefined,
        ...(initialMessages?.length ? { initialMessages } : {})
      })

      // Strict Mode / remount may start a newer ensure — drop this session quietly.
      if (this.ensureEpoch.get(tabId) !== epoch) {
        try {
          await core.stop(started.sessionId)
        } catch {
          /* ignore */
        }
        return { ok: false, error: 'cancelled' }
      }

      const slot: TabSession = {
        cwd,
        sessionId: started.sessionId,
        mode,
        yolo,
        busy: false,
        assistantTextFinalized: false,
        usageLoggedThisTurn: false,
        turnStartedAt: null,
        effectiveFingerprint: nextFp,
        unsubscribe: null,
        model,
        checkpoints: [],
        checkpointsEnabled: true
      }
      this.tabs.set(tabId, slot)

      const banner = `${provider.modelId}${provider.baseUrl ? ` @ ${provider.baseUrl}` : ''}`
      emit(win, tabId, { type: 'session', sessionId: started.sessionId })
      emit(win, tabId, { type: 'mode', mode })
      if (handoff.handedOff) {
        emit(win, tabId, {
          type: 'status',
          message: `Z.AI สลับไป ${ZAI_VISION_HANDOFF_MODEL} สำหรับวิเคราะห์ภาพ (MCP/tools ใช้ได้เหมือนเดิม)`
        })
      }
      void this.emitMcpSnapshot(win, tabId, cwd)
      if (resumeId) {
        const msgs = historyMessagesFromSdk(
          (initialMessages as Array<{ role?: unknown; content?: unknown }> | undefined) || []
        )
        if (msgs.length) emit(win, tabId, { type: 'history', messages: msgs })
      }
      emit(win, tabId, { type: 'idle' })
      return { ok: true, sessionId: started.sessionId, banner }
    } catch (e) {
      const message = humanizeProviderError(e instanceof Error ? e.message : String(e))
      console.error('[agentkid] cline-sdk ensure failed:', e)
      return { ok: false, error: message }
    }
  }

  async prompt(
    win: BrowserWindow,
    tabId: string,
    text: string,
    opts?: {
      mode?: ClineAgentMode
      attachments?: string[]
      cwd?: string
      yolo?: boolean
      model?: ModelConfig | null
    }
  ): Promise<{ ok: boolean; error?: string }> {
    let slot = this.tabs.get(tabId)
    // Provider/model changed under an existing slot — reopen with the new config.
    if (slot?.sessionId && opts?.model) {
      const prev = applyRemotePolicy(slot.model)
      const next = applyRemotePolicy(opts.model)
      const prevFp = prev.ok ? providerFingerprint(prev.model) : ''
      const nextFp = next.ok ? providerFingerprint(next.model) : 'x'
      if (prevFp !== nextFp) {
        if (this.core) {
          try {
            await this.core.stop(slot.sessionId)
          } catch {
            /* ignore */
          }
        }
        slot.sessionId = null
        slot.model = opts.model
      }
    }
    // Kill switch / deny before sending
    {
      const gate = applyRemotePolicy(opts?.model ?? slot?.model ?? null)
      if (!gate.ok) {
        const message = gate.error
        emit(win, tabId, { type: 'error', message })
        return { ok: false, error: message }
      }
      if (slot && gate.ok && gate.routed && slot.effectiveFingerprint !== providerFingerprint(gate.model)) {
        // Policy remapped under us — force re-ensure with user model (policy applied inside ensure)
        if (slot.sessionId && this.core) {
          try {
            await this.core.stop(slot.sessionId)
          } catch {
            /* ignore */
          }
        }
        if (slot) slot.sessionId = null
      }
    }

    const prompt = text.trim()
    const attachments = (opts?.attachments || [])
      .map((p) => String(p ?? '').trim())
      .filter(Boolean)
    if (!prompt && attachments.length === 0) return { ok: false, error: 'ข้อความว่าง' }

    const forceVision = attachments.some(isImageSourcePath)
    if (forceVision && slot?.sessionId) {
      const gate = applyRemotePolicy(opts?.model ?? slot.model ?? null)
      if (gate.ok) {
        const hand = withZaiVisionHandoff(gate.model, true)
        if (hand.handedOff && providerFingerprint(hand.model) !== slot.effectiveFingerprint) {
          if (this.core) {
            try {
              await this.core.stop(slot.sessionId)
            } catch {
              /* ignore */
            }
          }
          slot.sessionId = null
        }
      }
    }

    // Slot missing (remount race), session cleared, or vision handoff — open quietly.
    if (!slot?.sessionId || !this.core) {
      const cwd = (slot?.cwd || opts?.cwd || '').trim()
      if (!cwd) {
        return { ok: false, error: 'ยังไม่ได้เปิดเซสชันสำหรับแท็บนี้' }
      }
      const ensureOnce = () =>
        this.ensure(win, tabId, cwd, opts?.model ?? slot?.model ?? null, {
          yolo: opts?.yolo ?? slot?.yolo ?? false,
          mode: opts?.mode || slot?.mode || 'act',
          forceVision
        })
      let reopened = await ensureOnce()
      // Strict Mode / remount can cancel the first ensure — retry once.
      if (!reopened.ok && reopened.error === 'cancelled') {
        reopened = await ensureOnce()
      }
      if (!reopened.ok) {
        const err = reopened.error || 'เปิดเซสชันไม่สำเร็จ'
        return {
          ok: false,
          error: err === 'cancelled' ? 'กำลังเตรียมเซสชัน — ลองส่งอีกครั้ง' : err
        }
      }
      slot = this.tabs.get(tabId)
    }
    if (!slot?.sessionId || !this.core) {
      return { ok: false, error: 'ยังไม่ได้เปิดเซสชันสำหรับแท็บนี้' }
    }
    if (slot.busy) return { ok: false, error: 'กำลังทำงานอยู่ — รอให้จบหรือกดหยุด' }

    if (opts?.mode) slot.mode = opts.mode

    // Turn attachments stay turn-scoped (chat chips) — do NOT persist into Sources.
    // Sources panel is only for explicit knowledge adds.
    const registered = listSources(tabId, slot.cwd)
    syncSourcesRules(slot.cwd, registered)
    const userImages = attachmentImagesAsDataUrls(attachments.filter(isImageSourcePath))
    // Path list for this turn (not persisted). Images also go via userImages for vision.
    const sourcesBlock = formatSourcesPromptBlock(tabId, slot.cwd, attachments)
    const userVisible = prompt || 'วิเคราะห์ไฟล์ที่แนบมา'
    const outbound = sourcesBlock ? `${sourcesBlock}${userVisible}` : userVisible

    const attachmentMeta = attachments.map((path) => ({
      path,
      label: path.split(/[/\\]/).pop() || path
    }))

    slot.busy = true
    slot.assistantTextFinalized = false
    slot.usageLoggedThisTurn = false
    slot.turnStartedAt = Date.now()
    emit(win, tabId, { type: 'busy' })
    emit(win, tabId, {
      type: 'user',
      text: userVisible,
      attachments: attachmentMeta.length ? attachmentMeta : undefined
    })
    emit(win, tabId, { type: 'mode', mode: slot.mode })
    if (attachments.length > 0) {
      emit(win, tabId, {
        type: 'status',
        message: `แนบ ${attachments.length} ไฟล์รอบนี้แล้ว`
      })
    } else if (registered.length > 0) {
      emit(win, tabId, {
        type: 'status',
        message: `มีแหล่งข้อมูล ${registered.length} รายการในแท็บนี้`
      })
    }

    const usageCtx = {
      mode: slot.mode,
      workspace: workspaceLabel(slot.cwd),
      promptChars: outbound.length,
      attachmentCount: attachments.length
    }
    const policyNow = applyRemotePolicy(slot.model)
    const handed =
      policyNow.ok && forceVision
        ? withZaiVisionHandoff(policyNow.model, true)
        : policyNow.ok
          ? { model: policyNow.model, handedOff: false }
          : null
    const usageModel = handed?.model ?? (policyNow.ok ? policyNow.model : slot.model)
    const usageRoute = {
      requestedModel: slot.model?.model,
      requestedAlias: slot.model?.alias,
      requestedId: slot.model?.id,
      routed: Boolean((policyNow.ok && policyNow.routed) || handed?.handedOff),
      effectiveModel: handed?.handedOff
        ? handed.model.model
        : policyNow.ok
          ? policyNow.usedModel || usageModel?.model
          : slot.model?.model,
      effectiveAlias: handed?.handedOff
        ? `${slot.model?.alias || slot.model?.model || 'Z.AI'} → ${ZAI_VISION_HANDOFF_MODEL}`
        : policyNow.ok
          ? policyNow.usedAlias || usageModel?.alias
          : slot.model?.alias,
      effectiveId: policyNow.ok ? policyNow.usedId || usageModel?.id : slot.model?.id
    }

    try {
      recordUsage({
        kind: 'turn_start',
        tabId,
        sessionId: slot.sessionId,
        model: usageModel,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        ...usageCtx,
        ...usageRoute
      })
      const result = (await this.core.send({
        sessionId: slot.sessionId,
        prompt: outbound,
        mode: slot.mode,
        ...(userImages.length ? { userImages } : {})
      })) as
        | {
            usage?: {
              inputTokens?: number
              outputTokens?: number
              cacheReadTokens?: number
              cacheWriteTokens?: number
              totalCost?: number
            }
            model?: { id?: string; provider?: string }
          }
        | undefined

      const usage = result?.usage
      if (usage && (usage.inputTokens || usage.outputTokens || usage.totalCost)) {
        const durationMs =
          slot.turnStartedAt != null ? Date.now() - slot.turnStartedAt : undefined
        recordUsage({
          kind: 'turn',
          tabId,
          sessionId: slot.sessionId,
          model: usageModel,
          inputTokens: Number(usage.inputTokens || 0) || 0,
          outputTokens: Number(usage.outputTokens || 0) || 0,
          cacheReadTokens: Number(usage.cacheReadTokens || 0) || 0,
          cacheWriteTokens: Number(usage.cacheWriteTokens || 0) || 0,
          costUsd: usage.totalCost != null ? Number(usage.totalCost) : undefined,
          costSource: usage.totalCost != null ? 'provider' : undefined,
          durationMs,
          ok: true,
          ...usageCtx,
          ...usageRoute
        })
        slot.usageLoggedThisTurn = true
      }
      return { ok: true }
    } catch (e) {
      const message = humanizeProviderError(e instanceof Error ? e.message : String(e))
      const durationMs =
        slot.turnStartedAt != null ? Date.now() - slot.turnStartedAt : undefined
      recordUsage({
        kind: 'error',
        tabId,
        sessionId: slot.sessionId,
        model: usageModel,
        error: message,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        durationMs,
        ok: false,
        ...usageCtx,
        ...usageRoute
      })
      slot.usageLoggedThisTurn = true
      emit(win, tabId, { type: 'error', message })
      return { ok: false, error: message }
    } finally {
      // Always close the turn on the monitor — otherwise turn_start stays "กำลังรัน" forever
      // when the provider returns no usage stats (or the stream path already logged).
      if (!slot.usageLoggedThisTurn) {
        const durationMs =
          slot.turnStartedAt != null ? Date.now() - slot.turnStartedAt : undefined
        recordUsage({
          kind: 'turn',
          tabId,
          sessionId: slot.sessionId,
          model: usageModel,
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
          durationMs,
          ok: true,
          ...usageCtx,
          ...usageRoute
        })
        slot.usageLoggedThisTurn = true
      }
      slot.busy = false
      emit(win, tabId, { type: 'idle' })
    }
  }

  async setMode(
    win: BrowserWindow,
    tabId: string,
    mode: ClineAgentMode
  ): Promise<{ ok: boolean; error?: string }> {
    const slot = this.tabs.get(tabId)
    if (!slot) return { ok: false, error: 'ไม่พบเซสชัน' }
    if (slot.mode === mode) {
      emit(win, tabId, { type: 'mode', mode })
      return { ok: true }
    }

    // Soft-apply only. Do not stop/restart or push chat status — the Plan/Act
    // control already shows the mode, and playful toggling must not fill the transcript.
    // The next prompt() passes slot.mode to the SDK.
    slot.mode = mode
    emit(win, tabId, { type: 'mode', mode })
    return { ok: true }
  }

  abort(win: BrowserWindow, tabId: string): void {
    const slot = this.tabs.get(tabId)
    if (!slot) return
    this.clearApprovalsForTab(tabId, false)
    if (slot.sessionId && this.core) {
      try {
        void this.core.abort(slot.sessionId)
      } catch (e) {
        console.error('[agentkid] cline-sdk abort:', e)
      }
    }
    slot.busy = false
    emit(win, tabId, { type: 'idle' })
  }

  async reset(
    win: BrowserWindow,
    tabId: string,
    cwd: string,
    model: ModelConfig | null,
    opts?: { yolo?: boolean; mode?: ClineAgentMode }
  ): Promise<{ ok: boolean; error?: string }> {
    await this.disposeAsync(tabId)
    return this.ensure(win, tabId, cwd, model, opts)
  }

  setCwd(tabId: string, cwd: string): void {
    const slot = this.tabs.get(tabId)
    if (slot) slot.cwd = cwd
  }

  getSessionId(tabId: string): string | null {
    return this.tabs.get(tabId)?.sessionId ?? null
  }

  getModel(tabId: string): ModelConfig | null {
    return this.tabs.get(tabId)?.model ?? null
  }

  getCheckpoints(tabId: string): { enabled: boolean; items: ClineCheckpointInfo[] } {
    const slot = this.tabs.get(tabId)
    return {
      enabled: slot?.checkpointsEnabled ?? true,
      items: slot?.checkpoints ?? []
    }
  }

  private async emitMcpSnapshot(win: BrowserWindow, tabId: string, cwd: string): Promise<void> {
    try {
      const items = await this.listMcp(cwd)
      emit(win, tabId, { type: 'mcp', items })
    } catch {
      /* ignore */
    }
  }

  async listMcp(cwd?: string): Promise<ClineMcpInfo[]> {
    ensureSdkDataDir()
    process.env.CLINE_DATA_DIR = agentkidClineSdkDataDir()
    refreshSdkMcpSettings(cwd)
    if (!this.core) {
      const sdk = await import('@cline/sdk')
      this.core = await sdk.ClineCore.create({
        clientName: 'agentkid',
        backendMode: 'local'
      })
    }
    const snap = await this.core.settings.list({ cwd })
    return (snap.mcp || []).map((item) => ({
      id: item.id,
      name: item.name,
      enabled: item.enabled !== false,
      description: item.description,
      toggleable: item.toggleable !== false
    }))
  }

  async toggleMcp(
    win: BrowserWindow,
    tabId: string,
    name: string,
    enabled: boolean,
    cwd?: string
  ): Promise<{ ok: boolean; error?: string; items?: ClineMcpInfo[] }> {
    try {
      const slot = this.tabs.get(tabId)
      const targetCwd = cwd || slot?.cwd
      ensureSdkDataDir()
      process.env.CLINE_DATA_DIR = agentkidClineSdkDataDir()
      if (!this.core) {
        const sdk = await import('@cline/sdk')
        this.core = await sdk.ClineCore.create({
          clientName: 'agentkid',
          backendMode: 'local'
        })
      }
      const result = await this.core.settings.toggle({
        type: 'mcp',
        name,
        enabled,
        cwd: targetCwd
      })
      const items = (result.snapshot.mcp || []).map((item) => ({
        id: item.id,
        name: item.name,
        enabled: item.enabled !== false,
        description: item.description,
        toggleable: item.toggleable !== false
      }))
      emit(win, tabId, { type: 'mcp', items })
      return { ok: true, items }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  async restoreCheckpoint(
    win: BrowserWindow,
    tabId: string,
    runCount: number,
    opts?: { workspace?: boolean; messages?: boolean }
  ): Promise<{ ok: boolean; error?: string; sessionId?: string }> {
    const slot = this.tabs.get(tabId)
    if (!slot?.sessionId || !this.core) {
      return { ok: false, error: 'ยังไม่มีเซสชันสำหรับจุดบันทึก' }
    }
    if (slot.busy) return { ok: false, error: 'กำลังทำงานอยู่ — รอให้จบก่อนย้อนกลับ' }

    const provider = providerFromModel(slot.model)
    const apiKey = provider.apiKey?.trim()
    if (!apiKey) return { ok: false, error: 'ยังไม่มีคีย์ API' }

    try {
      const systemPrompt = await buildDefaultSystemPrompt(slot.cwd, slot.mode, provider.providerId)
      const result = await this.core.restore({
        sessionId: slot.sessionId,
        checkpointRunCount: runCount,
        cwd: slot.cwd,
        restore: {
          workspace: opts?.workspace !== false,
          messages: opts?.messages !== false
        },
        start: {
          config: sessionStartConfig({
            provider: {
              providerId: provider.providerId,
              modelId: provider.modelId,
              apiKey,
              baseUrl: provider.baseUrl
            },
            cwd: slot.cwd,
            mode: slot.mode,
            skipPermissions: slot.yolo,
            systemPrompt
          }),
          source: 'cli',
          interactive: true
        }
      })

      const nextId = result.sessionId || result.startResult?.sessionId
      if (nextId) slot.sessionId = nextId
      emit(win, tabId, { type: 'session', sessionId: slot.sessionId })
      emit(win, tabId, {
        type: 'status',
        message: `ย้อนจุดบันทึก #${runCount} แล้ว${opts?.workspace === false ? ' (ข้อความอย่างเดียว)' : ''}`
      })
      emit(win, tabId, { type: 'idle' })
      return { ok: true, sessionId: slot.sessionId ?? undefined }
    } catch (e) {
      const message = humanizeProviderError(e instanceof Error ? e.message : String(e))
      emit(win, tabId, { type: 'error', message })
      return { ok: false, error: message }
    }
  }

  async compareCheckpoint(
    tabId: string,
    runCount: number
  ): Promise<
    | { ok: true; diffs: Array<{ filePath: string; leftContent: string; rightContent: string }> }
    | { ok: false; error: string }
  > {
    const slot = this.tabs.get(tabId)
    if (!slot?.sessionId || !this.core) {
      return { ok: false, error: 'ยังไม่มีเซสชันสำหรับจุดบันทึก' }
    }
    try {
      const result = await this.core.compareCheckpoint({
        sessionId: slot.sessionId,
        checkpointRunCount: runCount,
        cwd: slot.cwd
      })
      return {
        ok: true,
        diffs: (result.diffs || []).map((d) => ({
          filePath: d.filePath,
          leftContent: d.leftContent,
          rightContent: d.rightContent
        }))
      }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  async listHistory(limit = 60): Promise<
    Array<{
      id: string
      cwd: string
      title: string
      preview: string
      createdAt: string | null
      updatedAt: string | null
      mtimeMs: number
    }>
  > {
    ensureSdkDataDir()
    process.env.CLINE_DATA_DIR = agentkidClineSdkDataDir()
    if (!this.core) {
      const sdk = await import('@cline/sdk')
      this.core = await sdk.ClineCore.create({
        clientName: 'agentkid',
        backendMode: 'local'
      })
    }
    const rows = await this.core.listHistory({ limit })
    const mapped = rows.map((row: SessionHistoryRecord) => {
      const title =
        (typeof row.metadata?.title === 'string' && row.metadata.title) ||
        (typeof row.prompt === 'string' && stripUserInputTags(row.prompt)) ||
        `เซสชัน ${row.sessionId.slice(0, 12)}`
      const updatedMs = parseSessionTimeMs(row.updatedAt, row.endedAt, row.startedAt)
      const createdMs = parseSessionTimeMs(row.startedAt, row.updatedAt)
      const updatedIso =
        updatedMs > 0
          ? new Date(updatedMs).toISOString()
          : row.updatedAt || row.endedAt || row.startedAt || null
      const createdIso = createdMs > 0 ? new Date(createdMs).toISOString() : row.startedAt ?? null
      const status = typeof row.status === 'string' ? row.status : ''
      return {
        id: row.sessionId,
        cwd: row.cwd || row.workspaceRoot || '',
        title: title.slice(0, 96),
        preview: status ? `สถานะ ${status}` : 'เซสชันที่บันทึกไว้',
        createdAt: createdIso,
        updatedAt: updatedIso,
        mtimeMs: updatedMs || createdMs || Date.now()
      }
    })
    mapped.sort((a, b) => b.mtimeMs - a.mtimeMs)
    return mapped
  }

  async deleteHistory(sessionId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      ensureSdkDataDir()
      process.env.CLINE_DATA_DIR = agentkidClineSdkDataDir()
      if (!this.core) {
        const sdk = await import('@cline/sdk')
        this.core = await sdk.ClineCore.create({
          clientName: 'agentkid',
          backendMode: 'local'
        })
      }
      const ok = await this.core.delete(sessionId)
      if (!ok) return { ok: false, error: 'ไม่พบเซสชันนี้ในคลัง' }
      return { ok: true }
    } catch {
      return { ok: false, error: 'ลบเซสชันไม่สำเร็จ' }
    }
  }

  private async disposeAsync(tabId: string): Promise<void> {
    this.ensureEpoch.set(tabId, (this.ensureEpoch.get(tabId) || 0) + 1)
    const slot = this.tabs.get(tabId)
    // Drop the slot synchronously so a remounted ensure does not race on a dying session.
    this.tabs.delete(tabId)
    if (!slot) return
    if (slot.sessionId && this.core) {
      try {
        await this.core.stop(slot.sessionId)
      } catch {
        /* ignore */
      }
    }
    for (const [id, waiter] of this.approvalWaiters) {
      if (waiter.tabId === tabId) {
        waiter.resolve(false)
        this.approvalWaiters.delete(id)
      }
    }
  }

  dispose(tabId: string): void {
    void this.disposeAsync(tabId)
  }

  disposeAll(): void {
    for (const id of [...this.tabs.keys()]) this.dispose(id)
    if (this.globalUnsubscribe) {
      try {
        this.globalUnsubscribe()
      } catch {
        /* ignore */
      }
      this.globalUnsubscribe = null
    }
    if (this.core) {
      void this.core.dispose().catch(() => undefined)
      this.core = null
      this.corePromise = null
    }
  }
}
