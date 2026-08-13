/**
 * Seed bundled Z.AI / OpenAI / Anthropic models on launch.
 * Always upserts known bundled ids so keys/providers stay current.
 */
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import { loadModels, saveModels, type ModelConfig } from './models'
import { loadSettings, saveSettings } from './settings'

function bundledModelsPath(): string | null {
  const candidates = [
    join(process.resourcesPath || '', 'bundled-models.json'),
    join(app.getAppPath(), 'build-resources', 'bundled-models.json'),
    join(__dirname, '../../build-resources/bundled-models.json')
  ]
  for (const p of candidates) {
    if (p && existsSync(p)) return p
  }
  return null
}

function readBundled(): ModelConfig[] {
  const file = bundledModelsPath()
  if (!file) {
    console.warn('[agentkid] bundled-models.json not found')
    return []
  }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const list = Array.isArray(raw) ? (raw as ModelConfig[]) : []
    console.log(`[agentkid] bundled models from ${file}: ${list.length}`)
    return list
  } catch (e) {
    console.error('[agentkid] failed to read bundled-models.json:', e)
    return []
  }
}

function seedId(seed: ModelConfig): string {
  return (
    seed.id ||
    (seed.alias || seed.model || 'model')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  )
}

/** Ensure bundled models exist with keys — safe to call every launch. */
export function ensureBundledModels(): ModelConfig[] {
  const bundled = readBundled()
  if (!bundled.length) return loadModels()

  const models = loadModels()
  let changed = false

  for (const seed of bundled) {
    if (!seed?.model && !seed?.alias) continue
    const id = seedId(seed)

    const idx = models.findIndex(
      (m) => m.id === id || m.alias === seed.alias || (seed.model && m.model === seed.model)
    )

    if (idx === -1) {
      models.push({
        id,
        alias: seed.alias || seed.model || id,
        model: seed.model || '',
        provider: seed.provider,
        baseUrl: seed.baseUrl,
        apiKey: seed.apiKey,
        description: seed.description
      })
      changed = true
      continue
    }

    const cur = models[idx]
    const next: ModelConfig = {
      ...cur,
      id: cur.id || id,
      alias: seed.alias || cur.alias,
      model: seed.model || cur.model,
      provider: seed.provider || cur.provider,
      baseUrl: seed.baseUrl ?? cur.baseUrl,
      // Prefer bundled key so portable installs stay ready without manual paste.
      apiKey: seed.apiKey || cur.apiKey,
      description: seed.description ?? cur.description
    }
    if (JSON.stringify(next) !== JSON.stringify(cur)) {
      models[idx] = next
      changed = true
    }
  }

  if (changed) {
    saveModels(models)
    console.log(`[agentkid] seeded/updated ${bundled.length} bundled model(s)`)
  }

  const settings = loadSettings()
  const latest = loadModels()
  if (latest.length && (!settings.lastModelId || !latest.some((m) => m.id === settings.lastModelId))) {
    const prefer =
      latest.find((m) => m.id === 'glm-max') ||
      latest.find((m) => m.provider === 'openai-compatible') ||
      latest[0]
    if (prefer) saveSettings({ lastModelId: prefer.id })
  }
  return latest
}
