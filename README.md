# AGENTKID

Desktop AI agent for work and programming — in-app agent (Cline SDK), multi-model registry, and MCP tools.

## Requirements

- Node.js 20+

## Features

- First-run setup: pick working folder + model (API key / base URL)
- Multi-model registry (`~/.agentkid/models.json`)
- Session archive overlays under `~/.agentkid`
- Built-in MCP: **PDF** · **MarkItDown** (`convert_to_markdown`) · **Playwright** · `display_image`
- Skip-permissions is **opt-in** in Settings
- Extra MCP: put `mcp.json` in the workspace (merged with builtins)

## Develop

```bash
npm install
npm run brand:dev   # macOS: rename local Electron.app → AGENTKID (Dock/menu)
npm run dev
```

On macOS, `npm run dev` runs inside `Electron.app`. After branding, **quit every Electron/AGENTKID window** and start again so Dock/menu show AGENTKID (not “Electron”). Packaged builds (`npm run package:mac`) always ship as `AGENTKID.app`.

## Package

```bash
npm run package:mac     # dmg / dir
npm run package:win     # nsis + portable
npm run package:linux   # AppImage + deb
```

## Settings

`~/.agentkid/settings.json` — `skipPermissions`, `agentEngine`, `lastCwd`, `lastModelId`, `setupComplete`, `companionBounds`

Models: `~/.agentkid/models.json`

## Delivery document

เอกสารอธิบายผลิตภัณฑ์: [docs/AGENTKID-explained.html](docs/AGENTKID-explained.html)  
เอกสารส่งมอบข้อกำหนด ๔.๗ (HTML): [docs/AGENTKID-delivery.html](docs/AGENTKID-delivery.html)
