import type { SessionSummary } from './sessionTypes'
import { agentkidClineSdkDataDir, type ClineTabManager } from './clineEngine'

export const CLINE_SDK_PROJECT_KEY = 'cline-sdk'

export async function listClineSdkSessionsForCwd(
  manager: ClineTabManager,
  cwd: string,
  limit = 40
): Promise<SessionSummary[]> {
  const all = await listRecentClineSdkSessions(manager, Math.max(limit * 3, 80))
  const norm = cwd.replace(/\\/g, '/').replace(/\/+$/, '')
  return all.filter((s) => s.cwd.replace(/\\/g, '/').replace(/\/+$/, '') === norm).slice(0, limit)
}

export async function listRecentClineSdkSessions(
  manager: ClineTabManager,
  limit = 60
): Promise<SessionSummary[]> {
  void agentkidClineSdkDataDir()
  const rows = await manager.listHistory(Math.max(limit, 60))
  const mapped = rows.map((row) => ({
    id: row.id,
    cwd: row.cwd,
    projectKey: CLINE_SDK_PROJECT_KEY,
    title: row.title,
    preview: row.preview,
    userTurns: 0,
    assistantTurns: 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    mtimeMs: row.mtimeMs,
    sizeBytes: 0
  }))
  mapped.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return mapped.slice(0, limit)
}
