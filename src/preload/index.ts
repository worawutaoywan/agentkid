import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { homedir } from 'os'

const api = {
  home: homedir(),
  cwd: process.cwd(),
  platform: process.platform as NodeJS.Platform,
  models: {
    list: () => ipcRenderer.invoke('models:list'),
    add: (model: {
      alias: string
      model: string
      provider?: 'anthropic' | 'openai-native' | 'openai-compatible'
      baseUrl?: string
      apiKey?: string
      description?: string
    }) => ipcRenderer.invoke('models:add', model),
    update: (id: string, patch: Record<string, unknown>) =>
      ipcRenderer.invoke('models:update', id, patch),
    delete: (id: string) => ipcRenderer.invoke('models:delete', id),
    select: (id: string, opts?: { tabId?: string }) =>
      ipcRenderer.send('model:select', id, opts ?? null),
    /** Switch footer/companion model without resetting sessions (tab change). */
    activate: (id: string) => ipcRenderer.send('model:activate', id),
    onChanged: (cb: (model: unknown) => void) => {
      const listener = (_e: IpcRendererEvent, model: unknown) => cb(model)
      ipcRenderer.on('model:changed', listener)
      return () => { ipcRenderer.removeListener('model:changed', listener) }
    },
    /** Remote policy pushed new catalog from agentkid.codeio.online */
    onCatalogChanged: (cb: () => void) => {
      const listener = () => cb()
      ipcRenderer.on('models:changed', listener)
      return () => {
        ipcRenderer.removeListener('models:changed', listener)
      }
    }
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch: {
      skipPermissions?: boolean
      agentEngine?: 'cline-sdk'
      lastCwd?: string
      lastModelId?: string
      setupComplete?: boolean
      companionBounds?: { x: number; y: number; width: number; height: number }
    }) => ipcRenderer.invoke('settings:set', patch),
    onChanged: (cb: (settings: unknown) => void) => {
      const listener = (_e: IpcRendererEvent, settings: unknown) => cb(settings)
      ipcRenderer.on('settings:changed', listener)
      return () => { ipcRenderer.removeListener('settings:changed', listener) }
    }
  },
  app: {
    getVersion: () => ipcRenderer.invoke('app:getVersion') as Promise<string>,
    checkUpdate: () =>
      ipcRenderer.invoke('app:checkUpdate') as Promise<{
        current: string
        latest: string
        updateAvailable: boolean
        downloadUrl: string
        notes?: string
        releasedAt?: string
        error?: string
      }>
  },
  cline: {
    ensure: (
      tabId: string,
      cwd: string,
      opts?: { yolo?: boolean; mode?: 'act' | 'plan'; resumeSessionId?: string; modelId?: string }
    ) =>
      ipcRenderer.invoke('cline:ensure', {
        tabId,
        cwd,
        yolo: opts?.yolo,
        mode: opts?.mode,
        resumeSessionId: opts?.resumeSessionId,
        modelId: opts?.modelId
      }) as Promise<{
        ok: boolean
        error?: string
        sessionId?: string
        banner?: string
      }>,
    prompt: (
      tabId: string,
      text: string,
      opts?: {
        mode?: 'act' | 'plan'
        attachments?: string[]
        cwd?: string
        yolo?: boolean
        modelId?: string
      }
    ) =>
      ipcRenderer.invoke('cline:prompt', {
        tabId,
        text,
        mode: opts?.mode,
        attachments: opts?.attachments,
        cwd: opts?.cwd,
        yolo: opts?.yolo,
        modelId: opts?.modelId
      }) as Promise<{
        ok: boolean
        error?: string
      }>,
    abort: (tabId: string) => ipcRenderer.invoke('cline:abort', tabId),
    setMode: (tabId: string, mode: 'act' | 'plan') =>
      ipcRenderer.invoke('cline:setMode', { tabId, mode }) as Promise<{
        ok: boolean
        error?: string
      }>,
    approve: (requestId: string, approved: boolean) =>
      ipcRenderer.invoke('cline:approve', { requestId, approved }) as Promise<{
        ok: boolean
        error?: string
      }>,
    reset: (tabId: string, cwd: string, opts?: { yolo?: boolean; mode?: 'act' | 'plan' }) =>
      ipcRenderer.invoke('cline:reset', {
        tabId,
        cwd,
        yolo: opts?.yolo,
        mode: opts?.mode
      }) as Promise<{
        ok: boolean
        error?: string
      }>,
    dispose: (tabId: string) => ipcRenderer.send('cline:dispose', tabId),
    listMcp: (cwd?: string) =>
      ipcRenderer.invoke('cline:listMcp', { cwd }) as Promise<
        Array<{
          id: string
          name: string
          enabled: boolean
          description?: string
          toggleable: boolean
        }>
      >,
    toggleMcp: (tabId: string, name: string, enabled: boolean, cwd?: string) =>
      ipcRenderer.invoke('cline:toggleMcp', { tabId, name, enabled, cwd }) as Promise<{
        ok: boolean
        error?: string
        items?: Array<{
          id: string
          name: string
          enabled: boolean
          description?: string
          toggleable: boolean
        }>
      }>,
    listCheckpoints: (tabId: string) =>
      ipcRenderer.invoke('cline:listCheckpoints', tabId) as Promise<{
        enabled: boolean
        items: Array<{ runCount: number; createdAt: number; ref?: string; kind?: string }>
      }>,
    restoreCheckpoint: (
      tabId: string,
      runCount: number,
      opts?: { workspace?: boolean; messages?: boolean }
    ) =>
      ipcRenderer.invoke('cline:restoreCheckpoint', {
        tabId,
        runCount,
        workspace: opts?.workspace,
        messages: opts?.messages
      }) as Promise<{ ok: boolean; error?: string; sessionId?: string }>,
    compareCheckpoint: (tabId: string, runCount: number) =>
      ipcRenderer.invoke('cline:compareCheckpoint', { tabId, runCount }) as Promise<
        | {
            ok: true
            diffs: Array<{ filePath: string; leftContent: string; rightContent: string }>
          }
        | { ok: false; error: string }
      >,
    onEvent: (cb: (tabId: string, event: unknown) => void) => {
      const listener = (_e: IpcRendererEvent, tabId: string, event: unknown) => cb(tabId, event)
      ipcRenderer.on('cline:event', listener)
      return () => { ipcRenderer.removeListener('cline:event', listener) }
    }
  },
  clipboard: {
    readText: () => ipcRenderer.invoke('clipboard:readText') as Promise<string>,
    writeText: (text: string) => ipcRenderer.invoke('clipboard:writeText', text) as Promise<void>,
    readImage: () =>
      ipcRenderer.invoke('clipboard:readImage') as Promise<{
        base64Data: string
        mimeType: string
        width: number
        height: number
      } | null>,
    saveImageTemp: (base64Data: string) =>
      ipcRenderer.invoke('clipboard:saveImageTemp', base64Data) as Promise<string | null>,
    readFilePaths: () =>
      ipcRenderer.invoke('clipboard:readFilePaths') as Promise<string[]>,
    availableFormats: () =>
      ipcRenderer.invoke('clipboard:availableFormats') as Promise<string[]>
  },
  sessions: {
    listForCwd: (cwd: string, engine?: 'cline-sdk') =>
      ipcRenderer.invoke('sessions:listForCwd', cwd, engine),
    listRecent: (engine?: 'cline-sdk') =>
      ipcRenderer.invoke('sessions:listRecent', engine),
    delete: (
      projectKey: string,
      id: string,
      engine?: 'cline-sdk'
    ) =>
      ipcRenderer.invoke('sessions:delete', { projectKey, id, engine }) as Promise<{
        ok: boolean
        error?: string
      }>,
    setTitle: (
      id: string,
      title: string,
      engine?: 'cline-sdk'
    ) =>
      ipcRenderer.invoke('sessions:setTitle', { id, title, engine }) as Promise<{
        ok: boolean
        title?: string
        error?: string
      }>,
    setProject: (
      id: string,
      projectId: string | null,
      engine?: 'cline-sdk'
    ) =>
      ipcRenderer.invoke('sessions:setProject', { id, projectId, engine }) as Promise<{
        ok: boolean
        error?: string
      }>,
    getMeta: (id: string, engine?: 'cline-sdk') =>
      ipcRenderer.invoke('sessions:getMeta', { id, engine }) as Promise<{
        displayTitle: string | null
        customTitle: string | null
        projectName: string | null
        projectId: string | null
      }>,
    resume: (
      tabId: string,
      id: string,
      cwd?: string,
      dryRun?: boolean,
      engine?: 'cline-sdk'
    ) =>
      ipcRenderer.invoke('sessions:resume', { tabId, id, cwd, dryRun, engine }) as Promise<{
        ok: boolean
        id?: string
        cwd?: string
        tabId?: string
        alreadyActive?: boolean
        error?: string
      }>,
    onOpen: (cb: () => void) => {
      const listener = () => cb()
      ipcRenderer.on('ui:open-sessions', listener)
      return () => { ipcRenderer.removeListener('ui:open-sessions', listener) }
    },
    onResumed: (cb: (tabId: string, id: string | null) => void) => {
      const listener = (_e: IpcRendererEvent, tabId: string, id: string | null) => cb(tabId, id)
      ipcRenderer.on('session:resumed', listener)
      return () => { ipcRenderer.removeListener('session:resumed', listener) }
    },
    onMetaChanged: (cb: (payload: { id: string; engine?: string }) => void) => {
      const listener = (_e: IpcRendererEvent, payload: { id: string; engine?: string }) =>
        cb(payload)
      ipcRenderer.on('sessions:meta-changed', listener)
      return () => {
        ipcRenderer.removeListener('sessions:meta-changed', listener)
      }
    },
    onCwd: (cb: (tabId: string, cwd: string) => void) => {
      const listener = (_e: IpcRendererEvent, tabId: string, cwd: string) => cb(tabId, cwd)
      ipcRenderer.on('session:cwd', listener)
      return () => { ipcRenderer.removeListener('session:cwd', listener) }
    }
  },
  archive: {
    listProjects: () =>
      ipcRenderer.invoke('archive:listProjects') as Promise<
        Array<{ id: string; name: string; createdAt: string; updatedAt: string }>
      >,
    createProject: (
      name: string,
      opts?: { sessionId?: string; engine?: 'cline-sdk' }
    ) =>
      ipcRenderer.invoke('archive:createProject', {
        name,
        sessionId: opts?.sessionId,
        engine: opts?.engine
      }) as Promise<{ id: string; name: string; createdAt: string; updatedAt: string }>,
    renameProject: (id: string, name: string) =>
      ipcRenderer.invoke('archive:renameProject', { id, name }) as Promise<{
        ok: boolean
        project?: { id: string; name: string; createdAt: string; updatedAt: string }
        error?: string
      }>,
    deleteProject: (id: string) =>
      ipcRenderer.invoke('archive:deleteProject', id) as Promise<{
        ok: boolean
        error?: string
      }>
  },
  sources: {
    list: (tabId: string, cwd?: string) => ipcRenderer.invoke('sources:list', tabId, cwd),
    add: (tabId: string, cwd: string, paths: string[]) =>
      ipcRenderer.invoke('sources:add', tabId, cwd, paths) as Promise<{
        sources: unknown[]
        added: unknown[]
        rejected: { path: string; reason: string }[]
      }>,
    remove: (tabId: string, cwd: string, id: string) =>
      ipcRenderer.invoke('sources:remove', tabId, cwd, id),
    clear: (tabId: string, cwd?: string) => ipcRenderer.invoke('sources:clear', tabId, cwd),
    pickFiles: () => ipcRenderer.invoke('sources:pickFiles') as Promise<string[]>,
    pickFolders: () => ipcRenderer.invoke('sources:pickFolders') as Promise<string[]>,
    /** Resolve OS path for a dropped File (Electron). */
    pathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return (file as File & { path?: string }).path || ''
      }
    },
    onOpen: (cb: () => void) => {
      const listener = () => cb()
      ipcRenderer.on('ui:open-sources', listener)
      return () => { ipcRenderer.removeListener('ui:open-sources', listener) }
    },
    onChanged: (cb: (tabId: string, sources: unknown[]) => void) => {
      const listener = (_e: IpcRendererEvent, tabId: string, sources: unknown[]) =>
        cb(tabId, sources)
      ipcRenderer.on('sources:changed', listener)
      return () => { ipcRenderer.removeListener('sources:changed', listener) }
    }
  },
  images: {
    read: (filePath: string) =>
      ipcRenderer.invoke('images:read', filePath) as Promise<{
        base64Data: string
        mimeType: string
        path: string
      } | null>
  },
  ui: {
    onNewTab: (cb: () => void) => {
      const listener = () => cb()
      ipcRenderer.on('ui:new-tab', listener)
      return () => { ipcRenderer.removeListener('ui:new-tab', listener) }
    },
    onCloseTab: (cb: () => void) => {
      const listener = () => cb()
      ipcRenderer.on('ui:close-tab', listener)
      return () => { ipcRenderer.removeListener('ui:close-tab', listener) }
    },
    onRestartSession: (cb: () => void) => {
      const listener = () => cb()
      ipcRenderer.on('ui:restart-session', listener)
      return () => { ipcRenderer.removeListener('ui:restart-session', listener) }
    },
    onModelChangedReset: (cb: (tabId?: string) => void) => {
      const listener = (_e: IpcRendererEvent, tabId?: string) => cb(tabId)
      ipcRenderer.on('ui:model-changed-reset', listener)
      return () => { ipcRenderer.removeListener('ui:model-changed-reset', listener) }
    },
    onEngineChanged: (cb: (engine: 'cline-sdk') => void) => {
      const listener = (_e: IpcRendererEvent, engine: 'cline-sdk') => cb(engine)
      ipcRenderer.on('ui:engine-changed', listener)
      return () => { ipcRenderer.removeListener('ui:engine-changed', listener) }
    },
    onDefaultEngineChanged: (cb: (engine: 'cline-sdk') => void) => {
      const listener = (_e: IpcRendererEvent, engine: 'cline-sdk') =>
        cb(engine)
      ipcRenderer.on('ui:default-engine-changed', listener)
      return () => { ipcRenderer.removeListener('ui:default-engine-changed', listener) }
    },
    onCompanionPrompt: (cb: (text: string) => void) => {
      const listener = (_e: IpcRendererEvent, text: string) => cb(text)
      ipcRenderer.on('ui:companion-prompt', listener)
      return () => {
        ipcRenderer.removeListener('ui:companion-prompt', listener)
      }
    },
    onCompanionBootstrap: (
      cb: (payload: { tabId: string; cwd: string; engine: string }) => void
    ) => {
      const listener = (
        _e: IpcRendererEvent,
        payload: { tabId: string; cwd: string; engine: string }
      ) => cb(payload)
      ipcRenderer.on('ui:companion-bootstrap', listener)
      return () => {
        ipcRenderer.removeListener('ui:companion-bootstrap', listener)
      }
    }
  },
  tab: {
    setEngine: (tabId: string, engine: 'cline-sdk') =>
      ipcRenderer.send('tab:setEngine', { tabId, engine }),
    clearEngine: (tabId: string) => ipcRenderer.send('tab:clearEngine', tabId)
  },
  hasApiKey: () => ipcRenderer.invoke('models:hasApiKey') as Promise<boolean>,
  openExternal: (url: string) => ipcRenderer.send('shell:openExternal', url),
  openPath: (target: string) =>
    ipcRenderer.invoke('shell:openPath', target) as Promise<{ ok: boolean; error?: string }>,
  onDisplayImage: (cb: (payload: unknown) => void) => {
    const listener = (_e: IpcRendererEvent, payload: unknown) => cb(payload)
    ipcRenderer.on('display-image', listener)
    return () => { ipcRenderer.removeListener('display-image', listener) }
  },
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  companion: {
    getSnapshot: () =>
      ipcRenderer.invoke('companion:getSnapshot') as Promise<{
        cwd: string | null
        modelAlias: string | null
        modelId: string | null
        modelHost: string | null
        engineLabel: string | null
        status: string
        tabId: string | null
        mode: 'act' | 'plan'
        engine: string | null
        presentation: 'workspace' | 'floating'
        sourcesCount: number
        sessionsCount: number
        sessionId: string | null
        sessionTitle: string | null
        projectName: string | null
      }>,
    onSnapshot: (
      cb: (snap: {
        cwd: string | null
        modelAlias: string | null
        modelId: string | null
        modelHost: string | null
        engineLabel: string | null
        status: string
        tabId: string | null
        mode: 'act' | 'plan'
        engine: string | null
        presentation: 'workspace' | 'floating'
        sourcesCount: number
        sessionsCount: number
        sessionId: string | null
        sessionTitle: string | null
        projectName: string | null
      }) => void
    ) => {
      const listener = (
        _e: IpcRendererEvent,
        snap: {
          cwd: string | null
          modelAlias: string | null
          modelId: string | null
          modelHost: string | null
          engineLabel: string | null
          status: string
          tabId: string | null
          mode: 'act' | 'plan'
          engine: string | null
          presentation: 'workspace' | 'floating'
          sourcesCount: number
          sessionsCount: number
          sessionId: string | null
          sessionTitle: string | null
          projectName: string | null
        }
      ) => cb(snap)
      ipcRenderer.on('companion:snapshot', listener)
      return () => {
        ipcRenderer.removeListener('companion:snapshot', listener)
      }
    },
    reportSession: (payload: {
      tabId: string | null
      cwd: string | null
      mode?: 'act' | 'plan'
      engine?: string | null
      sessionId?: string | null
    }) => ipcRenderer.invoke('companion:reportSession', payload),
    startSession: () =>
      ipcRenderer.invoke('companion:startSession') as Promise<{
        ok: boolean
        error?: string
        tabId?: string
        cwd?: string
      }>,
    prompt: (text: string, mode?: 'act' | 'plan', attachments?: string[]) =>
      ipcRenderer.invoke('companion:prompt', { text, mode, attachments }) as Promise<{
        ok: boolean
        error?: string
      }>,
    setMode: (mode: 'act' | 'plan') =>
      ipcRenderer.invoke('companion:setMode', mode) as Promise<{ ok: boolean; error?: string }>,
    abort: () => ipcRenderer.invoke('companion:abort') as Promise<{ ok: boolean }>,
    openFull: () => ipcRenderer.invoke('companion:openFull'),
    hide: () => ipcRenderer.invoke('companion:hide'),
    show: () => ipcRenderer.invoke('companion:show'),
    reportStatus: (status: string) => ipcRenderer.invoke('companion:reportStatus', status),
    getPresentation: () =>
      ipcRenderer.invoke('companion:getPresentation') as Promise<'workspace' | 'floating'>,
    setPresentation: (mode: 'workspace' | 'floating') =>
      ipcRenderer.invoke('companion:setPresentation', mode) as Promise<{
        ok: boolean
        presentation: 'workspace' | 'floating'
      }>,
    togglePresentation: () =>
      ipcRenderer.invoke('companion:togglePresentation') as Promise<{
        ok: boolean
        presentation: 'workspace' | 'floating'
      }>,
    onPresentation: (cb: (mode: 'workspace' | 'floating') => void) => {
      const listener = (_e: IpcRendererEvent, mode: 'workspace' | 'floating') => cb(mode)
      ipcRenderer.on('ui:presentation', listener)
      return () => {
        ipcRenderer.removeListener('ui:presentation', listener)
      }
    },
    onAutoReady: (cb: () => void) => {
      const listener = () => cb()
      ipcRenderer.on('companion:auto-ready', listener)
      return () => {
        ipcRenderer.removeListener('companion:auto-ready', listener)
      }
    }
  }
}

contextBridge.exposeInMainWorld('claia', api)

export type CliAiApi = typeof api
