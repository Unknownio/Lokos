import {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  nativeTheme,
  safeStorage,
  screen,
  session,
  shell
} from 'electron'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openDatabase, schemaVersion } from './db/database'
import { appVersion, openExternalSafe, registerIpc, sendEvent, type Handlers } from './ipc/router'
import { createLogger, initLogger } from './logger'
import { HttpClient } from './net/http'
import { CredentialStore, type SecretCipher } from './security/credentials'
import { ActivityService } from './services/activity-service'
import { AgentService } from './services/agent-service'
import {
  AgentToolsService,
  createWorkspaceFolderSnapshot,
  type DesktopPlatformBridge
} from './services/agent-tools-service'
import { AnalyticsService } from './services/analytics-service'
import { ComparisonService } from './services/comparison-service'
import { ConversationService } from './services/conversation-service'
import { DocumentService } from './services/document-service'
import { McpService } from './services/mcp-service'
import { MemoryService } from './services/memory-service'
import { ModelRegistryService } from './services/model-registry-service'
import { PromptService } from './services/prompt-service'
import { ProviderService } from './services/provider-service'
import { RouterService } from './services/router-service'
import { SettingsService } from './services/settings-service'
import { UpdateService } from './services/update-service'
import { VoiceTtsService } from './services/voice-tts-service'

const isDev = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL

// Allow an isolated profile for testing (e.g. smoke tests) without touching real user data.
if (process.env.LOKOS_USER_DATA) app.setPath('userData', process.env.LOKOS_USER_DATA)

// Prevent Windows Chromium GPUCache / DiskCache "Access is denied (0x5)" errors during dev restarts
// while keeping `userData` (lokos.db, encrypted credentials, logs) in its standard %APPDATA%\lokos folder.
if (isDev && !process.env.LOKOS_USER_DATA) {
  const devPortTag = (() => {
    try {
      return new URL(process.env.ELECTRON_RENDERER_URL!).port || 'dev'
    } catch {
      return 'dev'
    }
  })()
  app.setPath('sessionData', join(tmpdir(), `lokos-chromium-cache-${devPortTag}`))
  app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  console.warn(
    '[Lokos] Another Lokos instance is already running — focusing the existing window and exiting.'
  )
  app.exit(0)
}

const electronCipher: SecretCipher = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  isAvailableAsync: () => safeStorage.isAsyncEncryptionAvailable(),
  backend: () => {
    if (process.platform === 'win32') return 'windows-dpapi'
    if (process.platform === 'darwin') return 'macos-keychain'
    try {
      return safeStorage.getSelectedStorageBackend()
    } catch {
      return 'unknown'
    }
  },
  encrypt: (s) => safeStorage.encryptString(s),
  encryptAsync: (s) => safeStorage.encryptStringAsync(s),
  decrypt: (b) => safeStorage.decryptString(b),
  decryptAsync: (b) => safeStorage.decryptStringAsync(b)
}

function buildCsp(): string {
  const devServer = process.env.ELECTRON_RENDERER_URL
  const devOrigin = devServer ? new URL(devServer).origin : ''
  const devWs = devServer ? devOrigin.replace(/^http/, 'ws') : ''
  return [
    "default-src 'self'",
    // Vite's React refresh preamble is inline in development only.
    isDev ? `script-src 'self' 'unsafe-inline' ${devOrigin}` : "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    // The renderer never talks to the network directly; all provider traffic goes through main.
    isDev ? `connect-src 'self' ${devOrigin} ${devWs}` : "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "form-action 'none'"
  ].join('; ')
}

let mainWindow: BrowserWindow | null = null

function rendererEntry(): string {
  return isDev ? process.env.ELECTRON_RENDERER_URL! : pathToFileURL(join(__dirname, '../renderer/index.html')).toString()
}

function isTrustedUrl(url: string): boolean {
  if (isDev) return url.startsWith(new URL(process.env.ELECTRON_RENDERER_URL!).origin)
  return url.split('#')[0] === rendererEntry()
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0c0f' : '#f6f6f4',
    title: 'Lokos',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? false : { color: '#00000000', symbolColor: '#9aa0aa', height: 40 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true
    }
  })

  win.once('ready-to-show', () => {
    if (!process.env.LOKOS_SMOKE_SCREENSHOT) win.show()
  })

  // Never navigate away from the app; open web links in the system browser instead.
  win.webContents.on('will-navigate', (e, url) => {
    if (!isTrustedUrl(url)) {
      e.preventDefault()
      if (/^https?:/.test(url)) void shell.openExternal(url)
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-attach-webview', (e) => e.preventDefault())

  const hash = process.env.LOKOS_START_ROUTE ? `#${process.env.LOKOS_START_ROUTE}` : ''
  void win.loadURL(rendererEntry() + hash)
  return win
}

function runSmokeScreenshot(win: BrowserWindow, file: string): void {
  win.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      try {
        const img = await win.webContents.capturePage()
        writeFileSync(file, img.toPNG())
      } finally {
        app.quit()
      }
    }, Number(process.env.LOKOS_SMOKE_DELAY ?? 2500))
  })
}

if (gotSingleInstanceLock) {
  app
    .whenReady()
    .then(async () => {
    const userData = app.getPath('userData')
    mkdirSync(userData, { recursive: true })
    initLogger(join(userData, 'logs'))
    const log = createLogger('main')
    log.info('starting', { version: appVersion(), platform: process.platform })

    const dbPath = join(userData, 'lokos.db')
    const db = openDatabase(dbPath)
    const credentials = new CredentialStore(db, electronCipher)
    await credentials.primeRedactionAsync()
  const settings = new SettingsService(db)
  const http = new HttpClient(() => settings.get())
  const activity = new ActivityService(db)
  const providers = new ProviderService(db, credentials, http, activity, createLogger('providers'), settings)
  providers.ensureDefaultOpenAiCompatibleSeeded()
  const registry = new ModelRegistryService(db, providers)
  const prompts = new PromptService(db)
  const memory = new MemoryService(db)
  const router = new RouterService(db, providers, registry, settings, activity)
  const mcp = new McpService(db, http, settings, createLogger('mcp'))
  const conversations = new ConversationService(
    db,
    providers,
    registry,
    prompts,
    memory,
    settings,
    router,
    http,
    mcp
  )
  const comparison = new ComparisonService(db, providers, registry, conversations, memory, settings)
  const analytics = new AnalyticsService(db, providers, registry, credentials, settings, http)

  const resolveGitWorkspaceRoot = (): string | null => {
    if (app.isPackaged) return null
    const candidates = [
      app.getAppPath(),
      resolve(app.getAppPath(), '..'),
      resolve(app.getAppPath(), '..', '..'),
      process.cwd()
    ]
    for (const dir of candidates) {
      if (existsSync(join(dir, '.git')) && existsSync(join(dir, 'package.json'))) {
        return dir
      }
    }
    return null
  }

  const updates = new UpdateService(appVersion(), http, settings, createLogger('updates'), {
    workspaceDir: resolveGitWorkspaceRoot(),
    isPackaged: app.isPackaged,
    tempDir: app.getPath('temp'),
    onRelaunch: async (installerPath) => {
      if (installerPath && existsSync(installerPath)) {
        if (process.platform === 'win32' && /\.(exe|msi)$/i.test(installerPath)) {
          const child = spawn(installerPath, [], {
            detached: true,
            stdio: 'ignore',
            windowsHide: false
          })
          child.unref()
        } else {
          await shell.openPath(installerPath)
        }
        setTimeout(() => app.quit(), 250)
        return
      }
      setTimeout(() => {
        app.relaunch()
        app.exit(0)
      }, 150)
    }
  })
  const voiceTts = new VoiceTtsService(settings, providers, credentials, http)
  const documents = new DocumentService(db, userData, {
    openPath: (targetPath) => shell.openPath(targetPath),
    showItemInFolder: (targetPath) => shell.showItemInFolder(targetPath)
  })

  const desktopBridge: DesktopPlatformBridge = {
    async listScreenSources() {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 }
      })
      return sources
        .filter((s) => !s.thumbnail.isEmpty())
        .map((s) => {
          const sz = s.thumbnail.getSize()
          return {
            id: s.id,
            name: s.name || (s.id.startsWith('screen:') ? 'Display' : 'Window'),
            kind: s.id.startsWith('screen:') ? ('screen' as const) : ('window' as const),
            thumbnailBase64: s.thumbnail.toJPEG(72).toString('base64'),
            width: sz.width,
            height: sz.height
          }
        })
    },
    async captureScreen(sourceId) {
      const wantsWindow = Boolean(sourceId && sourceId.startsWith('window:'))
      const sources = await desktopCapturer.getSources({
        types: wantsWindow ? ['window', 'screen'] : ['screen'],
        thumbnailSize: { width: 1280, height: 720 }
      })
      const nonEmpty = sources.filter((s) => !s.thumbnail.isEmpty())
      const exactMatch = sourceId ? nonEmpty.find((s) => s.id === sourceId) : undefined
      const fallbackScreen = nonEmpty.find((s) => s.id.startsWith('screen:')) ?? nonEmpty[0]
      const picked = exactMatch ?? fallbackScreen
      if (!picked) {
        throw new Error(
          'Could not capture screen frame (display is locked, minimized, or blocked by OS permissions).'
        )
      }
      const sz = picked.thumbnail.getSize()
      const fellBackFromClosedWindow = Boolean(wantsWindow && !exactMatch)
      const baseName = picked.name || (picked.id.startsWith('screen:') ? 'Entire screen' : 'Window')
      return {
        sourceId: picked.id,
        sourceName: fellBackFromClosedWindow ? `${baseName} (window unavailable)` : baseName,
        mimeType: 'image/jpeg',
        dataBase64: picked.thumbnail.toJPEG(78).toString('base64'),
        width: sz.width,
        height: sz.height,
        capturedAt: Date.now()
      }
    },
    getDisplayBounds(sourceId) {
      const all = screen.getAllDisplays()
      if (sourceId && sourceId.startsWith('screen:')) {
        const parts = sourceId.split(':')
        const displayId = Number(parts[1])
        const matched = Number.isFinite(displayId) ? all.find((d) => d.id === displayId) : undefined
        if (matched) return matched.bounds
      }
      return screen.getPrimaryDisplay().bounds
    },
    openPath: (targetPath) => shell.openPath(targetPath),
    openExternalUrl: (url) => openExternalSafe(url),
    readClipboard: () => clipboard.readText(),
    writeClipboard: (text) => clipboard.writeText(text)
  }

  const agentTools = new AgentToolsService(http, desktopBridge, memory, documents)
  const agents = new AgentService(
    db,
    providers,
    registry,
    router,
    settings,
    memory,
    activity,
    agentTools,
    desktopBridge,
    credentials,
    http,
    userData,
    documents,
    mcp
  )

  try {
    globalShortcut.register('CommandOrControl+Shift+Period', () => {
      const stopped = agents.cancelAllActiveRuns()
      if (stopped > 0) {
        for (const win of BrowserWindow.getAllWindows()) {
          sendEvent(win.webContents, 'agents:emergencyStopped', { count: stopped })
        }
      }
    })
  } catch {
    // non-fatal if shortcut already bound by OS
  }
  updates.onChange((status) => {
    for (const win of BrowserWindow.getAllWindows()) {
      sendEvent(win.webContents, 'updates:changed', status)
    }
  })

  memory.onChange(() => {
    for (const win of BrowserWindow.getAllWindows()) {
      sendEvent(win.webContents, 'memory:changed', undefined)
    }
  })

  mcp.onChange((servers) => {
    for (const win of BrowserWindow.getAllWindows()) {
      sendEvent(win.webContents, 'mcp:changed', servers)
    }
  })

  settings.onChange((next, prev) => {
    if (next.localOnlyMode !== prev.localOnlyMode || next.allowLanEndpoints !== prev.allowLanEndpoints) {
      http.reset()
      activity.record(
        'settings.network',
        null,
        true,
        `Network policy changed: Local-only mode ${next.localOnlyMode ? 'ON' : 'OFF'}, LAN endpoints ${next.allowLanEndpoints ? 'allowed' : 'blocked'}`
      )
    }
    if (next.theme !== prev.theme) nativeTheme.themeSource = next.theme
  })
  nativeTheme.themeSource = settings.get().theme

  // Security: strict CSP on every response; permit microphone audio ONLY for our own trusted renderer URL.
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [buildCsp()] } })
  })
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => {
    const reqUrl = details?.requestingUrl || wc.getURL()
    const mediaTypes = (details as { mediaTypes?: string[] } | undefined)?.mediaTypes
    const isAudioOnly = !mediaTypes || mediaTypes.every((t) => t === 'audio')
    if (perm === 'media' && isAudioOnly && isTrustedUrl(reqUrl)) {
      cb(true)
      return
    }
    cb(false)
  })
  session.defaultSession.setPermissionCheckHandler((wc, perm, requestingOrigin) => {
    if (perm === 'media' && wc && isTrustedUrl(requestingOrigin || wc.getURL())) {
      return true
    }
    return false
  })

  const handlers: Handlers = {
    'app:info': () => ({
      version: appVersion(),
      platform: process.platform,
      dataDir: userData,
      dbPath,
      schemaVersion: schemaVersion(db)
    }),
    'app:securityStatus': () => ({ ...credentials.status(), platform: process.platform }),
    'app:openExternal': ({ url }) => openExternalSafe(url),
    'app:openDataDir': async () => {
      await shell.openPath(userData)
    },
    'settings:get': () => settings.get(),
    'settings:update': (patch) => settings.update(patch),

    /* Providers */
    'providers:list': () => providers.list(),
    'providers:create': (input) => providers.createAsync(input),
    'providers:update': ({ id, input }) => providers.updateAsync(id, input),
    'providers:delete': ({ id }) => providers.delete(id),
    'providers:test': ({ id }) => providers.test(id),
    'providers:models': ({ id, refresh }) => (refresh ? providers.refreshModels(id) : providers.cachedModels(id)),
    'providers:chatTest': ({ requestId, id, model, prompt, systemPrompt, params }, { sender }) =>
      providers.chatTest(requestId, id, model, prompt, systemPrompt, params, (event) =>
        sendEvent(sender, 'chat:event', { requestId, event })
      ),
    'providers:cancel': ({ requestId }) => providers.cancel(requestId),
    'ollama:pull': ({ requestId, id, model }, { sender }) =>
      providers.pull(requestId, id, model, (progress) =>
        sendEvent(sender, 'ollama:pullProgress', { requestId, progress })
      ),

    /* Model Registry */
    'models:registry': () => registry.listAll(),
    'models:setPreference': ({ configId, modelId, patch }) =>
      registry.setPreference(configId, modelId, patch),
    'models:setBulkHidden': ({ items, hidden }) => registry.setBulkHidden(items, hidden),

    /* Prompts */
    'prompts:list': () => prompts.list(),
    'prompts:create': (input) => prompts.create(input),
    'prompts:update': ({ id, input }) => prompts.update(id, input),
    'prompts:delete': ({ id }) => prompts.delete(id),
    'prompts:export': () => prompts.exportCollection(),
    'prompts:import': (col) => prompts.importCollection(col),

    /* Memory */
    'memory:list': () => memory.list(),
    'memory:search': ({ query, limit }) => memory.search(query, { limit }),
    'memory:create': (input) => memory.create(input),
    'memory:update': ({ id, input }) => memory.update(id, input),
    'memory:delete': ({ id }) => memory.delete(id),
    'memory:clear': () => memory.clearAll(),

    /* Folders & Conversations */
    'folders:list': () => conversations.listFolders(),
    'folders:create': ({ name }) => conversations.createFolder(name),
    'folders:rename': ({ id, name }) => conversations.renameFolder(id, name),
    'folders:delete': ({ id }) => conversations.deleteFolder(id),

    'conversations:list': (opts) => conversations.listConversations(opts),
    'conversations:get': ({ id }) => conversations.getConversation(id),
    'conversations:create': (input) => conversations.createConversation(input),
    'conversations:update': ({ id, patch }) => conversations.updateConversation(id, patch),
    'conversations:delete': ({ id }) => conversations.deleteConversation(id),
    'conversations:export': ({ id, format }) => conversations.exportConversation(id, format),
    'conversations:compact': ({ id, keepRecentMessages }) =>
      conversations.compactConversation(id, keepRecentMessages),
    'conversations:clearCompaction': ({ id }) => conversations.clearCompaction(id),

    /* Multi-Model Streaming Chat */
    'chat:send': (input, { sender }) =>
      conversations.send(input, (assistantMessageId, event) =>
        sendEvent(sender, 'chat:conversationStream', {
          requestId: input.requestId,
          conversationId: input.conversationId,
          assistantMessageId,
          event
        })
      ),
    'chat:editAndSend': (input, { sender }) =>
      conversations.editAndSend(input, (assistantMessageId, event) =>
        sendEvent(sender, 'chat:conversationStream', {
          requestId: input.requestId,
          conversationId: input.conversationId,
          assistantMessageId,
          event
        })
      ),
    'chat:regenerate': (input, { sender }) =>
      conversations.regenerate(input, (assistantMessageId, event) =>
        sendEvent(sender, 'chat:conversationStream', {
          requestId: input.requestId,
          conversationId: input.conversationId,
          assistantMessageId,
          event
        })
      ),
    'chat:cancel': ({ requestId }) => {
      if (!router.cancel(requestId)) providers.cancel(requestId)
    },

    /* Phase 3: Intelligent AI Model Router */
    'router:rules:list': () => router.listRules(),
    'router:rules:create': (input) => router.createRule(input),
    'router:rules:update': ({ id, input }) => router.updateRule(id, input),
    'router:rules:delete': ({ id }) => router.deleteRule(id),
    'router:preview': (input) => router.decide(input),

    /* Phase 3: Multi-Model Side-by-Side Comparison */
    'comparison:list': ({ limit }) => comparison.listRuns(limit),
    'comparison:get': ({ id }) => comparison.getRun(id),
    'comparison:delete': ({ id }) => comparison.deleteRun(id),
    'comparison:run': (input, { sender }) =>
      comparison.runComparison(input, (streamPayload) =>
        sendEvent(sender, 'comparison:stream', streamPayload)
      ),
    'comparison:cancelTarget': ({ targetRequestId }) => comparison.cancelTarget(targetRequestId),
    'comparison:selectPreferred': ({ runId, resultId }) =>
      comparison.selectPreferred(runId, resultId),
    'comparison:continueInChat': ({ runId, resultId }) =>
      comparison.continueInChat(runId, resultId),

    /* GitHub Release & Git Workspace Updates (Unknownio/Lokos) */
    'updates:status': () => updates.getStatus(),
    'updates:check': () => updates.checkForUpdates(),
    'updates:apply': () => updates.applyUpdate(),
    'updates:cancel': () => updates.cancelUpdate(),
    'updates:relaunch': () => updates.relaunchToApply(),

    /* Phase 4: Agents, Workspace Folders, Voice, Screen Watch & Computer Control */
    'agents:tools': () => agentTools.listCatalog(),
    'agents:list': () => agents.listAgents(),
    'agents:create': (input) => agents.createAgent(input),
    'agents:update': ({ id, input }) => agents.updateAgent(id, input),
    'agents:delete': ({ id }) => agents.deleteAgent(id),
    'agents:pickFolder': async () => {
      const res = await dialog.showOpenDialog(mainWindow ?? BrowserWindow.getAllWindows()[0]!, {
        title: 'Select Project / Workspace Folder',
        properties: ['openDirectory']
      })
      if (res.canceled || !res.filePaths[0]) return null
      return res.filePaths[0]
    },
    'agents:snapshotFolder': async ({ folderPath }) => {
      let target = folderPath
      if (!target) {
        const res = await dialog.showOpenDialog(mainWindow ?? BrowserWindow.getAllWindows()[0]!, {
          title: 'Attach Project Folder Snapshot to Chat',
          properties: ['openDirectory']
        })
        if (res.canceled || !res.filePaths[0]) return null
        target = res.filePaths[0]
      }
      return createWorkspaceFolderSnapshot(target, userData)
    },
    'agents:runs:list': ({ agentId }) => agents.listRuns(agentId),
    'agents:runs:get': ({ id }) => agents.getRun(id),
    'agents:runs:create': ({ agentId, title, workspaceFolders }) =>
      agents.createRun(agentId, title, workspaceFolders),
    'agents:runs:update': ({ id, patch }) => agents.updateRun(id, patch),
    'agents:runs:delete': ({ id }) => agents.deleteRun(id),
    'agents:runs:compact': ({ id, keepRecentTurns }) => agents.compactRun(id, keepRecentTurns),
    'agents:runs:clearCompaction': ({ id }) => agents.clearRunCompaction(id),
    'agents:fileMap:get': (input) => agents.getWorkspaceFileMaps(input),
    'agents:fileMap:build': (input, { sender }) =>
      agents.buildWorkspaceFileMaps(input, (progress) =>
        sendEvent(sender, 'agents:fileMapProgress', progress)
      ),
    'agents:fileMap:clear': (input) => agents.clearWorkspaceFileMaps(input),
    'agents:execute': (input, { sender }) =>
      agents.executeRun(input, (streamPayload) =>
        sendEvent(sender, 'agents:stream', streamPayload)
      ),
    'agents:cancel': ({ runRequestId }) => {
      agents.cancelRun(runRequestId)
    },
    'agents:resolveApproval': ({ approvalId, decision }) =>
      agents.resolveApproval(approvalId, decision),
    'screen:sources': () => desktopBridge.listScreenSources(),
    'screen:capture': ({ sourceId }) => desktopBridge.captureScreen(sourceId),
    'voice:transcribe': (input) => agents.transcribeAudio(input),
    'voice:voices': () => voiceTts.listVoices(),
    'voice:synthesize': (input) => voiceTts.synthesize(input),

    'activity:recent': ({ limit }) => activity.recent(limit),
    'analytics:summary': ({ refreshBilling }) => analytics.getSummary({ refreshBilling }),
    'documents:list': () => documents.listAll(),
    'documents:get': ({ id }) => documents.getDetail(id),
    'documents:upload': (input) => documents.upload(input),
    'documents:saveContent': (input) => documents.saveContent(input),
    'documents:delete': ({ id }) => documents.deleteLibraryDocument(id),
    'documents:openOnComputer': (input) => documents.openOnComputer(input),

    /* Model Context Protocol (MCP) Client Servers */
    'mcp:list': () => mcp.list(),
    'mcp:create': (input) => mcp.create(input),
    'mcp:update': ({ id, input }) => mcp.update(id, input),
    'mcp:delete': ({ id }) => mcp.delete(id),
    'mcp:reconnect': ({ id }) => mcp.reconnect(id),
    'mcp:getJson': () => mcp.getMcpJsonConfig(),
    'mcp:saveJson': ({ json }) => mcp.saveMcpJsonConfig(json)
  }
  registerIpc(handlers, isTrustedUrl, createLogger('ipc'))

  mainWindow = createWindow()
  void mcp.connectAllEnabled()
  if (process.env.LOKOS_SMOKE_SCREENSHOT) {
    runSmokeScreenshot(mainWindow, process.env.LOKOS_SMOKE_SCREENSHOT)
  } else {
    setTimeout(() => {
      void updates.checkOnStartupIfAllowed()
    }, 2500)
  }

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
  })
    app.on('before-quit', () => {
      try {
        globalShortcut.unregisterAll()
      } catch {
        // ignore
      }
      agents.cancelAllActiveRuns()
      providers.cancelAll()
      mcp.closeAll()
      try {
        db.close()
      } catch {
        // already closed
      }
    })
  })
  .catch((err: unknown) => {
    const msg = err instanceof Error ? `${err.message}\n\n${err.stack ?? ''}` : String(err)
    console.error('[Lokos fatal startup error]', msg)
    try {
      dialog.showErrorBox('Lokos Failed to Start', msg)
    } catch {
      // ignore in headless mode
    }
    app.exit(1)
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// Prevent any other WebContents from being created with insecure settings.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (ev) => ev.preventDefault())
})
