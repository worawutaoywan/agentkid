import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import ClinePane from './components/ClinePane'
import TitleBar, { SideTools } from './components/TitleBar'
import TabBar, { type TabStatus } from './components/TabBar'
import SettingsPanel from './components/SettingsPanel'
import SessionsPanel from './components/SessionsPanel'
import SourcesPanel from './components/SourcesPanel'
import BootSplash from './components/BootSplash'
import WelcomeSetup from './components/WelcomeSetup'
import { normalizeAgentEngine } from '../shared/engine'
import type { AgentEngine } from '../shared/engine'
import { hostLabelForModel, normalizeModelProvider } from '../shared/modelProvider'
import type { AppSettings, ModelConfig, SessionSummary } from './types'

type AppPhase = 'checking' | 'setup' | 'ready'

interface WorkTab {
  id: string
  cwd: string
  /** Agent runtime for this tab only. */
  engine: AgentEngine
  /** Model bound to this tab (alias shown on the tab chip). */
  modelId: string | null
  status: TabStatus
  spawnError: string | null
  sessionId: string | null
}

const DEFAULT_SETTINGS: AppSettings = {
  skipPermissions: false,
  agentEngine: 'cline-sdk',
  setupComplete: false
}

function newTabId(): string {
  return crypto.randomUUID()
}

function folderTitle(cwd: string): string {
  const parts = cwd.split(/[/\\]/).filter(Boolean)
  return parts[parts.length - 1] || cwd || 'Home'
}

function modelTitle(models: ModelConfig[], modelId: string | null | undefined): string {
  if (!modelId) return 'ยังไม่มีโมเดล'
  const m = models.find((x) => x.id === modelId)
  if (!m) return 'ยังไม่มีโมเดล'
  return (m.alias || m.model || '').trim() || m.model || 'โมเดล'
}

/** Folder as title · model as subtitle (engine is always AGENTKID now). */
function tabLabels(
  tabs: WorkTab[],
  models: ModelConfig[]
): { title: string; subtitle: string }[] {
  const counts = new Map<string, number>()
  const seen = new Map<string, number>()
  for (const t of tabs) {
    const base = folderTitle(t.cwd)
    counts.set(base, (counts.get(base) ?? 0) + 1)
  }
  return tabs.map((t) => {
    const base = folderTitle(t.cwd)
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    const dup = (counts.get(base) ?? 1) > 1
    return {
      title: dup ? `${base} · ${n}` : base,
      subtitle: modelTitle(models, t.modelId)
    }
  })
}

function createTab(
  cwd: string,
  engine: AgentEngine = 'cline-sdk',
  id?: string,
  modelId?: string | null
): WorkTab {
  return {
    id: id || newTabId(),
    cwd,
    engine: normalizeAgentEngine(engine),
    modelId: modelId ?? null,
    status: 'starting',
    spawnError: null,
    sessionId: null
  }
}

export default function App() {
  const [phase, setPhase] = useState<AppPhase>('checking')
  const [setupCwd, setSetupCwd] = useState<string>(window.claia.home)
  const [tabs, setTabs] = useState<WorkTab[]>([])
  const [activeTabId, setActiveTabId] = useState<string>('')

  const activeTabIdRef = useRef(activeTabId)
  activeTabIdRef.current = activeTabId
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs

  const [models, setModels] = useState<ModelConfig[]>([])
  const [currentModel, setCurrentModel] = useState<ModelConfig | null>(null)
  const [appVersion, setAppVersion] = useState<string>('')
  const [updateBanner, setUpdateBanner] = useState<{
    latest: string
    downloadUrl: string
    notes?: string
  } | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
  const [settingsReady, setSettingsReady] = useState(false)
  const [bootSettings, setBootSettings] = useState<AppSettings | null>(null)
  const [splashMinDone, setSplashMinDone] = useState(false)
  const [clineRemount, setClineRemount] = useState<Record<string, number>>({})
  const [clineResumeIds, setClineResumeIds] = useState<Record<string, string>>({})

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null,
    [tabs, activeTabId]
  )

  const labels = useMemo(() => tabLabels(tabs, models), [tabs, models])

  const settingsRef = useRef(settings)
  settingsRef.current = settings

  const patchTab = useCallback((id: string, patch: Partial<WorkTab>) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))
  }, [])

  useEffect(() => {
    let cancelled = false
    void window.claia.app.getVersion().then((v) => {
      if (!cancelled) setAppVersion(v)
    })
    void window.claia.app.checkUpdate().then((r) => {
      if (cancelled || !r.updateAvailable) return
      setUpdateBanner({
        latest: r.latest,
        downloadUrl: r.downloadUrl,
        notes: r.notes
      })
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const s = (await window.claia.settings.get()) as AppSettings
      if (cancelled) return
      setSettings(s)
      setSetupCwd(s.lastCwd || window.claia.home)
      setBootSettings(s)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const handleSplashMinDwell = useCallback(() => {
    setSplashMinDone(true)
  }, [])

  // Leave splash only after both: boot work finished AND splash has been visible long enough.
  useEffect(() => {
    if (!bootSettings || !splashMinDone) return
    const s = bootSettings
    setSettingsReady(true)
    const cwd = s.lastCwd || window.claia.home
    setSetupCwd(cwd)

    // Companion may already have bootstrapped a tab — don't replace it.
    setTabs((prev) => {
      if (prev.length > 0) {
        setPhase('ready')
        return prev
      }
      if (!s.setupComplete) {
        setPhase('setup')
        return prev
      }
      const first = createTab(cwd, 'cline-sdk', undefined, settings.lastModelId ?? null)
      window.claia.tab.setEngine(first.id, first.engine)
      setActiveTabId(first.id)
      setPhase('ready')
      return [first]
    })
  }, [bootSettings, splashMinDone])

  /** Setup needs a model — keep Settings open so the next step is visible. */
  useEffect(() => {
    if (phase !== 'setup') return
    setSessionsOpen(false)
    setSourcesOpen(false)
    setPanelOpen(true)
  }, [phase])

  useEffect(() => {
    return window.claia.settings.onChanged((s) => {
      const next = s as AppSettings
      setSettings(next)
      if (!next.setupComplete && phase === 'ready') {
        for (const t of tabsRef.current) {
          window.claia.cline.dispose(t.id)
          window.claia.tab.clearEngine(t.id)
        }
        setTabs([])
        setActiveTabId('')
        setSessionsOpen(false)
        setSourcesOpen(false)
        setPanelOpen(true)
        setPhase('setup')
      }
    })
  }, [phase])

  const patchSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const next = (await window.claia.settings.set(patch)) as AppSettings
    setSettings(next)
    return next
  }, [])

  const addTab = useCallback((cwd?: string) => {
    setTabs((prev) => {
      const active = prev.find((t) => t.id === activeTabIdRef.current)
      const base = cwd || active?.cwd || setupCwd
      const modelId = active?.modelId ?? currentModel?.id ?? null
      const tab = createTab(base, 'cline-sdk', undefined, modelId)
      window.claia.tab.setEngine(tab.id, tab.engine)
      setActiveTabId(tab.id)
      return [...prev, tab]
    })
  }, [setupCwd, currentModel?.id])

  const selectTab = useCallback(
    (id: string) => {
      setActiveTabId(id)
      const tab = tabsRef.current.find((t) => t.id === id)
      if (tab?.modelId) {
        window.claia.models.activate(tab.modelId)
      }
    },
    []
  )

  const selectModelForActiveTab = useCallback((id: string) => {
    const tabId = activeTabIdRef.current
    const tab = tabsRef.current.find((t) => t.id === tabId)
    if (tab?.modelId === id) {
      window.claia.models.activate(id)
      return
    }
    if (tabId) {
      patchTab(tabId, { modelId: id })
      window.claia.models.select(id, { tabId })
    } else {
      window.claia.models.select(id)
    }
  }, [patchTab])

  const closeTab = useCallback((id: string) => {
    window.claia.cline.dispose(id)
    window.claia.tab.clearEngine(id)
    setTabs((prev) => {
      if (prev.length <= 1) return prev
      const idx = prev.findIndex((t) => t.id === id)
      if (idx < 0) return prev
      const next = prev.filter((t) => t.id !== id)
      setActiveTabId((cur) => {
        if (cur !== id) return cur
        const fallback = next[Math.max(0, idx - 1)] ?? next[0]
        return fallback?.id ?? ''
      })
      return next
    })
  }, [])

  const handlePickFolder = useCallback(async () => {
    const picked = (await window.claia.pickFolder()) as string | null
    if (!picked) return
    await window.claia.settings.set({ lastCwd: picked })
    if (phase === 'setup') {
      setSetupCwd(picked)
      return
    }
    const tabId = activeTabIdRef.current
    if (!tabId) return
    patchTab(tabId, { cwd: picked, status: 'starting', spawnError: null, sessionId: null })
    setClineResumeIds((prev) => {
      if (!(tabId in prev)) return prev
      const next = { ...prev }
      delete next[tabId]
      return next
    })
    setClineRemount((prev) => ({ ...prev, [tabId]: (prev[tabId] || 0) + 1 }))
  }, [phase, patchTab])

  const handleStartSetup = useCallback(async () => {
    await patchSettings({
      setupComplete: true,
      lastCwd: setupCwd,
      lastModelId: currentModel?.id,
      agentEngine: 'cline-sdk'
    })
    if (currentModel) window.claia.models.select(currentModel.id)
    const first = createTab(setupCwd, 'cline-sdk', undefined, currentModel?.id ?? null)
    window.claia.tab.setEngine(first.id, first.engine)
    setTabs([first])
    setActiveTabId(first.id)
    setPhase('ready')
  }, [setupCwd, currentModel, patchSettings])

  const handleRestart = useCallback(() => {
    const tabId = activeTabIdRef.current
    if (!tabId) return
    patchTab(tabId, { status: 'starting', spawnError: null, sessionId: null })
    setClineRemount((prev) => ({ ...prev, [tabId]: (prev[tabId] || 0) + 1 }))
  }, [patchTab])

  const handleResumeSession = useCallback(async (session: SessionSummary) => {
    const tabId = activeTabIdRef.current
    if (!tabId) throw new Error('No active tab')
    const tab = tabsRef.current.find((t) => t.id === tabId)
    if (tab?.sessionId === session.id) {
      return
    }

    const probe = await window.claia.sessions.resume(
      tabId,
      session.id,
      session.cwd,
      true,
      'cline-sdk'
    )
    if (!probe.ok) {
      throw new Error(probe.error || 'Resume failed')
    }
    if (probe.alreadyActive) {
      return
    }

    const nextCwd = (session.cwd || tab?.cwd || '').trim()
    if (nextCwd) {
      await window.claia.settings.set({ lastCwd: nextCwd })
      patchTab(tabId, {
        cwd: nextCwd,
        status: 'starting',
        spawnError: null,
        sessionId: session.id
      })
    } else {
      patchTab(tabId, { status: 'starting', spawnError: null, sessionId: session.id })
    }
    setClineResumeIds((prev) => ({ ...prev, [tabId]: session.id }))
    setClineRemount((prev) => ({ ...prev, [tabId]: (prev[tabId] || 0) + 1 }))
    setPanelOpen(false)
  }, [patchTab])

  useEffect(() => {
    return window.claia.sessions.onOpen(() => {
      setPanelOpen(false)
      setSourcesOpen(false)
      setSessionsOpen(true)
    })
  }, [])

  useEffect(() => {
    return window.claia.sources.onOpen(() => {
      setPanelOpen(false)
      setSessionsOpen(false)
      setSourcesOpen(true)
    })
  }, [])

  useEffect(() => {
    return window.claia.ui.onNewTab(() => {
      if (phase === 'ready') addTab()
    })
  }, [phase, addTab])

  useEffect(() => {
    return window.claia.ui.onCloseTab(() => {
      if (phase === 'ready' && activeTabIdRef.current) {
        closeTab(activeTabIdRef.current)
      }
    })
  }, [phase, closeTab])

  useEffect(() => {
    return window.claia.ui.onRestartSession(() => {
      if (phase === 'ready') handleRestart()
    })
  }, [phase, handleRestart])

  useEffect(() => {
    return window.claia.ui.onCompanionPrompt((text) => {
      if (phase !== 'ready') return
      const tabId = activeTabIdRef.current
      const tab = tabsRef.current.find((t) => t.id === tabId)
      if (!tab) return
      const trimmed = text.trim()
      if (!trimmed) return
      void window.claia.cline.prompt(tabId, trimmed, {
        cwd: tab.cwd,
        modelId: tab.modelId || undefined
      })
    })
  }, [phase])

  useEffect(() => {
    return window.claia.ui.onCompanionBootstrap((payload) => {
      const tabId = String(payload?.tabId || '').trim()
      const cwd = String(payload?.cwd || '').trim()
      const engine = normalizeAgentEngine(payload?.engine || 'cline-sdk')
      if (!tabId || !cwd) return
      setSettings((s) => ({ ...s, lastCwd: cwd, setupComplete: true }))
      setSetupCwd(cwd)
      setPhase('ready')
      setTabs((prev) => {
        const existing = prev.find((t) => t.id === tabId)
        if (existing) {
          setActiveTabId(tabId)
          return prev.map((t) =>
            t.id === tabId ? { ...t, cwd, engine, status: 'running', spawnError: null } : t
          )
        }
        const tab = createTab(cwd, engine, tabId, currentModel?.id ?? settings.lastModelId ?? null)
        tab.status = 'running'
        window.claia.tab.setEngine(tab.id, tab.engine)
        setActiveTabId(tab.id)
        return [...prev, tab]
      })
      void window.claia.settings.set({ lastCwd: cwd, setupComplete: true, agentEngine: 'cline-sdk' })
    })
  }, [currentModel?.id, settings.lastModelId])

  useEffect(() => {
    return window.claia.ui.onModelChangedReset((tabId) => {
      const targets = tabId
        ? tabsRef.current.filter((t) => t.id === tabId)
        : tabsRef.current
      for (const tab of targets) {
        patchTab(tab.id, { status: 'starting', spawnError: null, sessionId: null })
        setClineRemount((prev) => ({ ...prev, [tab.id]: (prev[tab.id] || 0) + 1 }))
      }
    })
  }, [patchTab])

  useEffect(() => {
    return window.claia.sessions.onCwd((tabId, next) => {
      if (!next) return
      const tab = tabsRef.current.find((t) => t.id === tabId)
      if (tab?.cwd === next) return
      patchTab(tabId, { cwd: next })
    })
  }, [patchTab])

  useEffect(() => {
    void window.claia.models.list().then((list) => {
      const arr = list as ModelConfig[]
      setModels(arr)
      setCurrentModel((prev) => {
        if (prev) return prev
        const fromSettings = settings.lastModelId
          ? arr.find((m) => m.id === settings.lastModelId)
          : undefined
        return fromSettings ?? arr[0] ?? null
      })
    })
    return window.claia.models.onChanged((m) => {
      setCurrentModel((m as ModelConfig) ?? null)
      void window.claia.models.list().then((list) => setModels(list as ModelConfig[]))
    })
  }, [settings.lastModelId])

  useEffect(() => {
    return window.claia.sessions.onResumed((tabId, id) => {
      patchTab(tabId, { sessionId: id })
    })
  }, [patchTab])

  const reloadModels = useCallback(async () => {
    const list = (await window.claia.models.list()) as ModelConfig[]
    setModels(list)
  }, [])

  useEffect(() => {
    return window.claia.models.onCatalogChanged(() => {
      void reloadModels()
    })
  }, [reloadModels])

  // Mark SDK tabs as running once the chat pane mounts.
  useEffect(() => {
    if (phase !== 'ready') return
    for (const tab of tabsRef.current) {
      if (tab.status === 'starting') {
        patchTab(tab.id, { status: 'running' })
      }
    }
  }, [phase, tabs, patchTab])

  useEffect(() => {
    return window.claia.cline.onEvent((tabId, event) => {
      const e = event as { type?: string; sessionId?: string | null; message?: string }
      if (e.type === 'session' && e.sessionId) {
        patchTab(tabId, { sessionId: e.sessionId, status: 'running', spawnError: null })
        setClineResumeIds((prev) => {
          if (!prev[tabId]) return prev
          const next = { ...prev }
          delete next[tabId]
          return next
        })
      }
      // Turn-level errors stay in ClinePane — do not remount a blank session.
      if (e.type === 'error') {
        patchTab(tabId, { status: 'running', spawnError: null })
      }
      if (e.type === 'idle' || e.type === 'busy') {
        const tab = tabsRef.current.find((t) => t.id === tabId)
        if (tab && tab.status === 'error') {
          patchTab(tabId, { status: 'running', spawnError: null })
        }
      }
    })
  }, [patchTab])

  const activeEngine = activeTab?.engine ?? settings.agentEngine
  const showWorkspace = phase === 'ready' && tabs.length > 0
  const showBootSplash = !settingsReady
  const showSetup = phase === 'setup'

  const sessionStatus = activeTab?.status ?? 'starting'
  const spawnError = activeTab?.spawnError ?? null
  const cwd = activeTab?.cwd ?? setupCwd
  const statusModel = useMemo(() => {
    const id = activeTab?.modelId ?? currentModel?.id ?? null
    if (!id) return currentModel
    return models.find((m) => m.id === id) ?? currentModel
  }, [activeTab?.modelId, currentModel, models])
  const statusModelHost = useMemo(
    () =>
      statusModel
        ? hostLabelForModel(
            statusModel.baseUrl,
            statusModel.provider ? normalizeModelProvider(statusModel.provider) : undefined
          )
        : null,
    [statusModel]
  )

  useEffect(() => {
    const status = !showWorkspace
      ? phase === 'setup'
        ? 'setup'
        : 'checking'
      : sessionStatus === 'running'
        ? 'running'
        : sessionStatus === 'starting'
          ? 'starting'
          : sessionStatus === 'exited'
            ? 'exited'
            : sessionStatus === 'error'
              ? 'error'
              : 'idle'
    void window.claia.companion.reportStatus(status)
  }, [phase, showWorkspace, sessionStatus])

  useEffect(() => {
    if (!showWorkspace || !activeTab) {
      // Keep companion target while floating — clearing it forces a blank new session.
      return
    }
    void window.claia.companion.reportSession({
      tabId: activeTab.id,
      cwd: activeTab.cwd,
      engine: activeTab.engine,
      sessionId: activeTab.sessionId
    })
  }, [showWorkspace, activeTab?.id, activeTab?.cwd, activeTab?.engine, activeTab?.sessionId])

  /** Backfill tab model when registry/selection is known but tab.modelId is empty. */
  useEffect(() => {
    if (!currentModel?.id) return
    setTabs((prev) => {
      let changed = false
      const next = prev.map((t) => {
        if (t.modelId) return t
        changed = true
        return { ...t, modelId: currentModel.id }
      })
      return changed ? next : prev
    })
  }, [currentModel?.id])

  const statusColor =
    sessionStatus === 'running' ? '#4ec9b0'
      : sessionStatus === 'exited' || sessionStatus === 'error' ? '#f48771'
        : '#888'

  const statusLabel =
    !showWorkspace ? (phase === 'setup' ? 'ตั้งค่า' : 'กำลังตรวจ…')
      : sessionStatus === 'starting' ? 'กำลังเปิด…'
        : sessionStatus === 'running' ? 'พร้อม'
          : sessionStatus === 'exited' ? 'จบแล้ว'
            : 'มีปัญหา'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: '#1e1e1e' }}>
      <TitleBar cwd={cwd} onPickFolder={() => void handlePickFolder()} />

      {updateBanner ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 14px',
            background: 'rgba(196,165,116,0.12)',
            borderBottom: '1px solid rgba(196,165,116,0.35)',
            color: '#f0ebe3',
            fontSize: 12,
            flexShrink: 0
          }}
        >
          <span style={{ flex: 1, lineHeight: 1.45 }}>
            มีเวอร์ชันใหม่ <strong>v{updateBanner.latest}</strong>
            {appVersion ? <> (ตอนนี้ v{appVersion})</> : null}
            {updateBanner.notes ? <> · {updateBanner.notes}</> : null}
          </span>
          <button
            type="button"
            onClick={() => window.claia.openExternal(updateBanner.downloadUrl)}
            style={{
              border: '1px solid rgba(196,165,116,0.5)',
              background: 'rgba(196,165,116,0.18)',
              color: '#c4a574',
              borderRadius: 8,
              padding: '5px 10px',
              fontSize: 11,
              fontWeight: 650,
              cursor: 'pointer'
            }}
          >
            ดาวน์โหลด
          </button>
          <button
            type="button"
            onClick={() => setUpdateBanner(null)}
            style={{
              border: 'none',
              background: 'transparent',
              color: '#8b857b',
              cursor: 'pointer',
              fontSize: 11,
              padding: '4px 6px'
            }}
          >
            ปิด
          </button>
        </div>
      ) : null}

      {showWorkspace ? (
        <TabBar
          tabs={tabs.map((t, i) => ({
            id: t.id,
            title: labels[i]?.title ?? folderTitle(t.cwd),
            subtitle: labels[i]?.subtitle,
            status: t.status
          }))}
          activeId={activeTabId}
          onSelect={selectTab}
          onClose={closeTab}
          onNew={() => addTab()}
        />
      ) : null}

      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {showBootSplash ? (
          <BootSplash onMinDwell={handleSplashMinDwell} />
        ) : showSetup ? (
          <WelcomeSetup
            cwd={setupCwd}
            models={models}
            selectedModelId={currentModel?.id ?? null}
            settings={settings}
            onPickFolder={() => void handlePickFolder()}
            onSelectModel={(id) => {
              window.claia.models.select(id)
              const m = models.find((x) => x.id === id) ?? null
              setCurrentModel(m)
            }}
            onSettingsChange={patchSettings}
            onStart={() => void handleStartSetup()}
          />
        ) : (
          <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
            {tabs.map((tab) => {
              const isActive = tab.id === activeTabId
              return (
              <div
                key={tab.id}
                style={{
                  position: 'absolute',
                  inset: 0,
                  visibility: isActive ? 'visible' : 'hidden',
                  pointerEvents: isActive ? 'auto' : 'none',
                  zIndex: isActive ? 1 : 0
                }}
              >
                <ClinePane
                  key={`${tab.id}-r${clineRemount[tab.id] || 0}`}
                  tabId={tab.id}
                  cwd={tab.cwd}
                  modelId={tab.modelId}
                  active={isActive}
                  yolo={settings.skipPermissions}
                  resumeSessionId={clineResumeIds[tab.id] || null}
                  onOpenSettings={() => {
                    setSessionsOpen(false)
                    setSourcesOpen(false)
                    setPanelOpen(true)
                  }}
                  onOpenSessions={() => {
                    setPanelOpen(false)
                    setSourcesOpen(false)
                    setSessionsOpen(true)
                  }}
                  onOpenSources={() => {
                    setPanelOpen(false)
                    setSessionsOpen(false)
                    setSourcesOpen(true)
                  }}
                  onRestart={handleRestart}
                />
              </div>
              )
            })}
            {spawnError && sessionStatus === 'error' && (
              <div
                style={{
                  position: 'absolute',
                  left: 16,
                  right: 16,
                  bottom: 16,
                  background: '#2a1f1f',
                  border: '1px solid #5a3030',
                  borderRadius: 6,
                  padding: '10px 12px',
                  color: '#f0b4b4',
                  fontSize: 12,
                  fontFamily: 'system-ui',
                  display: 'flex',
                  gap: 12,
                  alignItems: 'center',
                  zIndex: 2
                }}
              >
                <span style={{ flex: 1 }}>{spawnError}</span>
                <button
                  onClick={handleRestart}
                  style={{
                    background: '#c4a574',
                    color: '#141416',
                    border: 'none',
                    borderRadius: 4,
                    padding: '6px 10px',
                    cursor: 'pointer',
                    fontSize: 12,
                    fontWeight: 600
                  }}
                >
                  Retry
                </button>
              </div>
            )}
          </div>
        )}
        </div>

        <SideTools
          onOpenModels={() => {
            setSessionsOpen(false)
            setSourcesOpen(false)
            setPanelOpen((o) => !o)
          }}
          onEnterFloating={() => {
            const tab = activeTab
            const go = async () => {
              if (tab) {
                if (tab.modelId) window.claia.models.activate(tab.modelId)
                await window.claia.companion.reportSession({
                  tabId: tab.id,
                  cwd: tab.cwd,
                  engine: tab.engine,
                  sessionId: tab.sessionId
                })
              }
              await window.claia.companion.setPresentation('floating')
            }
            void go()
          }}
          onOpenSources={
            showWorkspace
              ? () => {
                  setPanelOpen(false)
                  setSessionsOpen(false)
                  setSourcesOpen((o) => !o)
                }
              : undefined
          }
          onOpenSessions={
            showWorkspace
              ? () => {
                  setPanelOpen(false)
                  setSourcesOpen(false)
                  setSessionsOpen((o) => !o)
                }
              : undefined
          }
        />

        <SourcesPanel
          open={sourcesOpen}
          tabId={activeTab?.id || ''}
          cwd={cwd}
          onClose={() => setSourcesOpen(false)}
        />
        <SessionsPanel
          open={sessionsOpen}
          cwd={cwd}
          engine={activeEngine}
          onClose={() => setSessionsOpen(false)}
          onResume={handleResumeSession}
        />
        <SettingsPanel
          open={panelOpen}
          onClose={() => setPanelOpen(false)}
          models={models}
          currentModelId={currentModel?.id ?? null}
          settings={settings}
          onSettingsChange={patchSettings}
          onSelectModel={selectModelForActiveTab}
          onAdd={async (m) => {
            const created = (await window.claia.models.add(m)) as ModelConfig
            await reloadModels()
            return created
          }}
          onUpdate={async (id, patch) => {
            const updated = (await window.claia.models.update(id, patch)) as ModelConfig | null
            await reloadModels()
            // Refresh tabs already using this model — keep the same active tab.
            const activeId = activeTabIdRef.current
            const affected = tabsRef.current.filter((t) => t.modelId === id)
            const ordered = [
              ...affected.filter((t) => t.id !== activeId),
              ...affected.filter((t) => t.id === activeId)
            ]
            for (const tab of ordered) {
              window.claia.models.select(id, { tabId: tab.id })
            }
            if (activeId) setActiveTabId(activeId)
            return updated
          }}
          onDelete={async (id) => {
            await window.claia.models.delete(id)
            await reloadModels()
          }}
        />
      </div>
      <div
        style={{
          height: 26,
          background: '#2d2d2d',
          color: '#c8c8c8',
          fontSize: 11,
          display: 'flex',
          alignItems: 'center',
          padding: '0 10px',
          fontFamily: 'system-ui',
          borderTop: '1px solid #1a1a2e',
          flexShrink: 0
        }}
      >
        {statusModel ? (
          <>
            <span style={{ color: '#888' }}>โมเดล</span>
            <button
              type="button"
              title={[statusModel.alias, statusModel.model, statusModelHost, statusModel.baseUrl]
                .filter(Boolean)
                .join(' · ')}
              onClick={() => {
                setSessionsOpen(false)
                setSourcesOpen(false)
                setPanelOpen(true)
              }}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#c4a574',
                padding: 0,
                marginLeft: 4,
                fontSize: 11,
                cursor: 'pointer',
                fontFamily: 'system-ui',
                maxWidth: 220,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              {(statusModel.alias || statusModel.model || '').trim() || statusModel.model}
              {statusModelHost && statusModelHost !== '—' ? (
                <span style={{ color: '#888' }}> @{statusModelHost}</span>
              ) : null}
            </button>
            <span style={{ margin: '0 8px', color: '#555' }}>·</span>
          </>
        ) : null}
        {activeTab?.sessionId ? (
          <>
            <span style={{ color: '#888' }}>เซสชัน</span>
            <span
              style={{
                color: '#c8c8c8',
                marginLeft: 4,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 11,
                userSelect: 'text',
                WebkitUserSelect: 'text'
              }}
              title={activeTab.sessionId}
            >
              {activeTab.sessionId}
            </span>
            <span style={{ margin: '0 8px', color: '#555' }}>·</span>
          </>
        ) : null}
        <span style={{ color: '#888' }}>สถานะ</span>
        <span style={{ color: statusColor, marginLeft: 4 }} title={spawnError ?? undefined}>
          {statusLabel}
        </span>
        <div style={{ flex: 1 }} />
        {appVersion ? (
          <span
            title="เวอร์ชัน AGENTKID"
            style={{
              color: '#888',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: 11
            }}
          >
            v{appVersion}
          </span>
        ) : null}
      </div>
    </div>
  )
}
