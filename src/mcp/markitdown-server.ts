#!/usr/bin/env node
// MCP stdio: convert documents / URLs to Markdown (MarkItDown-style for AGENTKID).
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from '@modelcontextprotocol/sdk/types.js'
import { readFileSync, existsSync, statSync } from 'fs'
import { basename, extname, isAbsolute, resolve } from 'path'
import { pathToFileURL } from 'url'
import { z } from 'zod'
import mammoth from 'mammoth'
import TurndownService from 'turndown'
import * as XLSX from 'xlsx'
import pdfParse from 'pdf-parse'

const MAX_BYTES = 20 * 1024 * 1024

const InputSchema = z.object({
  /** Absolute/relative path, file://, http(s), or data: URI — MarkItDown-compatible. */
  uri: z.string().min(1).optional(),
  path: z.string().optional(),
  url: z.string().optional()
})

type Loaded = { bytes: Buffer; label: string; ext: string; contentType?: string }

function resolveLocalPath(raw: string): string {
  if (raw.startsWith('file://')) {
    return decodeURIComponent(new URL(raw).pathname)
  }
  return isAbsolute(raw) ? raw : resolve(process.cwd(), raw)
}

async function loadSource(input: z.infer<typeof InputSchema>): Promise<Loaded> {
  const raw = (input.uri || input.path || input.url || '').trim()
  if (!raw) throw new Error('ต้องระบุ uri, path หรือ url')

  if (/^https?:\/\//i.test(raw)) {
    const res = await fetch(raw, {
      headers: {
        Accept:
          'text/html,application/xhtml+xml,application/pdf,application/vnd.openxmlformats-officedocument.*,*/*;q=0.1',
        'User-Agent': 'AGENTKID-MarkItDown/0.1'
      },
      signal: AbortSignal.timeout(60_000),
      redirect: 'follow'
    })
    if (!res.ok) throw new Error(`ดาวน์โหลดไม่สำเร็จ HTTP ${res.status}`)
    const len = Number(res.headers.get('content-length') || 0)
    if (Number.isFinite(len) && len > MAX_BYTES) {
      throw new Error(`เนื้อหาใหญ่เกิน ${Math.round(MAX_BYTES / (1024 * 1024))} MB`)
    }
    const ab = await res.arrayBuffer()
    if (ab.byteLength > MAX_BYTES) {
      throw new Error(`เนื้อหาใหญ่เกิน ${Math.round(MAX_BYTES / (1024 * 1024))} MB`)
    }
    const contentType = res.headers.get('content-type') || undefined
    const urlPath = new URL(raw).pathname
    let ext = extname(urlPath).toLowerCase()
    if (!ext && contentType?.includes('pdf')) ext = '.pdf'
    if (!ext && contentType?.includes('html')) ext = '.html'
    if (!ext && contentType?.includes('wordprocessingml')) ext = '.docx'
    if (!ext && contentType?.includes('spreadsheetml')) ext = '.xlsx'
    return { bytes: Buffer.from(ab), label: raw, ext, contentType }
  }

  if (raw.startsWith('data:')) {
    const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(raw)
    if (!m) throw new Error('data: URI ไม่ถูกต้อง')
    const contentType = m[1] || 'text/plain'
    const body = m[3] || ''
    const bytes = m[2]
      ? Buffer.from(body, 'base64')
      : Buffer.from(decodeURIComponent(body), 'utf8')
    if (bytes.length > MAX_BYTES) {
      throw new Error(`เนื้อหาใหญ่เกิน ${Math.round(MAX_BYTES / (1024 * 1024))} MB`)
    }
    let ext = '.txt'
    if (contentType.includes('html')) ext = '.html'
    if (contentType.includes('pdf')) ext = '.pdf'
    if (contentType.includes('markdown')) ext = '.md'
    return { bytes, label: 'data:', ext, contentType }
  }

  const full = resolveLocalPath(raw)
  if (!existsSync(full)) throw new Error(`ไม่พบไฟล์: ${full}`)
  const st = statSync(full)
  if (!st.isFile()) throw new Error(`ไม่ใช่ไฟล์: ${full}`)
  if (st.size > MAX_BYTES) {
    throw new Error(`ไฟล์ใหญ่เกิน ${Math.round(MAX_BYTES / (1024 * 1024))} MB`)
  }
  return {
    bytes: readFileSync(full),
    label: full,
    ext: extname(full).toLowerCase()
  }
}

function htmlToMarkdown(html: string): string {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced'
  })
  return td.turndown(html).trim()
}

async function convert(loaded: Loaded): Promise<string> {
  const { bytes, ext, contentType, label } = loaded
  const ct = (contentType || '').toLowerCase()

  if (ext === '.md' || ext === '.markdown' || ext === '.txt' || ext === '.csv' || ext === '.tsv') {
    return bytes.toString('utf8')
  }

  if (ext === '.html' || ext === '.htm' || ct.includes('text/html')) {
    return htmlToMarkdown(bytes.toString('utf8'))
  }

  if (ext === '.docx' || ct.includes('wordprocessingml')) {
    const result = await mammoth.convertToHtml({ buffer: bytes })
    const md = htmlToMarkdown(result.value || '')
    const notes = (result.messages || [])
      .filter((m: { type: string }) => m.type === 'warning' || m.type === 'error')
      .map((m: { message: string }) => `- ${m.message}`)
    if (notes.length) {
      return `${md}\n\n<!-- conversion notes -->\n${notes.join('\n')}`
    }
    return md || '_(เอกสารว่างหรือดึงข้อความไม่ได้)_'
  }

  if (ext === '.xlsx' || ext === '.xls' || ext === '.xlsm' || ct.includes('spreadsheetml')) {
    const wb = XLSX.read(bytes, { type: 'buffer' })
    const parts: string[] = [`# ${basename(label)}`, '']
    for (const name of wb.SheetNames) {
      const sheet = wb.Sheets[name]
      const csv = XLSX.utils.sheet_to_csv(sheet)
      parts.push(`## ${name}`, '', '```csv', csv.trimEnd(), '```', '')
    }
    return parts.join('\n').trim()
  }

  if (ext === '.pdf' || ct.includes('application/pdf')) {
    const parsed = await pdfParse(bytes)
    const text = (parsed.text || '').trim()
    return [
      `# ${basename(label) || 'PDF'}`,
      '',
      `_pages: ${parsed.numpages}_`,
      '',
      text || '_(ไม่มีข้อความ — อาจเป็นสแกน/ภาพ)_'
    ].join('\n')
  }

  // Unknown binary with HTML-ish sniff
  const head = bytes.subarray(0, Math.min(256, bytes.length)).toString('utf8')
  if (/<!DOCTYPE html|<html[\s>]/i.test(head)) {
    return htmlToMarkdown(bytes.toString('utf8'))
  }

  // Plain-text fallback for other text-like files
  if (
    ['.json', '.xml', '.yaml', '.yml', '.log', '.rst', '.tex'].includes(ext) ||
    ct.startsWith('text/')
  ) {
    return bytes.toString('utf8')
  }

  throw new Error(
    `ยังไม่รองรับชนิดนี้ (${ext || contentType || 'unknown'}) — ลอง PDF/DOCX/XLSX/HTML/MD หรือใช้ PDF MCP`
  )
}

const server = new Server(
  { name: 'agentkid-markitdown', version: '0.1.0' },
  { capabilities: { tools: {} } }
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'convert_to_markdown',
      description:
        'Convert a document or URL to Markdown (DOCX, XLSX/XLS, PDF, HTML, MD/TXT/CSV, http(s)). ' +
        'Pass uri (preferred), or path / url. Use file:// or absolute paths for local Sources.',
      inputSchema: {
        type: 'object',
        properties: {
          uri: {
            type: 'string',
            description: 'file path, file://, http(s), or data: URI'
          },
          path: { type: 'string', description: 'Local file path (alternative to uri)' },
          url: { type: 'string', description: 'http(s) URL (alternative to uri)' }
        },
        additionalProperties: false
      }
    }
  ]
}))

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (req.params.name !== 'convert_to_markdown') {
    throw new Error(`Unknown tool: ${req.params.name}`)
  }
  const args = InputSchema.parse(req.params.arguments ?? {})
  const loaded = await loadSource(args)
  const md = await convert(loaded)
  const header = [
    `source: ${loaded.label}`,
    loaded.ext ? `format: ${loaded.ext}` : null,
    `file_uri: ${loaded.label.startsWith('http') || loaded.label.startsWith('data:') ? loaded.label : pathToFileURL(loaded.label).href}`
  ]
    .filter(Boolean)
    .join('\n')
  return {
    content: [{ type: 'text', text: `${header}\n\n${md}` }]
  }
})

const transport = new StdioServerTransport()
void server.connect(transport)
console.error('[agentkid-markitdown] server ready')
