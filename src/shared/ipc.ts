import type {
  AppInfo,
  AppSettings,
  ChatTestResult,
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
  OllamaPullProgress,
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
} from './types'

export interface ActivityEntry {
  id: number
  ts: number
  kind: string
  configId: string | null
  ok: boolean
  message: string
}

/** Request/response map for every invoke channel. Main validates every payload with zod. */
export interface IpcInvokeMap {
  'app:info': { req: void; res: AppInfo }
  'app:securityStatus': { req: void; res: SecurityStatus }
  'app:openExternal': { req: { url: string }; res: void }
  'app:openDataDir': { req: void; res: void }
  'settings:get': { req: void; res: AppSettings }
  'settings:update': { req: Partial<AppSettings>; res: AppSettings }

  /* Providers */
  'providers:list': { req: void; res: ProviderConfigDTO[] }
  'providers:create': { req: ProviderConfigInput; res: ProviderConfigDTO }
  'providers:update': { req: { id: string; input: ProviderConfigInput }; res: ProviderConfigDTO }
  'providers:delete': { req: { id: string }; res: void }
  'providers:test': { req: { id: string }; res: ConnectionTestResult }
  'providers:models': { req: { id: string; refresh: boolean }; res: ModelInfo[] }
  'providers:chatTest': {
    req: { requestId: string; id: string; model: string; prompt: string; systemPrompt?: string; params: GenerationParams }
    res: ChatTestResult
  }
  'providers:cancel': { req: { requestId: string }; res: void }
  'ollama:pull': { req: { requestId: string; id: string; model: string }; res: void }

  /* Unified Model Registry */
  'models:registry': { req: void; res: RegistryModelDTO[] }
  'models:setPreference': {
    req: { configId: string; modelId: string; patch: ModelPreferencePatch }
    res: RegistryModelDTO | null
  }

  /* Prompt Library */
  'prompts:list': { req: void; res: PromptTemplateDTO[] }
  'prompts:create': { req: PromptTemplateInput; res: PromptTemplateDTO }
  'prompts:update': { req: { id: string; input: PromptTemplateInput }; res: PromptTemplateDTO }
  'prompts:delete': { req: { id: string }; res: void }
  'prompts:export': { req: void; res: PromptCollectionExport }
  'prompts:import': { req: PromptCollectionExport; res: { imported: number } }

  /* User-Controlled Application Memory (separate from conversations) */
  'memory:list': { req: void; res: MemoryItemDTO[] }
  'memory:create': { req: MemoryItemInput; res: MemoryItemDTO }
  'memory:update': { req: { id: string; input: MemoryItemInput }; res: MemoryItemDTO }
  'memory:delete': { req: { id: string }; res: void }
  'memory:clear': { req: void; res: void }

  /* Conversation Folders & Persistent History */
  'folders:list': { req: void; res: ConversationFolderDTO[] }
  'folders:create': { req: { name: string }; res: ConversationFolderDTO }
  'folders:rename': { req: { id: string; name: string }; res: ConversationFolderDTO }
  'folders:delete': { req: { id: string }; res: void }

  'conversations:list': { req: { query?: string; includeArchived?: boolean }; res: ConversationSummaryDTO[] }
  'conversations:get': { req: { id: string }; res: ConversationDetailDTO }
  'conversations:create': {
    req: {
      title?: string
      folderId?: string | null
      configId?: string | null
      modelId?: string | null
      systemPrompt?: string
      params?: GenerationParams
    }
    res: ConversationDetailDTO
  }
  'conversations:update': { req: { id: string; patch: ConversationUpdatePatch }; res: ConversationSummaryDTO }
  'conversations:delete': { req: { id: string }; res: void }
  'conversations:export': { req: { id: string; format: 'markdown' | 'json' }; res: { filename: string; content: string } }

  /* Multi-Model Streaming Chat (supports configId: 'auto' for Intelligent Routing) */
  'chat:send': {
    req: {
      requestId: string
      conversationId: string
      /** Pass 'auto' to route through Intelligent Model Router, or a provider UUID for manual selection. */
      configId: string
      modelId: string
      content: string
      attachments: MessageAttachmentInput[]
      params?: GenerationParams
    }
    res: ConversationDetailDTO
  }
  'chat:editAndSend': {
    req: {
      requestId: string
      conversationId: string
      messageId: string
      configId: string
      modelId: string
      content: string
      attachments: MessageAttachmentInput[]
      params?: GenerationParams
    }
    res: ConversationDetailDTO
  }
  'chat:regenerate': {
    req: {
      requestId: string
      conversationId: string
      assistantMessageId: string
      configId: string
      modelId: string
      params?: GenerationParams
    }
    res: ConversationDetailDTO
  }
  'chat:cancel': { req: { requestId: string }; res: void }

  /* Phase 3: Intelligent AI Model Router */
  'router:rules:list': { req: void; res: RoutingRuleDTO[] }
  'router:rules:create': { req: RoutingRuleInput; res: RoutingRuleDTO }
  'router:rules:update': { req: { id: string; input: RoutingRuleInput }; res: RoutingRuleDTO }
  'router:rules:delete': { req: { id: string }; res: void }
  'router:preview': {
    req: {
      prompt: string
      attachments?: MessageAttachmentInput[]
      expectedOutputTokens?: number
    }
    res: RoutingDecisionDTO
  }

  /* Phase 3: Multi-Model Side-by-Side Comparison */
  'comparison:list': { req: { limit?: number }; res: ComparisonRunDTO[] }
  'comparison:get': { req: { id: string }; res: ComparisonRunDTO }
  'comparison:delete': { req: { id: string }; res: void }
  'comparison:run': {
    req: {
      runRequestId: string
      prompt: string
      systemPrompt?: string
      attachments: MessageAttachmentInput[]
      targets: ComparisonTargetInput[]
      params?: GenerationParams
    }
    res: ComparisonRunDTO
  }
  'comparison:cancelTarget': { req: { targetRequestId: string }; res: void }
  'comparison:selectPreferred': { req: { runId: string; resultId: string | null }; res: ComparisonRunDTO }
  'comparison:continueInChat': { req: { runId: string; resultId: string }; res: ConversationDetailDTO }

  /* GitHub Release Updates (Unknownio/Lokos) */
  'updates:status': { req: void; res: UpdateStatusDTO }
  'updates:check': { req: void; res: UpdateStatusDTO }

  'activity:recent': { req: { limit: number }; res: ActivityEntry[] }
}

export type IpcChannel = keyof IpcInvokeMap

/** Events pushed from main to renderer. */
export interface IpcEventMap {
  'chat:event': { requestId: string; event: StreamEvent }
  'chat:conversationStream': {
    requestId: string
    conversationId: string
    assistantMessageId: string
    event: StreamEvent
  }
  'comparison:stream': {
    runRequestId: string
    runId: string
    resultId: string
    targetRequestId: string
    configId: string
    modelId: string
    event: StreamEvent
    completedResult?: ComparisonResultDTO
  }
  'ollama:pullProgress': { requestId: string; progress: OllamaPullProgress }
  'providers:changed': void
  'updates:changed': UpdateStatusDTO
}

export type IpcEventName = keyof IpcEventMap

export interface IpcErrorPayload {
  code: string
  message: string
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcErrorPayload }

export const IPC_CHANNELS: IpcChannel[] = [
  'app:info',
  'app:securityStatus',
  'app:openExternal',
  'app:openDataDir',
  'settings:get',
  'settings:update',
  'providers:list',
  'providers:create',
  'providers:update',
  'providers:delete',
  'providers:test',
  'providers:models',
  'providers:chatTest',
  'providers:cancel',
  'ollama:pull',
  'models:registry',
  'models:setPreference',
  'prompts:list',
  'prompts:create',
  'prompts:update',
  'prompts:delete',
  'prompts:export',
  'prompts:import',
  'memory:list',
  'memory:create',
  'memory:update',
  'memory:delete',
  'memory:clear',
  'folders:list',
  'folders:create',
  'folders:rename',
  'folders:delete',
  'conversations:list',
  'conversations:get',
  'conversations:create',
  'conversations:update',
  'conversations:delete',
  'conversations:export',
  'chat:send',
  'chat:editAndSend',
  'chat:regenerate',
  'chat:cancel',
  'router:rules:list',
  'router:rules:create',
  'router:rules:update',
  'router:rules:delete',
  'router:preview',
  'comparison:list',
  'comparison:get',
  'comparison:delete',
  'comparison:run',
  'comparison:cancelTarget',
  'comparison:selectPreferred',
  'comparison:continueInChat',
  'updates:status',
  'updates:check',
  'activity:recent'
]

export const IPC_EVENTS: IpcEventName[] = [
  'chat:event',
  'chat:conversationStream',
  'comparison:stream',
  'ollama:pullProgress',
  'providers:changed',
  'updates:changed'
]
