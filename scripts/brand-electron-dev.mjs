#!/usr/bin/env node
/**
 * Patch the local Electron.app (used by `npm run dev`) so macOS Dock / menu bar
 * show AGENTKID instead of "Electron". Safe to re-run after electron upgrades.
 */
import { copyFileSync, existsSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { execFileSync } from 'child_process'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const appPath = join(root, 'node_modules', 'electron', 'dist', 'Electron.app')
const plist = join(appPath, 'Contents', 'Info.plist')
const resources = join(appPath, 'Contents', 'Resources')
const iconSrc = join(root, 'icons', 'icon.icns')
const iconDst = join(resources, 'electron.icns')

if (process.platform !== 'darwin') {
  console.log('[brand-electron-dev] skip (macOS only for Dock/menu name)')
  process.exit(0)
}

if (!existsSync(plist)) {
  console.warn('[brand-electron-dev] Electron.app not found — run npm install first')
  process.exit(0)
}

function setPlist(key, value) {
  try {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${value}`, plist])
  } catch {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${key} string ${value}`, plist])
  }
}

setPlist('CFBundleName', 'AGENTKID')
setPlist('CFBundleDisplayName', 'AGENTKID')
setPlist('CFBundleIdentifier', 'com.worawutaoywan.agentkid.dev')

if (existsSync(iconSrc)) {
  copyFileSync(iconSrc, iconDst)
  console.log('[brand-electron-dev] replaced electron.icns with AGENTKID icon')
} else {
  console.warn('[brand-electron-dev] icons/icon.icns missing — name patched, icon unchanged')
}

console.log('[brand-electron-dev] Electron.app branded as AGENTKID')
console.log('[brand-electron-dev] Quit all Electron/AGENTKID instances, then npm run dev')
