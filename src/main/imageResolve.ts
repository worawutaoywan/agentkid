import { existsSync, readFileSync } from 'fs'
import { extname } from 'path'

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.jfi': 'image/jpeg',
  '.jpe': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff'
}

export function mimeFromPath(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  return MIME_BY_EXT[ext] ?? 'application/octet-stream'
}

export function isLikelyImagePath(filePath: string): boolean {
  return mimeFromPath(filePath).startsWith('image/')
}

/** Read a local image into base64 for safe display in the renderer (avoids file:// blocks). */
export function readImageAsBase64(
  filePath: string
): { base64Data: string; mimeType: string; path: string } | null {
  const path = String(filePath ?? '').trim()
  if (!path || !existsSync(path)) return null
  try {
    const buf = readFileSync(path)
    if (!buf.length) return null
    const mimeType = mimeFromPath(path)
    // JFIF and unknown image-like extensions: default to jpeg if not mapped as image/*
    const safeMime = mimeType.startsWith('image/') ? mimeType : 'image/jpeg'
    return {
      base64Data: buf.toString('base64'),
      mimeType: safeMime,
      path
    }
  } catch {
    return null
  }
}
