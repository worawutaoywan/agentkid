/** Shared prompt paste → attach files (workspace + companion). */

export function collectFilePathsFromDataTransfer(dt: DataTransfer | null | undefined): string[] {
  if (!dt) return []
  const out: string[] = []
  const seen = new Set<string>()
  const pushPath = (raw: string) => {
    const p = String(raw ?? '').trim()
    if (!p || seen.has(p)) return
    seen.add(p)
    out.push(p)
  }
  if (dt.items?.length) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i]
      if (!item || item.kind !== 'file') continue
      const file = item.getAsFile()
      if (file) pushPath(window.claia.sources.pathForFile(file))
    }
  }
  if (!out.length && dt.files?.length) {
    for (const file of Array.from(dt.files)) {
      pushPath(window.claia.sources.pathForFile(file))
    }
  }
  return out.filter(Boolean)
}

export type PromptPasteResult =
  | { kind: 'files'; paths: string[] }
  | { kind: 'text'; text: string }
  | { kind: 'none' }

export type PromptPasteSync = {
  /** Captured synchronously from the paste event (clipboardData dies after await). */
  text?: string
  files?: string[]
  types?: string[]
}

function textLooksLikeOnlyFilePaths(text: string, paths: string[]): boolean {
  const t = text.trim()
  if (!t) return true
  if (/^file:\/\//i.test(t)) return true
  if (paths.some((p) => t === p || t.includes(p))) return true
  // Single absolute path line(s)
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length && lines.every((l) => l.startsWith('/') || /^[A-Za-z]:[\\/]/.test(l))) {
    return true
  }
  return false
}

/**
 * Resolve paste into file attachments (Finder/Explorer copy, drop-style files,
 * clipboard image) or plain text.
 *
 * Priority: event files → OS file paths (when not also rich text) → plain text → image.
 * Never let a clipboard image thumbnail steal a text paste.
 */
export async function resolvePromptPaste(
  clipboardData: DataTransfer | null | undefined,
  sync: PromptPasteSync = {}
): Promise<PromptPasteResult> {
  try {
    const fromEvent =
      sync.files && sync.files.length
        ? sync.files.filter(Boolean)
        : collectFilePathsFromDataTransfer(clipboardData)
    if (fromEvent.length) return { kind: 'files', paths: fromEvent }

    const syncText =
      typeof sync.text === 'string'
        ? sync.text
        : clipboardData?.getData('text/plain') || ''

    let fromOs: string[] = []
    try {
      fromOs = (await window.claia.clipboard.readFilePaths()) || []
    } catch {
      fromOs = []
    }
    fromOs = fromOs.filter(Boolean)

    if (fromOs.length && textLooksLikeOnlyFilePaths(syncText, fromOs)) {
      return { kind: 'files', paths: fromOs }
    }

    // Prefer real text over image previews (rich copy often includes both).
    let text = syncText
    if (!text) {
      try {
        text = (await window.claia.clipboard.readText()) || ''
      } catch {
        text = ''
      }
    }
    if (text) return { kind: 'text', text }

    // Image-only clipboard (screenshot copy with no text).
    try {
      const image = await window.claia.clipboard.readImage()
      if (image?.base64Data) {
        const saved = await window.claia.clipboard.saveImageTemp(image.base64Data)
        if (saved) return { kind: 'files', paths: [saved] }
      }
    } catch {
      /* ignore */
    }

    return { kind: 'none' }
  } catch {
    // Last resort: try to recover plain text so paste never fully dies.
    try {
      const text =
        sync.text ||
        clipboardData?.getData('text/plain') ||
        (await window.claia.clipboard.readText()) ||
        ''
      if (text) return { kind: 'text', text }
    } catch {
      /* ignore */
    }
    return { kind: 'none' }
  }
}

/** Capture paste payload before any await (Electron clears clipboardData). */
export function capturePasteSync(clipboardData: DataTransfer | null | undefined): PromptPasteSync {
  return {
    text: clipboardData?.getData('text/plain') || '',
    files: collectFilePathsFromDataTransfer(clipboardData),
    types: clipboardData ? [...clipboardData.types] : []
  }
}
