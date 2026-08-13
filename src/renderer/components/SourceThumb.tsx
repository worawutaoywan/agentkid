import { useEffect, useState } from 'react'
import { PANEL, PANEL_FONT } from '../panelChrome'
import type { KnowledgeSource } from '../types'

const FONT = PANEL_FONT
const C = PANEL

export type ThumbSize = 'md' | 'sm'

const SIZE: Record<ThumbSize, { w: number; h: number; band: number; font: number }> = {
  md: { w: 40, h: 48, band: 16, font: 8 },
  sm: { w: 28, h: 34, band: 12, font: 7 }
}

export function fileExt(path: string): string {
  const base = path.split(/[/\\]/).pop() || ''
  const i = base.lastIndexOf('.')
  if (i <= 0) return ''
  return base.slice(i).toLowerCase()
}

export const IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.jfif',
  '.jfi',
  '.jpe',
  '.gif',
  '.webp',
  '.bmp',
  '.svg',
  '.tif',
  '.tiff'
])

/** Cursor-like file-type colors for document thumbnails. */
export function thumbStyleForExt(ext: string): { band: string; label: string; fg: string } {
  if (ext === '.pdf') return { band: '#c45c4a', label: 'PDF', fg: '#fff' }
  if (ext === '.doc' || ext === '.docx' || ext === '.dot' || ext === '.dotx' || ext === '.odt') {
    return { band: '#2b579a', label: ext === '.doc' ? 'DOC' : ext === '.odt' ? 'ODT' : 'DOCX', fg: '#fff' }
  }
  if (ext === '.xls' || ext === '.xlsx' || ext === '.xlsm' || ext === '.xlsb' || ext === '.ods') {
    return { band: '#217346', label: ext === '.xls' ? 'XLS' : ext === '.ods' ? 'ODS' : 'XLSX', fg: '#fff' }
  }
  if (ext === '.ppt' || ext === '.pptx' || ext === '.pps' || ext === '.ppsx' || ext === '.odp') {
    return { band: '#c43e1c', label: ext === '.ppt' ? 'PPT' : ext === '.odp' ? 'ODP' : 'PPTX', fg: '#fff' }
  }
  if (ext === '.md' || ext === '.markdown') return { band: '#5b6b8a', label: 'MD', fg: '#fff' }
  if (ext === '.json' || ext === '.jsonl') return { band: '#b8860b', label: 'JSON', fg: '#141416' }
  if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx') {
    return { band: '#3178c6', label: ext.replace('.', '').toUpperCase().slice(0, 4), fg: '#fff' }
  }
  if (ext === '.py') return { band: '#3776ab', label: 'PY', fg: '#fff' }
  if (ext === '.csv' || ext === '.tsv') return { band: '#3d7a5a', label: 'CSV', fg: '#fff' }
  if (ext === '.txt' || ext === '.text' || ext === '.log') {
    return { band: '#6b6b76', label: 'TXT', fg: '#fff' }
  }
  const bare = ext.replace('.', '').toUpperCase().slice(0, 4) || 'FILE'
  return { band: '#8a7355', label: bare, fg: '#fff' }
}

export function FileTypeThumb({ ext, size = 'md' }: { ext: string; size?: ThumbSize }) {
  const dim = SIZE[size]
  const style = thumbStyleForExt(ext)
  return (
    <div
      aria-hidden
      style={{
        width: dim.w,
        height: dim.h,
        borderRadius: size === 'sm' ? 5 : 6,
        background: 'linear-gradient(180deg, #f4f2ec 0%, #e8e4da 100%)',
        border: '1px solid rgba(255,255,255,0.08)',
        boxShadow: '0 1px 3px rgba(0,0,0,0.35)',
        overflow: 'hidden',
        position: 'relative',
        flexShrink: 0
      }}
    >
      <div
        style={{
          height: dim.band,
          background: style.band,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: dim.font,
          fontWeight: 800,
          letterSpacing: '0.06em',
          color: style.fg,
          fontFamily: FONT
        }}
      >
        {style.label}
      </div>
      <div
        style={{
          position: 'absolute',
          right: 0,
          top: 0,
          width: size === 'sm' ? 8 : 10,
          height: size === 'sm' ? 8 : 10,
          background: 'linear-gradient(135deg, transparent 50%, rgba(0,0,0,0.12) 50%)'
        }}
      />
      {size === 'md' ? (
        <>
          <div
            style={{
              margin: '8px 6px 0',
              height: 3,
              borderRadius: 1,
              background: 'rgba(0,0,0,0.12)'
            }}
          />
          <div
            style={{
              margin: '4px 6px 0',
              height: 3,
              width: '70%',
              borderRadius: 1,
              background: 'rgba(0,0,0,0.1)'
            }}
          />
          <div
            style={{
              margin: '4px 6px 0',
              height: 3,
              width: '55%',
              borderRadius: 1,
              background: 'rgba(0,0,0,0.08)'
            }}
          />
        </>
      ) : (
        <>
          <div
            style={{
              margin: '5px 4px 0',
              height: 2,
              borderRadius: 1,
              background: 'rgba(0,0,0,0.12)'
            }}
          />
          <div
            style={{
              margin: '3px 4px 0',
              height: 2,
              width: '65%',
              borderRadius: 1,
              background: 'rgba(0,0,0,0.1)'
            }}
          />
        </>
      )}
    </div>
  )
}

function FolderThumb({ size = 'md' }: { size?: ThumbSize }) {
  const dim = SIZE[size]
  const scale = size === 'sm' ? 0.72 : 1
  return (
    <div
      aria-hidden
      style={{
        width: dim.w,
        height: dim.h,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0
      }}
    >
      <svg
        width={36 * scale}
        height={30 * scale}
        viewBox="0 0 36 30"
        fill="none"
      >
        <path
          d="M2 8.5h10l2.2 2.2H34v14.3a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.5Z"
          fill="#c4a574"
          fillOpacity="0.35"
          stroke="#c4a574"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M2 11h32v12.5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V11Z"
          fill="#c4a574"
          fillOpacity="0.55"
        />
      </svg>
    </div>
  )
}

function UrlThumb({ size = 'md' }: { size?: ThumbSize }) {
  const dim = SIZE[size]
  return (
    <div
      aria-hidden
      style={{
        width: dim.w,
        height: dim.h,
        borderRadius: size === 'sm' ? 5 : 6,
        background: C.accentDim,
        border: `1px solid ${C.accentBorder}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        color: C.accent
      }}
    >
      <svg width={size === 'sm' ? 14 : 18} height={size === 'sm' ? 14 : 18} viewBox="0 0 16 16" fill="none">
        <path
          d="M6.2 9.8a3.2 3.2 0 0 0 4.5 0l1.6-1.6a3.2 3.2 0 0 0-4.5-4.5L7 4.5"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
        <path
          d="M9.8 6.2a3.2 3.2 0 0 0-4.5 0L3.7 7.8a3.2 3.2 0 1 0 4.5 4.5L9 11.5"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </svg>
    </div>
  )
}

function ImageThumb({ path, size = 'md' }: { path: string; size?: ThumbSize }) {
  const dim = SIZE[size]
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    void window.claia.images.read(path).then((r) => {
      if (cancelled || !r?.base64Data) return
      setSrc(`data:${r.mimeType};base64,${r.base64Data}`)
    })
    return () => {
      cancelled = true
    }
  }, [path])

  if (!src) {
    return <FileTypeThumb ext={fileExt(path) || '.png'} size={size} />
  }
  return (
    <div
      aria-hidden
      style={{
        width: dim.w,
        height: dim.h,
        borderRadius: size === 'sm' ? 5 : 6,
        overflow: 'hidden',
        border: `1px solid ${C.line}`,
        background: '#0c0c0e',
        flexShrink: 0,
        boxShadow: '0 1px 3px rgba(0,0,0,0.35)'
      }}
    >
      <img
        src={src}
        alt=""
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
      />
    </div>
  )
}

export function SourceThumb({
  source,
  size = 'md'
}: {
  source: KnowledgeSource
  size?: ThumbSize
}) {
  if (source.kind === 'directory') return <FolderThumb size={size} />
  if (source.kind === 'url') return <UrlThumb size={size} />
  const ext = fileExt(source.path)
  if (IMAGE_EXTS.has(ext)) return <ImageThumb path={source.path} size={size} />
  return <FileTypeThumb ext={ext} size={size} />
}

/** Path-only thumb (pending drop / chat attachment before registered as source). */
export function PathThumb({ path, size = 'sm' }: { path: string; size?: ThumbSize }) {
  const ext = fileExt(path)
  if (IMAGE_EXTS.has(ext)) return <ImageThumb path={path} size={size} />
  return <FileTypeThumb ext={ext || '.txt'} size={size} />
}
