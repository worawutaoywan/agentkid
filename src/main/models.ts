// Model registry — stored under ~/.agentkid/models.json
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { dirname } from 'path'
import {
  AGENTKID_MODELS_FILE,
  LEGACY_MODELS_FILE,
  migrateLegacyFile
} from './agentkidPaths'
import {
  normalizeModelProvider,
  type ModelProviderId
} from '../shared/modelProvider'

export type { ModelProviderId }

export interface ModelConfig {
  id: string
  alias: string
  model: string
  /** SDK provider — defaults to anthropic for legacy rows. */
  provider?: ModelProviderId
  baseUrl?: string
  apiKey?: string
  description?: string
}

function modelsPath(): string {
  migrateLegacyFile(LEGACY_MODELS_FILE, AGENTKID_MODELS_FILE())
  return AGENTKID_MODELS_FILE()
}

function cleanModelAlias(alias: string): string {
  return alias
    .replace(/\s*\(\s*ModelHarbor\s*\)/gi, '')
    .trim() || alias
}

/** Strip paste junk that makes OpenAI/Anthropic reject an otherwise valid key. */
function sanitizeApiKey(raw: string | undefined): string | undefined {
  if (raw == null) return undefined
  const cleaned = String(raw)
    .replace(/^\uFEFF/, '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, '')
    .trim()
  return cleaned || undefined
}

function normalizeModelRow(m: ModelConfig): ModelConfig {
  return {
    ...m,
    alias: cleanModelAlias(m.alias || m.model || m.id),
    provider: normalizeModelProvider(m.provider),
    apiKey: sanitizeApiKey(m.apiKey)
  }
}

export function loadModels(): ModelConfig[] {
  try {
    const file = modelsPath()
    if (!existsSync(file)) {
      const dir = dirname(file)
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      writeFileSync(file, JSON.stringify([], null, 2))
      return []
    }
    const raw = readFileSync(file, 'utf-8')
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return (parsed as ModelConfig[]).map(normalizeModelRow)
  } catch (e) {
    console.error('[agentkid] failed to load models:', e)
    return []
  }
}

export function saveModels(models: ModelConfig[]): void {
  try {
    const file = modelsPath()
    const dir = dirname(file)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify(models.map(normalizeModelRow), null, 2))
  } catch (e) {
    console.error('[agentkid] failed to save models:', e)
    throw e
  }
}

export function addModel(model: Omit<ModelConfig, 'id'>): ModelConfig {
  const models = loadModels()
  const id =
    model.alias
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || `model-${Date.now()}`
  const base = id
  let unique = base
  let n = 2
  while (models.some((m) => m.id === unique)) {
    unique = `${base}-${n++}`
  }
  const newModel: ModelConfig = normalizeModelRow({
    ...model,
    id: unique,
    apiKey: sanitizeApiKey(model.apiKey)
  })
  saveModels([...models, newModel])
  return newModel
}

export function updateModel(id: string, patch: Partial<Omit<ModelConfig, 'id'>>): ModelConfig | null {
  const models = loadModels()
  const idx = models.findIndex((m) => m.id === id)
  if (idx === -1) return null
  const nextPatch = { ...patch }
  if ('apiKey' in nextPatch) nextPatch.apiKey = sanitizeApiKey(nextPatch.apiKey)
  models[idx] = normalizeModelRow({ ...models[idx], ...nextPatch })
  saveModels(models)
  return models[idx]
}

export function deleteModel(id: string): void {
  const models = loadModels().filter((m) => m.id !== id)
  saveModels(models)
}

export function getModelById(id: string | null | undefined): ModelConfig | null {
  const key = String(id ?? '').trim()
  if (!key) return null
  return loadModels().find((m) => m.id === key) ?? null
}

/** First non-empty API key from the AGENTKID model registry. */
export function readRegistryApiKey(): string | undefined {
  for (const m of loadModels()) {
    const key = m.apiKey?.trim()
    if (key) return key
  }
  return undefined
}

export function hasConfiguredApiKey(): boolean {
  return Boolean(readRegistryApiKey())
}

export const modelsFilePath = AGENTKID_MODELS_FILE()
