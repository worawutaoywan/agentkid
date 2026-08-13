import {
  app,
  BrowserWindow,
  shell,
  ipcMain,
  globalShortcut,
  Menu,
  dialog,
  clipboard,
  nativeTheme
} from 'electron'
import { randomUUID } from 'crypto'
import { join } from 'path'
import { existsSync, writeFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { homedir, tmpdir } from 'os'
import { installLlmFetch } from './llmFetch'
import { startImageServer } from './imageServer'
import { readImageAsBase64 } from './imageResolve'
import { writeMcpConfig, ensureClineSdkMcpSettings } from './mcpConfig'
import { ClineTabManager, setClineSdkImagePort, agentkidClineSdkDataDir } from './clineEngine'
import { checkForAppUpdate } from './appUpdate'
import {
  loadModels,
  addModel,
  updateModel,
  deleteModel,
  getModelById,
  hasConfiguredApiKey,
  type ModelConfig
} from './models'
import { ensureBundledModels } from './bundledModels'
import {
  ensureUsageEndpointSetting,
  flushUsageQueue,
  reportInventory,
  USAGE_MONITOR_URL
} from './usageLog'
import {
  startRemotePolicyPolling,
  fetchRemotePolicy,
  applyRemotePolicy
} from './remotePolicy'
import { hostLabelForModel, normalizeModelProvider } from '../shared/modelProvider'
import { loadSettings, saveSettings, type AppSettings } from './settings'
import { ABOUT_CREDITS, BRAND } from '../shared/brand'
import { listClineSdkSessionsForCwd, listRecentClineSdkSessions } from './clineSdkSessions'
import {
  clearSessionOverlay,
  createArchiveProject,
  deleteArchiveProject,
  enrichSessions,
  peekSessionArchiveMeta,
  resolveSessionContextMeta,
  listArchiveProjects,
  renameArchiveProject,
  setSessionArchiveProject,
  setSessionTitle
} from './sessionProjects'
import { normalizeAgentEngine, usesClineSdkEngine } from '../shared/engine'
import {
  ALLOWED_SOURCE_EXTENSIONS,
  addSources,
  clearSources,
  listSources,
  removeSource,
  deleteTabSources,
  syncSourcesRules,
  vacuumLegacyByCwd
} from './sources'
import {
  createAppTray,
  disposeCompanion,
  enterFloatingMode,
  enterWorkspaceMode,
  getCompanionTarget,
  getPresentation,
  pushCompanionSnapshot,
  registerCompanionShortcut,
  setCompanionSessionEnsure,
  setCompanionTarget,
  togglePresentationMode,
  type CompanionSnapshot
} from './companion'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

installLlmFetch()

app.setName(BRAND.name)
// Keep native caption / menu chrome dark to match the in-app shell (esp. Windows).
nativeTheme.themeSource = 'dark'
if (process.platform === 'win32') {
  app.setAppUserModelId('com.worawutaoywan.agentkid')
}

// One Dock icon / one process — extra `npm run dev` focuses the existing window.
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

const clineTabs = new ClineTabManager()
/** Per-tab engine marker (always cline-sdk). Settings.agentEngine is the default for new tabs. */
const tabEngines = new Map<string, import('../shared/engine').AgentEngine>()

function engineForTab(tabId: string): import('../shared/engine').AgentEngine {
  return tabEngines.get(tabId) || normalizeAgentEngine(appSettings.agentEngine)
}

function syncRulesForEngine(
  tabId: string,
  cwd: string,
  _engine?: import('../shared/engine').AgentEngine
): void {
  if (!tabId || !cwd) return
  syncSourcesRules(cwd, listSources(tabId, cwd))
}

function setTabEngine(tabId: string, engine: import('../shared/engine').AgentEngine): void {
  tabEngines.set(tabId, normalizeAgentEngine(engine))
}
let mcpConfigPath: string | null = null
let currentModel: ModelConfig | null = null
let appSettings: AppSettings = loadSettings()
let mainWindow: BrowserWindow | null = null
/** Live status from the active renderer tab (for companion panel). */
let companionUiStatus = 'idle'
let isQuitting = false

function buildCompanionSnapshot(): CompanionSnapshot {
  const target = getCompanionTarget()
  const cwd = target?.cwd || appSettings.lastCwd || null
  const sessionId = target?.sessionId || null
  const meta = peekSessionArchiveMeta(target?.engine || 'cline-sdk', sessionId)
  const tabModel =
    (target?.tabId ? clineTabs.getModel(target.tabId) : null) ?? currentModel
  return {
    cwd,
    modelAlias: tabModel?.alias || null,
    modelId: tabModel?.model || null,
    modelHost: hostLabelForModel(
      tabModel?.baseUrl,
      tabModel?.provider ? normalizeModelProvider(tabModel.provider) : undefined
    ),
    engineLabel: null,
    status: companionUiStatus,
    tabId: target?.tabId || null,
    mode: target?.mode || 'act',
    engine: target?.engine || null,
    presentation: getPresentation(),
    sourcesCount: target?.tabId ? listSources(target.tabId, cwd || undefined).length : 0,
    sessionsCount: 0,
    sessionId,
    sessionTitle: meta.title || (sessionId ? `เซสชัน ${sessionId.slice(0, 8)}` : null),
    projectName: meta.projectName
  }
}

function quitApp(): void {
  isQuitting = true
  disposeCompanion()
  clineTabs.disposeAll()
  app.quit()
}

/** Open https links or local file/folder paths from chat (Windows/macOS/Linux). */
async function openUserTarget(raw: string): Promise<{ ok: boolean; error?: string }> {
  const target = String(raw || '')
    .trim()
    .replace(/^['"`]|['"`]$/g, '')
  if (!target) return { ok: false, error: 'empty' }

  try {
    if (/^https?:\/\//i.test(target)) {
      await shell.openExternal(target)
      return { ok: true }
    }

    let filePath = target
    if (/^file:\/\//i.test(target)) {
      try {
        filePath = fileURLToPath(target)
      } catch {
        await shell.openExternal(target)
        return { ok: true }
      }
    }

    // Normalize Windows-ish paths pasted with forward slashes
    if (/^[A-Za-z]:\//.test(filePath)) {
      filePath = filePath.replace(/\//g, '\\')
    }

    if (!existsSync(filePath)) {
      return { ok: false, error: 'not found' }
    }
    const err = await shell.openPath(filePath)
    if (err) return { ok: false, error: err }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    // Raise once the new window is ready (createWindow shows on ready-to-show).
    mainWindow?.once('ready-to-show', () => raiseBrowserWindow(mainWindow!))
    return
  }
  raiseBrowserWindow(mainWindow)
}

/** Bring a window above other apps — bare focus() is often ignored on macOS. */
function raiseBrowserWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  // Respect presentation lock — never raise main while floating is active.
  if (getPresentation() === 'floating') {
    win.hide()
    return
  }
  if (win.isMinimized()) win.restore()
  if (process.platform === 'darwin') {
    try {
      app.focus({ steal: true })
    } catch {
      app.focus()
    }
    if (app.dock && typeof app.dock.show === 'function') {
      try {
        app.dock.show()
      } catch {
        /* ignore */
      }
    }
  } else {
    app.focus()
  }
  win.show()
  win.focus()
  try {
    win.moveTop()
  } catch {
    /* ignore */
  }
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    enterWorkspaceMode()
  })
}

function pushPathUnique(out: string[], seen: Set<string>, raw: string): void {
  const p = String(raw ?? '').trim()
  if (!p || seen.has(p) || !existsSync(p)) return
  seen.add(p)
  out.push(p)
}

/** Paths of files currently on the OS clipboard (Finder/Explorer Copy). */
function readClipboardFilePaths(): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const tryPush = (raw: string) => {
    const p = String(raw ?? '').trim()
    if (!p) return
    const before = out.length
    pushPathUnique(out, seen, p)
    if (out.length > before) return
    if (p.startsWith('file:')) {
      try {
        pushPathUnique(out, seen, fileURLToPath(p))
      } catch {
        /* ignore */
      }
    } else if (/%[0-9A-Fa-f]{2}/.test(p)) {
      try {
        pushPathUnique(out, seen, decodeURIComponent(p))
      } catch {
        /* ignore */
      }
    }
  }
  try {
    if (process.platform === 'darwin') {
      const multi = clipboard.read('NSFilenamesPboardType')
      if (multi) {
        for (const m of multi.matchAll(/<string>([^<]+)<\/string>/g)) {
          tryPush(m[1])
        }
      }
      if (!out.length) {
        const one = clipboard.read('public.file-url')
        if (one) {
          for (const line of one.split(/\r?\n/)) {
            const t = line.trim()
            if (!t) continue
            try {
              tryPush(fileURLToPath(t))
            } catch {
              tryPush(t.replace(/^file:\/\//, ''))
            }
          }
        }
      }
    } else if (process.platform === 'win32') {
      try {
        const single = clipboard.readBuffer('FileNameW').toString('ucs2').replace(/\0/g, '').trim()
        if (single) tryPush(single)
      } catch {
        /* ignore */
      }
      if (!out.length) {
        try {
          const drop = clipboard.readBuffer('CF_HDROP').toString('ucs2')
          for (const part of drop.split('\0')) {
            const p = part.trim()
            if (/^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')) tryPush(p)
          }
        } catch {
          /* ignore */
        }
      }
    } else {
      const uriList = clipboard.read('text/uri-list') || clipboard.readText()
      for (const line of String(uriList || '').split(/\r?\n/)) {
        const t = line.trim()
        if (!t || t.startsWith('#')) continue
        if (t.startsWith('file:')) {
          try {
            tryPush(fileURLToPath(t))
          } catch {
            /* ignore */
          }
        } else if (t.startsWith('/')) {
          tryPush(t)
        }
      }
    }
  } catch {
    /* ignore */
  }
  return out
}

function initCurrentModel(): void {
  const models = loadModels()
  if (models.length === 0) {
    currentModel = null
    return
  }
  const preferredId = appSettings.lastModelId
  const fromSettings = preferredId ? models.find((m) => m.id === preferredId) : undefined
  currentModel = fromSettings ?? models[0] ?? null
  if (currentModel && (!appSettings.lastModelId || appSettings.lastModelId !== currentModel.id)) {
    appSettings = saveSettings({ lastModelId: currentModel.id })
  }
}

function resolveAppIcon(): string | undefined {
  const candidates = [
    join(process.resourcesPath, 'icons', 'icon.png'),
    join(__dirname, '../../icons/icon.png'),
    join(__dirname, '../../icons/icon.icns'),
    join(__dirname, '../../icons/icon.ico')
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return undefined
}

function createWindow() {
  const icon = resolveAppIcon()
  const isMac = process.platform === 'darwin'
  const isWin = process.platform === 'win32'
  // Custom dark chrome everywhere: hide the classic File/Edit menu strip
  // (shortcuts still work via the application menu). Hold Alt on Win/Linux
  // to peek the menu if needed.
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    show: false,
    autoHideMenuBar: true,
    title: BRAND.name,
    backgroundColor: '#121214',
    ...(icon ? { icon } : {}),
    // macOS traffic lights + Windows caption overlay share the same dark bar.
    ...(isMac || isWin
      ? {
          titleBarStyle: 'hidden',
          titleBarOverlay: {
            color: '#161618',
            symbolColor: '#cfcfd4',
            height: 44
          },
          ...(isMac ? { trafficLightPosition: { x: 14, y: 14 } } : {})
        }
      : {}),
    webPreferences: {
      preload: join(__dirname, '..', 'preload', 'index.mjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    }
  })
  mainWindow = win

  if (!isMac) {
    win.setMenuBarVisibility(false)
  }

  win.on('ready-to-show', () => {
    // Never surface the workspace while floating companion is the active mode
    // (ensure/createWindow races used to show both windows).
    if (getPresentation() === 'floating' || isQuitting) {
      win.hide()
      return
    }
    win.show()
  })

  win.on('close', (e) => {
    if (isQuitting) return
    // Close = quit. Companion is only via tray / Ctrl+Shift+Space — not the window X.
    e.preventDefault()
    quitApp()
  })

  win.webContents.on('console-message', (...args: unknown[]) => {
    const first = args[0] as { level?: number; message?: string } | undefined
    if (first && typeof first === 'object' && typeof first.level === 'number') {
      if (first.level >= 2) console.log(`[renderer:${first.level}] ${first.message ?? ''}`)
      return
    }
    const level = args[1]
    const message = args[2]
    if (typeof level === 'number' && level >= 2) {
      console.log(`[renderer:${level}] ${String(message ?? '')}`)
    }
  })
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.log(`[agentkid] did-fail-load code=${code} desc=${desc} url=${url}`)
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    console.log(`[agentkid] render-process-gone reason=${details.reason} exitCode=${details.exitCode}`)
  })
  win.webContents.on('preload-error', (_e, path, err) => {
    console.log(`[agentkid] preload-error path=${path} err=${err?.stack || err}`)
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.webContents.on('did-finish-load', () => {
      win.webContents.openDevTools({ mode: 'detach' })
    })
  }

  globalShortcut.register('CommandOrControl+R', () => {
    if (BrowserWindow.getFocusedWindow() === win) win.webContents.reload()
  })

  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [{
          label: BRAND.name,
          submenu: [
            { role: 'about' as const },
            { type: 'separator' as const },
            { role: 'services' as const },
            { type: 'separator' as const },
            { role: 'hide' as const },
            { role: 'hideOthers' as const },
            { role: 'unhide' as const },
            { type: 'separator' as const },
            { role: 'quit' as const }
          ]
        }]
      : [{
          label: 'File',
          submenu: [{ role: 'quit' as const }]
        }]),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'สลับมุมมอง',
          accelerator: 'CommandOrControl+Shift+Space',
          click: () => togglePresentationMode()
        },
        {
          label: 'Companion',
          click: () => enterFloatingMode()
        },
        {
          label: 'Workspace',
          click: () => enterWorkspaceMode()
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Session',
      submenu: [
        {
          label: 'New Tab',
          accelerator: 'CommandOrControl+T',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('ui:new-tab')
            }
          }
        },
        {
          label: 'Close Tab',
          accelerator: 'CommandOrControl+W',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('ui:close-tab')
            }
          }
        },
        { type: 'separator' },
        {
          label: 'Sources…',
          accelerator: 'CommandOrControl+Shift+S',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('ui:open-sources')
            }
          }
        },
        {
          label: 'Archive…',
          accelerator: 'CommandOrControl+Shift+H',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('ui:open-sessions')
            }
          }
        },
        {
          label: 'Restart Session',
          accelerator: 'CommandOrControl+Shift+R',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('ui:restart-session')
            }
          }
        }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))

  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  ipcMain.removeHandler('dialog:pickFolder')
  ipcMain.removeHandler('models:hasApiKey')
  ipcMain.removeHandler('cline:ensure')
  ipcMain.removeHandler('cline:prompt')
  ipcMain.removeHandler('cline:abort')
  ipcMain.removeHandler('cline:reset')
  ipcMain.removeHandler('cline:setMode')
  ipcMain.removeHandler('cline:approve')
  ipcMain.removeHandler('cline:resume')
  ipcMain.removeHandler('cline:listMcp')
  ipcMain.removeHandler('cline:toggleMcp')
  ipcMain.removeHandler('cline:listCheckpoints')
  ipcMain.removeHandler('cline:restoreCheckpoint')
  ipcMain.removeHandler('cline:compareCheckpoint')
  ipcMain.removeHandler('settings:get')
  ipcMain.removeHandler('settings:set')
  ipcMain.removeHandler('app:getVersion')
  ipcMain.removeHandler('app:checkUpdate')
  ipcMain.removeHandler('models:list')
  ipcMain.removeHandler('models:add')
  ipcMain.removeHandler('models:update')
  ipcMain.removeHandler('models:delete')
  ipcMain.removeHandler('clipboard:readText')
  ipcMain.removeHandler('clipboard:writeText')
  ipcMain.removeHandler('clipboard:readImage')
  ipcMain.removeHandler('clipboard:saveImageTemp')
  ipcMain.removeHandler('clipboard:readFilePaths')
  ipcMain.removeHandler('clipboard:availableFormats')
  ipcMain.removeHandler('shell:openPath')
  ipcMain.removeHandler('sessions:listForCwd')
  ipcMain.removeHandler('sessions:listRecent')
  ipcMain.removeHandler('sessions:resume')
  ipcMain.removeHandler('sessions:delete')
  ipcMain.removeHandler('sessions:setTitle')
  ipcMain.removeHandler('sessions:setProject')
  ipcMain.removeHandler('sessions:getMeta')
  ipcMain.removeHandler('archive:listProjects')
  ipcMain.removeHandler('archive:createProject')
  ipcMain.removeHandler('archive:renameProject')
  ipcMain.removeHandler('archive:deleteProject')
  ipcMain.removeHandler('sources:list')
  ipcMain.removeHandler('sources:add')
  ipcMain.removeHandler('sources:remove')
  ipcMain.removeHandler('sources:clear')
  ipcMain.removeHandler('sources:pickFiles')
  ipcMain.removeHandler('sources:pickFolders')
  ipcMain.removeHandler('images:read')
  ipcMain.removeAllListeners('cline:dispose')
  ipcMain.removeAllListeners('tab:setEngine')
  ipcMain.removeAllListeners('tab:clearEngine')
  ipcMain.removeAllListeners('model:select')
  ipcMain.removeAllListeners('model:activate')
  ipcMain.removeAllListeners('shell:openExternal')

  ipcMain.on(
    'tab:setEngine',
    (_e, payload: { tabId?: string; engine?: string }) => {
      const tabId = String(payload?.tabId ?? '').trim()
      if (!tabId) return
      setTabEngine(tabId, normalizeAgentEngine(payload?.engine))
    }
  )

  ipcMain.on('tab:clearEngine', (_e, tabId: string) => {
    const tid = String(tabId ?? '').trim()
    if (!tid) return
    tabEngines.delete(tid)
    // Tab close is the only place where sources should be deleted.
    // Session dispose/restart/remount must keep per-tab sources intact.
    deleteTabSources(tid)
  })

  ipcMain.handle('dialog:pickFolder', async () => {
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('sources:list', (_e, tabId: string, cwd?: string) =>
    listSources(String(tabId ?? ''), typeof cwd === 'string' ? cwd : undefined)
  )
  ipcMain.handle('sources:add', async (_e, tabId: string, cwd: string, paths: string[]) => {
    const tid = String(tabId ?? '')
    const target = String(cwd ?? '')
    const result = await addSources(tid, target, Array.isArray(paths) ? paths.map(String) : [])
    win.webContents.send('sources:changed', tid, result.sources)
    pushCompanionSnapshot()
    return result
  })
  ipcMain.handle('sources:remove', (_e, tabId: string, cwd: string, id: string) => {
    const tid = String(tabId ?? '')
    const target = String(cwd ?? '')
    const sources = removeSource(tid, target, String(id ?? ''))
    win.webContents.send('sources:changed', tid, sources)
    pushCompanionSnapshot()
    return sources
  })
  ipcMain.handle('sources:clear', (_e, tabId: string, cwd?: string) => {
    const tid = String(tabId ?? '')
    const sources = clearSources(tid, typeof cwd === 'string' ? cwd : undefined)
    win.webContents.send('sources:changed', tid, sources)
    pushCompanionSnapshot()
    return sources
  })
  ipcMain.handle('sources:pickFiles', async () => {
    const exts = ALLOWED_SOURCE_EXTENSIONS.map((e) => e.replace(/^\./, ''))
    const result = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      title: 'Add knowledge sources — files',
      filters: [
        { name: 'Documents & media', extensions: exts },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) return [] as string[]
    return result.filePaths
  })
  ipcMain.handle('sources:pickFolders', async () => {
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'multiSelections'],
      title: 'Add knowledge sources — folders'
    })
    if (result.canceled || result.filePaths.length === 0) return [] as string[]
    return result.filePaths
  })

  ipcMain.handle('images:read', (_e, filePath: string) => readImageAsBase64(String(filePath ?? '')))

  ipcMain.handle('models:hasApiKey', () => hasConfiguredApiKey())

  ipcMain.handle(
    'cline:ensure',
    async (
      _e,
      payload: {
        tabId?: string
        cwd?: string
        yolo?: boolean
        mode?: 'act' | 'plan'
        resumeSessionId?: string
        modelId?: string
      }
    ) => {
      const tabId = String(payload?.tabId ?? '').trim()
      if (!tabId) return { ok: false as const, error: 'missing tab id' }
      const cwd =
        (typeof payload?.cwd === 'string' && payload.cwd.trim()) ||
        appSettings.lastCwd ||
        homedir()
      syncRulesForEngine(tabId, cwd, 'cline-sdk')
      const model = getModelById(payload?.modelId) ?? currentModel
      return clineTabs.ensure(win, tabId, cwd, model, {
        yolo: Boolean(payload?.yolo ?? appSettings.skipPermissions),
        mode: payload?.mode === 'plan' ? 'plan' : 'act',
        resumeSessionId: payload?.resumeSessionId?.trim() || undefined
      })
    }
  )
  ipcMain.handle(
    'cline:prompt',
    async (
      _e,
      payload: {
        tabId?: string
        text?: string
        mode?: 'act' | 'plan'
        attachments?: string[]
        cwd?: string
        yolo?: boolean
        modelId?: string
      }
    ) => {
      const tabId = String(payload?.tabId ?? '').trim()
      if (!tabId) return { ok: false as const, error: 'missing tab id' }
      const cwd =
        (typeof payload?.cwd === 'string' && payload.cwd.trim()) ||
        appSettings.lastCwd ||
        homedir()
      const model = getModelById(payload?.modelId) ?? currentModel
      return clineTabs.prompt(win, tabId, String(payload?.text ?? ''), {
        mode: payload?.mode === 'plan' ? 'plan' : undefined,
        attachments: Array.isArray(payload?.attachments)
          ? payload.attachments.map(String)
          : undefined,
        cwd,
        yolo: Boolean(payload?.yolo ?? appSettings.skipPermissions),
        model
      })
    }
  )
  ipcMain.handle('cline:abort', (_e, tabId: string) => {
    clineTabs.abort(win, String(tabId ?? ''))
  })
  ipcMain.handle(
    'cline:setMode',
    async (_e, payload: { tabId?: string; mode?: 'act' | 'plan' }) => {
      const tabId = String(payload?.tabId ?? '').trim()
      if (!tabId) return { ok: false as const, error: 'missing tab id' }
      return clineTabs.setMode(win, tabId, payload?.mode === 'plan' ? 'plan' : 'act')
    }
  )
  ipcMain.handle(
    'cline:approve',
    (_e, payload: { requestId?: string; approved?: boolean }) => {
      const requestId = String(payload?.requestId ?? '').trim()
      if (!requestId) return { ok: false as const, error: 'missing request id' }
      clineTabs.resolveApproval(requestId, Boolean(payload?.approved))
      return { ok: true as const }
    }
  )
  ipcMain.handle(
    'cline:resume',
    async (
      _e,
      payload: { tabId?: string; cwd?: string; sessionId?: string; yolo?: boolean; modelId?: string }
    ) => {
      const tabId = String(payload?.tabId ?? '').trim()
      const sessionId = String(payload?.sessionId ?? '').trim()
      if (!tabId || !sessionId) return { ok: false as const, error: 'missing tab/session id' }
      const cwd =
        (typeof payload?.cwd === 'string' && payload.cwd.trim()) ||
        appSettings.lastCwd ||
        homedir()
      syncRulesForEngine(tabId, cwd, 'cline-sdk')
      const model = getModelById(payload?.modelId) ?? clineTabs.getModel(tabId) ?? currentModel
      return clineTabs.ensure(win, tabId, cwd, model, {
        yolo: Boolean(payload?.yolo ?? appSettings.skipPermissions),
        resumeSessionId: sessionId
      })
    }
  )
  ipcMain.handle(
    'cline:reset',
    async (
      _e,
      payload: { tabId?: string; cwd?: string; yolo?: boolean; mode?: 'act' | 'plan'; modelId?: string }
    ) => {
      const tabId = String(payload?.tabId ?? '').trim()
      if (!tabId) return { ok: false as const, error: 'missing tab id' }
      const cwd =
        (typeof payload?.cwd === 'string' && payload.cwd.trim()) ||
        appSettings.lastCwd ||
        homedir()
      const model = getModelById(payload?.modelId) ?? clineTabs.getModel(tabId) ?? currentModel
      return clineTabs.reset(win, tabId, cwd, model, {
        yolo: Boolean(payload?.yolo ?? appSettings.skipPermissions),
        mode: payload?.mode === 'plan' ? 'plan' : 'act'
      })
    }
  )
  ipcMain.on('cline:dispose', (_e, tabId: string) => {
    const id = String(tabId ?? '')
    clineTabs.dispose(id)
  })

  ipcMain.handle(
    'cline:listMcp',
    async (_e, payload?: { cwd?: string }) => {
      const cwd =
        (typeof payload?.cwd === 'string' && payload.cwd.trim()) ||
        appSettings.lastCwd ||
        homedir()
      return clineTabs.listMcp(cwd)
    }
  )
  ipcMain.handle(
    'cline:toggleMcp',
    async (_e, payload: { tabId?: string; name?: string; enabled?: boolean; cwd?: string }) => {
      const tabId = String(payload?.tabId ?? '').trim()
      const name = String(payload?.name ?? '').trim()
      if (!tabId || !name) return { ok: false as const, error: 'missing tab/name' }
      return clineTabs.toggleMcp(win, tabId, name, Boolean(payload?.enabled), payload?.cwd)
    }
  )
  ipcMain.handle('cline:listCheckpoints', (_e, tabId: string) => {
    return clineTabs.getCheckpoints(String(tabId ?? ''))
  })
  ipcMain.handle(
    'cline:restoreCheckpoint',
    async (
      _e,
      payload: { tabId?: string; runCount?: number; workspace?: boolean; messages?: boolean }
    ) => {
      const tabId = String(payload?.tabId ?? '').trim()
      const runCount = Number(payload?.runCount)
      if (!tabId || !Number.isFinite(runCount)) {
        return { ok: false as const, error: 'missing tab/runCount' }
      }
      return clineTabs.restoreCheckpoint(win, tabId, runCount, {
        workspace: payload?.workspace,
        messages: payload?.messages
      })
    }
  )
  ipcMain.handle(
    'cline:compareCheckpoint',
    async (_e, payload: { tabId?: string; runCount?: number }) => {
      const tabId = String(payload?.tabId ?? '').trim()
      const runCount = Number(payload?.runCount)
      if (!tabId || !Number.isFinite(runCount)) {
        return { ok: false as const, error: 'missing tab/runCount' }
      }
      return clineTabs.compareCheckpoint(tabId, runCount)
    }
  )

  ipcMain.handle('settings:get', () => appSettings)
  ipcMain.handle('settings:set', (_e, patch: Partial<AppSettings>) => {
    const prev = appSettings
    if (patch.agentEngine !== undefined) {
      patch = { ...patch, agentEngine: normalizeAgentEngine(patch.agentEngine) }
    }
    appSettings = saveSettings(patch)
    win.webContents.send('settings:changed', appSettings)

    if (patch.agentEngine && patch.agentEngine !== prev.agentEngine) {
      win.webContents.send('ui:default-engine-changed', appSettings.agentEngine)
    }

    pushCompanionSnapshot()
    return appSettings
  })

  ipcMain.handle('app:getVersion', () => app.getVersion())
  ipcMain.handle('app:checkUpdate', () => checkForAppUpdate())

  ipcMain.handle('clipboard:readText', () => clipboard.readText())
  ipcMain.handle('clipboard:writeText', (_e, text: string) => {
    clipboard.writeText(String(text ?? ''))
  })
  ipcMain.handle('clipboard:readImage', () => {
    const img = clipboard.readImage()
    if (img.isEmpty()) return null
    const size = img.getSize()
    return {
      base64Data: img.toPNG().toString('base64'),
      mimeType: 'image/png',
      width: size.width,
      height: size.height
    }
  })
  ipcMain.handle('clipboard:saveImageTemp', (_e, base64Data: string) => {
    const buf = Buffer.from(String(base64Data ?? ''), 'base64')
    if (!buf.length) return null
    const path = join(tmpdir(), `agentkid-paste-${Date.now()}.png`)
    writeFileSync(path, buf)
    return path
  })
  ipcMain.handle('clipboard:readFilePaths', () => readClipboardFilePaths())
  ipcMain.handle('clipboard:availableFormats', () => {
    try {
      return clipboard.availableFormats()
    } catch {
      return []
    }
  })

  ipcMain.on('shell:openExternal', (_e, url: string) => {
    void openUserTarget(url)
  })
  ipcMain.handle('shell:openPath', async (_e, target: string) => {
    return openUserTarget(target)
  })

  ipcMain.handle('models:list', () => loadModels())
  ipcMain.handle('models:add', (_e, model: Omit<ModelConfig, 'id'>) => addModel(model))
  ipcMain.handle('models:update', (_e, id: string, patch: Partial<Omit<ModelConfig, 'id'>>) =>
    updateModel(id, patch)
  )
  ipcMain.handle('models:delete', (_e, id: string) => {
    deleteModel(id)
  })
  ipcMain.on('model:select', (_e, id: string, opts?: { tabId?: string } | null) => {
    const models = loadModels()
    const next = models.find((m) => m.id === id) ?? null
    if (next?.id === currentModel?.id) {
      // Same global model — still remount the requesting tab if model binding changed per-tab.
      const tabId = String(opts?.tabId ?? '').trim()
      if (tabId) {
        clineTabs.dispose(tabId)
        win.webContents.send('ui:model-changed-reset', tabId)
      }
      return
    }
    currentModel = next
    if (next) {
      appSettings = saveSettings({ lastModelId: next.id })
      win.webContents.send('settings:changed', appSettings)
    }
    win.webContents.send('model:changed', currentModel)
    pushCompanionSnapshot()
    const tabId = String(opts?.tabId ?? '').trim()
    if (tabId) {
      clineTabs.dispose(tabId)
      win.webContents.send('ui:model-changed-reset', tabId)
    } else {
      clineTabs.disposeAll()
      win.webContents.send('ui:model-changed-reset')
    }
  })

  /** Update active model for chrome/companion without resetting tab sessions. */
  ipcMain.on('model:activate', (_e, id: string) => {
    const next = getModelById(id)
    if (!next || next.id === currentModel?.id) return
    currentModel = next
    appSettings = saveSettings({ lastModelId: next.id })
    win.webContents.send('settings:changed', appSettings)
    win.webContents.send('model:changed', currentModel)
    pushCompanionSnapshot()
  })

  ipcMain.handle(
    'sessions:listForCwd',
    async (_e, cwd: string, engine?: string) => {
      const target =
        typeof cwd === 'string' && cwd ? cwd : appSettings.lastCwd || homedir()
      const eng = normalizeAgentEngine(engine ?? appSettings.agentEngine)
      const list = await listClineSdkSessionsForCwd(clineTabs, target)
      return enrichSessions(eng, list)
    }
  )
  ipcMain.handle('sessions:listRecent', async (_e, engine?: string) => {
    const eng = normalizeAgentEngine(engine ?? appSettings.agentEngine)
    const list = await listRecentClineSdkSessions(clineTabs)
    return enrichSessions(eng, list)
  })
  ipcMain.handle(
    'sessions:getMeta',
    async (_e, payload: { id?: string; engine?: string }) => {
      const eng = normalizeAgentEngine(payload?.engine ?? appSettings.agentEngine)
      const id = String(payload?.id ?? '').trim()
      if (!id) {
        return {
          displayTitle: null,
          customTitle: null,
          projectName: null,
          projectId: null
        }
      }
      let historyTitle: string | null = null
      try {
        const recent = await listRecentClineSdkSessions(clineTabs, 120)
        const row = recent.find((s) => s.id === id)
        historyTitle = row?.title?.trim() || null
      } catch {
        historyTitle = null
      }
      return resolveSessionContextMeta(eng, id, historyTitle)
    }
  )
  ipcMain.handle(
    'sessions:delete',
    async (_e, payload: { projectKey?: string; id?: string; engine?: string }) => {
      const id = String(payload?.id ?? '')
      const eng = normalizeAgentEngine(payload?.engine ?? appSettings.agentEngine)
      const result = await clineTabs.deleteHistory(id)
      if (result.ok) clearSessionOverlay(eng, id)
      return result
    }
  )
  ipcMain.handle('archive:listProjects', () => listArchiveProjects())
  ipcMain.handle(
    'archive:createProject',
    (
      _e,
      payload: { name?: string; sessionId?: string; engine?: string }
    ) => {
      const result = createArchiveProject(String(payload?.name ?? ''), {
        engine: normalizeAgentEngine(payload?.engine ?? appSettings.agentEngine),
        sessionId: payload?.sessionId
      })
      if (payload?.sessionId) {
        win.webContents.send('sessions:meta-changed', {
          id: String(payload.sessionId),
          engine: normalizeAgentEngine(payload?.engine ?? appSettings.agentEngine)
        })
      }
      pushCompanionSnapshot()
      return result
    }
  )
  ipcMain.handle(
    'archive:renameProject',
    (_e, payload: { id?: string; name?: string }) => {
      const result = renameArchiveProject(String(payload?.id ?? ''), String(payload?.name ?? ''))
      pushCompanionSnapshot()
      return result
    }
  )
  ipcMain.handle('archive:deleteProject', (_e, id: string) => {
    const result = deleteArchiveProject(String(id ?? ''))
    pushCompanionSnapshot()
    return result
  })
  ipcMain.handle(
    'sessions:setTitle',
    (_e, payload: { id?: string; title?: string; engine?: string }) => {
      const eng = normalizeAgentEngine(payload?.engine ?? appSettings.agentEngine)
      const id = String(payload?.id ?? '')
      const result = setSessionTitle(eng, id, String(payload?.title ?? ''))
      win.webContents.send('sessions:meta-changed', { id, engine: eng })
      pushCompanionSnapshot()
      return result
    }
  )
  ipcMain.handle(
    'sessions:setProject',
    (_e, payload: { id?: string; projectId?: string | null; engine?: string }) => {
      const eng = normalizeAgentEngine(payload?.engine ?? appSettings.agentEngine)
      const id = String(payload?.id ?? '')
      const result = setSessionArchiveProject(
        eng,
        id,
        payload?.projectId ? String(payload.projectId) : null
      )
      win.webContents.send('sessions:meta-changed', { id, engine: eng })
      pushCompanionSnapshot()
      return result
    }
  )
  ipcMain.handle(
    'sessions:resume',
    async (
      _e,
      payload: { tabId: string; id: string; cwd?: string; dryRun?: boolean; engine?: string }
    ) => {
      const tabId = String(payload?.tabId ?? '').trim()
      const id = String(payload?.id ?? '').trim()
      if (!tabId) return { ok: false as const, error: 'missing tab id' }
      if (!id) return { ok: false as const, error: 'missing session id' }

      const eng = normalizeAgentEngine(payload.engine ?? engineForTab(tabId))
      setTabEngine(tabId, eng)

      const nextCwd =
        (typeof payload.cwd === 'string' && payload.cwd.trim()) ||
        appSettings.lastCwd ||
        homedir()
      if (payload.dryRun) {
        return {
          ok: true as const,
          id,
          cwd: nextCwd,
          tabId,
          alreadyActive: clineTabs.getSessionId(tabId) === id
        }
      }
      if (appSettings.lastCwd !== nextCwd) {
        appSettings = saveSettings({ lastCwd: nextCwd })
        win.webContents.send('settings:changed', appSettings)
      }
      win.webContents.send('session:cwd', tabId, nextCwd)
      syncRulesForEngine(tabId, nextCwd, 'cline-sdk')
      const model = clineTabs.getModel(tabId) ?? currentModel
      const result = await clineTabs.ensure(win, tabId, nextCwd, model, {
        yolo: Boolean(appSettings.skipPermissions),
        resumeSessionId: id
      })
      if (!result.ok) return { ok: false as const, error: result.error || 'resume failed' }
      win.webContents.send('session:resumed', tabId, id)
      return { ok: true as const, id, cwd: nextCwd, tabId, alreadyActive: false as const }
    }
  )

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '..', 'renderer', 'index.html'))
  }

  win.on('closed', () => {
    clineTabs.disposeAll()
    if (mainWindow === win) mainWindow = null
  })
}

function registerCompanionIpc(): void {
  ipcMain.removeHandler('companion:getSnapshot')
  ipcMain.removeHandler('companion:prompt')
  ipcMain.removeHandler('companion:openFull')
  ipcMain.removeHandler('companion:hide')
  ipcMain.removeHandler('companion:show')
  ipcMain.removeHandler('companion:reportStatus')
  ipcMain.removeHandler('companion:reportSession')
  ipcMain.removeHandler('companion:setMode')
  ipcMain.removeHandler('companion:abort')
  ipcMain.removeHandler('companion:startSession')
  ipcMain.removeHandler('companion:getPresentation')
  ipcMain.removeHandler('companion:setPresentation')
  ipcMain.removeHandler('companion:togglePresentation')

  ipcMain.handle('companion:getSnapshot', () => buildCompanionSnapshot())

  const ensureCompanionSession = async (): Promise<
    { ok: true; tabId: string; cwd: string } | { ok: false; error: string }
  > => {
    const existing = getCompanionTarget()
    let cwd = (existing?.cwd || appSettings.lastCwd || '').trim()
    if (!cwd || !existsSync(cwd)) cwd = homedir()
    // Do not force setupComplete here — Companion should reuse the workspace session.
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow()
      mainWindow?.once('ready-to-show', () => {
        if (!isQuitting && getPresentation() === 'floating') mainWindow?.hide()
      })
      if (mainWindow?.isVisible() && getPresentation() === 'floating') mainWindow.hide()
    } else if (getPresentation() === 'floating') {
      mainWindow.hide()
    }
    const win = mainWindow!
    // Reuse the workspace tab whenever we already have one — never spawn a blank
    // companion-only session that looks "not set up" while a model is already selected.
    const tabId = existing?.tabId?.trim() || randomUUID()
    const engine = 'cline-sdk'
    const mode = existing?.mode || 'act'
    setTabEngine(tabId, engine)
    setCompanionTarget({ tabId, cwd, mode, engine })
    companionUiStatus = 'starting'
    pushCompanionSnapshot()
    win.webContents.send('ui:companion-bootstrap', { tabId, cwd, engine })
    const model =
      clineTabs.getModel(tabId) ?? currentModel ?? getModelById(appSettings.lastModelId)
    if (model && model.id !== currentModel?.id) {
      currentModel = model
      pushCompanionSnapshot()
    }
    if (!model) {
      companionUiStatus = 'error'
      pushCompanionSnapshot()
      return {
        ok: false,
        error: 'ยังไม่มีโมเดล — เพิ่มโมเดลในการตั้งค่าแล้วลองใหม่'
      }
    }
    const ensured = await clineTabs.ensure(win, tabId, cwd, model, {
      yolo: Boolean(appSettings.skipPermissions),
      mode
    })
    if (!ensured.ok) {
      companionUiStatus = 'error'
      pushCompanionSnapshot()
      return { ok: false, error: ensured.error || 'เปิดเซสชันไม่สำเร็จ' }
    }
    setCompanionTarget({
      tabId,
      cwd,
      mode,
      engine,
      sessionId: ensured.sessionId || null
    })
    companionUiStatus = 'running'
    pushCompanionSnapshot()
    return { ok: true, tabId, cwd }
  }

  ipcMain.handle('companion:startSession', async () => ensureCompanionSession())
  setCompanionSessionEnsure(() => ensureCompanionSession())
  ipcMain.handle('companion:reportSession', (_e, payload: {
    tabId?: string | null
    cwd?: string | null
    mode?: 'act' | 'plan'
    engine?: string | null
    sessionId?: string | null
  }) => {
    const tabId = String(payload?.tabId || '').trim()
    const cwd = String(payload?.cwd || '').trim()
    if (!tabId || !cwd) {
      // Don't wipe an auto-started companion session when full app is still booting.
      if (getCompanionTarget()?.tabId) return { ok: true }
      setCompanionTarget(null)
      pushCompanionSnapshot()
      return { ok: true }
    }
    const prev = getCompanionTarget()
    const mode =
      payload?.mode === 'plan' || payload?.mode === 'act'
        ? payload.mode
        : prev?.tabId === tabId
          ? prev.mode
          : 'act'
    const sessionId =
      payload?.sessionId !== undefined
        ? payload.sessionId
          ? String(payload.sessionId)
          : null
        : prev?.tabId === tabId
          ? prev.sessionId || null
          : null
    setCompanionTarget({
      tabId,
      cwd,
      mode,
      engine: String(payload?.engine || prev?.engine || 'cline-sdk'),
      sessionId
    })
    pushCompanionSnapshot()
    return { ok: true }
  })
  ipcMain.handle('companion:prompt', async (_e, payload: {
    text?: string
    mode?: 'act' | 'plan'
    attachments?: string[]
  }) => {
    const trimmed = String(payload?.text || '').trim()
    const attachments = Array.isArray(payload?.attachments)
      ? payload.attachments.map(String).map((p) => p.trim()).filter(Boolean)
      : []
    if (!trimmed && attachments.length === 0) return { ok: false, error: 'ว่างเปล่า' }
    let target = getCompanionTarget()
    if (!target?.tabId) {
      const started = await ensureCompanionSession()
      if (!started.ok) return { ok: false, error: started.error }
      target = getCompanionTarget()
    }
    if (!target?.tabId) return { ok: false, error: 'ยังไม่พร้อม' }
    if (!usesClineSdkEngine(normalizeAgentEngine(target.engine))) {
      if (!mainWindow || mainWindow.isDestroyed()) createWindow()
      mainWindow?.webContents.send('ui:companion-prompt', trimmed)
      return { ok: true }
    }
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow()
      mainWindow?.hide()
    }
    const win = mainWindow!
    const mode = payload?.mode === 'plan' ? 'plan' : target.mode
    const tabModel = clineTabs.getModel(target.tabId) ?? currentModel
    const ensured = await clineTabs.ensure(win, target.tabId, target.cwd, tabModel, {
      yolo: Boolean(appSettings.skipPermissions),
      mode
    })
    if (!ensured.ok) return { ok: false, error: ensured.error || 'เปิดเซสชันไม่สำเร็จ' }
    setCompanionTarget({ ...target, mode })
    companionUiStatus = 'busy'
    pushCompanionSnapshot()
    return clineTabs.prompt(win, target.tabId, trimmed, {
      mode,
      attachments,
      cwd: target.cwd,
      yolo: Boolean(appSettings.skipPermissions),
      model: tabModel
    })
  })
  ipcMain.handle('companion:setMode', async (_e, mode: 'act' | 'plan') => {
    const target = getCompanionTarget()
    if (!target?.tabId) return { ok: false, error: 'ยังไม่มีเซสชัน' }
    const next = mode === 'plan' ? 'plan' : 'act'
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow()
      mainWindow?.hide()
    }
    const win = mainWindow!
    if (usesClineSdkEngine(normalizeAgentEngine(target.engine))) {
      const r = await clineTabs.setMode(win, target.tabId, next)
      if (!r.ok) return r
    }
    setCompanionTarget({ ...target, mode: next })
    pushCompanionSnapshot()
    return { ok: true }
  })
  ipcMain.handle('companion:abort', () => {
    const target = getCompanionTarget()
    if (!target?.tabId || !mainWindow || mainWindow.isDestroyed()) return { ok: false }
    clineTabs.abort(mainWindow, target.tabId)
    return { ok: true }
  })
  ipcMain.handle('companion:openFull', () => {
    enterWorkspaceMode()
    return { ok: true }
  })
  ipcMain.handle('companion:hide', () => {
    enterWorkspaceMode()
    return { ok: true }
  })
  ipcMain.handle('companion:show', () => {
    enterFloatingMode()
    return { ok: true }
  })
  ipcMain.handle('companion:getPresentation', () => getPresentation())
  ipcMain.handle('companion:setPresentation', (_e, mode: string) => {
    if (mode === 'floating') enterFloatingMode()
    else enterWorkspaceMode()
    return { ok: true, presentation: getPresentation() }
  })
  ipcMain.handle('companion:togglePresentation', () => {
    togglePresentationMode()
    return { ok: true, presentation: getPresentation() }
  })
  ipcMain.handle('companion:reportStatus', (_e, status: string) => {
    companionUiStatus = String(status || 'idle')
    pushCompanionSnapshot()
    return { ok: true }
  })
}

if (gotSingleInstanceLock) {
  void app.whenReady().then(async () => {
    console.log('[agentkid] app ready, creating window')
    app.setAboutPanelOptions({
      applicationName: BRAND.name,
      applicationVersion: app.getVersion(),
      copyright: BRAND.aboutCopyright,
      credits: ABOUT_CREDITS
    })
    appSettings = loadSettings()
    ensureUsageEndpointSetting()
    ensureBundledModels()
    vacuumLegacyByCwd()
    startRemotePolicyPolling()
    appSettings = loadSettings()
    if (appSettings.lastCwd && !existsSync(appSettings.lastCwd)) {
      appSettings = saveSettings({ lastCwd: undefined })
    }
    initCurrentModel()
    void flushUsageQueue()
    try {
      reportInventory()
    } catch {
      /* ignore */
    }
    console.log(`[agentkid] usage monitor → ${USAGE_MONITOR_URL}`)
    try {
      const { port } = await startImageServer(() => mainWindow ?? BrowserWindow.getAllWindows()[0] ?? null)
      mcpConfigPath = writeMcpConfig(port)
      setClineSdkImagePort(port)
      ensureClineSdkMcpSettings(agentkidClineSdkDataDir(), { imagePort: port })
      console.log(`[agentkid] image server on 127.0.0.1:${port}, mcp config at ${mcpConfigPath}`)
    } catch (e) {
      console.error('[agentkid] failed to start image server:', e)
    }
    createWindow()
    createAppTray({
      getMainWindow: () => mainWindow,
      focusMainWindow,
      getSnapshot: buildCompanionSnapshot,
      onQuit: quitApp
    })
    registerCompanionShortcut()
    registerCompanionIpc()

    if (process.argv.includes('--harbor-turn')) {
      try {
        const policy = await fetchRemotePolicy()
        const routes = policy.routes || {}
        console.log(
          `[harbor-turn] policy v${policy.version} routes=${JSON.stringify(routes)} models=${(policy.models || []).length}`
        )
        const model = getModelById('glm-max') || currentModel
        if (!model) {
          console.error('[harbor-turn] no glm-max model configured')
          app.exit(2)
          return
        }
        const applied = applyRemotePolicy(model)
        console.log(
          '[harbor-turn] apply',
          applied.ok
            ? {
                routed: applied.routed,
                usedId: applied.usedId,
                usedAlias: applied.usedAlias,
                usedModel: applied.usedModel,
                provider: applied.model.provider,
                baseUrl: applied.model.baseUrl
              }
            : applied
        )
        if (!mainWindow || mainWindow.isDestroyed()) createWindow()
        const win = mainWindow!
        const tabId = randomUUID()
        const cwd = appSettings.lastCwd || homedir()
        const ensured = await clineTabs.ensure(win, tabId, cwd, model, {
          yolo: true,
          mode: 'act'
        })
        if (!ensured.ok) {
          console.error('[harbor-turn] ensure failed', ensured)
          app.exit(3)
          return
        }
        console.log('[harbor-turn] prompting…')
        const result = await clineTabs.prompt(
          win,
          tabId,
          'Reply with exactly one line: HARBOR_OK',
          { mode: 'act', yolo: true, cwd, model }
        )
        console.log('[harbor-turn] prompt result', result)
        await flushUsageQueue()
        await new Promise((r) => setTimeout(r, 2500))
        app.exit(result.ok ? 0 : 4)
        return
      } catch (e) {
        console.error('[harbor-turn] failed', e)
        app.exit(5)
        return
      }
    }

    app.on('activate', () => {
      // Dock / taskbar click — always surface the workspace (never leave it buried).
      if (!mainWindow || mainWindow.isDestroyed()) createWindow()
      enterWorkspaceMode()
      if (mainWindow && !mainWindow.isDestroyed()) raiseBrowserWindow(mainWindow)
    })
  })

  app.on('will-quit', () => {
    isQuitting = true
    globalShortcut.unregisterAll()
    disposeCompanion()
  })

  app.on('window-all-closed', () => {
    // Tray keeps the process alive on all platforms.
  })

  app.on('before-quit', () => {
    isQuitting = true
    clineTabs.disposeAll()
  })
}
