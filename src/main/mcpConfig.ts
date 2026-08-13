// Writes MCP configs for Claude Code CLI and Cline SDK (ClineCore).
import { existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync } from 'fs'
import { createRequire } from 'module'
import { homedir, tmpdir } from 'os'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(import.meta.url)

export type McpServerEntry = Record<string, unknown>

function displayImageServer(port: number): McpServerEntry {
  const serverScript = join(__dirname, 'mcp-server.js')
  const node = process.execPath
  return {
    command: node,
    args: [serverScript],
    env: { CLIAI_PORT: String(port) },
    disabled: false,
    timeout: 60
  }
}

/** Built-in PDF extractor (absolute paths + URLs). */
function pdfServer(): McpServerEntry {
  const serverScript = join(__dirname, 'mcp-pdf-server.js')
  return {
    command: process.execPath,
    args: [serverScript],
    disabled: false,
    timeout: 120
  }
}

/** Built-in MarkItDown-style converter (Office / HTML / URL → Markdown). */
function markitdownServer(): McpServerEntry {
  const serverScript = join(__dirname, 'mcp-markitdown-server.js')
  return {
    command: process.execPath,
    args: [serverScript],
    disabled: false,
    timeout: 180
  }
}

function resolvePkgBin(pkgName: string, binName: string): string | null {
  try {
    const pkgJsonPath = require.resolve(`${pkgName}/package.json`)
    const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as {
      bin?: string | Record<string, string>
    }
    const rel =
      typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[binName] || pkg.bin?.[Object.keys(pkg.bin || {})[0] || '']
    if (!rel) return null
    const full = join(dirname(pkgJsonPath), rel)
    return existsSync(full) ? full : null
  } catch {
    return null
  }
}

/** Prefer a real Node binary; Electron can run simple MCP scripts but Playwright needs Node. */
function resolveNodeBinary(): string {
  const fromEnv = process.env.AGENTKID_NODE || process.env.NODE_BINARY
  if (fromEnv && existsSync(fromEnv)) return fromEnv

  const candidates = [
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    join(homedir(), '.nvm', 'current', 'bin', 'node'),
    join(homedir(), '.local', 'share', 'fnm', 'current', 'bin', 'node'),
    '/usr/bin/node'
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return 'node'
}

function resolveNpxBinary(): string {
  const candidates = [
    '/opt/homebrew/bin/npx',
    '/usr/local/bin/npx',
    join(homedir(), '.nvm', 'current', 'bin', 'npx'),
    '/usr/bin/npx'
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return 'npx'
}

/** Playwright browser MCP — local package if installed, else npx. */
function playwrightServer(): McpServerEntry {
  const bin = resolvePkgBin('@playwright/mcp', 'playwright-mcp')
  if (bin) {
    return {
      command: resolveNodeBinary(),
      args: [bin],
      disabled: false,
      timeout: 180
    }
  }
  return {
    command: resolveNpxBinary(),
    args: ['-y', '@playwright/mcp@latest'],
    disabled: false,
    timeout: 180
  }
}

function readMcpServersFile(filePath: string): Record<string, McpServerEntry> {
  try {
    if (!existsSync(filePath)) return {}
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as {
      mcpServers?: Record<string, McpServerEntry>
    }
    if (!raw?.mcpServers || typeof raw.mcpServers !== 'object') return {}
    return { ...raw.mcpServers }
  } catch {
    return {}
  }
}

/** Workspace / editor MCP files that users commonly keep in a project. */
export function collectWorkspaceMcpServers(cwd: string): Record<string, McpServerEntry> {
  const roots = [
    join(cwd, '.cursor', 'mcp.json'),
    join(cwd, '.vscode', 'mcp.json'),
    join(cwd, 'mcp.json'),
    join(cwd, '.cline', 'mcp_settings.json'),
    join(cwd, '.clinerules', 'mcp.json')
  ]
  const merged: Record<string, McpServerEntry> = {}
  for (const path of roots) {
    Object.assign(merged, readMcpServersFile(path))
  }
  return merged
}

function agentkidBuiltinServers(opts?: {
  imagePort?: number | null
}): Record<string, McpServerEntry> {
  const builtins: Record<string, McpServerEntry> = {
    pdf: pdfServer(),
    markitdown: markitdownServer(),
    playwright: playwrightServer()
  }
  if (typeof opts?.imagePort === 'number' && opts.imagePort > 0) {
    builtins['display-image'] = displayImageServer(opts.imagePort)
  }
  return builtins
}

/**
 * Claude Code CLI: temp mcp.json passed via `--mcp-config`.
 */
export function writeMcpConfig(port: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'cliai-mcp-'))
  const configPath = join(dir, 'mcp.json')
  const config = {
    mcpServers: agentkidBuiltinServers({ imagePort: port })
  }
  writeFileSync(configPath, JSON.stringify(config, null, 2))
  return configPath
}

/**
 * ClineCore reads `$CLINE_DATA_DIR/settings/cline_mcp_settings.json`.
 * Merges workspace MCP + AGENTKID builtins (pdf, markitdown, playwright, display-image).
 */
export function ensureClineSdkMcpSettings(
  dataDir: string,
  opts?: { imagePort?: number | null; cwd?: string }
): string {
  const settingsDir = join(dataDir, 'settings')
  if (!existsSync(settingsDir)) mkdirSync(settingsDir, { recursive: true })
  const configPath = join(settingsDir, 'cline_mcp_settings.json')

  const existing = readMcpServersFile(configPath)
  const workspace = opts?.cwd ? collectWorkspaceMcpServers(opts.cwd) : {}
  const builtins = agentkidBuiltinServers({ imagePort: opts?.imagePort })

  // Workspace/user first, then builtins win for AGENTKID-managed keys.
  const merged: Record<string, McpServerEntry> = {
    ...existing,
    ...workspace,
    ...builtins
  }

  writeFileSync(
    configPath,
    JSON.stringify(
      {
        mcpServers: merged
      },
      null,
      2
    )
  )
  return configPath
}
