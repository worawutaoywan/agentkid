/**
 * LLM streams often wait a long time for the first response header — especially
 * the turn *after* a tool approval, when a keep-alive socket may already be dead
 * and the provider is slow to start generating.
 *
 * Node/Electron undici defaults headersTimeout to 5 minutes (sometimes less in
 * nested Agents). A stale socket then surfaces as UND_ERR_HEADERS_TIMEOUT /
 * "Cannot connect to API".
 *
 * Install a dispatcher with a long headers wait, no body timeout (SSE), short
 * keep-alive, and one retry on headers/socket errors.
 */
const HEADERS_TIMEOUT_MS = 10 * 60 * 1000
const CONNECT_TIMEOUT_MS = 30_000
const KEEP_ALIVE_TIMEOUT_MS = 10_000

type UndiciAgent = object

type UndiciModule = {
  Agent: new (opts?: Record<string, unknown>) => UndiciAgent
  setGlobalDispatcher: (dispatcher: UndiciAgent) => void
}

let installed = false
let dispatcher: UndiciAgent | undefined
let wrappedFetch: typeof fetch | undefined

function loadUndici(): UndiciModule | null {
  const getter = (process as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule
  if (typeof getter === 'function') {
    const builtin = getter('undici') as UndiciModule | undefined
    if (builtin?.Agent && builtin.setGlobalDispatcher) return builtin
  }
  return null
}

function isRetryableNetworkError(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string; message?: string }; message?: string }
  const code = String(e?.code || e?.cause?.code || '')
  const msg = String(e?.message || e?.cause?.message || err || '')
  return (
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT' ||
    code === 'UND_ERR_SOCKET' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    /und_err_headers_timeout|headers timeout|socket hang up|econnreset|fetch failed|cannot connect to api/i.test(
      msg
    )
  )
}

function bodyIsRetryable(body: unknown): boolean {
  if (body == null) return true
  if (typeof body === 'string') return true
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(body)) return true
  if (body instanceof Uint8Array) return true
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return true
  if (typeof ArrayBuffer !== 'undefined' && body instanceof ArrayBuffer) return true
  return false
}

function canRetry(input: RequestInfo | URL, init?: RequestInit): boolean {
  if (init?.signal?.aborted) return false
  if (typeof Request !== 'undefined' && input instanceof Request) {
    if (input.bodyUsed) return false
    return bodyIsRetryable(init?.body)
  }
  return bodyIsRetryable(init?.body)
}

async function dispatch(
  orig: typeof fetch,
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const nextInit = { ...(init || {}) } as RequestInit & { dispatcher?: UndiciAgent }
  if (dispatcher) nextInit.dispatcher = dispatcher
  return orig(input as never, nextInit as never)
}

/** Provider settings timeout (ms) — kept in sync with the undici headers budget. */
export const LLM_REQUEST_TIMEOUT_MS = HEADERS_TIMEOUT_MS

export function installLlmFetch(): typeof fetch {
  if (installed && wrappedFetch) return wrappedFetch
  installed = true

  const orig = globalThis.fetch.bind(globalThis)
  const undici = loadUndici()
  if (undici) {
    dispatcher = new undici.Agent({
      headersTimeout: HEADERS_TIMEOUT_MS,
      bodyTimeout: 0,
      keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS,
      keepAliveMaxTimeout: KEEP_ALIVE_TIMEOUT_MS,
      pipelining: 0,
      connect: { timeout: CONNECT_TIMEOUT_MS }
    })
    try {
      undici.setGlobalDispatcher(dispatcher)
    } catch {
      /* dispatcher still passed per-request */
    }
  }

  const next: typeof fetch = (async (input, init) => {
    try {
      return await dispatch(orig, input, init)
    } catch (err) {
      if (!canRetry(input, init) || !isRetryableNetworkError(err)) throw err
      return await dispatch(orig, input, init)
    }
  }) as typeof fetch

  wrappedFetch = next
  globalThis.fetch = next
  return next
}
