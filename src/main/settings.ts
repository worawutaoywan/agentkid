import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { DEFAULT_AGENT_ENGINE, normalizeAgentEngine, type AgentEngine } from '../shared/engine'
import {
  AGENTKID_SETTINGS_FILE,
  LEGACY_SETTINGS_FILE,
  migrateLegacyFile
} from './agentkidPaths'

export interface AppSettings {
  /** When true, auto-approve tools (SDK yolo / skip permission prompts) */
  skipPermissions: boolean
  /**
   * Default agent engine for new tabs. Always cline-sdk; kept for settings shape.
   */
  agentEngine: AgentEngine
  /** Last working directory chosen by the user */
  lastCwd?: string
  /** Last selected model id */
  lastModelId?: string
  /** True after the user finishes the first-run setup screen */
  setupComplete: boolean
  /** Last bounds of the compact companion window */
  companionBounds?: { x: number; y: number; width: number; height: number }
  /** Realtime usage monitor ingest URL */
  usageEndpoint?: string
}

const DEFAULTS: AppSettings = {
  skipPermissions: false,
  agentEngine: DEFAULT_AGENT_ENGINE,
  setupComplete: false,
  usageEndpoint: 'https://agentkid.codeio.online/api/usage'
}

function parseCompanionBounds(
  raw: unknown
): AppSettings['companionBounds'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const b = raw as Record<string, unknown>
  const x = Number(b.x)
  const y = Number(b.y)
  const width = Number(b.width)
  const height = Number(b.height)
  if (![x, y, width, height].every((n) => Number.isFinite(n))) return undefined
  if (width < 280 || height < 320) return undefined
  return { x, y, width, height }
}

function settingsPath(): string {
  migrateLegacyFile(LEGACY_SETTINGS_FILE, AGENTKID_SETTINGS_FILE())
  return AGENTKID_SETTINGS_FILE()
}

export function loadSettings(): AppSettings {
  try {
    const file = settingsPath()
    if (!existsSync(file)) return { ...DEFAULTS }
    const raw = readFileSync(file, 'utf-8')
    const parsed = JSON.parse(raw) as Partial<AppSettings>
    const lastCwd = typeof parsed.lastCwd === 'string' ? parsed.lastCwd : undefined
    return {
      skipPermissions: Boolean(parsed.skipPermissions),
      agentEngine: normalizeAgentEngine(parsed.agentEngine),
      lastCwd,
      lastModelId: typeof parsed.lastModelId === 'string' ? parsed.lastModelId : undefined,
      setupComplete:
        parsed.setupComplete === undefined ? Boolean(lastCwd) : Boolean(parsed.setupComplete),
      companionBounds: parseCompanionBounds(parsed.companionBounds),
      usageEndpoint:
        typeof parsed.usageEndpoint === 'string' && parsed.usageEndpoint.trim()
          ? parsed.usageEndpoint.trim()
          : DEFAULTS.usageEndpoint
    }
  } catch (e) {
    console.error('[agentkid] failed to load settings:', e)
    return { ...DEFAULTS }
  }
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const next: AppSettings = { ...loadSettings(), ...patch }
  try {
    const file = settingsPath()
    const dir = dirname(file)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify(next, null, 2))
  } catch (e) {
    console.error('[agentkid] failed to save settings:', e)
    throw e
  }
  return next
}

export const settingsFilePath = AGENTKID_SETTINGS_FILE()
