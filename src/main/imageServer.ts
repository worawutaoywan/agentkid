// Localhost HTTP server on a random port (port 0). The MCP display_image tool
// POSTs here; we validate the payload and forward it to the renderer via IPC.
import { createServer, type IncomingMessage, type Server } from 'http'
import type { BrowserWindow } from 'electron'
import { z } from 'zod'
import { readImageAsBase64 } from './imageResolve'

const MAX_BODY_BYTES = 12 * 1024 * 1024 // 12 MB

const PayloadSchema = z.object({
  path: z.string().max(4096).optional(),
  url: z.string().max(4096).optional(),
  base64Data: z.string().max(10 * 1024 * 1024).optional(),
  mimeType: z.string().max(128).optional(),
  caption: z.string().max(500).optional(),
  width: z.union([z.number(), z.string().max(32)]).optional()
})

export type ImagePayload = z.infer<typeof PayloadSchema>

function isLocalSocket(req: IncomingMessage): boolean {
  const addr = req.socket.remoteAddress
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

export function startImageServer(getWindow: () => BrowserWindow | null): Promise<{ server: Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      if (!isLocalSocket(req)) {
        res.writeHead(403, { 'content-type': 'text/plain' })
        res.end('forbidden')
        return
      }

      // Only needed for same-machine tools; keep CORS tight.
      res.setHeader('access-control-allow-origin', 'null')
      res.setHeader('access-control-allow-headers', 'content-type')
      res.setHeader('access-control-allow-methods', 'POST, OPTIONS')

      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }

      if (req.method !== 'POST' || req.url !== '/image') {
        res.writeHead(404, { 'content-type': 'text/plain' })
        res.end('not found')
        return
      }

      const chunks: Buffer[] = []
      let total = 0
      let rejected = false

      req.on('data', (c: Buffer) => {
        if (rejected) return
        total += c.length
        if (total > MAX_BODY_BYTES) {
          rejected = true
          res.writeHead(413, { 'content-type': 'text/plain' })
          res.end('payload too large')
          req.destroy()
          return
        }
        chunks.push(c)
      })

      req.on('end', () => {
        if (rejected) return
        const raw = Buffer.concat(chunks).toString('utf-8')
        let parsed: unknown
        try {
          parsed = JSON.parse(raw)
        } catch {
          res.writeHead(400, { 'content-type': 'text/plain' })
          res.end('invalid JSON')
          return
        }
        const result = PayloadSchema.safeParse(parsed)
        if (!result.success) {
          res.writeHead(400, { 'content-type': 'text/plain' })
          res.end(`invalid payload: ${result.error.message}`)
          return
        }
        if (!result.data.path && !result.data.url && !result.data.base64Data) {
          res.writeHead(400, { 'content-type': 'text/plain' })
          res.end('payload must include one of: path, url, base64Data')
          return
        }

        const win = getWindow()
        if (!win || win.isDestroyed()) {
          res.writeHead(503, { 'content-type': 'text/plain' })
          res.end('no window')
          return
        }

        // Prefer base64 over file:// — renderer cannot reliably load local paths
        // (and .jfif / Thai filenames / paths outside the app often fail).
        let payload = result.data
        if (payload.path && !payload.base64Data) {
          const resolved = readImageAsBase64(payload.path)
          if (resolved) {
            payload = {
              ...payload,
              base64Data: resolved.base64Data,
              mimeType: payload.mimeType || resolved.mimeType,
              path: payload.path
            }
          }
        }

        win.webContents.send('display-image', payload)
        res.writeHead(202, { 'content-type': 'text/plain' })
        res.end('ok')
      })

      req.on('error', () => {
        if (!rejected && !res.headersSent) {
          res.writeHead(500)
          res.end()
        }
      })
    })

    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error('failed to bind'))
        return
      }
      resolve({ server, port: addr.port })
    })
  })
}
