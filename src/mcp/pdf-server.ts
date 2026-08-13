#!/usr/bin/env node
// MCP stdio server: extract text / metadata from local PDF paths or http(s) URLs.
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from '@modelcontextprotocol/sdk/types.js'
import { readFileSync, existsSync, statSync } from 'fs'
import { isAbsolute, resolve } from 'path'
import { z } from 'zod'
import pdfParse from 'pdf-parse'

const MAX_BYTES = 20 * 1024 * 1024

const SourceSchema = z.object({
  path: z.string().optional(),
  url: z.string().url().optional(),
  startPage: z.number().int().min(1).optional(),
  endPage: z.number().int().min(1).optional()
})

type SourceInput = z.infer<typeof SourceSchema>

async function loadPdfBuffer(input: SourceInput): Promise<Buffer> {
  if (input.path) {
    const full = isAbsolute(input.path) ? input.path : resolve(process.cwd(), input.path)
    if (!existsSync(full)) throw new Error(`ไม่พบไฟล์: ${full}`)
    const st = statSync(full)
    if (!st.isFile()) throw new Error(`ไม่ใช่ไฟล์: ${full}`)
    if (st.size > MAX_BYTES) {
      throw new Error(`ไฟล์ใหญ่เกิน ${Math.round(MAX_BYTES / (1024 * 1024))} MB`)
    }
    return readFileSync(full)
  }
  if (input.url) {
    const u = new URL(input.url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new Error('รองรับเฉพาะ http(s)')
    }
    const res = await fetch(u.toString(), {
      headers: { Accept: 'application/pdf,*/*;q=0.1' },
      signal: AbortSignal.timeout(60_000)
    })
    if (!res.ok) throw new Error(`ดาวน์โหลดไม่สำเร็จ HTTP ${res.status}`)
    const len = Number(res.headers.get('content-length') || 0)
    if (Number.isFinite(len) && len > MAX_BYTES) {
      throw new Error(`ไฟล์ใหญ่เกิน ${Math.round(MAX_BYTES / (1024 * 1024))} MB`)
    }
    const ab = await res.arrayBuffer()
    if (ab.byteLength > MAX_BYTES) {
      throw new Error(`ไฟล์ใหญ่เกิน ${Math.round(MAX_BYTES / (1024 * 1024))} MB`)
    }
    return Buffer.from(ab)
  }
  throw new Error('ต้องระบุ path หรือ url')
}

function slicePages(text: string, startPage?: number, endPage?: number): string {
  if (!startPage && !endPage) return text
  // pdf-parse joins pages with form feed (\f) when available
  const pages = text.split(/\f/)
  if (pages.length <= 1) return text
  const start = Math.max(1, startPage ?? 1)
  const end = Math.min(pages.length, endPage ?? pages.length)
  if (start > end) throw new Error(`ช่วงหน้าไม่ถูกต้อง: ${start}-${end}`)
  return pages.slice(start - 1, end).join('\n\n---\n\n')
}

const server = new Server(
  { name: 'agentkid-pdf', version: '0.1.0' },
  { capabilities: { tools: {} } }
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'extract_pdf_text',
      description:
        'Extract text from a PDF (local absolute/relative path or http(s) URL). ' +
        'Use for AGENTKID Sources and attached PDFs. Optional startPage/endPage (1-based).',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Local PDF path (absolute preferred)' },
          url: { type: 'string', description: 'http(s) URL of a PDF' },
          startPage: { type: 'number', description: 'First page (1-based, optional)' },
          endPage: { type: 'number', description: 'Last page (1-based, optional)' }
        },
        additionalProperties: false
      }
    },
    {
      name: 'extract_pdf_metadata',
      description: 'Read PDF metadata (title, author, page count, etc.) from path or URL.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          url: { type: 'string' }
        },
        additionalProperties: false
      }
    },
    {
      name: 'get_pdf_page_count',
      description: 'Return the number of pages in a PDF from path or URL.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          url: { type: 'string' }
        },
        additionalProperties: false
      }
    }
  ]
}))

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const name = req.params.name
  const args = SourceSchema.parse(req.params.arguments ?? {})
  if (!args.path && !args.url) {
    throw new Error('ต้องระบุ path หรือ url')
  }

  const buf = await loadPdfBuffer(args)
  const parsed = await pdfParse(buf)

  if (name === 'get_pdf_page_count') {
    return {
      content: [{ type: 'text', text: String(parsed.numpages ?? 0) }]
    }
  }

  if (name === 'extract_pdf_metadata') {
    const meta = {
      pages: parsed.numpages,
      info: parsed.info ?? {},
      metadata: parsed.metadata ?? null,
      source: args.path ?? args.url
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(meta, null, 2) }]
    }
  }

  if (name === 'extract_pdf_text') {
    const text = slicePages(parsed.text || '', args.startPage, args.endPage).trim()
    const header = [
      `source: ${args.path ?? args.url}`,
      `pages: ${parsed.numpages}`,
      args.startPage || args.endPage
        ? `range: ${args.startPage ?? 1}-${args.endPage ?? parsed.numpages}`
        : null
    ]
      .filter(Boolean)
      .join('\n')
    return {
      content: [
        {
          type: 'text',
          text: text
            ? `${header}\n\n${text}`
            : `${header}\n\n(ไม่มีข้อความที่ดึงได้ — อาจเป็นสแกน/ภาพ ลองใช้เครื่องมืออื่นหรือ OCR)`
        }
      ]
    }
  }

  throw new Error(`Unknown tool: ${name}`)
})

const transport = new StdioServerTransport()
void server.connect(transport)
console.error('[agentkid-pdf] server ready')
