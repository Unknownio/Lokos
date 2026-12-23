import type {
  AnalyticsSummaryDTO,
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
  McpServerDTO,
  McpServerInput,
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
  UpdateStatusDTO,
  AgentDTO,
  AgentInput,
  AgentRunDetailDTO,
  AgentRunSummaryDTO,
  AgentRunUpdatePatch,
  AgentStreamPayload,
  AgentToolDescriptor,
  FileMapScopeType,
  ScreenCaptureSourceDTO,
  ScreenFrameDTO,
  TtsSynthesizeResultDTO,
  TtsVoiceDTO,
  WorkspaceDocumentDetailDTO,
  WorkspaceDocumentItemDTO,
  WorkspaceFileIndexStatusDTO,
  WorkspaceFolderSnapshotDTO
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
  'models:setBulkHidden': {
    req: { items: { configId: string; modelId: string }[]; hidden: boolean | null }
    res: void
  }

  /* Prompt Library */
  'prompts:list': { req: void; res: PromptTemplateDTO[] }
  'prompts:create': { req: PromptTemplateInput; res: PromptTemplateDTO }
  'prompts:update': { req: { id: string; input: PromptTemplateInput }; res: PromptTemplateDTO }
  'prompts:delete': { req: { id: string }; res: void }
  'prompts:export': { req: void; res: PromptCollectionExport }
  'prompts:import': { req: PromptCollectionExport; res: { imported: number; skipped: number } }

  /* User-Controlled Universal Cross-Model Memory (separate from conversations) */
  'memory:list': { req: void; res: MemoryItemDTO[] }
  'memory:search': { req: { query: string; limit?: number }; res: MemoryItemDTO[] }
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
      workspaceFolders?: string[]
    }
    res: ConversationDetailDTO
  }
  'conversations:update': { req: { id: string; patch: ConversationUpdatePatch }; res: ConversationSummaryDTO }
  'conversations:delete': { req: { id: string }; res: void }
  'conversations:export': { req: { id: string; format: 'markdown' | 'json' }; res: { filename: string; content: string } }
  'conversations:compact': {
    req: { id: string; keepRecentMessages?: number }
    res: ConversationDetailDTO
  }
  'conversations:clearCompaction': {
    req: { id: string }
    res: ConversationDetailDTO
  }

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
      forceWebSearch?: boolean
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

  /* GitHub Release & Git Workspace Updates (Unknownio/Lokos) */
  'updates:status': { req: void; res: UpdateStatusDTO }
  'updates:check': { req: void; res: UpdateStatusDTO }
  'updates:apply': { req: void; res: UpdateStatusDTO }
  'updates:cancel': { req: void; res: UpdateStatusDTO }
  'updates:relaunch': { req: void; res: { ok: boolean; message: string } }

  /* Phase 4: Agents, Workspace Folders, Voice Transcription, Screen Watch & Computer Control */
  'agents:tools': { req: void; res: AgentToolDescriptor[] }
  'agents:list': { req: void; res: AgentDTO[] }
  'agents:create': { req: AgentInput; res: AgentDTO }
  'agents:update': { req: { id: string; input: AgentInput }; res: AgentDTO }
  'agents:delete': { req: { id: string }; res: void }
  'agents:pickFolder': { req: void; res: string | null }
  'agents:snapshotFolder': { req: { folderPath?: string }; res: WorkspaceFolderSnapshotDTO | null }
  'agents:runs:list': { req: { agentId: string }; res: AgentRunSummaryDTO[] }
  'agents:runs:get': { req: { id: string }; res: AgentRunDetailDTO }
  'agents:runs:create': {
    req: { agentId: string; title?: string; workspaceFolders?: string[] }
    res: AgentRunDetailDTO
  }
  'agents:runs:update': {
    req: { id: string; patch: AgentRunUpdatePatch }
    res: AgentRunDetailDTO
  }
  'agents:runs:delete': { req: { id: string }; res: void }
  'agents:runs:compact': {
    req: { id: string; keepRecentTurns?: number }
    res: AgentRunDetailDTO
  }
  'agents:runs:clearCompaction': {
    req: { id: string }
    res: AgentRunDetailDTO
  }
  'agents:fileMap:get': {
    req: { agentId?: string; scopeType?: FileMapScopeType; scopeId?: string }
    res: WorkspaceFileIndexStatusDTO[]
  }
  'agents:fileMap:build': {
    req: {
      requestId: string
      agentId?: string
      scopeType?: FileMapScopeType
      scopeId?: string
      force?: boolean
    }
    res: WorkspaceFileIndexStatusDTO[]
  }
  'agents:fileMap:clear': {
    req: { scopeType: FileMapScopeType; scopeId: string; folderPath?: string }
    res: WorkspaceFileIndexStatusDTO[]
  }
  'agents:execute': {
    req: {
      runRequestId: string
      agentId: string
      runId: string
      prompt: string
      includeScreenFrame?: boolean
      screenSourceId?: string | null
      overrideConfigId?: string | null
      overrideModelId?: string | null
      escalationContext?: string | null
      replaceFromTurnId?: string | null
    }
    res: AgentRunDetailDTO
  }
  'agents:cancel': { req: { runRequestId: string }; res: void }
  'agents:resolveApproval': {
    req: {
      approvalId: string
      decision: 'approve-once' | 'approve-session' | 'deny'
    }
    res: void
  }
  'screen:sources': { req: void; res: ScreenCaptureSourceDTO[] }
  'screen:capture': { req: { sourceId?: string | null }; res: ScreenFrameDTO }
  'voice:transcribe': {
    req: {
      audioBase64: string
      mimeType: string
      configId?: string | null
    }
    res: { text: string; providerName: string }
  }
  'voice:voices': { req: void; res: TtsVoiceDTO[] }
  'voice:synthesize': {
    req: {
      text: string
      voiceId?: string | null
      rate?: number
    }
    res: TtsSynthesizeResultDTO
  }

  'activity:recent': { req: { limit: number }; res: ActivityEntry[] }
  'analytics:summary': { req: { refreshBilling?: boolean }; res: AnalyticsSummaryDTO }

  /* Phase 5: Uploaded & Agent-Modified Documents Hub */
  'documents:list': { req: void; res: WorkspaceDocumentItemDTO[] }
  'documents:get': { req: { id: string }; res: WorkspaceDocumentDetailDTO }
  'documents:upload': {
    req: {
      name: string
      mimeType: string
      kind: 'text' | 'image'
      sizeBytes: number
      data: string
      notes?: string
    }
    res: WorkspaceDocumentDetailDTO
  }
  'documents:saveContent': {
    req: {
      id: string
      content: string
      notes?: string
    }
    res: WorkspaceDocumentDetailDTO
  }
  'documents:delete': { req: { id: string }; res: void }
  'documents:openOnComputer': {
    req: { id: string; revealInFolder?: boolean }
    res: { ok: boolean; message: string }
  }

  /* Model Context Protocol (MCP) Client Servers */
  'mcp:list': { req: void; res: McpServerDTO[] }
  'mcp:create': { req: McpServerInput; res: McpServerDTO }
  'mcp:update': { req: { id: string; input: McpServerInput }; res: McpServerDTO }
  'mcp:delete': { req: { id: string }; res: void }
  'mcp:reconnect': { req: { id: string }; res: McpServerDTO }
  'mcp:getJson': { req: void; res: string }
  'mcp:saveJson': { req: { json: string }; res: McpServerDTO[] }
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
    stageLabel?: string | null
    completedResult?: ComparisonResultDTO
  }
  'ollama:pullProgress': { requestId: string; progress: OllamaPullProgress }
  'providers:changed': void
  'memory:changed': void
  'updates:changed': UpdateStatusDTO
  'mcp:changed': McpServerDTO[]
  'agents:stream': AgentStreamPayload
  'agents:emergencyStopped': { count: number }
  'agents:fileMapProgress': {
    requestId: string
    folderPath: string
    completed: number
    total: number
    modelLabel: string
  }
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
  'models:setBulkHidden',
  'prompts:list',
  'prompts:create',
  'prompts:update',
  'prompts:delete',
  'prompts:export',
  'prompts:import',
  'memory:list',
  'memory:search',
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
  'conversations:compact',
  'conversations:clearCompaction',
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
  'updates:apply',
  'updates:cancel',
  'updates:relaunch',
  'agents:tools',
  'agents:list',
  'agents:create',
  'agents:update',
  'agents:delete',
  'agents:pickFolder',
  'agents:snapshotFolder',
  'agents:runs:list',
  'agents:runs:get',
  'agents:runs:create',
  'agents:runs:update',
  'agents:runs:delete',
  'agents:runs:compact',
  'agents:runs:clearCompaction',
  'agents:fileMap:get',
  'agents:fileMap:build',
  'agents:fileMap:clear',
  'agents:execute',
  'agents:cancel',
  'agents:resolveApproval',
  'screen:sources',
  'screen:capture',
  'voice:transcribe',
  'voice:voices',
  'voice:synthesize',
  'activity:recent',
  'analytics:summary',
  'documents:list',
  'documents:get',
  'documents:upload',
  'documents:saveContent',
  'documents:delete',
  'documents:openOnComputer',
  'mcp:list',
  'mcp:create',
  'mcp:update',
  'mcp:delete',
  'mcp:reconnect',
  'mcp:getJson',
  'mcp:saveJson'
]

export const IPC_EVENTS: IpcEventName[] = [
  'chat:event',
  'chat:conversationStream',
  'comparison:stream',
  'ollama:pullProgress',
  'providers:changed',
  'memory:changed',
  'updates:changed',
  'mcp:changed',
  'agents:stream',
  'agents:emergencyStopped',
  'agents:fileMapProgress'
]
