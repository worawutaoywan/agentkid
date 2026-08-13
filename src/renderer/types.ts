export interface ImagePayload {
  path?: string
  url?: string
  base64Data?: string
  mimeType?: string
  caption?: string
  width?: number | string
}

export interface ModelConfig {
  id: string
  alias: string
  model: string
  provider?: import('../shared/modelProvider').ModelProviderId
  baseUrl?: string
  apiKey?: string
  description?: string
}

export type { AgentEngine } from '../shared/engine'

export interface AppSettings {
  skipPermissions: boolean
  agentEngine: import('../shared/engine').AgentEngine
  lastCwd?: string
  lastModelId?: string
  setupComplete: boolean
  companionBounds?: { x: number; y: number; width: number; height: number }
}

export interface SessionSummary {
  id: string
  cwd: string
  projectKey: string
  title: string
  preview: string
  userTurns: number
  assistantTurns: number
  createdAt: string | null
  updatedAt: string | null
  mtimeMs: number
  sizeBytes: number
  /** AGENTKID Archive project group (optional). */
  archiveProjectId?: string | null
}

export interface ArchiveProject {
  id: string
  name: string
  createdAt: string
  updatedAt: string
}

export interface KnowledgeSource {
  id: string
  path: string
  kind: 'file' | 'directory' | 'url'
  label: string
  addedAt: string
}

export interface AddSourcesResult {
  sources: KnowledgeSource[]
  added: KnowledgeSource[]
  rejected: { path: string; reason: string }[]
}
