import type { CSSProperties, ReactNode } from 'react'
import { IconCaret } from './icons'

const MONO =
  '"JetBrains Mono", "SF Mono", "Menlo", "Consolas", "Liberation Mono", monospace'
const SANS = '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif'
const UI = 'system-ui, -apple-system, "Segoe UI", sans-serif'

const colors = {
  text: '#e8e6e1',
  mute: '#8a8680',
  soft: '#c4bfb6',
  accent: '#c4a574',
  codeBg: '#1a1814',
  codeBorder: '#3a342c',
  inlineBg: 'rgba(196, 165, 116, 0.14)',
  link: '#8eb4d8',
  heading: '#f0ebe3',
  tableBorder: 'rgba(196, 165, 116, 0.22)',
  tableHeaderBg: 'rgba(196, 165, 116, 0.1)',
  tableRowAlt: 'rgba(255, 255, 255, 0.025)',
  tableShell: '#161410'
}

/**
 * Lightweight markdown renderer for AGENTKID TUI — headings, lists, tables, code, emphasis.
 * Strips emoji pictographs from prose (code fences kept intact).
 */
export default function RichMarkdown({ text, streaming }: { text: string; streaming?: boolean }) {
  const blocks = splitBlocks(stripEmojiOutsideCode(text))
  return (
    <div style={{ fontSize: 13.5, lineHeight: 1.65, color: colors.text, fontFamily: UI }}>
      {blocks.map((b, i) => (
        <Block key={i} block={b} />
      ))}
      {streaming ? (
        <span
          style={{
            color: colors.accent,
            opacity: 0.7,
            display: 'inline-flex',
            verticalAlign: 'text-bottom',
            marginLeft: 2
          }}
        >
          <IconCaret size={11} />
        </span>
      ) : null}
    </div>
  )
}

/** Remove emoji / pictograph icons from UI prose — keep fenced code unchanged. */
function stripEmojiOutsideCode(src: string): string {
  return src
    .split(/(```[\s\S]*?```)/g)
    .map((chunk) => (chunk.startsWith('```') ? chunk : stripEmojiIcons(chunk)))
    .join('')
}

function stripEmojiIcons(s: string): string {
  return s
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\uFE0F/g, '')
    .replace(/\u200D/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/ {2,}/g, ' ')
}

type Block =
  | { type: 'code'; lang: string; code: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'para'; text: string }
  | { type: 'table'; headers: string[]; rows: string[][]; aligns: Array<'left' | 'center' | 'right'> }
  | { type: 'hr' }

function isTableRow(line: string): boolean {
  const t = line.trim()
  return t.includes('|') && !/^```/.test(t)
}

function isTableSeparator(line: string): boolean {
  const t = line.trim()
  if (!t.includes('-') || !t.includes('|')) return false
  return /^ \|?[\s|:-]+ \|?$/.test(` ${t} `) || /^\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(t)
}

function parseTableRow(line: string): string[] {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|')) t = t.slice(0, -1)
  return t.split('|').map((c) => c.trim())
}

function parseAligns(sep: string): Array<'left' | 'center' | 'right'> {
  return parseTableRow(sep).map((cell) => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) return 'center'
    if (right) return 'right'
    return 'left'
  })
}

function splitBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n')
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]

    if (/^```/.test(line)) {
      const lang = line.slice(3).trim()
      const buf: string[] = []
      i += 1
      while (i < lines.length && !/^```/.test(lines[i])) {
        buf.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      out.push({ type: 'code', lang, code: buf.join('\n') })
      continue
    }

    if (/^---+$/.test(line.trim()) || /^\*\*\*+$/.test(line.trim())) {
      out.push({ type: 'hr' })
      i += 1
      continue
    }

    // GFM table: header + separator + rows
    if (
      isTableRow(line) &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = parseTableRow(line)
      const aligns = parseAligns(lines[i + 1])
      const rows: string[][] = []
      i += 2
      while (i < lines.length && isTableRow(lines[i]) && !isTableSeparator(lines[i])) {
        const cells = parseTableRow(lines[i])
        // Pad / trim to header width
        const row = headers.map((_, idx) => cells[idx] ?? '')
        rows.push(row)
        i += 1
      }
      out.push({ type: 'table', headers, rows, aligns })
      continue
    }

    const hm = /^(#{1,4})\s+(.+)$/.exec(line)
    if (hm) {
      out.push({ type: 'heading', level: hm[1].length, text: hm[2] })
      i += 1
      continue
    }

    if (/^>\s?/.test(line)) {
      const buf: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^>\s?/, ''))
        i += 1
      }
      out.push({ type: 'quote', text: buf.join('\n') })
      continue
    }

    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line)
      const items: string[] = []
      while (i < lines.length && (/^\s*[-*+]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i]))) {
        items.push(lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, ''))
        i += 1
      }
      out.push({ type: 'list', ordered, items })
      continue
    }

    if (!line.trim()) {
      i += 1
      continue
    }

    const buf: string[] = [line]
    i += 1
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^---+$/.test(lines[i].trim()) &&
      !(
        isTableRow(lines[i]) &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      )
    ) {
      buf.push(lines[i])
      i += 1
    }
    out.push({ type: 'para', text: buf.join('\n') })
  }
  return out
}

function Block({ block }: { block: Block }) {
  if (block.type === 'hr') {
    return <hr style={{ border: 'none', borderTop: `1px solid ${colors.codeBorder}`, margin: '14px 0' }} />
  }
  if (block.type === 'heading') {
    const size = block.level === 1 ? 18 : block.level === 2 ? 16 : 14.5
    return (
      <div
        style={{
          fontSize: size,
          fontWeight: 650,
          color: colors.heading,
          margin: '14px 0 8px',
          letterSpacing: block.level <= 2 ? '0.02em' : undefined,
          fontFamily: block.level <= 2 ? SANS : UI
        }}
      >
        {inline(block.text)}
      </div>
    )
  }
  if (block.type === 'table') {
    return <MarkdownTable headers={block.headers} rows={block.rows} aligns={block.aligns} />
  }
  if (block.type === 'code') {
    return (
      <div style={{ margin: '10px 0', borderRadius: 8, overflow: 'hidden', border: `1px solid ${colors.codeBorder}` }}>
        {block.lang ? (
          <div
            style={{
              padding: '4px 10px',
              fontSize: 10,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              color: colors.accent,
              background: '#221e18',
              borderBottom: `1px solid ${colors.codeBorder}`,
              fontFamily: MONO
            }}
          >
            {block.lang}
          </div>
        ) : null}
        <pre
          style={{
            margin: 0,
            padding: '12px 14px',
            background: colors.codeBg,
            color: '#d8d2c6',
            fontFamily: MONO,
            fontSize: 12.5,
            lineHeight: 1.55,
            overflowX: 'auto',
            whiteSpace: 'pre'
          }}
        >
          <code>
            {looksLikeOpenableTarget(block.code.trim()) && !block.code.includes('\n') ? (
              <ClickablePath text={block.code.trim()} asCode />
            ) : (
              block.code
            )}
          </code>
        </pre>
      </div>
    )
  }
  if (block.type === 'list') {
    const Tag = block.ordered ? 'ol' : 'ul'
    return (
      <Tag style={{ margin: '8px 0', paddingLeft: 22, color: colors.text }}>
        {block.items.map((item, i) => (
          <li key={i} style={{ marginBottom: 4 }}>
            {inline(item)}
          </li>
        ))}
      </Tag>
    )
  }
  if (block.type === 'quote') {
    return (
      <blockquote
        style={{
          margin: '10px 0',
          padding: '8px 12px',
          borderLeft: `3px solid ${colors.accent}`,
          background: 'rgba(196,165,116,0.08)',
          color: colors.soft,
          borderRadius: '0 6px 6px 0'
        }}
      >
        {inline(block.text)}
      </blockquote>
    )
  }
  return <p style={{ margin: '8px 0', whiteSpace: 'pre-wrap' }}>{inline(block.text)}</p>
}

function MarkdownTable({
  headers,
  rows,
  aligns
}: {
  headers: string[]
  rows: string[][]
  aligns: Array<'left' | 'center' | 'right'>
}) {
  return (
    <div
      style={{
        margin: '14px 0',
        borderRadius: 10,
        border: `1px solid ${colors.tableBorder}`,
        background: `linear-gradient(180deg, #1a1712 0%, ${colors.tableShell} 100%)`,
        overflow: 'hidden',
        boxShadow: '0 8px 24px rgba(0,0,0,0.28)'
      }}
    >
      <div style={{ overflowX: 'auto' }}>
        <table
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            fontSize: 12.5,
            lineHeight: 1.45,
            minWidth: Math.max(360, headers.length * 110)
          }}
        >
          <thead>
            <tr>
              {headers.map((h, i) => (
                <th
                  key={i}
                  style={{
                    textAlign: aligns[i] || 'left',
                    padding: '11px 14px',
                    background: colors.tableHeaderBg,
                    color: colors.accent,
                    fontWeight: 650,
                    letterSpacing: '0.04em',
                    fontSize: 11,
                    borderBottom: `1px solid ${colors.tableBorder}`,
                    whiteSpace: 'nowrap',
                    fontFamily: UI
                  }}
                >
                  {inline(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => (
              <tr
                key={ri}
                style={{
                  background: ri % 2 === 1 ? colors.tableRowAlt : 'transparent'
                }}
              >
                {row.map((cell, ci) => (
                  <td
                    key={ci}
                    style={{
                      textAlign: aligns[ci] || 'left',
                      padding: '10px 14px',
                      color: ci === 0 ? colors.heading : colors.text,
                      borderBottom:
                        ri === rows.length - 1 ? 'none' : '1px solid rgba(255,255,255,0.04)',
                      verticalAlign: 'top',
                      fontVariantNumeric: 'tabular-nums'
                    }}
                  >
                    {inline(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function looksLikeOpenableTarget(s: string): boolean {
  const t = s.trim()
  if (!t || t.length < 3) return false
  if (/^https?:\/\//i.test(t)) return true
  if (/^file:\/\//i.test(t)) return true
  if (/^[A-Za-z]:[\\/]/.test(t)) return true
  if (/^\\\\[^\\/\s]+\\/.test(t)) return true
  // Unix absolute path with at least one segment (avoid lone "/")
  if (/^\/(?:Users|home|tmp|var|opt|etc|Volumes|mnt|Users)(?:\/|$)/.test(t)) return true
  if (/^\/[^\s]+\/[^\s]+/.test(t) && /\.[A-Za-z0-9]{1,12}$/.test(t)) return true
  return false
}

function trimPathJunk(s: string): string {
  return s.replace(/^['"`]+/, '').replace(/['"`.,;:!?)\]]+$/, '')
}

/** Match bare http(s), file://, Windows, UNC, and common absolute unix paths in prose. */
const OPENABLE_RE =
  /https?:\/\/[^\s`<>"')\]]+|file:\/\/\/[^\s`<>"')\]]+|[A-Za-z]:[\\/](?:[^\\/:*?"<>|\r\n]+[\\/])*[^\\/:*?"<>|\r\n]+|\\\\[^\\\s]+\\[^\s`<>"']+|\/(?:Users|home|tmp|var|opt|Volumes|mnt)\/[^\s`<>"')\]]+/g

function openTarget(target: string): void {
  const cleaned = trimPathJunk(target)
  if (!cleaned) return
  const api = window.claia as {
    openExternal?: (u: string) => void
    openPath?: (p: string) => Promise<unknown>
  }
  if (api.openPath) void api.openPath(cleaned)
  else if (api.openExternal) api.openExternal(cleaned)
}

function ClickablePath({
  text,
  asCode
}: {
  text: string
  asCode?: boolean
}): ReactNode {
  const cleaned = trimPathJunk(text)
  return (
    <a
      href="#"
      title={`เปิด ${cleaned}`}
      onClick={(e) => {
        e.preventDefault()
        openTarget(cleaned)
      }}
      style={{
        color: colors.link,
        textDecoration: 'underline',
        textUnderlineOffset: 2,
        cursor: 'pointer',
        wordBreak: 'break-all',
        ...(asCode
          ? {
              fontFamily: MONO,
              fontSize: '0.9em',
              background: colors.inlineBg,
              color: colors.link,
              padding: '1px 6px',
              borderRadius: 4,
              textDecoration: 'underline'
            }
          : {})
      }}
    >
      {text}
    </a>
  )
}

function linkifyText(src: string, keyBase: number): { nodes: ReactNode[]; nextKey: number } {
  const nodes: ReactNode[] = []
  let key = keyBase
  let last = 0
  OPENABLE_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = OPENABLE_RE.exec(src))) {
    if (m.index > last) nodes.push(src.slice(last, m.index))
    const raw = m[0]
    const cleaned = trimPathJunk(raw)
    if (looksLikeOpenableTarget(cleaned)) {
      nodes.push(<ClickablePath key={key++} text={cleaned} />)
      // If we stripped trailing junk, put it back as plain text
      if (raw.length > cleaned.length && raw.startsWith(cleaned)) {
        nodes.push(raw.slice(cleaned.length))
      } else if (raw !== cleaned && raw.endsWith(cleaned)) {
        // rare
      }
    } else {
      nodes.push(raw)
    }
    last = m.index + raw.length
  }
  if (last < src.length) nodes.push(src.slice(last))
  return { nodes, nextKey: key }
}

function inline(src: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const re =
    /(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*]+\*)|(_[^_]+_)|(\[[^\]]+\]\([^)]+\))/g
  let last = 0
  let m: RegExpExecArray | null
  let key = 0
  while ((m = re.exec(src))) {
    if (m.index > last) {
      const linked = linkifyText(src.slice(last, m.index), key)
      nodes.push(...linked.nodes)
      key = linked.nextKey
    }
    const tok = m[0]
    if (tok.startsWith('`')) {
      const inner = tok.slice(1, -1)
      if (looksLikeOpenableTarget(inner)) {
        nodes.push(<ClickablePath key={key++} text={inner} asCode />)
      } else {
        nodes.push(
          <code key={key++} style={inlineCode}>
            {inner}
          </code>
        )
      }
    } else if (tok.startsWith('**') || tok.startsWith('__')) {
      nodes.push(
        <strong key={key++} style={{ color: colors.heading, fontWeight: 650 }}>
          {tok.slice(2, -2)}
        </strong>
      )
    } else if (tok.startsWith('*') || tok.startsWith('_')) {
      nodes.push(
        <em key={key++} style={{ color: colors.soft }}>
          {tok.slice(1, -1)}
        </em>
      )
    } else if (tok.startsWith('[')) {
      const lm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok)
      if (lm) {
        nodes.push(
          <a
            key={key++}
            href={lm[2]}
            onClick={(e) => {
              e.preventDefault()
              openTarget(lm[2])
            }}
            style={{ color: colors.link, textDecoration: 'underline', textUnderlineOffset: 2 }}
          >
            {lm[1]}
          </a>
        )
      } else nodes.push(tok)
    }
    last = m.index + tok.length
  }
  if (last < src.length) {
    const linked = linkifyText(src.slice(last), key)
    nodes.push(...linked.nodes)
  }
  return nodes
}

const inlineCode: CSSProperties = {
  fontFamily: MONO,
  fontSize: '0.9em',
  background: colors.inlineBg,
  color: colors.accent,
  padding: '1px 6px',
  borderRadius: 4
}
