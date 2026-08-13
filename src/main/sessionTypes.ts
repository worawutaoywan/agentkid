/** Shared session list shape for SDK archives + AGENTKID overlays. */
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
  /** AGENTKID Archive project group (optional overlay). */
  archiveProjectId?: string | null
}
