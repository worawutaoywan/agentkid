import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  globalShortcut,
  nativeImage,
  screen,
  type NativeImage
} from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { BRAND } from '../shared/brand'
import { loadSettings, saveSettings } from './settings'

/** Two intentional presentation modes — not minimize/restore. */
export type UiPresentation = 'workspace' | 'floating'

/** User-facing labels — product language, not window-size jargon. */
export const PRESENTATION_LABEL = {
  floating: 'Companion',
  workspace: 'Workspace',
  toggle: 'สลับมุมมอง',
  menuGroup: 'มุมมอง'
} as const

export type CompanionSnapshot = {
  cwd: string | null
  modelAlias: string | null
  modelId: string | null
  /** Where inference runs (Z.AI, Anthropic, host…). */
  modelHost: string | null
  engineLabel: string | null
  status: string
  tabId: string | null
  mode: 'act' | 'plan'
  engine: string | null
  presentation: UiPresentation
  sourcesCount: number
  sessionsCount: number
  sessionId: string | null
  sessionTitle: string | null
  projectName: string | null
}

export type CompanionSessionTarget = {
  tabId: string
  cwd: string
  mode: 'act' | 'plan'
  engine: string
  sessionId?: string | null
}

let companionTarget: CompanionSessionTarget | null = null
let presentation: UiPresentation = 'workspace'

export function setCompanionTarget(next: CompanionSessionTarget | null): void {
  companionTarget = next
}

export function getCompanionTarget(): CompanionSessionTarget | null {
  return companionTarget
}

export function getPresentation(): UiPresentation {
  return presentation
}

type CompanionDeps = {
  getMainWindow: () => BrowserWindow | null
  focusMainWindow: () => void
  getSnapshot: () => CompanionSnapshot
  onQuit: () => void
}

let tray: Tray | null = null
let companionWindow: BrowserWindow | null = null
let deps: CompanionDeps | null = null

function loadPng(path: string): NativeImage | null {
  if (!existsSync(path)) return null
  const img = nativeImage.createFromPath(path)
  return img.isEmpty() ? null : img
}

function resolveTrayIcon(): NativeImage {
  const roots = [
    join(process.resourcesPath, 'icons'),
    join(__dirname, '../../icons')
  ]

  if (process.platform === 'darwin') {
    for (const root of roots) {
      const lo = loadPng(join(root, 'trayTemplate.png'))
      const hi = loadPng(join(root, 'laura.c@example.net'))
      if (!lo && !hi) continue
      if (lo && hi) {
        const img = nativeImage.createEmpty()
        img.addRepresentation({
          scaleFactor: 1.0,
          width: 22,
          height: 22,
          buffer: lo.toPNG()
        })
        img.addRepresentation({
          scaleFactor: 2.0,
          width: 44,
          height: 44,
          buffer: hi.toPNG()
        })
        img.setTemplateImage(true)
        return img
      }
      const single = (lo || hi)!
      single.setTemplateImage(true)
      return single
    }
    // Never fall back to icon.png on macOS (opaque RGB → black square in menu bar).
    for (const root of roots) {
      const color = loadPng(join(root, 'tray.png')) || loadPng(join(root, 'kevin.m@example.com'))
      if (color) return color
    }
    return nativeImage.createEmpty()
  }

  for (const root of roots) {
    const color = loadPng(join(root, 'tray.png')) || loadPng(join(root, 'kevin.m@example.com'))
    if (color) return color
  }

  for (const root of roots) {
    const fallback = loadPng(join(root, 'icon.png'))
    if (fallback) return fallback.resize({ width: 24, height: 24, quality: 'best' })
  }
  return nativeImage.createEmpty()
}

function clampCompanionBounds(bounds: {
  x: number
  y: number
  width: number
  height: number
}): { x: number; y: number; width: number; height: number } {
  const width = Math.max(340, Math.round(bounds.width))
  const height = Math.max(440, Math.round(bounds.height))
  const display = screen.getDisplayMatching({
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width,
    height
  })
  const work = display.workArea
  const x = Math.min(Math.max(Math.round(bounds.x), work.x), work.x + work.width - Math.min(width, work.width))
  const y = Math.min(
    Math.max(Math.round(bounds.y), work.y),
    work.y + work.height - Math.min(height, work.height)
  )
  return {
    x,
    y,
    width: Math.min(width, work.width),
    height: Math.min(height, work.height)
  }
}

function defaultCompanionBounds(width: number, height: number): {
  x: number
  y: number
  width: number
  height: number
} {
  const display = screen.getPrimaryDisplay()
  const work = display.workArea
  const margin = 20
  return {
    x: Math.round(work.x + work.width - width - margin),
    y: Math.round(work.y + work.height - height - margin),
    width,
    height
  }
}

function positionCompanion(win: BrowserWindow): void {
  const [w, h] = win.getSize()
  const saved = loadSettings().companionBounds
  const next = saved
    ? clampCompanionBounds(saved)
    : defaultCompanionBounds(w, h)
  win.setBounds(next)
}

let persistBoundsTimer: ReturnType<typeof setTimeout> | null = null

function schedulePersistCompanionBounds(win: BrowserWindow): void {
  if (persistBoundsTimer) clearTimeout(persistBoundsTimer)
  persistBoundsTimer = setTimeout(() => {
    persistBoundsTimer = null
    if (win.isDestroyed()) return
    const b = win.getBounds()
    saveSettings({ companionBounds: clampCompanionBounds(b) })
  }, 200)
}

function companionPreload(): string {
  return join(__dirname, '..', 'preload', 'index.mjs')
}

function loadCompanionUrl(win: BrowserWindow): void {
  const base = process.env['ELECTRON_RENDERER_URL']
  if (base) {
    void win.loadURL(`${base.replace(/\/$/, '')}/companion.html`)
  } else {
    void win.loadFile(join(__dirname, '..', 'renderer', 'companion.html'))
  }
}

function hideMainWindow(): void {
  const main = deps?.getMainWindow()
  if (!main || main.isDestroyed()) return
  main.hide()
}

function hideCompanionWindow(): void {
  const win = getCompanionWindow()
  if (!win || win.isDestroyed()) return
  win.hide()
}

/** Only one presentation surface may be visible. */
function enforceExclusivePresentation(): void {
  if (presentation === 'floating') {
    hideMainWindow()
  } else {
    hideCompanionWindow()
  }
}

function refreshTrayChrome(): void {
  if (!tray) return
  const modeLabel =
    presentation === 'floating' ? PRESENTATION_LABEL.floating : PRESENTATION_LABEL.workspace
  tray.setToolTip(`${BRAND.name} · ${modeLabel}`)
  tray.setContextMenu(buildTrayMenu())
}

function broadcastPresentation(): void {
  const main = deps?.getMainWindow()
  if (main && !main.isDestroyed()) {
    main.webContents.send('ui:presentation', presentation)
  }
  const companion = getCompanionWindow()
  if (companion && !companion.isDestroyed()) {
    companion.webContents.send('ui:presentation', presentation)
  }
  pushCompanionSnapshot()
  refreshTrayChrome()
}

export function createCompanionWindow(): BrowserWindow {
  if (companionWindow && !companionWindow.isDestroyed()) return companionWindow

  const win = new BrowserWindow({
    width: 400,
    height: 580,
    minWidth: 340,
    minHeight: 440,
    show: false,
    frame: false,
    transparent: false,
    resizable: true,
    movable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#161618',
    title: `${BRAND.name} · ${PRESENTATION_LABEL.floating}`,
    webPreferences: {
      preload: companionPreload(),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false
    }
  })

  companionWindow = win
  positionCompanion(win)
  loadCompanionUrl(win)

  if (process.platform === 'darwin') {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    win.setAlwaysOnTop(true, 'floating')
  }

  win.on('moved', () => schedulePersistCompanionBounds(win))
  win.on('resized', () => schedulePersistCompanionBounds(win))
  win.on('closed', () => {
    if (companionWindow === win) companionWindow = null
  })

  return win
}

export function getCompanionWindow(): BrowserWindow | null {
  if (companionWindow && !companionWindow.isDestroyed()) return companionWindow
  return null
}

export function pushCompanionSnapshot(): void {
  const win = getCompanionWindow()
  if (!win || !deps) return
  win.webContents.send('companion:snapshot', deps.getSnapshot())
}

/** Warm / ensure agent session — set from main IPC registration. */
let ensureCompanionSessionFn: (() => Promise<unknown>) | null = null

export function setCompanionSessionEnsure(fn: () => Promise<unknown>): void {
  ensureCompanionSessionFn = fn
}

export function warmCompanionSession(): void {
  void ensureCompanionSessionFn?.()
}

/** Intentional mode: compact always-on-top agent panel. */
export function enterFloatingMode(): void {
  presentation = 'floating'
  hideMainWindow()

  const win = createCompanionWindow()
  if (win.isMinimized()) win.restore()
  // Bounds restored on create; keep user's last position when re-showing.

  // Soft reveal — reads as mode change, not a popped toast.
  win.setOpacity(0)
  if (process.platform === 'darwin') {
    try {
      app.focus({ steal: true })
    } catch {
      /* ignore */
    }
  }
  win.show()
  win.focus()
  try {
    win.moveTop()
  } catch {
    /* ignore */
  }
  if (process.platform === 'darwin') {
    win.setAlwaysOnTop(true, 'floating')
  }
  let opacity = 0
  const step = () => {
    opacity = Math.min(1, opacity + 0.18)
    if (!win.isDestroyed()) {
      win.setOpacity(opacity)
      if (opacity < 1) setTimeout(step, 16)
    }
  }
  step()

  pushCompanionSnapshot()
  warmCompanionSession()
  win.webContents.send('companion:auto-ready')
  broadcastPresentation()
  // createWindow / ensure can race and show the main window — keep floating exclusive.
  queueMicrotask(() => enforceExclusivePresentation())
  setTimeout(() => enforceExclusivePresentation(), 50)
  setTimeout(() => enforceExclusivePresentation(), 300)
}

/** Intentional mode: full workspace window. */
export function enterWorkspaceMode(): void {
  presentation = 'workspace'
  hideCompanionWindow()
  deps?.focusMainWindow()
  broadcastPresentation()
  queueMicrotask(() => enforceExclusivePresentation())
  setTimeout(() => enforceExclusivePresentation(), 50)
}

export function togglePresentationMode(): void {
  if (presentation === 'floating') enterWorkspaceMode()
  else enterFloatingMode()
}

/** @deprecated use enterFloatingMode — kept for call-site clarity during migrate */
export function showCompanion(): void {
  enterFloatingMode()
}

export function hideCompanion(): void {
  hideCompanionWindow()
}

export function showMainHideCompanion(): void {
  enterWorkspaceMode()
}

export function toggleCompanion(): void {
  togglePresentationMode()
}

export function focusMainFromCompanion(): void {
  enterWorkspaceMode()
}

function buildTrayMenu(): Menu {
  return Menu.buildFromTemplate([
    {
      label: PRESENTATION_LABEL.menuGroup,
      enabled: false
    },
    {
      label: PRESENTATION_LABEL.floating,
      type: 'radio',
      checked: presentation === 'floating',
      click: () => enterFloatingMode()
    },
    {
      label: PRESENTATION_LABEL.workspace,
      type: 'radio',
      checked: presentation === 'workspace',
      click: () => enterWorkspaceMode()
    },
    { type: 'separator' },
    {
      label: PRESENTATION_LABEL.toggle,
      accelerator: 'CommandOrControl+Shift+Space',
      click: () => togglePresentationMode()
    },
    { type: 'separator' },
    {
      label: `ออกจาก ${BRAND.name}`,
      click: () => deps?.onQuit()
    }
  ])
}

export function createAppTray(next: CompanionDeps): Tray {
  deps = next
  if (tray) return tray

  tray = new Tray(resolveTrayIcon())
  refreshTrayChrome()
  // Icon click opens the menu only — mode changes after an explicit menu choice.
  const openMenu = () => {
    if (!tray) return
    tray.popUpContextMenu(buildTrayMenu())
  }
  tray.on('click', openMenu)
  tray.on('right-click', openMenu)
  tray.on('double-click', openMenu)
  return tray
}

export function registerCompanionShortcut(): void {
  const ok = globalShortcut.register('CommandOrControl+Shift+Space', () => {
    togglePresentationMode()
  })
  if (!ok) {
    console.warn('[agentkid] failed to register companion shortcut Ctrl/Cmd+Shift+Space')
  }
}

export function disposeCompanion(): void {
  try {
    globalShortcut.unregister('CommandOrControl+Shift+Space')
  } catch {
    /* ignore */
  }
  if (tray) {
    tray.destroy()
    tray = null
  }
  if (companionWindow && !companionWindow.isDestroyed()) {
    companionWindow.destroy()
    companionWindow = null
  }
  deps = null
}

export function isCompanionWindow(win: BrowserWindow | null | undefined): boolean {
  return Boolean(win && companionWindow && win.id === companionWindow.id)
}
