import { app, BrowserWindow, nativeTheme, safeStorage, session, shell } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openDatabase, schemaVersion } from './db/database'
import { appVersion, openExternalSafe, registerIpc, sendEvent, type Handlers } from './ipc/router'
import { createLogger, initLogger } from './logger'
import { HttpClient } from './net/http'
import { CredentialStore, type SecretCipher } from './security/credentials'
import { ActivityService } from './services/activity-service'
import { ComparisonService } from './services/comparison-service'
import { ConversationService } from './services/conversation-service'
import { MemoryService } from './services/memory-service'
import { ModelRegistryService } from './services/model-registry-service'
import { PromptService } from './services/prompt-service'
import { ProviderService } from './services/provider-service'
import { RouterService } from './services/router-service'
import { SettingsService } from './services/settings-service'
import { UpdateService } from './services/update-service'

const isDev = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL

// Allow an isolated profile for testing (e.g. smoke tests) without touching real user data.
if (process.env.LOKOS_USER_DATA) app.setPath('userData', process.env.LOKOS_USER_DATA)

if (!app.requestSingleInstanceLock()) {
  app.quit()
}

const electronCipher: SecretCipher = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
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
  decrypt: (b) => safeStorage.decryptString(b)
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

app.whenReady().then(() => {
  const userData = app.getPath('userData')
  mkdirSync(userData, { recursive: true })
  initLogger(join(userData, 'logs'))
  const log = createLogger('main')
  log.info('starting', { version: appVersion(), platform: process.platform })

  const dbPath = join(userData, 'lokos.db')
  const db = openDatabase(dbPath)
  const credentials = new CredentialStore(db, electronCipher)
  credentials.primeRedaction()
  const settings = new SettingsService(db)
  const http = new HttpClient(() => settings.get())
  const activity = new ActivityService(db)
  const providers = new ProviderService(db, credentials, http, activity, createLogger('providers'))
  const registry = new ModelRegistryService(db, providers)
  const prompts = new PromptService(db)
  const memory = new MemoryService(db)
  const router = new RouterService(db, providers, registry, settings, activity)
  const conversations = new ConversationService(
    db,
    providers,
    registry,
    prompts,
    memory,
    settings,
    router
  )
  const comparison = new ComparisonService(db, providers, registry, conversations)
  const updates = new UpdateService(appVersion(), http, settings, createLogger('updates'))
  updates.onChange((status) => {
    for (const win of BrowserWindow.getAllWindows()) {
      sendEvent(win.webContents, 'updates:changed', status)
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

  // Security: strict CSP on every response, deny every permission request.
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [buildCsp()] } })
  })
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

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
    'providers:create': (input) => providers.create(input),
    'providers:update': ({ id, input }) => providers.update(id, input),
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

    /* Prompts */
    'prompts:list': () => prompts.list(),
    'prompts:create': (input) => prompts.create(input),
    'prompts:update': ({ id, input }) => prompts.update(id, input),
    'prompts:delete': ({ id }) => prompts.delete(id),
    'prompts:export': () => prompts.exportCollection(),
    'prompts:import': (col) => prompts.importCollection(col),

    /* Memory */
    'memory:list': () => memory.list(),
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

    /* GitHub Release Updates (Unknownio/Lokos) */
    'updates:status': () => updates.getStatus(),
    'updates:check': () => updates.checkForUpdates(),

    'activity:recent': ({ limit }) => activity.recent(limit)
  }
  registerIpc(handlers, isTrustedUrl, createLogger('ipc'))

  mainWindow = createWindow()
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
    providers.cancelAll()
    try {
      db.close()
    } catch {
      // already closed
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// Prevent any other WebContents from being created with insecure settings.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (ev) => ev.preventDefault())
})
