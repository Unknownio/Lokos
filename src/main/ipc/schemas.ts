import { z } from 'zod'
import { PROVIDER_KINDS } from '@shared/provider-catalog'
import type { IpcChannel } from '@shared/ipc'

const uuid = z.string().uuid()
const uuidOrAuto = z.union([uuid, z.literal('auto')])
const entityId = z.string().min(1).max(120)
const requestId = z.string().min(8).max(120).regex(/^[A-Za-z0-9_-]+$/)
const modelId = z.string().min(1).max(300)
const promptCategory = z.enum(['programming', 'research', 'writing', 'analysis', 'custom'])
const taskCategory = z.enum(['simple', 'coding', 'reasoning', 'document', 'vision', 'private'])
const agentToolId = z.enum([
  'list_workspace_files',
  'search_workspace_code',
  'read_workspace_file',
  'write_workspace_file',
  'run_workspace_command',
  'capture_screen',
  'open_application_or_url',
  'list_open_windows',
  'focus_window',
  'computer_mouse_action',
  'computer_keyboard_action',
  'clipboard_action',
  'calculator',
  'analyze_structured_data',
  'http_fetch',
  'web_search',
  'memory_recall',
  'memory_save',
  'list_documents',
  'read_document',
  'save_document'
])

const mcpServerInput = z
  .object({
    name: z.string().min(1).max(120),
    transport: z.enum(['stdio', 'http']),
    command: z.string().max(1024).optional(),
    args: z.array(z.string().max(2048)).max(50).optional(),
    env: z.record(z.string().min(1).max(120), z.string().max(4096)).optional(),
    url: z.string().max(2048).optional(),
    headers: z.record(z.string().min(1).max(120), z.string().max(4096)).optional(),
    enabled: z.boolean()
  })
  .strict()

const agentInput = z
  .object({
    name: z.string().min(1).max(120),
    description: z.string().max(500),
    rolePrompt: z.string().max(50_000),
    configId: uuidOrAuto.nullable(),
    modelId: z.string().max(300).nullable(),
    workspaceFolders: z.array(z.string().min(1).max(1024)).max(20),
    enabledTools: z.array(agentToolId).max(40),
    approvalMode: z.enum(['confirm-all', 'confirm-sensitive', 'autonomous']),
    maxSteps: z.number().int().min(1).max(30),
    voiceAutoSpeak: z.boolean(),
    screenWatchEnabled: z.boolean(),
    screenSourceId: z.string().max(200).nullable(),
    useFreeFileMap: z.boolean().optional(),
    promptCloudEscalation: z.boolean().optional(),
    continueUntilDone: z.boolean().optional()
  })
  .strict()

const providerInput = z
  .object({
    kind: z.enum(PROVIDER_KINDS as [string, ...string[]]),
    name: z.string().max(100),
    baseUrl: z.string().min(1).max(2048),
    enabled: z.boolean(),
    timeoutMs: z.number().int().min(1_000).max(3_600_000),
    defaultModel: z.string().max(300).nullable(),
    params: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])),
    apiKey: z.string().max(4096).nullable().optional()
  })
  .strict()

const generationParams = z
  .object({
    temperature: z.number().min(0).max(2).optional(),
    topP: z.number().min(0).max(1).optional(),
    maxOutputTokens: z.number().int().min(1).max(1_000_000).optional(),
    suppressThinking: z.boolean().optional()
  })
  .strict()

const capabilityFlag = z.boolean().nullable().optional()

const modelPreferencePatch = z
  .object({
    favorite: z.boolean().optional(),
    hidden: z.boolean().nullable().optional(),
    systemPromptId: entityId.nullable().optional(),
    capabilityOverrides: z
      .object({
        streaming: capabilityFlag,
        tools: capabilityFlag,
        vision: capabilityFlag,
        embedding: capabilityFlag,
        reasoning: capabilityFlag
      })
      .strict()
      .optional(),
    contextWindowOverride: z.number().int().min(128).max(100_000_000).nullable().optional()
  })
  .strict()

const promptInput = z
  .object({
    title: z.string().min(1).max(160),
    description: z.string().max(500),
    category: promptCategory,
    content: z.string().min(1).max(100_000)
  })
  .strict()

const memoryCategory = z.enum(['general', 'preference', 'project', 'fact', 'instruction'])
const memorySource = z.enum(['manual', 'chat', 'agent'])

const memoryInput = z
  .object({
    key: z.string().min(1).max(120),
    content: z.string().min(1).max(10_000),
    enabled: z.boolean(),
    category: memoryCategory.optional(),
    tags: z.array(z.string().min(1).max(48)).max(20).optional(),
    pinned: z.boolean().optional(),
    source: memorySource.optional()
  })
  .strict()

const attachmentInput = z
  .object({
    name: z.string().min(1).max(260),
    mimeType: z.string().min(1).max(120),
    kind: z.enum(['image', 'text']),
    sizeBytes: z.number().int().min(0).max(10 * 1024 * 1024),
    data: z.string().max(15 * 1024 * 1024)
  })
  .strict()

const routingRuleInput = z
  .object({
    name: z.string().min(1).max(120),
    enabled: z.boolean(),
    priority: z.number().int().min(1).max(10_000),
    taskCategory: taskCategory.nullable(),
    keywordPattern: z.string().max(240).nullable(),
    minContextTokens: z.number().int().min(1).max(10_000_000).nullable(),
    requireVision: z.boolean(),
    targetLocality: z.enum(['local', 'cloud']).nullable(),
    targetConfigId: uuid.nullable(),
    targetModelId: z.string().max(300).nullable()
  })
  .strict()

const none = z.undefined().or(z.null())

/** Runtime validation for every IPC payload coming from the renderer. */
export const IPC_SCHEMAS: Record<IpcChannel, z.ZodType> = {
  'app:info': none,
  'app:securityStatus': none,
  'app:openExternal': z.object({ url: z.string().url().max(2048) }).strict(),
  'app:openDataDir': none,
  'settings:get': none,
  'settings:update': z
    .object({
      theme: z.enum(['dark', 'light', 'system']).optional(),
      fontSize: z.enum(['small', 'normal', 'large']).optional(),
      localOnlyMode: z.boolean().optional(),
      allowLanEndpoints: z.boolean().optional(),
      defaultConfigId: uuid.nullable().optional(),
      defaultModelId: z.string().max(300).nullable().optional(),
      webResearchConfigId: uuid.nullable().optional(),
      webResearchModelId: z.string().max(300).nullable().optional(),
      globalSystemPrompt: z.string().max(50_000).optional(),
      globalSystemPromptEnabled: z.boolean().optional(),
      memoryEnabled: z.boolean().optional(),
      defaultTemperature: z.number().min(0).max(2).nullable().optional(),
      defaultTopP: z.number().min(0).max(1).nullable().optional(),
      defaultMaxOutputTokens: z.number().int().min(1).max(1_000_000).nullable().optional(),
      routerLocalityPreference: z
        .enum(['balanced', 'prefer-local', 'local-only', 'free-only', 'prefer-cloud'])
        .optional(),
      routerEnableFallback: z.boolean().optional(),
      routerMaxRetries: z.number().int().min(0).max(3).optional(),
      routerRetryDelayMs: z.number().int().min(100).max(10_000).optional(),
      routerMaxCostUsd: z.number().min(0).max(1000).nullable().optional(),
      routerMaxLatencyMs: z.number().int().min(500).max(3_600_000).nullable().optional(),
      checkUpdatesOnStartup: z.boolean().optional(),
      autoCompactThresholdTokens: z.number().int().min(2000).max(1_000_000).nullable().optional(),
      ttsVoiceId: z.string().min(1).max(240).optional(),
      ttsRate: z.number().min(0.5).max(2.0).optional(),
      sttProviderId: z.string().min(1).max(240).optional(),
      chatAutoSpeak: z.boolean().optional(),
      thinkingTimeoutSec: z.number().int().min(1).max(3600).nullable().optional()
    })
    .strict(),

  /* Providers */
  'providers:list': none,
  'providers:create': providerInput,
  'providers:update': z.object({ id: uuid, input: providerInput }).strict(),
  'providers:delete': z.object({ id: uuid }).strict(),
  'providers:test': z.object({ id: uuid }).strict(),
  'providers:models': z.object({ id: uuid, refresh: z.boolean() }).strict(),
  'providers:chatTest': z
    .object({
      requestId,
      id: uuid,
      model: modelId,
      prompt: z.string().min(1).max(100_000),
      systemPrompt: z.string().max(50_000).optional(),
      params: generationParams
    })
    .strict(),
  'providers:cancel': z.object({ requestId }).strict(),
  'ollama:pull': z.object({ requestId, id: uuid, model: z.string().min(1).max(200) }).strict(),

  /* Model Registry */
  'models:registry': none,
  'models:setPreference': z
    .object({
      configId: uuid,
      modelId,
      patch: modelPreferencePatch
    })
    .strict(),
  'models:setBulkHidden': z
    .object({
      items: z.array(z.object({ configId: uuid, modelId }).strict()).max(5000),
      hidden: z.boolean().nullable()
    })
    .strict(),

  /* Prompts */
  'prompts:list': none,
  'prompts:create': promptInput,
  'prompts:update': z.object({ id: entityId, input: promptInput }).strict(),
  'prompts:delete': z.object({ id: entityId }).strict(),
  'prompts:export': none,
  'prompts:import': z
    .object({
      format: z.literal('lokos-prompts-v1'),
      exportedAt: z.number(),
      prompts: z.array(promptInput).max(500)
    })
    .strict(),

  /* Memory */
  'memory:list': none,
  'memory:search': z
    .object({
      query: z.string().max(400),
      limit: z.number().int().min(1).max(100).optional()
    })
    .strict(),
  'memory:create': memoryInput,
  'memory:update': z.object({ id: uuid, input: memoryInput }).strict(),
  'memory:delete': z.object({ id: uuid }).strict(),
  'memory:clear': none,

  /* Folders & Conversations */
  'folders:list': none,
  'folders:create': z.object({ name: z.string().min(1).max(80) }).strict(),
  'folders:rename': z.object({ id: uuid, name: z.string().min(1).max(80) }).strict(),
  'folders:delete': z.object({ id: uuid }).strict(),

  'conversations:list': z
    .object({
      query: z.string().max(200).optional(),
      includeArchived: z.boolean().optional()
    })
    .strict(),
  'conversations:get': z.object({ id: uuid }).strict(),
  'conversations:create': z
    .object({
      title: z.string().max(200).optional(),
      folderId: uuid.nullable().optional(),
      configId: uuidOrAuto.nullable().optional(),
      modelId: modelId.nullable().optional(),
      systemPrompt: z.string().max(50_000).optional(),
      params: generationParams.optional(),
      workspaceFolders: z.array(z.string().min(1).max(1024)).max(20).optional()
    })
    .strict(),
  'conversations:update': z
    .object({
      id: uuid,
      patch: z
        .object({
          title: z.string().min(1).max(200).optional(),
          folderId: uuid.nullable().optional(),
          pinned: z.boolean().optional(),
          archived: z.boolean().optional(),
          configId: uuidOrAuto.nullable().optional(),
          modelId: modelId.nullable().optional(),
          systemPrompt: z.string().max(50_000).optional(),
          params: generationParams.optional(),
          workspaceFolders: z.array(z.string().min(1).max(1024)).max(20).optional()
        })
        .strict()
    })
    .strict(),
  'conversations:delete': z.object({ id: uuid }).strict(),
  'conversations:export': z.object({ id: uuid, format: z.enum(['markdown', 'json']) }).strict(),
  'conversations:compact': z
    .object({
      id: uuid,
      keepRecentMessages: z.number().int().min(0).max(40).optional()
    })
    .strict(),
  'conversations:clearCompaction': z.object({ id: uuid }).strict(),

  /* Multi-Model Streaming Chat */
  'chat:send': z
    .object({
      requestId,
      conversationId: uuid,
      configId: uuidOrAuto,
      modelId,
      content: z.string().max(200_000),
      attachments: z.array(attachmentInput).max(16),
      params: generationParams.optional(),
      forceWebSearch: z.boolean().optional()
    })
    .strict(),
  'chat:editAndSend': z
    .object({
      requestId,
      conversationId: uuid,
      messageId: uuid,
      configId: uuidOrAuto,
      modelId,
      content: z.string().max(200_000),
      attachments: z.array(attachmentInput).max(16),
      params: generationParams.optional()
    })
    .strict(),
  'chat:regenerate': z
    .object({
      requestId,
      conversationId: uuid,
      assistantMessageId: uuid,
      configId: uuidOrAuto,
      modelId,
      params: generationParams.optional()
    })
    .strict(),
  'chat:cancel': z.object({ requestId }).strict(),

  /* Phase 3: Intelligent AI Model Router */
  'router:rules:list': none,
  'router:rules:create': routingRuleInput,
  'router:rules:update': z.object({ id: uuid, input: routingRuleInput }).strict(),
  'router:rules:delete': z.object({ id: uuid }).strict(),
  'router:preview': z
    .object({
      prompt: z.string().max(200_000),
      attachments: z.array(attachmentInput).max(16).optional(),
      expectedOutputTokens: z.number().int().min(1).max(1_000_000).optional()
    })
    .strict(),

  /* Phase 3: Multi-Model Side-by-Side Comparison */
  'comparison:list': z.object({ limit: z.number().int().min(1).max(100).optional() }).strict(),
  'comparison:get': z.object({ id: uuid }).strict(),
  'comparison:delete': z.object({ id: uuid }).strict(),
  'comparison:run': z
    .object({
      runRequestId: requestId,
      prompt: z.string().max(200_000),
      systemPrompt: z.string().max(50_000).optional(),
      attachments: z.array(attachmentInput).max(16),
      targets: z
        .array(z.object({ configId: uuid, modelId }).strict())
        .min(2)
        .max(6),
      params: generationParams.optional()
    })
    .strict(),
  'comparison:cancelTarget': z.object({ targetRequestId: requestId }).strict(),
  'comparison:selectPreferred': z
    .object({ runId: uuid, resultId: uuid.nullable() })
    .strict(),
  'comparison:continueInChat': z
    .object({ runId: uuid, resultId: uuid })
    .strict(),

  /* GitHub Release & Git Workspace Updates (Unknownio/Lokos) */
  'updates:status': none,
  'updates:check': none,
  'updates:apply': none,
  'updates:cancel': none,
  'updates:relaunch': none,

  /* Phase 4: Agents, Workspace Folders, Voice, Screen Watch & Computer Control */
  'agents:tools': none,
  'agents:list': none,
  'agents:create': agentInput,
  'agents:update': z.object({ id: entityId, input: agentInput }).strict(),
  'agents:delete': z.object({ id: entityId }).strict(),
  'agents:pickFolder': none,
  'agents:snapshotFolder': z
    .object({ folderPath: z.string().min(1).max(1024).optional() })
    .strict(),
  'agents:runs:list': z.object({ agentId: entityId }).strict(),
  'agents:runs:get': z.object({ id: uuid }).strict(),
  'agents:runs:create': z
    .object({
      agentId: entityId,
      title: z.string().max(200).optional(),
      workspaceFolders: z.array(z.string().min(1).max(1024)).max(20).optional()
    })
    .strict(),
  'agents:runs:update': z
    .object({
      id: uuid,
      patch: z
        .object({
          title: z.string().min(1).max(200).optional(),
          workspaceFolders: z.array(z.string().min(1).max(1024)).max(20).optional(),
          screenWatchEnabled: z.boolean().optional(),
          screenSourceId: z.string().max(200).nullable().optional()
        })
        .strict()
    })
    .strict(),
  'agents:runs:delete': z.object({ id: uuid }).strict(),
  'agents:runs:compact': z
    .object({
      id: uuid,
      keepRecentTurns: z.number().int().min(0).max(40).optional()
    })
    .strict(),
  'agents:runs:clearCompaction': z.object({ id: uuid }).strict(),
  'agents:fileMap:get': z
    .object({
      agentId: entityId.optional(),
      scopeType: z.enum(['conversation', 'agent_run']).optional(),
      scopeId: uuid.optional()
    })
    .strict(),
  'agents:fileMap:build': z
    .object({
      requestId,
      agentId: entityId.optional(),
      scopeType: z.enum(['conversation', 'agent_run']).optional(),
      scopeId: uuid.optional(),
      force: z.boolean().optional()
    })
    .strict(),
  'agents:fileMap:clear': z
    .object({
      scopeType: z.enum(['conversation', 'agent_run']),
      scopeId: uuid,
      folderPath: z.string().min(1).max(1024).optional()
    })
    .strict(),
  'agents:execute': z
    .object({
      runRequestId: requestId,
      agentId: entityId,
      runId: uuid,
      prompt: z.string().min(1).max(200_000),
      includeScreenFrame: z.boolean().optional(),
      screenSourceId: z.string().max(200).nullable().optional(),
      overrideConfigId: uuid.nullable().optional(),
      overrideModelId: modelId.nullable().optional(),
      escalationContext: z.string().max(30_000).nullable().optional(),
      replaceFromTurnId: uuid.nullable().optional()
    })
    .strict(),
  'agents:cancel': z.object({ runRequestId: requestId }).strict(),
  'agents:resolveApproval': z
    .object({
      approvalId: requestId,
      decision: z.enum(['approve-once', 'approve-session', 'deny'])
    })
    .strict(),
  'screen:sources': none,
  'screen:capture': z
    .object({ sourceId: z.string().max(200).nullable().optional() })
    .strict(),
  'voice:transcribe': z
    .object({
      audioBase64: z.string().min(16).max(25 * 1024 * 1024),
      mimeType: z.string().min(3).max(80),
      configId: uuid.nullable().optional()
    })
    .strict(),
  'voice:voices': none,
  'voice:synthesize': z
    .object({
      text: z.string().min(1).max(5_000),
      voiceId: z.string().min(1).max(240).nullable().optional(),
      rate: z.number().min(0.5).max(2.0).optional()
    })
    .strict(),

  'activity:recent': z.object({ limit: z.number().int().min(1).max(200) }).strict(),
  'analytics:summary': z
    .object({ refreshBilling: z.boolean().optional() })
    .strict(),

  /* Documents Hub */
  'documents:list': none,
  'documents:get': z.object({ id: z.string().min(1).max(320) }).strict(),
  'documents:upload': z
    .object({
      name: z.string().min(1).max(260),
      mimeType: z.string().min(1).max(120),
      kind: z.enum(['text', 'image']),
      sizeBytes: z.number().int().min(0).max(10 * 1024 * 1024),
      data: z.string().max(15 * 1024 * 1024),
      notes: z.string().max(4_000).optional()
    })
    .strict(),
  'documents:saveContent': z
    .object({
      id: z.string().min(1).max(320),
      content: z.string().max(5 * 1024 * 1024),
      notes: z.string().max(4_000).optional()
    })
    .strict(),
  'documents:delete': z.object({ id: z.string().min(1).max(320) }).strict(),
  'documents:openOnComputer': z
    .object({
      id: z.string().min(1).max(320),
      revealInFolder: z.boolean().optional()
    })
    .strict(),

  /* Model Context Protocol (MCP) Client Servers */
  'mcp:list': none,
  'mcp:create': mcpServerInput,
  'mcp:update': z.object({ id: uuid, input: mcpServerInput }).strict(),
  'mcp:delete': z.object({ id: uuid }).strict(),
  'mcp:reconnect': z.object({ id: uuid }).strict(),
  'mcp:getJson': none,
  'mcp:saveJson': z.object({ json: z.string().min(2).max(512_000) }).strict()
}
