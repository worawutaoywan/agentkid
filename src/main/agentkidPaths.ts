/**
 * AGENTKID home data — independent of Claude Code (~/.claude).
 * Legacy files under ~/.claude are migrated once on first read.
 */
import { copyFileSync, existsSync, mkdirSync, renameSync } from 'fs'
import { dirname, join } from 'path'
import { homedir } from 'os'

export function agentkidHomeDir(): string {
  return join(homedir(), '.agentkid')
}

export function ensureAgentkidHome(): string {
  const dir = agentkidHomeDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

/** One-time copy (or rename) from a Claude-era path into ~/.agentkid. */
export function migrateLegacyFile(legacyPath: string, nextPath: string): void {
  if (existsSync(nextPath) || !existsSync(legacyPath)) return
  const dir = dirname(nextPath)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  try {
    renameSync(legacyPath, nextPath)
  } catch {
    try {
      copyFileSync(legacyPath, nextPath)
    } catch (e) {
      console.error('[agentkid] migrate failed:', legacyPath, '→', nextPath, e)
    }
  }
}

export const AGENTKID_SETTINGS_FILE = () => join(ensureAgentkidHome(), 'settings.json')
export const AGENTKID_MODELS_FILE = () => join(ensureAgentkidHome(), 'models.json')
export const AGENTKID_SOURCES_FILE = () => join(ensureAgentkidHome(), 'sources.json')
export const AGENTKID_ARCHIVE_PROJECTS_FILE = () =>
  join(ensureAgentkidHome(), 'archive-projects.json')

/** Legacy paths (pre-separation). */
export const LEGACY_CLAUDE_DIR = join(homedir(), '.claude')
export const LEGACY_SETTINGS_FILE = join(LEGACY_CLAUDE_DIR, 'agentkid-settings.json')
export const LEGACY_MODELS_FILE = join(LEGACY_CLAUDE_DIR, 'cliai-models.json')
export const LEGACY_SOURCES_FILE = join(LEGACY_CLAUDE_DIR, 'agentkid-sources.json')
