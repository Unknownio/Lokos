import { create } from 'zustand'
import type { ActivityEntry } from '@shared/ipc'
import type {
  AppInfo,
  AppSettings,
  ComparisonResultDTO,
  ComparisonRunDTO,
  ComparisonTargetInput,
  ConnectionTestResult,
  ConversationDetailDTO,
  ConversationFolderDTO,
  ConversationSummaryDTO,
  ConversationUpdatePatch,
  GenerationParams,
  MemoryItemDTO,
  MemoryItemInput,
  MessageAttachmentInput,
  ModelInfo,
  ModelPreferencePatch,
  PromptCollectionExport,
  PromptTemplateDTO,
  PromptTemplateInput,
  ProviderConfigDTO,
  ProviderConfigInput,
  RegistryModelDTO,
  RoutingDecisionDTO,
  RoutingRuleDTO,
  RoutingRuleInput,
  SecurityStatus,
  StreamEvent,
  UpdateStatusDTO
} from '@shared/types'
import { ipcInvoke } from '../lib/ipc-client'

export type NavSection =
  | 'dashboard'
  | 'chat'
  | 'compare'
  | 'models'
  | 'providers'
  | 'agents'
  | 'prompts'
  | 'documents'
  | 'analytics'
  | 'settings'

const VALID_SECTIONS = new Set<NavSection>([
  'dashboard',
  'chat',
  'compare',
  'models',
  'providers',
  'agents',
  'prompts',
  'documents',
  'analytics',
  'settings'
])

function initialSection(): NavSection {
  const h = window.location.hash.replace(/^#\/?/, '') as NavSection
  return VALID_SECTIONS.has(h) ? h : 'chat'
}

export interface ToastItem {
  id: string
  kind: 'ok' | 'error' | 'info'
  message: string
}

export interface ActiveStreamState {
  requestId: string
  conversationId: string
  assistantMessageId: string | null
  text: string
  configId: string
  modelId: string
}

export interface LiveComparisonPanel {
  targetRequestId: string
  resultId: string | null
  configId: string
  providerName: string
  locality: 'local' | 'cloud'
  modelId: string
  text: string
  status: 'streaming' | 'complete' | 'cancelled' | 'error'
  completedResult: ComparisonResultDTO | null
  errorMessage: string | null
}

export interface ActiveComparisonState {
  runRequestId: string
  prompt: string
  panels: Record<string, LiveComparisonPanel>
}

interface AppState {
  ready: boolean
  bootError: string | null
  section: NavSection
  appInfo: AppInfo | null
  security: SecurityStatus | null
  settings: AppSettings
  providers: ProviderConfigDTO[]
  modelsByConfig: Record<string, ModelInfo[]>
  registryModels: RegistryModelDTO[]
  prompts: PromptTemplateDTO[]
  memoryItems: MemoryItemDTO[]
  folders: ConversationFolderDTO[]
  conversations: ConversationSummaryDTO[]
  activeConversation: ConversationDetailDTO | null
  activeStreams: Record<string, ActiveStreamState>
  routingRules: RoutingRuleDTO[]
  comparisonRuns: ComparisonRunDTO[]
  selectedComparisonRun: ComparisonRunDTO | null
  activeComparison: ActiveComparisonState | null
  testingIds: Record<string, boolean>
  refreshingIds: Record<string, boolean>
  activity: ActivityEntry[]
  selectedProviderId: string | null
  inspectedModelKey: string | null
  chatTarget: { configId: string; modelId: string }
  sidebarCollapsed: boolean
  contextPanelOpen: boolean
  searchPaletteOpen: boolean
  updateStatus: UpdateStatusDTO
  toasts: ToastItem[]

  setSection: (s: NavSection) => void
  selectProvider: (id: string | null) => void
  setInspectedModelKey: (key: string | null) => void
  setChatTarget: (target: { configId: string; modelId: string }) => void
  toggleSidebar: () => void
  toggleContextPanel: (force?: boolean) => void
  setSearchPaletteOpen: (open: boolean) => void
  beginBlankChat: () => void
  setUpdateStatus: (status: UpdateStatusDTO) => void
  checkForUpdates: (notify?: boolean) => Promise<UpdateStatusDTO>
  pushToast: (kind: ToastItem['kind'], message: string) => void
  dismissToast: (id: string) => void

  bootstrap: () => Promise<void>
  reloadActivity: () => Promise<void>
  reloadRegistry: () => Promise<void>
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>

  /* Providers */
  createProvider: (input: ProviderConfigInput) => Promise<ProviderConfigDTO>
  updateProvider: (id: string, input: ProviderConfigInput) => Promise<ProviderConfigDTO>
  deleteProvider: (id: string) => Promise<void>
  testProvider: (id: string) => Promise<ConnectionTestResult>
  loadModels: (id: string, refresh: boolean) => Promise<ModelInfo[]>

  /* Unified Model Registry */
  setModelPreference: (configId: string, modelId: string, patch: ModelPreferencePatch) => Promise<void>

  /* Prompt Library */
  createPrompt: (input: PromptTemplateInput) => Promise<PromptTemplateDTO>
  updatePrompt: (id: string, input: PromptTemplateInput) => Promise<PromptTemplateDTO>
  deletePrompt: (id: string) => Promise<void>
  exportPrompts: () => Promise<PromptCollectionExport>
  importPrompts: (col: PromptCollectionExport) => Promise<number>

  /* Application Memory */
  createMemory: (input: MemoryItemInput) => Promise<void>
  updateMemory: (id: string, input: MemoryItemInput) => Promise<void>
  deleteMemory: (id: string) => Promise<void>
  clearMemory: () => Promise<void>

  /* Folders & Conversations */
  createFolder: (name: string) => Promise<ConversationFolderDTO>
  renameFolder: (id: string, name: string) => Promise<void>
  deleteFolder: (id: string) => Promise<void>

  loadConversations: (opts?: { query?: string; includeArchived?: boolean }) => Promise<void>
  openConversation: (id: string) => Promise<ConversationDetailDTO>
  startConversation: (opts?: {
    title?: string
    folderId?: string | null
    configId?: string | null
    modelId?: string | null
    systemPrompt?: string
    params?: GenerationParams
  }) => Promise<ConversationDetailDTO>
  updateConversation: (id: string, patch: ConversationUpdatePatch) => Promise<void>
  deleteConversation: (id: string) => Promise<void>

  /* Streaming Chat */
  handleStreamEvent: (payload: {
    requestId: string
    conversationId: string
    assistantMessageId: string
    event: StreamEvent
  }) => void
  sendChatMessage: (input: {
    conversationId: string
    configId: string
    modelId: string
    content: string
    attachments: MessageAttachmentInput[]
    params?: GenerationParams
  }) => Promise<void>
  editChatMessage: (input: {
    conversationId: string
    messageId: string
    configId: string
    modelId: string
    content: string
    attachments: MessageAttachmentInput[]
    params?: GenerationParams
  }) => Promise<void>
  regenerateChatTurn: (input: {
    conversationId: string
    assistantMessageId: string
    configId: string
    modelId: string
    params?: GenerationParams
  }) => Promise<void>
  cancelChatStream: (conversationId: string) => Promise<void>

  /* Phase 3: Intelligent Router */
  createRoutingRule: (input: RoutingRuleInput) => Promise<RoutingRuleDTO>
  updateRoutingRule: (id: string, input: RoutingRuleInput) => Promise<RoutingRuleDTO>
  deleteRoutingRule: (id: string) => Promise<void>
  previewRouting: (input: {
    prompt: string
    attachments?: MessageAttachmentInput[]
    expectedOutputTokens?: number
  }) => Promise<RoutingDecisionDTO>

  /* Phase 3: Multi-Model Comparison */
  selectComparisonRun: (run: ComparisonRunDTO | null) => void
  handleComparisonStream: (payload: {
    runRequestId: string
    runId: string
    resultId: string
    targetRequestId: string
    configId: string
    modelId: string
    event: StreamEvent
    completedResult?: ComparisonResultDTO
  }) => void
  runComparison: (input: {
    prompt: string
    systemPrompt?: string
    attachments: MessageAttachmentInput[]
    targets: ComparisonTargetInput[]
    params?: GenerationParams
  }) => Promise<ComparisonRunDTO | null>
  cancelComparisonTarget: (targetRequestId: string) => Promise<void>
  selectPreferredComparison: (runId: string, resultId: string | null) => Promise<void>
  continueComparisonInChat: (runId: string, resultId: string) => Promise<void>
  deleteComparisonRun: (id: string) => Promise<void>
}

function applyThemeToDom(theme: AppSettings['theme']): void {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const dark = theme === 'dark' || (theme === 'system' && prefersDark)
  document.documentElement.classList.toggle('dark', dark)
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  bootError: null,
  section: initialSection(),
  appInfo: null,
  security: null,
  settings: {
    theme: 'dark',
    localOnlyMode: false,
    allowLanEndpoints: true,
    defaultConfigId: null,
    defaultModelId: null,
    globalSystemPrompt: '',
    globalSystemPromptEnabled: false,
    memoryEnabled: true,
    defaultTemperature: null,
    defaultTopP: null,
    defaultMaxOutputTokens: null,
    routerLocalityPreference: 'balanced',
    routerEnableFallback: true,
    routerMaxRetries: 1,
    routerRetryDelayMs: 800,
    routerMaxCostUsd: null,
    routerMaxLatencyMs: null,
    checkUpdatesOnStartup: true
  },
  providers: [],
  modelsByConfig: {},
  registryModels: [],
  prompts: [],
  memoryItems: [],
  folders: [],
  conversations: [],
  activeConversation: null,
  activeStreams: {},
  routingRules: [],
  comparisonRuns: [],
  selectedComparisonRun: null,
  activeComparison: null,
  testingIds: {},
  refreshingIds: {},
  activity: [],
  selectedProviderId: null,
  inspectedModelKey: null,
  chatTarget: { configId: '', modelId: '' },
  sidebarCollapsed: false,
  contextPanelOpen: false,
  searchPaletteOpen: false,
  updateStatus: {
    state: 'idle',
    currentVersion: '0.3.0',
    latestVersion: null,
    releaseName: null,
    releaseNotes: null,
    releaseUrl: 'https://github.com/Unknownio/Lokos/releases',
    repoUrl: 'https://github.com/Unknownio/Lokos',
    publishedAt: null,
    checkedAt: null,
    message: null
  },
  toasts: [],

  setSection(s) {
    window.location.hash = s
    set({ section: s })
  },

  selectProvider(id) {
    set({ selectedProviderId: id })
  },

  setInspectedModelKey(key) {
    set({ inspectedModelKey: key })
  },

  setChatTarget(target) {
    set({ chatTarget: target })
    const active = get().activeConversation
    if (active) {
      void get().updateConversation(active.id, {
        configId: target.configId,
        modelId: target.modelId
      })
    }
  },

  toggleSidebar() {
    set((st) => ({ sidebarCollapsed: !st.sidebarCollapsed }))
  },

  toggleContextPanel(force) {
    set((st) => ({ contextPanelOpen: force !== undefined ? force : !st.contextPanelOpen }))
  },

  setSearchPaletteOpen(open) {
    set({ searchPaletteOpen: open })
  },

  beginBlankChat() {
    window.location.hash = 'chat'
    set({ activeConversation: null, section: 'chat' })
  },

  setUpdateStatus(status) {
    set({ updateStatus: status })
  },

  async checkForUpdates(notify = true) {
    const status = await ipcInvoke('updates:check')
    set({ updateStatus: status })
    if (notify) {
      if (status.state === 'update-available') {
        get().pushToast('info', status.message ?? `Update v${status.latestVersion} is available!`)
      } else if (status.state === 'up-to-date' || status.state === 'no-releases') {
        get().pushToast('ok', status.message ?? 'Lokos is up to date.')
      } else if (status.state === 'error' && status.message) {
        get().pushToast('error', status.message)
      }
    }
    return status
  },

  pushToast(kind, message) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    set((st) => ({ toasts: [...st.toasts.slice(-4), { id, kind, message }] }))
    setTimeout(() => get().dismissToast(id), 5000)
  },

  dismissToast(id) {
    set((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) }))
  },

  async bootstrap() {
    try {
      const [
        appInfo,
        security,
        settings,
        providers,
        registryModels,
        prompts,
        memoryItems,
        folders,
        conversations,
        routingRules,
        comparisonRuns,
        activity,
        updateStatus
      ] = await Promise.all([
        ipcInvoke('app:info'),
        ipcInvoke('app:securityStatus'),
        ipcInvoke('settings:get'),
        ipcInvoke('providers:list'),
        ipcInvoke('models:registry'),
        ipcInvoke('prompts:list'),
        ipcInvoke('memory:list'),
        ipcInvoke('folders:list'),
        ipcInvoke('conversations:list', {}),
        ipcInvoke('router:rules:list'),
        ipcInvoke('comparison:list', { limit: 30 }),
        ipcInvoke('activity:recent', { limit: 40 }),
        ipcInvoke('updates:status')
      ])
      applyThemeToDom(settings.theme)
      const cachedEntries = await Promise.all(
        providers.map(
          async (p) => [p.id, await ipcInvoke('providers:models', { id: p.id, refresh: false })] as const
        )
      )
      const modelsByConfig: Record<string, ModelInfo[]> = {}
      for (const [id, list] of cachedEntries) modelsByConfig[id] = list

      let activeConversation: ConversationDetailDTO | null = null
      if (conversations[0]) {
        activeConversation = await ipcInvoke('conversations:get', { id: conversations[0].id })
      }

      // Compute initial chatTarget from activeConversation, global default, favorite, or enabled provider
      const chatEligible = registryModels.filter(
        (m) => m.providerEnabled && m.type !== 'embedding' && m.type !== 'image'
      )
      let chatTarget = { configId: '', modelId: '' }
      if (activeConversation?.modelId === 'auto') {
        chatTarget = { configId: 'auto', modelId: 'auto' }
      } else if (activeConversation?.configId && activeConversation?.modelId) {
        chatTarget = { configId: activeConversation.configId, modelId: activeConversation.modelId }
      } else if (settings.defaultConfigId && settings.defaultModelId) {
        chatTarget = { configId: settings.defaultConfigId, modelId: settings.defaultModelId }
      } else {
        const pick = chatEligible.find((m) => m.favorite) ?? chatEligible[0]
        if (pick) chatTarget = { configId: pick.configId, modelId: pick.modelId }
        else {
          const ep = providers.find((p) => p.enabled)
          if (ep) chatTarget = { configId: 'auto', modelId: 'auto' }
        }
      }

      set({
        ready: true,
        bootError: null,
        appInfo,
        security,
        settings,
        providers,
        modelsByConfig,
        registryModels,
        prompts,
        memoryItems,
        folders,
        conversations,
        activeConversation,
        chatTarget,
        routingRules,
        comparisonRuns,
        selectedComparisonRun: comparisonRuns[0] ?? null,
        activity,
        updateStatus,
        selectedProviderId: providers[0]?.id ?? null
      })
    } catch (e) {
      set({ ready: true, bootError: (e as Error).message })
    }
  },

  async reloadActivity() {
    try {
      const activity = await ipcInvoke('activity:recent', { limit: 40 })
      set({ activity })
    } catch {
      // non-fatal
    }
  },

  async reloadRegistry() {
    try {
      const registryModels = await ipcInvoke('models:registry')
      set({ registryModels })
    } catch {
      // non-fatal
    }
  },

  async updateSettings(patch) {
    const settings = await ipcInvoke('settings:update', patch)
    applyThemeToDom(settings.theme)
    set({ settings })
    void get().reloadActivity()
  },

  /* ------------------------------ Providers ------------------------------ */

  async createProvider(input) {
    const created = await ipcInvoke('providers:create', input)
    const providers = await ipcInvoke('providers:list')
    set({ providers, selectedProviderId: created.id })
    void get().reloadRegistry()
    void get().reloadActivity()
    get().pushToast('ok', `Added provider “${created.name}”`)
    return created
  },

  async updateProvider(id, input) {
    const updated = await ipcInvoke('providers:update', { id, input })
    const providers = await ipcInvoke('providers:list')
    const cached = await ipcInvoke('providers:models', { id, refresh: false })
    set((st) => ({ providers, modelsByConfig: { ...st.modelsByConfig, [id]: cached } }))
    void get().reloadRegistry()
    void get().reloadActivity()
    get().pushToast('ok', `Saved “${updated.name}”`)
    return updated
  },

  async deleteProvider(id) {
    const target = get().providers.find((p) => p.id === id)
    await ipcInvoke('providers:delete', { id })
    const [providers, routingRules] = await Promise.all([
      ipcInvoke('providers:list'),
      ipcInvoke('router:rules:list')
    ])
    set((st) => {
      const nextModels = { ...st.modelsByConfig }
      delete nextModels[id]
      return {
        providers,
        routingRules,
        modelsByConfig: nextModels,
        selectedProviderId:
          st.selectedProviderId === id ? (providers[0]?.id ?? null) : st.selectedProviderId
      }
    })
    void get().reloadRegistry()
    void get().reloadActivity()
    get().pushToast('info', `Removed “${target?.name ?? 'provider'}”`)
  },

  async testProvider(id) {
    set((st) => ({ testingIds: { ...st.testingIds, [id]: true } }))
    try {
      const res = await ipcInvoke('providers:test', { id })
      const providers = await ipcInvoke('providers:list')
      set({ providers })
      void get().reloadRegistry()
      void get().reloadActivity()
      if (res.ok) get().pushToast('ok', res.message)
      else get().pushToast('error', res.message)
      return res
    } finally {
      set((st) => ({ testingIds: { ...st.testingIds, [id]: false } }))
    }
  },

  async loadModels(id, refresh) {
    set((st) => ({ refreshingIds: { ...st.refreshingIds, [id]: true } }))
    try {
      const list = await ipcInvoke('providers:models', { id, refresh })
      set((st) => ({ modelsByConfig: { ...st.modelsByConfig, [id]: list } }))
      await get().reloadRegistry()
      if (refresh) {
        void get().reloadActivity()
        get().pushToast('ok', `Discovered ${list.length} model(s)`)
      }
      return list
    } catch (e) {
      if (refresh) get().pushToast('error', (e as Error).message)
      throw e
    } finally {
      set((st) => ({ refreshingIds: { ...st.refreshingIds, [id]: false } }))
    }
  },

  /* ----------------------- Unified Model Registry ----------------------- */

  async setModelPreference(configId, modelId, patch) {
    await ipcInvoke('models:setPreference', { configId, modelId, patch })
    await get().reloadRegistry()
  },

  /* --------------------------- Prompt Library --------------------------- */

  async createPrompt(input) {
    const created = await ipcInvoke('prompts:create', input)
    const prompts = await ipcInvoke('prompts:list')
    set({ prompts })
    get().pushToast('ok', `Saved prompt “${created.title}”`)
    return created
  },

  async updatePrompt(id, input) {
    const updated = await ipcInvoke('prompts:update', { id, input })
    const prompts = await ipcInvoke('prompts:list')
    set({ prompts })
    get().pushToast('ok', `Updated “${updated.title}”`)
    return updated
  },

  async deletePrompt(id) {
    await ipcInvoke('prompts:delete', { id })
    const prompts = await ipcInvoke('prompts:list')
    set({ prompts })
    await get().reloadRegistry()
    get().pushToast('info', 'Deleted prompt template')
  },

  async exportPrompts() {
    return ipcInvoke('prompts:export')
  },

  async importPrompts(col) {
    const { imported } = await ipcInvoke('prompts:import', col)
    const prompts = await ipcInvoke('prompts:list')
    set({ prompts })
    get().pushToast('ok', `Imported ${imported} prompt template(s)`)
    return imported
  },

  /* ------------------------- Application Memory ------------------------- */

  async createMemory(input) {
    await ipcInvoke('memory:create', input)
    set({ memoryItems: await ipcInvoke('memory:list') })
    get().pushToast('ok', 'Added memory entry')
  },

  async updateMemory(id, input) {
    await ipcInvoke('memory:update', { id, input })
    set({ memoryItems: await ipcInvoke('memory:list') })
  },

  async deleteMemory(id) {
    await ipcInvoke('memory:delete', { id })
    set({ memoryItems: await ipcInvoke('memory:list') })
  },

  async clearMemory() {
    await ipcInvoke('memory:clear')
    set({ memoryItems: [] })
    get().pushToast('info', 'Cleared all application memory')
  },

  /* ---------------------- Folders & Conversations ----------------------- */

  async createFolder(name) {
    const folder = await ipcInvoke('folders:create', { name })
    set({ folders: await ipcInvoke('folders:list') })
    return folder
  },

  async renameFolder(id, name) {
    await ipcInvoke('folders:rename', { id, name })
    set({ folders: await ipcInvoke('folders:list') })
  },

  async deleteFolder(id) {
    await ipcInvoke('folders:delete', { id })
    const [folders, conversations] = await Promise.all([
      ipcInvoke('folders:list'),
      ipcInvoke('conversations:list', {})
    ])
    set({ folders, conversations })
  },

  async loadConversations(opts = {}) {
    const conversations = await ipcInvoke('conversations:list', opts)
    set({ conversations })
  },

  async openConversation(id) {
    const detail = await ipcInvoke('conversations:get', { id })
    const nextTarget =
      detail.modelId === 'auto'
        ? { configId: 'auto', modelId: 'auto' }
        : detail.configId && detail.modelId
          ? { configId: detail.configId, modelId: detail.modelId }
          : get().chatTarget
    set({ activeConversation: detail, chatTarget: nextTarget })
    return detail
  },

  async startConversation(opts = {}) {
    let configId = opts.configId
    let modelId = opts.modelId
    if (configId === undefined || modelId === undefined) {
      const s = get().settings
      const reg = get().registryModels.filter(
        (m) => m.providerEnabled && m.type !== 'embedding' && m.type !== 'image'
      )
      if (s.defaultConfigId && s.defaultModelId) {
        configId = s.defaultConfigId
        modelId = s.defaultModelId
      } else {
        const fav = reg.find((m) => m.favorite) ?? reg[0]
        if (fav) {
          configId = fav.configId
          modelId = fav.modelId
        } else {
          const p = get().providers.find((x) => x.enabled && x.defaultModel)
          if (p) {
            configId = p.id
            modelId = p.defaultModel
          }
        }
      }
    }

    const created = await ipcInvoke('conversations:create', {
      ...opts,
      configId: configId ?? null,
      modelId: modelId ?? null
    })
    const conversations = await ipcInvoke('conversations:list', {})
    set({ conversations, activeConversation: created })
    return created
  },

  async updateConversation(id, patch) {
    const summary = await ipcInvoke('conversations:update', { id, patch })
    set((st) => ({
      conversations: st.conversations.map((c) => (c.id === id ? summary : c)),
      activeConversation:
        st.activeConversation?.id === id
          ? { ...st.activeConversation, ...summary }
          : st.activeConversation
    }))
  },

  async deleteConversation(id) {
    await ipcInvoke('conversations:delete', { id })
    const conversations = await ipcInvoke('conversations:list', {})
    let nextActive = get().activeConversation
    if (nextActive?.id === id) {
      nextActive = conversations[0]
        ? await ipcInvoke('conversations:get', { id: conversations[0].id })
        : null
    }
    set({ conversations, activeConversation: nextActive })
  },

  /* --------------------------- Streaming Chat --------------------------- */

  handleStreamEvent({ requestId, conversationId, assistantMessageId, event }) {
    set((st) => {
      const current = st.activeStreams[conversationId]
      if (!current || current.requestId !== requestId) return st
      if (event.type === 'delta') {
        return {
          activeStreams: {
            ...st.activeStreams,
            [conversationId]: {
              ...current,
              assistantMessageId,
              text: current.text + event.text
            }
          }
        }
      }
      return st
    })
  },

  async sendChatMessage(input) {
    const requestId = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    set((st) => ({
      activeStreams: {
        ...st.activeStreams,
        [input.conversationId]: {
          requestId,
          conversationId: input.conversationId,
          assistantMessageId: null,
          text: '',
          configId: input.configId,
          modelId: input.modelId
        }
      }
    }))

    set((st) => {
      if (st.activeConversation?.id !== input.conversationId) return st
      return {
        activeConversation: {
          ...st.activeConversation,
          configId: input.configId === 'auto' ? null : input.configId,
          modelId: input.configId === 'auto' ? 'auto' : input.modelId,
          messages: [
            ...st.activeConversation.messages,
            {
              id: `optimistic_${requestId}`,
              conversationId: input.conversationId,
              role: 'user',
              content: input.content,
              attachments: input.attachments.map((a, idx) => ({ ...a, id: `att_${idx}` })),
              configId: null,
              providerKind: null,
              providerName: null,
              locality: null,
              modelId: null,
              status: 'complete',
              errorMessage: null,
              inputTokens: null,
              outputTokens: null,
              estimatedCostUsd: null,
              latencyMs: null,
              firstTokenMs: null,
              finishReason: null,
              params: input.params ?? {},
              routingDecision: null,
              createdAt: Date.now()
            }
          ]
        }
      }
    })

    try {
      const detail = await ipcInvoke('chat:send', { requestId, ...input })
      const conversations = await ipcInvoke('conversations:list', {})
      set((st) => ({
        conversations,
        activeConversation:
          st.activeConversation?.id === input.conversationId ? detail : st.activeConversation
      }))
      void get().reloadActivity()
    } catch (e) {
      get().pushToast('error', (e as Error).message)
      const detail = await ipcInvoke('conversations:get', { id: input.conversationId }).catch(
        () => null
      )
      const conversations = await ipcInvoke('conversations:list', {}).catch(() => get().conversations)
      if (detail) {
        set((st) => ({
          conversations,
          activeConversation:
            st.activeConversation?.id === input.conversationId ? detail : st.activeConversation
        }))
      }
    } finally {
      set((st) => {
        const next = { ...st.activeStreams }
        delete next[input.conversationId]
        return { activeStreams: next }
      })
    }
  },

  async editChatMessage(input) {
    const requestId = `edit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    set((st) => ({
      activeStreams: {
        ...st.activeStreams,
        [input.conversationId]: {
          requestId,
          conversationId: input.conversationId,
          assistantMessageId: null,
          text: '',
          configId: input.configId,
          modelId: input.modelId
        }
      }
    }))
    try {
      const detail = await ipcInvoke('chat:editAndSend', { requestId, ...input })
      const conversations = await ipcInvoke('conversations:list', {})
      set((st) => ({
        conversations,
        activeConversation:
          st.activeConversation?.id === input.conversationId ? detail : st.activeConversation
      }))
      void get().reloadActivity()
    } catch (e) {
      get().pushToast('error', (e as Error).message)
      const detail = await ipcInvoke('conversations:get', { id: input.conversationId }).catch(
        () => null
      )
      if (detail) set({ activeConversation: detail })
    } finally {
      set((st) => {
        const next = { ...st.activeStreams }
        delete next[input.conversationId]
        return { activeStreams: next }
      })
    }
  },

  async regenerateChatTurn(input) {
    const requestId = `regen_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    set((st) => ({
      activeStreams: {
        ...st.activeStreams,
        [input.conversationId]: {
          requestId,
          conversationId: input.conversationId,
          assistantMessageId: null,
          text: '',
          configId: input.configId,
          modelId: input.modelId
        }
      }
    }))
    try {
      const detail = await ipcInvoke('chat:regenerate', { requestId, ...input })
      const conversations = await ipcInvoke('conversations:list', {})
      set((st) => ({
        conversations,
        activeConversation:
          st.activeConversation?.id === input.conversationId ? detail : st.activeConversation
      }))
      void get().reloadActivity()
    } catch (e) {
      get().pushToast('error', (e as Error).message)
      const detail = await ipcInvoke('conversations:get', { id: input.conversationId }).catch(
        () => null
      )
      if (detail) set({ activeConversation: detail })
    } finally {
      set((st) => {
        const next = { ...st.activeStreams }
        delete next[input.conversationId]
        return { activeStreams: next }
      })
    }
  },

  async cancelChatStream(conversationId) {
    const active = get().activeStreams[conversationId]
    if (!active) return
    await ipcInvoke('chat:cancel', { requestId: active.requestId })
  },

  /* ------------------- Phase 3: Intelligent Router ------------------- */

  async createRoutingRule(input) {
    const rule = await ipcInvoke('router:rules:create', input)
    set({ routingRules: await ipcInvoke('router:rules:list') })
    get().pushToast('ok', `Added routing rule “${rule.name}”`)
    return rule
  },

  async updateRoutingRule(id, input) {
    const rule = await ipcInvoke('router:rules:update', { id, input })
    set({ routingRules: await ipcInvoke('router:rules:list') })
    get().pushToast('ok', `Updated rule “${rule.name}”`)
    return rule
  },

  async deleteRoutingRule(id) {
    await ipcInvoke('router:rules:delete', { id })
    set({ routingRules: await ipcInvoke('router:rules:list') })
    get().pushToast('info', 'Removed routing rule')
  },

  async previewRouting(input) {
    return ipcInvoke('router:preview', input)
  },

  /* ----------------- Phase 3: Multi-Model Comparison ----------------- */

  selectComparisonRun(run) {
    set({ selectedComparisonRun: run })
  },

  handleComparisonStream(payload) {
    set((st) => {
      const active = st.activeComparison
      if (!active || active.runRequestId !== payload.runRequestId) return st
      const panel = active.panels[payload.targetRequestId]
      if (!panel) return st

      let nextPanel: LiveComparisonPanel = { ...panel, resultId: payload.resultId }
      if (payload.event.type === 'delta') {
        nextPanel = { ...nextPanel, text: nextPanel.text + payload.event.text }
      }
      if (payload.completedResult) {
        nextPanel = {
          ...nextPanel,
          text: payload.completedResult.content,
          status: payload.completedResult.status,
          completedResult: payload.completedResult,
          errorMessage: payload.completedResult.errorMessage
        }
      } else if (payload.event.type === 'error') {
        nextPanel = {
          ...nextPanel,
          status: 'error',
          errorMessage: payload.event.message
        }
      }

      return {
        activeComparison: {
          ...active,
          panels: {
            ...active.panels,
            [payload.targetRequestId]: nextPanel
          }
        }
      }
    })
  },

  async runComparison(input) {
    const runRequestId = `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const providers = get().providers
    const panels: Record<string, LiveComparisonPanel> = {}
    input.targets.forEach((t, idx) => {
      const targetRequestId = `${runRequestId}_t${idx}`
      const p = providers.find((x) => x.id === t.configId)
      panels[targetRequestId] = {
        targetRequestId,
        resultId: null,
        configId: t.configId,
        providerName: p?.name ?? 'Provider',
        locality: p?.locality ?? 'local',
        modelId: t.modelId,
        text: '',
        status: 'streaming',
        completedResult: null,
        errorMessage: null
      }
    })

    set({
      activeComparison: {
        runRequestId,
        prompt: input.prompt,
        panels
      }
    })

    try {
      const completed = await ipcInvoke('comparison:run', { runRequestId, ...input })
      const comparisonRuns = await ipcInvoke('comparison:list', { limit: 30 })
      set({
        comparisonRuns,
        selectedComparisonRun: completed,
        activeComparison: null
      })
      void get().reloadActivity()
      return completed
    } catch (e) {
      get().pushToast('error', (e as Error).message)
      set({ activeComparison: null })
      return null
    }
  },

  async cancelComparisonTarget(targetRequestId) {
    await ipcInvoke('comparison:cancelTarget', { targetRequestId })
  },

  async selectPreferredComparison(runId, resultId) {
    const updated = await ipcInvoke('comparison:selectPreferred', { runId, resultId })
    set((st) => ({
      comparisonRuns: st.comparisonRuns.map((r) => (r.id === runId ? updated : r)),
      selectedComparisonRun:
        st.selectedComparisonRun?.id === runId ? updated : st.selectedComparisonRun
    }))
  },

  async continueComparisonInChat(runId, resultId) {
    const conv = await ipcInvoke('comparison:continueInChat', { runId, resultId })
    const [conversations, comparisonRuns] = await Promise.all([
      ipcInvoke('conversations:list', {}),
      ipcInvoke('comparison:list', { limit: 30 })
    ])
    set({
      conversations,
      comparisonRuns,
      activeConversation: conv,
      section: 'chat'
    })
    window.location.hash = 'chat'
    get().pushToast('ok', `Continued conversation on ${conv.modelId ?? 'selected model'}`)
  },

  async deleteComparisonRun(id) {
    await ipcInvoke('comparison:delete', { id })
    const comparisonRuns = await ipcInvoke('comparison:list', { limit: 30 })
    set((st) => ({
      comparisonRuns,
      selectedComparisonRun:
        st.selectedComparisonRun?.id === id
          ? (comparisonRuns[0] ?? null)
          : st.selectedComparisonRun
    }))
  }
}))
