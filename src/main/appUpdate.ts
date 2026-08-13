/**
 * Soft update check against agentkid.codeio.online.
 * Full silent OTA (electron-updater) needs code signing / notarization — deferred.
 */
import { app } from 'electron'

const DEFAULT_VERSION_URL = 'https://agentkid.codeio.online/api/app-version'
const DEFAULT_DOWNLOAD_URL = 'https://agentkid.codeio.online/download'

export type AppUpdateInfo = {
  current: string
  latest: string
  updateAvailable: boolean
  downloadUrl: string
  notes?: string
  releasedAt?: string
  error?: string
}

function versionUrl(): string {
  return process.env.AGENTKID_VERSION_URL?.trim() || DEFAULT_VERSION_URL
}

/** Compare semver-ish strings (major.minor.patch[+prerelease ignored for now]). */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    String(v || '')
      .trim()
      .replace(/^v/i, '')
      .split(/[.+-]/)
      .slice(0, 3)
      .map((n) => {
        const x = parseInt(n, 10)
        return Number.isFinite(x) ? x : 0
      })
  const aa = parse(a)
  const bb = parse(b)
  for (let i = 0; i < 3; i++) {
    const d = (aa[i] ?? 0) - (bb[i] ?? 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}

export async function checkForAppUpdate(): Promise<AppUpdateInfo> {
  const current = app.getVersion()
  const base: AppUpdateInfo = {
    current,
    latest: current,
    updateAvailable: false,
    downloadUrl: DEFAULT_DOWNLOAD_URL
  }
  try {
    const res = await fetch(versionUrl(), {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': `AGENTKID/${current}` },
      signal: AbortSignal.timeout(12_000)
    })
    if (!res.ok) {
      return { ...base, error: `version check HTTP ${res.status}` }
    }
    const body = (await res.json()) as {
      version?: string
      latest?: string
      downloadUrl?: string
      url?: string
      notes?: string
      releasedAt?: string
    }
    const latest = String(body.version || body.latest || '').trim()
    if (!latest) return { ...base, error: 'empty version from server' }
    const downloadUrl = String(body.downloadUrl || body.url || DEFAULT_DOWNLOAD_URL).trim()
    return {
      current,
      latest,
      updateAvailable: compareSemver(latest, current) > 0,
      downloadUrl: downloadUrl || DEFAULT_DOWNLOAD_URL,
      notes: body.notes ? String(body.notes) : undefined,
      releasedAt: body.releasedAt ? String(body.releasedAt) : undefined
    }
  } catch (e) {
    return {
      ...base,
      error: e instanceof Error ? e.message : String(e)
    }
  }
}
