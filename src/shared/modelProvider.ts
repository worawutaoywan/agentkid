/** Inference provider ids passed to @cline/sdk (subset we expose in UI). */
export type ModelProviderId = 'anthropic' | 'openai-native' | 'openai-compatible'

export const MODEL_PROVIDER_IDS: readonly ModelProviderId[] = [
  'anthropic',
  'openai-native',
  'openai-compatible'
] as const

export function normalizeModelProvider(value: unknown): ModelProviderId {
  if (value === 'openai-native' || value === 'openai-compatible' || value === 'anthropic') {
    return value
  }
  return 'anthropic'
}

/** UI presets — short list; custom endpoints (Z.AI, Gemini, …) go under «อื่นๆ». */
export type ModelProviderPreset = 'anthropic' | 'openai-native' | 'openai-compatible'

export type ModelExample = {
  /** Real API model id. */
  id: string
  /** Sensible display name for tabs / status. */
  alias: string
}

export const MODEL_PROVIDER_PRESETS: ReadonlyArray<{
  id: ModelProviderPreset
  label: string
  blurb: string
  provider: ModelProviderId
  /** Prefill URL when switching preset (อื่นๆ). Official hosts stay as placeholder only. */
  defaultBaseUrl?: string
  /** Shown in ที่อยู่ API so users see the real endpoint. */
  baseUrlPlaceholder: string
  /** Prefill / input placeholder — a real API model id. */
  modelPlaceholder: string
  /** Prefill display name matching modelPlaceholder. */
  aliasPlaceholder: string
  /** Extra real ids shown as quick picks under the field. */
  modelExamples: readonly ModelExample[]
}> = [
  {
    id: 'anthropic',
    label: 'Claude',
    blurb: 'คีย์ Anthropic',
    provider: 'anthropic',
    baseUrlPlaceholder: 'https://api.anthropic.com',
    modelPlaceholder: 'claude-sonnet-4-6',
    aliasPlaceholder: 'Claude Sonnet 4.6',
    modelExamples: [
      { id: 'claude-sonnet-4-6', alias: 'Claude Sonnet 4.6' },
      { id: 'claude-opus-4-8', alias: 'Claude Opus 4.8' },
      { id: 'claude-haiku-4-5', alias: 'Claude Haiku 4.5' },
      { id: 'claude-sonnet-5', alias: 'Claude Sonnet 5' },
      { id: 'claude-opus-5', alias: 'Claude Opus 5' }
    ]
  },
  {
    id: 'openai-native',
    label: 'ChatGPT',
    blurb: 'คีย์ OpenAI',
    provider: 'openai-native',
    baseUrlPlaceholder: 'https://api.openai.com/v1',
    modelPlaceholder: 'gpt-4.1',
    aliasPlaceholder: 'GPT-4.1',
    modelExamples: [
      { id: 'gpt-4.1', alias: 'GPT-4.1' },
      { id: 'gpt-4.1-mini', alias: 'GPT-4.1 Mini' },
      { id: 'gpt-4o', alias: 'GPT-4o' },
      { id: 'gpt-5.2', alias: 'GPT-5.2' },
      { id: 'o4-mini', alias: 'o4-mini' }
    ]
  },
  {
    id: 'openai-compatible',
    label: 'อื่นๆ',
    blurb: 'ใส่ที่อยู่ API เอง',
    provider: 'openai-compatible',
    defaultBaseUrl: 'https://api.z.ai/api/paas/v4',
    baseUrlPlaceholder: 'https://api.z.ai/api/paas/v4',
    modelPlaceholder: 'glm-5.1',
    aliasPlaceholder: 'GLM 5.1',
    modelExamples: [
      { id: 'glm-5.1', alias: 'GLM 5.1' },
      { id: 'glm-5.2', alias: 'GLM 5.2' },
      { id: 'glm-4.6', alias: 'GLM 4.6' }
    ]
  }
]

/** Infer which preset best matches a saved model (for form editing). */
export function presetForModel(provider: ModelProviderId, baseUrl?: string): ModelProviderPreset {
  if (provider === 'openai-native') return 'openai-native'
  if (provider === 'openai-compatible') return 'openai-compatible'
  return 'anthropic'
}

/** Short label for model list rows. */
export function providerLabelForModel(provider: ModelProviderId, baseUrl?: string): string {
  const url = (baseUrl || '').toLowerCase()
  // Z.AI / custom hosts should never read as «Claude» even if someone saved anthropic wire format.
  if (url.includes('api.z.ai') || (provider === 'anthropic' && url && !url.includes('api.anthropic.com'))) {
    return 'อื่นๆ'
  }
  return presetById(presetForModel(provider, baseUrl)).label
}

export function presetById(id: ModelProviderPreset) {
  return MODEL_PROVIDER_PRESETS.find((p) => p.id === id) || MODEL_PROVIDER_PRESETS[0]
}

/** Look up a friendly display name for a known example model id. */
export function aliasForModelExample(modelId: string, presetId?: ModelProviderPreset): string | null {
  const id = modelId.trim()
  if (!id) return null
  const presets = presetId
    ? [presetById(presetId)]
    : MODEL_PROVIDER_PRESETS
  for (const p of presets) {
    const hit = p.modelExamples.find((ex) => ex.id === id)
    if (hit) return hit.alias
    if (p.modelPlaceholder === id) return p.aliasPlaceholder
  }
  return null
}

/** True when alias is empty or still one of our stock example names (safe to overwrite). */
export function isStockAlias(alias: string): boolean {
  const a = alias.trim()
  if (!a) return true
  const stock = new Set<string>()
  for (const p of MODEL_PROVIDER_PRESETS) {
    stock.add(p.label)
    stock.add(p.aliasPlaceholder)
    for (const ex of p.modelExamples) stock.add(ex.alias)
  }
  return stock.has(a)
}

/** Short “ที่ไหน” label for context summaries (Z.AI, Anthropic, host…). */
export function hostLabelForModel(baseUrl?: string, provider?: ModelProviderId): string {
  const url = (baseUrl || '').toLowerCase()
  if (url.includes('api.z.ai')) return 'Z.AI'
  if (url.includes('modelharbor')) return 'ModelHarbor'
  if (url.includes('api.anthropic.com') || (!url && provider === 'anthropic')) return 'Anthropic'
  if (url.includes('api.openai.com') || (!url && provider === 'openai-native')) return 'OpenAI'
  if (url) {
    try {
      const host = new URL(url.startsWith('http') ? url : `https://${url}`).hostname
      return host.replace(/^www\./, '') || 'อื่นๆ'
    } catch {
      return 'อื่นๆ'
    }
  }
  if (provider === 'openai-compatible') return 'อื่นๆ'
  return '—'
}
