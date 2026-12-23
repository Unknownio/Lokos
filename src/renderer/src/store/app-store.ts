import { create } from 'zustand'
import type { ActivityEntry } from '@shared/ipc'
import type {
  AgentDTO,
  AgentInput,
  AgentRunDetailDTO,
  AgentRunSummaryDTO,
  AgentRunUpdatePatch,
  AgentStreamPayload,
  AgentToolDescriptor,
  AgentToolTraceDTO,
  AppInfo,
  AppSettings,
  CloudEscalationPromptDTO,
  ComparisonResultDTO,
  ComparisonRunDTO,
  ComparisonTargetInput,
  ConnectionTestResult,
  ConversationDetailDTO,
  ConversationFolderDTO,
  ConversationSummaryDTO,
  ConversationUpdatePatch,
  GenerationParams,
  McpServerDTO,
  McpServerInput,
  MemoryCategory,
  MemoryItemDTO,
  MemoryItemInput,
  MemorySource,
  MessageAttachmentInput,
  ModelInfo,
  ModelPreferencePatch,
  PendingAgentApprovalDTO,
  PromptCollectionExport,
  PromptTemplateDTO,
  PromptTemplateInput,
  ProviderConfigDTO,
  ProviderConfigInput,
  RegistryModelDTO,
  RoutingDecisionDTO,
  RoutingRuleDTO,
  RoutingRuleInput,
  ScreenFrameDTO,
  SecurityStatus,
  StreamEvent,
  TtsVoiceDTO,
  UpdateStatusDTO
} from '@shared/types'
import { ipcInvoke } from '../lib/ipc-client'
import {
  beginStreamingSpeech,
  getActiveStreamingSpeech,
  setStreamingSpeechSourceId
} from '../lib/voice'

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
  stageLabel: string | null
  status: 'streaming' | 'complete' | 'cancelled' | 'error'
  completedResult: ComparisonResultDTO | null
  errorMessage: string | null
}

export interface ActiveComparisonState {
  runRequestId: string
  prompt: string
  panels: Record<string, LiveComparisonPanel>
}

export interface ActiveAgentStreamState {
  runRequestId: string
  runId: string
  prompt: string
  text: string
  traces: AgentToolTraceDTO[]
  capturedFrame: ScreenFrameDTO | null
}

export interface QueuedChatMessageItem {
  id: string
  content: string
  attachments: MessageAttachmentInput[]
  forceWebSearch?: boolean
  createdAt: number
}

export interface QueuedAgentPromptItem {
  id: string
  prompt: string
  createdAt: number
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
  queuedChatMessages: Record<string, QueuedChatMessageItem[]>
  cancelledChatStreams: Record<string, boolean>
  routingRules: RoutingRuleDTO[]
  comparisonRuns: ComparisonRunDTO[]
  selectedComparisonRun: ComparisonRunDTO | null
  activeComparison: ActiveComparisonState | null
  agentTools: AgentToolDescriptor[]
  mcpServers: McpServerDTO[]
  mcpModalOpen: boolean
  ttsVoices: TtsVoiceDTO[]
  agents: AgentDTO[]
  selectedAgentId: string | null
  agentRuns: AgentRunSummaryDTO[]
  activeAgentRun: AgentRunDetailDTO | null
  activeAgentStream: ActiveAgentStreamState | null
  queuedAgentPrompts: Record<string, QueuedAgentPromptItem[]>
  cancelledAgentRuns: Record<string, boolean>
  pendingAgentApproval: PendingAgentApprovalDTO | null
  pendingCloudEscalation: CloudEscalationPromptDTO | null
  compactingConversationId: string | null
  compactingAgentRunId: string | null
  testingIds: Record<string, boolean>
  refreshingIds: Record<string, boolean>
  activity: ActivityEntry[]
  selectedProviderId: string | null
  inspectedModelKey: string | null
  chatTarget: { configId: string; modelId: string }
  sidebarCollapsed: boolean
  contextPanelOpen: boolean
  searchPaletteOpen: boolean
  memoryModalOpen: boolean
  memoryDraftSeed: {
    key?: string
    content: string
    category?: MemoryCategory
    source?: MemorySource
  } | null
  updateStatus: UpdateStatusDTO
  updateModalOpen: boolean
  toasts: ToastItem[]

  setSection: (s: NavSection) => void
  selectProvider: (id: string | null) => void
  setInspectedModelKey: (key: string | null) => void
  setChatTarget: (target: { configId: string; modelId: string }) => void
  toggleSidebar: () => void
  toggleContextPanel: (force?: boolean) => void
  setSearchPaletteOpen: (open: boolean) => void
  openMemoryModal: (
    seed?: {
      key?: string
      content: string
      category?: MemoryCategory
      source?: MemorySource
    } | null
  ) => void
  closeMemoryModal: () => void
  reloadMemory: () => Promise<void>
  setMcpModalOpen: (open: boolean) => void
  setMcpServers: (servers: McpServerDTO[]) => void
  reloadMcpServers: () => Promise<void>
  createMcpServer: (input: McpServerInput) => Promise<McpServerDTO>
  updateMcpServer: (id: string, input: McpServerInput) => Promise<McpServerDTO>
  deleteMcpServer: (id: string) => Promise<void>
  reconnectMcpServer: (id: string) => Promise<McpServerDTO>
  saveMcpJson: (json: string) => Promise<McpServerDTO[]>
  beginBlankChat: () => void
  setUpdateStatus: (status: UpdateStatusDTO) => void
  setUpdateModalOpen: (open: boolean) => void
  checkForUpdates: (notify?: boolean) => Promise<UpdateStatusDTO>
  applyUpdate: () => Promise<UpdateStatusDTO>
  cancelUpdate: () => Promise<UpdateStatusDTO>
  relaunchForUpdate: () => Promise<void>
  pushToast: (kind: ToastItem['kind'], message: string) => void
  dismissToast: (id: string) => void

  bootstrap: () => Promise<void>
  reloadActivity: () => Promise<void>
  reloadRegistry: () => Promise<void>
  reloadTtsVoices: () => Promise<void>
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>

  /* Providers */
  createProvider: (input: ProviderConfigInput) => Promise<ProviderConfigDTO>
  updateProvider: (id: string, input: ProviderConfigInput) => Promise<ProviderConfigDTO>
  deleteProvider: (id: string) => Promise<void>
  testProvider: (id: string) => Promise<ConnectionTestResult>
  loadModels: (id: string, refresh: boolean) => Promise<ModelInfo[]>

  /* Unified Model Registry */
  setModelPreference: (configId: string, modelId: string, patch: ModelPreferencePatch) => Promise<void>
  setBulkModelsHidden: (
    items: { configId: string; modelId: string }[],
    hidden: boolean | null,
    toastMsg?: string
  ) => Promise<void>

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
  compactConversation: (id: string) => Promise<void>
  clearConversationCompaction: (id: string) => Promise<void>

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
    forceWebSearch?: boolean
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
  enqueueChatMessage: (
    conversationId: string,
    item: {
      content: string
      attachments: MessageAttachmentInput[]
      forceWebSearch?: boolean
    }
  ) => QueuedChatMessageItem
  removeQueuedChatMessage: (
    conversationId: string,
    queueId: string
  ) => QueuedChatMessageItem | null
  clearQueuedChatMessages: (conversationId: string) => void
  sendQueuedChatMessageNow: (conversationId: string, queueId: string) => Promise<void>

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
    stageLabel?: string | null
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

  /* Phase 4: Agents, Workspace Folders, Screen Watch & Computer Control */
  selectAgent: (agentId: string) => Promise<void>
  createAgent: (input: AgentInput) => Promise<AgentDTO>
  updateAgent: (id: string, input: AgentInput) => Promise<AgentDTO>
  deleteAgent: (id: string) => Promise<void>
  attachFolderToAgent: (agentId: string, explicitPath?: string) => Promise<string | null>
  removeFolderFromAgent: (agentId: string, folderPath: string) => Promise<void>
  attachFolderToChat: (explicitPath?: string) => Promise<string | null>
  removeFolderFromChat: (folderPath: string) => Promise<void>
  openFolderInCodingAgent: (explicitPath?: string) => Promise<void>
  startAgentRun: (agentId?: string) => Promise<AgentRunDetailDTO | null>
  updateAgentRun: (runId: string, patch: AgentRunUpdatePatch) => Promise<AgentRunDetailDTO | null>
  openAgentRun: (runId: string) => Promise<AgentRunDetailDTO>
  deleteAgentRun: (runId: string) => Promise<void>
  compactAgentRun: (runId: string) => Promise<void>
  clearAgentRunCompaction: (runId: string) => Promise<void>
  dismissCloudEscalation: () => void
  handleAgentStream: (payload: AgentStreamPayload) => void
  executeAgentTurn: (input: {
    prompt: string
    includeScreenFrame?: boolean
    screenSourceId?: string | null
    overrideConfigId?: string | null
    overrideModelId?: string | null
    escalationContext?: string | null
    replaceFromTurnId?: string | null
    liveSpeakOverride?: boolean
  }) => Promise<string | null>
  cancelAgentTurn: () => Promise<void>
  enqueueAgentPrompt: (runId: string, prompt: string) => QueuedAgentPromptItem
  removeQueuedAgentPrompt: (runId: string, queueId: string) => QueuedAgentPromptItem | null
  clearQueuedAgentPrompts: (runId: string) => void
  sendQueuedAgentPromptNow: (runId: string, queueId: string) => Promise<void>
  resolveAgentApproval: (decision: 'approve-once' | 'approve-session' | 'deny') => Promise<void>
}

function applyAppearanceToDom(
  theme: AppSettings['theme'],
  fontSize: AppSettings['fontSize'] = 'normal'
): void {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const dark = theme === 'dark' || (theme === 'system' && prefersDark)
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.dataset.fontSize = fontSize || 'normal'
}

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  bootError: null,
  section: initialSection(),
  appInfo: null,
  security: null,
  settings: {
    theme: 'dark',
    fontSize: 'normal',
    localOnlyMode: false,
    allowLanEndpoints: true,
    defaultConfigId: null,
    defaultModelId: null,
    webResearchConfigId: null,
    webResearchModelId: null,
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
    checkUpdatesOnStartup: true,
    autoCompactThresholdTokens: 24000,
    ttsVoiceId: 'auto',
    ttsRate: 1.0,
    sttProviderId: 'auto',
    chatAutoSpeak: false,
    thinkingTimeoutSec: null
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
  queuedChatMessages: {},
  cancelledChatStreams: {},
  routingRules: [],
  comparisonRuns: [],
  selectedComparisonRun: null,
  activeComparison: null,
  agentTools: [],
  mcpServers: [],
  mcpModalOpen: false,
  ttsVoices: [],
  agents: [],
  selectedAgentId: null,
  agentRuns: [],
  activeAgentRun: null,
  activeAgentStream: null,
  queuedAgentPrompts: {},
  cancelledAgentRuns: {},
  pendingAgentApproval: null,
  pendingCloudEscalation: null,
  compactingConversationId: null,
  compactingAgentRunId: null,
  testingIds: {},
  refreshingIds: {},
  activity: [],
  selectedProviderId: null,
  inspectedModelKey: null,
  chatTarget: { configId: '', modelId: '' },
  sidebarCollapsed: false,
  contextPanelOpen: false,
  searchPaletteOpen: false,
  memoryModalOpen: false,
  memoryDraftSeed: null,
  updateStatus: {
    state: 'idle',
    installKind: 'packaged',
    source: null,
    currentVersion: '0.3.2',
    latestVersion: null,
    currentCommit: null,
    latestCommit: null,
    commitsBehind: 0,
    commits: [],
    releaseName: null,
    releaseNotes: null,
    releaseUrl: 'https://github.com/Unknownio/Lokos/releases',
    repoUrl: 'https://github.com/Unknownio/Lokos',
    publishedAt: null,
    checkedAt: null,
    message: null,
    canAutoInstall: false,
    installerAsset: null,
    downloadedInstallerPath: null,
    progressPercent: null,
    downloadedBytes: null,
    totalBytes: null,
    stageLabel: null
  },
  updateModalOpen: false,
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

  openMemoryModal(seed = null) {
    set({ memoryModalOpen: true, memoryDraftSeed: seed })
  },

  closeMemoryModal() {
    set({ memoryModalOpen: false, memoryDraftSeed: null })
  },

  async reloadMemory() {
    const memoryItems = await ipcInvoke('memory:list')
    set({ memoryItems })
  },

  setMcpModalOpen(open) {
    set({ mcpModalOpen: open })
  },

  setMcpServers(mcpServers) {
    set({ mcpServers })
  },

  async reloadMcpServers() {
    try {
      const mcpServers = await ipcInvoke('mcp:list')
      set({ mcpServers })
    } catch {
      // non-fatal
    }
  },

  async createMcpServer(input) {
    const created = await ipcInvoke('mcp:create', input)
    const mcpServers = await ipcInvoke('mcp:list')
    set({ mcpServers })
    get().pushToast(
      created.status === 'error' ? 'error' : 'ok',
      created.status === 'error'
        ? `MCP "${created.name}" error: ${created.statusMessage ?? 'connection failed'}`
        : `Connected MCP server "${created.name}" (${created.tools.length} tools)`
    )
    return created
  },

  async updateMcpServer(id, input) {
    const updated = await ipcInvoke('mcp:update', { id, input })
    const mcpServers = await ipcInvoke('mcp:list')
    set({ mcpServers })
    return updated
  },

  async deleteMcpServer(id) {
    await ipcInvoke('mcp:delete', { id })
    const mcpServers = await ipcInvoke('mcp:list')
    set({ mcpServers })
    get().pushToast('info', 'Removed MCP server')
  },

  async reconnectMcpServer(id) {
    const srv = await ipcInvoke('mcp:reconnect', { id })
    const mcpServers = await ipcInvoke('mcp:list')
    set({ mcpServers })
    get().pushToast(
      srv.status === 'connected' ? 'ok' : 'error',
      srv.status === 'connected'
        ? `Reconnected "${srv.name}" (${srv.tools.length} tools)`
        : `MCP "${srv.name}": ${srv.statusMessage ?? srv.status}`
    )
    return srv
  },

  async saveMcpJson(json) {
    const mcpServers = await ipcInvoke('mcp:saveJson', { json })
    set({ mcpServers })
    const connected = mcpServers.filter((s) => s.status === 'connected').length
    get().pushToast('ok', `Saved mcp.json (${connected}/${mcpServers.length} server(s) connected)`)
    return mcpServers
  },

  beginBlankChat() {
    window.location.hash = 'chat'
    set({ activeConversation: null, section: 'chat' })
  },

  setUpdateStatus(status) {
    set({ updateStatus: status })
  },

  setUpdateModalOpen(open) {
    set({ updateModalOpen: open })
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

  async applyUpdate() {
    set({ updateModalOpen: true })
    const status = await ipcInvoke('updates:apply')
    set({ updateStatus: status })
    if (status.state === 'ready-to-restart') {
      get().pushToast('ok', status.message ?? 'Update ready — restart Lokos to finish.')
    } else if (status.state === 'error' && status.message) {
      get().pushToast('error', status.message)
    }
    return status
  },

  async cancelUpdate() {
    const status = await ipcInvoke('updates:cancel')
    set({ updateStatus: status })
    return status
  },

  async relaunchForUpdate() {
    const res = await ipcInvoke('updates:relaunch')
    if (!res.ok) {
      get().pushToast('error', res.message)
    }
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
        updateStatus,
        agentTools,
        agents,
        ttsVoices,
        mcpServers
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
        ipcInvoke('updates:status'),
        ipcInvoke('agents:tools'),
        ipcInvoke('agents:list'),
        ipcInvoke('voice:voices'),
        ipcInvoke('mcp:list')
      ])
      applyAppearanceToDom(settings.theme, settings.fontSize)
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

      const initialAgentId = agents[0]?.id ?? null
      let agentRuns: AgentRunSummaryDTO[] = []
      let activeAgentRun: AgentRunDetailDTO | null = null
      if (initialAgentId) {
        agentRuns = await ipcInvoke('agents:runs:list', { agentId: initialAgentId })
        if (agentRuns[0]) {
          activeAgentRun = await ipcInvoke('agents:runs:get', { id: agentRuns[0].id })
        }
      }

      // Compute initial chatTarget from activeConversation, global default, favorite, or enabled provider
      const chatEligible = registryModels.filter(
        (m) =>
          !m.hidden &&
          m.providerEnabled &&
          m.type !== 'embedding' &&
          m.type !== 'image' &&
          m.type !== 'audio' &&
          m.type !== 'other'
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
        agentTools,
        mcpServers,
        ttsVoices,
        agents,
        selectedAgentId: initialAgentId,
        agentRuns,
        activeAgentRun,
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

  async reloadTtsVoices() {
    try {
      const ttsVoices = await ipcInvoke('voice:voices')
      set({ ttsVoices })
    } catch {
      // non-fatal
    }
  },

  async reloadRegistry() {
    try {
      const registryModels = await ipcInvoke('models:registry')
      set((st) => {
        const isBlankOrDraft =
          !st.activeConversation || st.activeConversation.messages.length === 0
        const cur = st.chatTarget
        if (
          isBlankOrDraft &&
          cur.configId &&
          cur.configId !== 'auto' &&
          cur.modelId &&
          cur.modelId !== 'auto'
        ) {
          const matched = registryModels.find(
            (m) => m.configId === cur.configId && m.modelId === cur.modelId
          )
          if (matched?.hidden) {
            const visibleOnSame = registryModels.find(
              (m) =>
                !m.hidden &&
                m.configId === cur.configId &&
                m.providerEnabled &&
                m.type !== 'embedding' &&
                m.type !== 'image' &&
                m.type !== 'audio' &&
                m.type !== 'other'
            )
            const visibleAny = registryModels.find(
              (m) =>
                !m.hidden &&
                m.providerEnabled &&
                m.type !== 'embedding' &&
                m.type !== 'image' &&
                m.type !== 'audio' &&
                m.type !== 'other'
            )
            const fallback = visibleOnSame ?? visibleAny
            if (fallback) {
              return {
                registryModels,
                chatTarget: { configId: fallback.configId, modelId: fallback.modelId }
              }
            }
          }
        }
        return { registryModels }
      })
    } catch {
      // non-fatal
    }
  },

  async updateSettings(patch) {
    const settings = await ipcInvoke('settings:update', patch)
    applyAppearanceToDom(settings.theme, settings.fontSize)
    set({ settings })
    if (patch.localOnlyMode !== undefined) {
      void get().reloadTtsVoices()
    }
    void get().reloadActivity()
  },

  /* ------------------------------ Providers ------------------------------ */

  async createProvider(input) {
    const created = await ipcInvoke('providers:create', input)
    const providers = await ipcInvoke('providers:list')
    set({ providers, selectedProviderId: created.id })
    void get().reloadRegistry()
    void get().reloadTtsVoices()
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
    void get().reloadTtsVoices()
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
    void get().reloadTtsVoices()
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

  async setBulkModelsHidden(items, hidden, toastMsg) {
    await ipcInvoke('models:setBulkHidden', { items, hidden })
    await get().reloadRegistry()
    if (toastMsg) get().pushToast('ok', toastMsg)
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
    const { imported, skipped } = await ipcInvoke('prompts:import', col)
    const prompts = await ipcInvoke('prompts:list')
    set({ prompts })
    get().pushToast(
      'ok',
      `Imported ${imported} prompt template(s)${
        skipped > 0 ? `; skipped ${skipped} duplicate or empty item(s)` : ''
      }`
    )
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
        (m) => !m.hidden && m.providerEnabled && m.type !== 'embedding' && m.type !== 'image'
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
    let nextText: string | null = null
    set((st) => {
      const current = st.activeStreams[conversationId]
      if (!current || current.requestId !== requestId) return st
      if (event.type === 'delta') {
        nextText = current.text + event.text
        return {
          activeStreams: {
            ...st.activeStreams,
            [conversationId]: {
              ...current,
              assistantMessageId,
              text: nextText
            }
          }
        }
      }
      return st
    })
    if (nextText !== null) {
      const liveSpeech = getActiveStreamingSpeech(requestId)
      if (liveSpeech) {
        if (assistantMessageId) setStreamingSpeechSourceId(requestId, assistantMessageId)
        liveSpeech.update(nextText)
      }
    }
  },

  async sendChatMessage(input) {
    const requestId = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const curSettings = get().settings
    const liveSpeech = curSettings.chatAutoSpeak
      ? beginStreamingSpeech({
          key: requestId,
          sourceId: requestId,
          voiceId: curSettings.ttsVoiceId || 'auto',
          rate: curSettings.ttsRate ?? 1.0,
          onError: (msg) => get().pushToast('error', msg)
        })
      : null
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
              seq:
                (st.activeConversation.messages[st.activeConversation.messages.length - 1]?.seq ??
                  0) + 1,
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
      const activeSpeech = liveSpeech ?? getActiveStreamingSpeech(requestId)
      if (activeSpeech) {
        const lastAssistant = [...detail.messages].reverse().find((m) => m.role === 'assistant')
        if (lastAssistant) {
          setStreamingSpeechSourceId(requestId, lastAssistant.id)
          activeSpeech.finish(lastAssistant.content)
        } else {
          activeSpeech.finish()
        }
      }
      void get().reloadActivity()
    } catch (e) {
      get().pushToast('error', (e as Error).message)
      getActiveStreamingSpeech(requestId)?.cancel()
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
      const wasCancelled = Boolean(get().cancelledChatStreams[requestId])
      let dequeued: QueuedChatMessageItem | null = null
      set((st) => {
        const nextStreams = { ...st.activeStreams }
        delete nextStreams[input.conversationId]
        const nextCancelled = { ...st.cancelledChatStreams }
        delete nextCancelled[requestId]
        if (!wasCancelled) {
          const list = st.queuedChatMessages[input.conversationId] ?? []
          if (list.length > 0) {
            dequeued = list[0]!
            return {
              activeStreams: nextStreams,
              cancelledChatStreams: nextCancelled,
              queuedChatMessages: {
                ...st.queuedChatMessages,
                [input.conversationId]: list.slice(1)
              }
            }
          }
        }
        return { activeStreams: nextStreams, cancelledChatStreams: nextCancelled }
      })
      if (dequeued) {
        const nextMsg: QueuedChatMessageItem = dequeued
        queueMicrotask(() => {
          const st = get()
          const useCurrentTarget =
            st.activeConversation?.id === input.conversationId &&
            Boolean(st.chatTarget.configId && st.chatTarget.modelId.trim())
          void st.sendChatMessage({
            conversationId: input.conversationId,
            configId: useCurrentTarget ? st.chatTarget.configId : input.configId,
            modelId: useCurrentTarget ? st.chatTarget.modelId.trim() : input.modelId,
            content: nextMsg.content,
            attachments: nextMsg.attachments,
            forceWebSearch: nextMsg.forceWebSearch
          })
        })
      }
    }
  },

  async editChatMessage(input) {
    const requestId = `edit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const curSettings = get().settings
    const liveSpeech = curSettings.chatAutoSpeak
      ? beginStreamingSpeech({
          key: requestId,
          sourceId: requestId,
          voiceId: curSettings.ttsVoiceId || 'auto',
          rate: curSettings.ttsRate ?? 1.0,
          onError: (msg) => get().pushToast('error', msg)
        })
      : null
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
      const activeSpeech = liveSpeech ?? getActiveStreamingSpeech(requestId)
      if (activeSpeech) {
        const lastAssistant = [...detail.messages].reverse().find((m) => m.role === 'assistant')
        if (lastAssistant) {
          setStreamingSpeechSourceId(requestId, lastAssistant.id)
          activeSpeech.finish(lastAssistant.content)
        } else {
          activeSpeech.finish()
        }
      }
      void get().reloadActivity()
    } catch (e) {
      get().pushToast('error', (e as Error).message)
      getActiveStreamingSpeech(requestId)?.cancel()
      const detail = await ipcInvoke('conversations:get', { id: input.conversationId }).catch(
        () => null
      )
      if (detail) set({ activeConversation: detail })
    } finally {
      const wasCancelled = Boolean(get().cancelledChatStreams[requestId])
      let dequeued: QueuedChatMessageItem | null = null
      set((st) => {
        const nextStreams = { ...st.activeStreams }
        delete nextStreams[input.conversationId]
        const nextCancelled = { ...st.cancelledChatStreams }
        delete nextCancelled[requestId]
        if (!wasCancelled) {
          const list = st.queuedChatMessages[input.conversationId] ?? []
          if (list.length > 0) {
            dequeued = list[0]!
            return {
              activeStreams: nextStreams,
              cancelledChatStreams: nextCancelled,
              queuedChatMessages: {
                ...st.queuedChatMessages,
                [input.conversationId]: list.slice(1)
              }
            }
          }
        }
        return { activeStreams: nextStreams, cancelledChatStreams: nextCancelled }
      })
      if (dequeued) {
        const nextMsg: QueuedChatMessageItem = dequeued
        queueMicrotask(() => {
          void get().sendChatMessage({
            conversationId: input.conversationId,
            configId: input.configId,
            modelId: input.modelId,
            content: nextMsg.content,
            attachments: nextMsg.attachments,
            forceWebSearch: nextMsg.forceWebSearch
          })
        })
      }
    }
  },

  async regenerateChatTurn(input) {
    const requestId = `regen_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const curSettings = get().settings
    const liveSpeech = curSettings.chatAutoSpeak
      ? beginStreamingSpeech({
          key: requestId,
          sourceId: requestId,
          voiceId: curSettings.ttsVoiceId || 'auto',
          rate: curSettings.ttsRate ?? 1.0,
          onError: (msg) => get().pushToast('error', msg)
        })
      : null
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
      const activeSpeech = liveSpeech ?? getActiveStreamingSpeech(requestId)
      if (activeSpeech) {
        const lastAssistant = [...detail.messages].reverse().find((m) => m.role === 'assistant')
        if (lastAssistant) {
          setStreamingSpeechSourceId(requestId, lastAssistant.id)
          activeSpeech.finish(lastAssistant.content)
        } else {
          activeSpeech.finish()
        }
      }
      void get().reloadActivity()
    } catch (e) {
      get().pushToast('error', (e as Error).message)
      getActiveStreamingSpeech(requestId)?.cancel()
      const detail = await ipcInvoke('conversations:get', { id: input.conversationId }).catch(
        () => null
      )
      if (detail) set({ activeConversation: detail })
    } finally {
      const wasCancelled = Boolean(get().cancelledChatStreams[requestId])
      let dequeued: QueuedChatMessageItem | null = null
      set((st) => {
        const nextStreams = { ...st.activeStreams }
        delete nextStreams[input.conversationId]
        const nextCancelled = { ...st.cancelledChatStreams }
        delete nextCancelled[requestId]
        if (!wasCancelled) {
          const list = st.queuedChatMessages[input.conversationId] ?? []
          if (list.length > 0) {
            dequeued = list[0]!
            return {
              activeStreams: nextStreams,
              cancelledChatStreams: nextCancelled,
              queuedChatMessages: {
                ...st.queuedChatMessages,
                [input.conversationId]: list.slice(1)
              }
            }
          }
        }
        return { activeStreams: nextStreams, cancelledChatStreams: nextCancelled }
      })
      if (dequeued) {
        const nextMsg: QueuedChatMessageItem = dequeued
        queueMicrotask(() => {
          void get().sendChatMessage({
            conversationId: input.conversationId,
            configId: input.configId,
            modelId: input.modelId,
            content: nextMsg.content,
            attachments: nextMsg.attachments,
            forceWebSearch: nextMsg.forceWebSearch
          })
        })
      }
    }
  },

  async cancelChatStream(conversationId) {
    const active = get().activeStreams[conversationId]
    if (!active) return
    set((st) => ({
      cancelledChatStreams: { ...st.cancelledChatStreams, [active.requestId]: true }
    }))
    getActiveStreamingSpeech(active.requestId)?.cancel()
    await ipcInvoke('chat:cancel', { requestId: active.requestId })
  },

  enqueueChatMessage(conversationId, item) {
    const entry: QueuedChatMessageItem = {
      id: `qchat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      content: item.content,
      attachments: item.attachments,
      forceWebSearch: item.forceWebSearch,
      createdAt: Date.now()
    }
    set((st) => ({
      queuedChatMessages: {
        ...st.queuedChatMessages,
        [conversationId]: [...(st.queuedChatMessages[conversationId] ?? []), entry]
      }
    }))
    return entry
  },

  removeQueuedChatMessage(conversationId, queueId) {
    let removed: QueuedChatMessageItem | null = null
    set((st) => {
      const list = st.queuedChatMessages[conversationId] ?? []
      const next = list.filter((it) => {
        if (it.id === queueId) {
          removed = it
          return false
        }
        return true
      })
      return {
        queuedChatMessages: {
          ...st.queuedChatMessages,
          [conversationId]: next
        }
      }
    })
    return removed
  },

  clearQueuedChatMessages(conversationId) {
    set((st) => ({
      queuedChatMessages: {
        ...st.queuedChatMessages,
        [conversationId]: []
      }
    }))
  },

  async sendQueuedChatMessageNow(conversationId, queueId) {
    const item = get().removeQueuedChatMessage(conversationId, queueId)
    if (!item) return
    const active = get().activeStreams[conversationId]
    if (active) {
      await get().cancelChatStream(conversationId)
      for (let i = 0; i < 40; i++) {
        if (!get().activeStreams[conversationId]) break
        await new Promise((r) => setTimeout(r, 40))
      }
    }
    const st = get()
    const cfg = st.chatTarget.configId || active?.configId || 'auto'
    const mdl = st.chatTarget.modelId.trim() || active?.modelId || 'auto'
    await st.sendChatMessage({
      conversationId,
      configId: cfg,
      modelId: mdl,
      content: item.content,
      attachments: item.attachments,
      forceWebSearch: item.forceWebSearch
    })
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
      if (payload.stageLabel !== undefined) {
        nextPanel = { ...nextPanel, stageLabel: payload.stageLabel }
      }
      if (payload.event.type === 'delta' && payload.event.text) {
        nextPanel = {
          ...nextPanel,
          text: nextPanel.text + payload.event.text,
          stageLabel: null
        }
      }
      if (payload.completedResult) {
        nextPanel = {
          ...nextPanel,
          text: payload.completedResult.content,
          stageLabel: null,
          status: payload.completedResult.status,
          completedResult: payload.completedResult,
          errorMessage: payload.completedResult.errorMessage
        }
      } else if (payload.event.type === 'error') {
        nextPanel = {
          ...nextPanel,
          stageLabel: null,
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
    const localCountByConfig = new Map<string, number>()
    for (const t of input.targets) {
      const p = providers.find((x) => x.id === t.configId)
      if ((p?.locality ?? 'local') === 'local') {
        localCountByConfig.set(t.configId, (localCountByConfig.get(t.configId) ?? 0) + 1)
      }
    }
    const seenRankByConfig = new Map<string, number>()
    input.targets.forEach((t, idx) => {
      const targetRequestId = `${runRequestId}_t${idx}`
      const p = providers.find((x) => x.id === t.configId)
      const locality = p?.locality ?? 'local'
      let initialStage: string | null = null
      if (locality === 'local' && (localCountByConfig.get(t.configId) ?? 0) > 1) {
        const rank = (seenRankByConfig.get(t.configId) ?? 0) + 1
        seenRankByConfig.set(t.configId, rank)
        initialStage =
          rank === 1
            ? `Preparing ${t.modelId}…`
            : `Waiting for previous model to finish (#${rank} in queue)…`
      }
      panels[targetRequestId] = {
        targetRequestId,
        resultId: null,
        configId: t.configId,
        providerName: p?.name ?? 'Provider',
        locality,
        modelId: t.modelId,
        text: '',
        stageLabel: initialStage,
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
  },

  /* --------- Phase 4: Agents, Workspace Folders, Voice & Screen --------- */

  async compactConversation(id) {
    set({ compactingConversationId: id })
    try {
      const detail = await ipcInvoke('conversations:compact', { id, keepRecentMessages: 4 })
      const conversations = await ipcInvoke('conversations:list', {})
      set((st) => ({
        conversations,
        activeConversation: st.activeConversation?.id === id ? detail : st.activeConversation
      }))
      get().pushToast(
        'ok',
        `Context compacted (summarized messages 1–${detail.compactedUpToSeq ?? 0} to save tokens)`
      )
    } catch (e) {
      get().pushToast('error', (e as Error).message)
    } finally {
      set({ compactingConversationId: null })
    }
  },

  async clearConversationCompaction(id) {
    try {
      const detail = await ipcInvoke('conversations:clearCompaction', { id })
      const conversations = await ipcInvoke('conversations:list', {})
      set((st) => ({
        conversations,
        activeConversation: st.activeConversation?.id === id ? detail : st.activeConversation
      }))
      get().pushToast('info', 'Restored full uncompacted conversation context')
    } catch (e) {
      get().pushToast('error', (e as Error).message)
    }
  },

  async selectAgent(agentId) {
    set({ selectedAgentId: agentId, activeAgentRun: null, pendingCloudEscalation: null })
    const agentRuns = await ipcInvoke('agents:runs:list', { agentId })
    let activeAgentRun: AgentRunDetailDTO | null = null
    if (agentRuns[0]) {
      activeAgentRun = await ipcInvoke('agents:runs:get', { id: agentRuns[0].id })
    }
    set({ agentRuns, activeAgentRun })
  },

  async createAgent(input) {
    const created = await ipcInvoke('agents:create', input)
    const agents = await ipcInvoke('agents:list')
    set({
      agents,
      selectedAgentId: created.id,
      agentRuns: [],
      activeAgentRun: null
    })
    void get().reloadActivity()
    get().pushToast('ok', `Created agent “${created.name}”`)
    return created
  },

  async updateAgent(id, input) {
    const updated = await ipcInvoke('agents:update', { id, input })
    const agents = await ipcInvoke('agents:list')
    set({ agents })
    return updated
  },

  async deleteAgent(id) {
    const target = get().agents.find((a) => a.id === id)
    await ipcInvoke('agents:delete', { id })
    const agents = await ipcInvoke('agents:list')
    const nextId = agents[0]?.id ?? null
    set({ agents, selectedAgentId: nextId, agentRuns: [], activeAgentRun: null })
    if (nextId) await get().selectAgent(nextId)
    void get().reloadActivity()
    get().pushToast('info', `Deleted agent “${target?.name ?? 'agent'}”`)
  },

  async attachFolderToAgent(agentId, explicitPath) {
    const ag = get().agents.find((a) => a.id === agentId)
    if (!ag) return null
    const picked = explicitPath ?? (await ipcInvoke('agents:pickFolder'))
    if (!picked) return null

    let run = get().activeAgentRun
    if (!run || run.agentId !== agentId) {
      run = await ipcInvoke('agents:runs:create', {
        agentId,
        workspaceFolders: [picked]
      })
    } else {
      const nextFolders = Array.from(new Set([...(run.workspaceFolders ?? []), picked]))
      run = await ipcInvoke('agents:runs:update', {
        id: run.id,
        patch: { workspaceFolders: nextFolders }
      })
    }
    const agentRuns = await ipcInvoke('agents:runs:list', { agentId })
    set({ activeAgentRun: run, agentRuns })
    get().pushToast('ok', `Attached folder “${picked}” to this session`)
    return picked
  },

  async removeFolderFromAgent(agentId, folderPath) {
    const run = get().activeAgentRun
    if (!run || run.agentId !== agentId) return
    const nextFolders = (run.workspaceFolders ?? []).filter((f) => f !== folderPath)
    const updated = await ipcInvoke('agents:runs:update', {
      id: run.id,
      patch: { workspaceFolders: nextFolders }
    })
    const agentRuns = await ipcInvoke('agents:runs:list', { agentId })
    set({ activeAgentRun: updated, agentRuns })
  },

  async attachFolderToChat(explicitPath) {
    const picked = explicitPath ?? (await ipcInvoke('agents:pickFolder'))
    if (!picked) return null
    let conv = get().activeConversation
    const target = get().chatTarget
    if (!conv) {
      conv = await ipcInvoke('conversations:create', {
        configId: target.configId || null,
        modelId: target.modelId || null,
        workspaceFolders: [picked]
      })
    } else {
      const nextFolders = Array.from(new Set([...(conv.workspaceFolders ?? []), picked]))
      await ipcInvoke('conversations:update', {
        id: conv.id,
        patch: { workspaceFolders: nextFolders }
      })
      conv = await ipcInvoke('conversations:get', { id: conv.id })
    }
    const conversations = await ipcInvoke('conversations:list', {})
    set({ activeConversation: conv, conversations })
    get().pushToast('ok', `Attached folder “${picked}” to this chat`)
    return picked
  },

  async removeFolderFromChat(folderPath) {
    const conv = get().activeConversation
    if (!conv) return
    const nextFolders = (conv.workspaceFolders ?? []).filter((f) => f !== folderPath)
    await ipcInvoke('conversations:update', {
      id: conv.id,
      patch: { workspaceFolders: nextFolders }
    })
    const refreshed = await ipcInvoke('conversations:get', { id: conv.id })
    const conversations = await ipcInvoke('conversations:list', {})
    set({ activeConversation: refreshed, conversations })
  },

  async openFolderInCodingAgent(explicitPath) {
    const coder =
      get().agents.find((a) => a.id === 'builtin-agent-coder') ??
      get().agents.find((a) => a.enabledTools.includes('read_workspace_file')) ??
      get().agents[0]
    if (!coder) return
    const picked = explicitPath ?? (await ipcInvoke('agents:pickFolder'))
    if (!picked) return
    await get().selectAgent(coder.id)
    const created = await ipcInvoke('agents:runs:create', {
      agentId: coder.id,
      workspaceFolders: [picked]
    })
    const agentRuns = await ipcInvoke('agents:runs:list', { agentId: coder.id })
    window.location.hash = 'agents'
    set({ section: 'agents', activeAgentRun: created, agentRuns })
    get().pushToast('ok', `Started isolated coding session for “${picked}”`)
  },

  async startAgentRun(agentId) {
    const id = agentId ?? get().selectedAgentId
    if (!id) return null
    const created = await ipcInvoke('agents:runs:create', { agentId: id })
    const agentRuns = await ipcInvoke('agents:runs:list', { agentId: id })
    set({ agentRuns, activeAgentRun: created, pendingCloudEscalation: null })
    return created
  },

  async updateAgentRun(runId, patch) {
    const updated = await ipcInvoke('agents:runs:update', { id: runId, patch })
    const agentId = get().selectedAgentId
    const agentRuns = agentId ? await ipcInvoke('agents:runs:list', { agentId }) : get().agentRuns
    set((st) => ({
      agentRuns,
      activeAgentRun: st.activeAgentRun?.id === runId ? updated : st.activeAgentRun
    }))
    return updated
  },

  async openAgentRun(runId) {
    const detail = await ipcInvoke('agents:runs:get', { id: runId })
    set({ activeAgentRun: detail, pendingCloudEscalation: null })
    return detail
  },

  async compactAgentRun(runId) {
    set({ compactingAgentRunId: runId })
    try {
      const detail = await ipcInvoke('agents:runs:compact', { id: runId, keepRecentTurns: 4 })
      const agentId = get().selectedAgentId
      const agentRuns = agentId ? await ipcInvoke('agents:runs:list', { agentId }) : get().agentRuns
      set((st) => ({
        agentRuns,
        activeAgentRun: st.activeAgentRun?.id === runId ? detail : st.activeAgentRun
      }))
      get().pushToast(
        'ok',
        `Agent session compacted (summarized turns 1–${detail.compactedUpToSeq ?? 0} to save tokens)`
      )
    } catch (e) {
      get().pushToast('error', (e as Error).message)
    } finally {
      set({ compactingAgentRunId: null })
    }
  },

  async clearAgentRunCompaction(runId) {
    try {
      const detail = await ipcInvoke('agents:runs:clearCompaction', { id: runId })
      const agentId = get().selectedAgentId
      const agentRuns = agentId ? await ipcInvoke('agents:runs:list', { agentId }) : get().agentRuns
      set((st) => ({
        agentRuns,
        activeAgentRun: st.activeAgentRun?.id === runId ? detail : st.activeAgentRun
      }))
      get().pushToast('info', 'Restored full uncompacted agent session history')
    } catch (e) {
      get().pushToast('error', (e as Error).message)
    }
  },

  dismissCloudEscalation() {
    set({ pendingCloudEscalation: null })
  },

  async deleteAgentRun(runId) {
    const agentId = get().selectedAgentId
    await ipcInvoke('agents:runs:delete', { id: runId })
    if (!agentId) return
    const agentRuns = await ipcInvoke('agents:runs:list', { agentId })
    let nextActive = get().activeAgentRun
    if (nextActive?.id === runId) {
      nextActive = agentRuns[0]
        ? await ipcInvoke('agents:runs:get', { id: agentRuns[0].id })
        : null
    }
    set({ agentRuns, activeAgentRun: nextActive })
  },

  handleAgentStream(payload) {
    let nextText: string | null = null
    set((st) => {
      const cur = st.activeAgentStream
      if (!cur || cur.runRequestId !== payload.runRequestId) return st

      if (payload.kind === 'delta' && payload.text) {
        nextText = cur.text + payload.text
        return {
          activeAgentStream: { ...cur, text: nextText }
        }
      }
      if (payload.kind === 'step-reset-delta') {
        nextText = payload.text ? `${payload.text}\n\n` : ''
        return {
          activeAgentStream: { ...cur, text: nextText }
        }
      }
      if (payload.kind === 'screen-frame' && payload.screenFrame) {
        return {
          activeAgentStream: { ...cur, capturedFrame: payload.screenFrame }
        }
      }
      if (payload.kind === 'tool-trace' && payload.trace) {
        const idx = cur.traces.findIndex((t) => t.id === payload.trace!.id)
        const nextTraces =
          idx >= 0
            ? cur.traces.map((t, i) => (i === idx ? payload.trace! : t))
            : [...cur.traces, payload.trace]
        return {
          activeAgentStream: { ...cur, traces: nextTraces }
        }
      }
      if (payload.kind === 'approval-required' && payload.approval) {
        return {
          pendingAgentApproval: payload.approval
        }
      }
      if (payload.kind === 'approval-resolved') {
        return {
          pendingAgentApproval: null
        }
      }
      if (payload.kind === 'escalation-suggested' && payload.escalation) {
        return {
          pendingCloudEscalation: payload.escalation
        }
      }
      return st
    })
    if (nextText !== null) {
      getActiveStreamingSpeech(payload.runRequestId)?.update(nextText)
    }
  },

  async executeAgentTurn(input) {
    const agentId = get().selectedAgentId
    if (!agentId || get().activeAgentStream) return null

    let run = get().activeAgentRun
    if (!run || run.agentId !== agentId) {
      run = await get().startAgentRun(agentId)
    }
    if (!run) return null

    if (input.replaceFromTurnId) {
      const targetTurn = run.turns.find((t) => t.id === input.replaceFromTurnId)
      if (targetTurn) {
        const precedingUser = [...run.turns]
          .filter((t) => t.role === 'user' && t.seq < targetTurn.seq)
          .sort((a, b) => b.seq - a.seq)[0]
        if (precedingUser) {
          run = {
            ...run,
            turns: run.turns.filter((t) => t.seq < precedingUser.seq)
          }
        }
      }
    }

    const runRequestId = `agrun_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const activeAgentObj = get().agents.find((a) => a.id === agentId)
    const curSettings = get().settings
    const shouldLiveSpeak = Boolean(input.liveSpeakOverride || activeAgentObj?.voiceAutoSpeak)
    const liveSpeech = shouldLiveSpeak
      ? beginStreamingSpeech({
          key: runRequestId,
          sourceId: 'live_agent',
          voiceId: curSettings.ttsVoiceId || 'auto',
          rate: curSettings.ttsRate ?? 1.0,
          onError: (msg) => get().pushToast('error', msg)
        })
      : null
    set({
      activeAgentRun: run,
      activeAgentStream: {
        runRequestId,
        runId: run.id,
        prompt: input.prompt,
        text: '',
        traces: [],
        capturedFrame: null
      },
      pendingAgentApproval: null,
      pendingCloudEscalation: null
    })

    try {
      const updatedRun = await ipcInvoke('agents:execute', {
        runRequestId,
        agentId,
        runId: run.id,
        prompt: input.prompt,
        includeScreenFrame: input.includeScreenFrame,
        screenSourceId: input.screenSourceId,
        overrideConfigId: input.overrideConfigId,
        overrideModelId: input.overrideModelId,
        escalationContext: input.escalationContext,
        replaceFromTurnId: input.replaceFromTurnId ?? null
      })
      const agentRuns = await ipcInvoke('agents:runs:list', { agentId })
      const wasCancelled = Boolean(get().cancelledAgentRuns[runRequestId])
      let dequeuedPrompt: QueuedAgentPromptItem | null = null
      set((st) => {
        const nextCancelled = { ...st.cancelledAgentRuns }
        delete nextCancelled[runRequestId]
        if (!wasCancelled) {
          const list = st.queuedAgentPrompts[run.id] ?? []
          if (list.length > 0) {
            dequeuedPrompt = list[0]!
            return {
              activeAgentRun: updatedRun,
              agentRuns,
              activeAgentStream: null,
              pendingAgentApproval: null,
              cancelledAgentRuns: nextCancelled,
              queuedAgentPrompts: {
                ...st.queuedAgentPrompts,
                [run.id]: list.slice(1)
              }
            }
          }
        }
        return {
          activeAgentRun: updatedRun,
          agentRuns,
          activeAgentStream: null,
          pendingAgentApproval: null,
          cancelledAgentRuns: nextCancelled
        }
      })
      void get().reloadActivity()
      const lastAssistant = [...updatedRun.turns]
        .reverse()
        .find((t) => t.role === 'assistant' && t.status === 'complete')
      const activeSpeech = liveSpeech ?? getActiveStreamingSpeech(runRequestId)
      if (activeSpeech) {
        if (lastAssistant) {
          setStreamingSpeechSourceId(runRequestId, lastAssistant.id)
          activeSpeech.finish(lastAssistant.content)
        } else {
          activeSpeech.finish()
        }
      }
      if (dequeuedPrompt) {
        const nextItem: QueuedAgentPromptItem = dequeuedPrompt
        queueMicrotask(() => {
          const st = get()
          if (st.selectedAgentId === agentId && st.activeAgentRun?.id === run.id) {
            void st.executeAgentTurn({
              prompt: nextItem.prompt,
              includeScreenFrame: Boolean(st.activeAgentRun?.screenWatchEnabled),
              screenSourceId: st.activeAgentRun?.screenSourceId ?? null
            })
          }
        })
      }
      return lastAssistant?.content ?? null
    } catch (e) {
      get().pushToast('error', (e as Error).message)
      getActiveStreamingSpeech(runRequestId)?.cancel()
      const refreshed = await ipcInvoke('agents:runs:get', { id: run.id }).catch(() => null)
      set((st) => {
        const nextCancelled = { ...st.cancelledAgentRuns }
        delete nextCancelled[runRequestId]
        return {
          activeAgentRun: refreshed ?? st.activeAgentRun,
          activeAgentStream: null,
          pendingAgentApproval: null,
          cancelledAgentRuns: nextCancelled
        }
      })
      return null
    }
  },

  async cancelAgentTurn() {
    const cur = get().activeAgentStream
    if (!cur) return
    set((st) => ({
      cancelledAgentRuns: { ...st.cancelledAgentRuns, [cur.runRequestId]: true }
    }))
    getActiveStreamingSpeech(cur.runRequestId)?.cancel()
    await ipcInvoke('agents:cancel', { runRequestId: cur.runRequestId })
  },

  enqueueAgentPrompt(runId, prompt) {
    const entry: QueuedAgentPromptItem = {
      id: `qagent_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      prompt,
      createdAt: Date.now()
    }
    set((st) => ({
      queuedAgentPrompts: {
        ...st.queuedAgentPrompts,
        [runId]: [...(st.queuedAgentPrompts[runId] ?? []), entry]
      }
    }))
    return entry
  },

  removeQueuedAgentPrompt(runId, queueId) {
    let removed: QueuedAgentPromptItem | null = null
    set((st) => {
      const list = st.queuedAgentPrompts[runId] ?? []
      const next = list.filter((it) => {
        if (it.id === queueId) {
          removed = it
          return false
        }
        return true
      })
      return {
        queuedAgentPrompts: {
          ...st.queuedAgentPrompts,
          [runId]: next
        }
      }
    })
    return removed
  },

  clearQueuedAgentPrompts(runId) {
    set((st) => ({
      queuedAgentPrompts: {
        ...st.queuedAgentPrompts,
        [runId]: []
      }
    }))
  },

  async sendQueuedAgentPromptNow(runId, queueId) {
    const item = get().removeQueuedAgentPrompt(runId, queueId)
    if (!item) return
    if (get().activeAgentStream) {
      await get().cancelAgentTurn()
      for (let i = 0; i < 40; i++) {
        if (!get().activeAgentStream) break
        await new Promise((r) => setTimeout(r, 40))
      }
    }
    const st = get()
    await st.executeAgentTurn({
      prompt: item.prompt,
      includeScreenFrame: Boolean(st.activeAgentRun?.screenWatchEnabled),
      screenSourceId: st.activeAgentRun?.screenSourceId ?? null
    })
  },

  async resolveAgentApproval(decision) {
    const appr = get().pendingAgentApproval
    if (!appr) return
    set({ pendingAgentApproval: null })
    await ipcInvoke('agents:resolveApproval', {
      approvalId: appr.approvalId,
      decision
    })
  }
}))
