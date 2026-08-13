#!/usr/bin/env node
// MCP stdio server: exposes a `display_image` tool that forwards the payload
// to the Electron main process via a localhost HTTP POST (CLIAI_PORT env).
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

const port = Number(process.env.CLIAI_PORT ?? 0)
if (!port) {
  console.error('[cliai-mcp] CLIAI_PORT env not set; cannot reach main process')
  process.exit(1)
}

const DisplayImageSchema = z.object({
  path: z.string().optional(),
  url: z.string().optional(),
  base64Data: z.string().optional(),
  mimeType: z.string().optional(),
  caption: z.string().optional(),
  width: z.union([z.number(), z.string()]).optional()
})

type DisplayImagePayload = z.infer<typeof DisplayImageSchema>

const server = new Server(
  { name: 'cliai-display-image', version: '0.1.0' },
  { capabilities: { tools: {} } }
)

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'display_image',
      description:
        'Display an image inline in the terminal at the current cursor position. ' +
        'Provide exactly one of: path (local file), url (http/https), or base64Data + mimeType. ' +
        'Optionally include a caption and width (cells or CSS width string).',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Absolute or relative path to a local image file' },
          url: { type: 'string', description: 'http(s) URL of the image' },
          base64Data: { type: 'string', description: 'base64-encoded image bytes (no data: prefix)' },
          mimeType: { type: 'string', description: 'MIME type, required when using base64Data (e.g. image/png)' },
          caption: { type: 'string', description: 'Optional caption shown below the image' },
          width: {
            oneOf: [{ type: 'number' }, { type: 'string' }],
            description: 'Optional width: number of terminal cells, or CSS width string (e.g. "50%"). Defaults to fit terminal width.'
          }
        },
        additionalProperties: false
      }
    }
  ]
}))

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (req.params.name !== 'display_image') {
    throw new Error(`Unknown tool: ${req.params.name}`)
  }
  const payload = DisplayImageSchema.parse(req.params.arguments ?? {})
  if (!payload.path && !payload.url && !payload.base64Data) {
    throw new Error('display_image requires one of: path, url, or base64Data')
  }

  const body = JSON.stringify(payload)
  try {
    const res = await fetch(`http://127.0.0.1:${port}/image`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`main responded ${res.status}: ${text}`)
    }
  } catch (e) {
    throw new Error(`failed to POST to main: ${(e as Error).message}`)
  }

  const summary = payload.caption
    ? `Displayed image (${payload.caption})`
    : `Displayed image (${payload.path ?? payload.url ?? `${payload.mimeType ?? 'image'} base64`})`
  return {
    content: [{ type: 'text', text: summary }]
  }
})

const transport = new StdioServerTransport()
void server.connect(transport)
console.error('[cliai-mcp] server ready')
