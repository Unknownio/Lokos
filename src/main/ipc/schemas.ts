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
    maxOutputTokens: z.number().int().min(1).max(1_000_000).optional()
  })
  .strict()

const capabilityFlag = z.boolean().nullable().optional()

const modelPreferencePatch = z
  .object({
    favorite: z.boolean().optional(),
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

const memoryInput = z
  .object({
    key: z.string().min(1).max(120),
    content: z.string().min(1).max(10_000),
    enabled: z.boolean()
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
      localOnlyMode: z.boolean().optional(),
      allowLanEndpoints: z.boolean().optional(),
      defaultConfigId: uuid.nullable().optional(),
      defaultModelId: z.string().max(300).nullable().optional(),
      globalSystemPrompt: z.string().max(50_000).optional(),
      globalSystemPromptEnabled: z.boolean().optional(),
      memoryEnabled: z.boolean().optional(),
      defaultTemperature: z.number().min(0).max(2).nullable().optional(),
      defaultTopP: z.number().min(0).max(1).nullable().optional(),
      defaultMaxOutputTokens: z.number().int().min(1).max(1_000_000).nullable().optional(),
      routerLocalityPreference: z
        .enum(['balanced', 'prefer-local', 'local-only', 'prefer-cloud'])
        .optional(),
      routerEnableFallback: z.boolean().optional(),
      routerMaxRetries: z.number().int().min(0).max(3).optional(),
      routerRetryDelayMs: z.number().int().min(100).max(10_000).optional(),
      routerMaxCostUsd: z.number().min(0).max(1000).nullable().optional(),
      routerMaxLatencyMs: z.number().int().min(500).max(3_600_000).nullable().optional(),
      checkUpdatesOnStartup: z.boolean().optional()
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
      params: generationParams.optional()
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
          params: generationParams.optional()
        })
        .strict()
    })
    .strict(),
  'conversations:delete': z.object({ id: uuid }).strict(),
  'conversations:export': z.object({ id: uuid, format: z.enum(['markdown', 'json']) }).strict(),

  /* Multi-Model Streaming Chat */
  'chat:send': z
    .object({
      requestId,
      conversationId: uuid,
      configId: uuidOrAuto,
      modelId,
      content: z.string().max(200_000),
      attachments: z.array(attachmentInput).max(16),
      params: generationParams.optional()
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

  /* GitHub Release Updates (Unknownio/Lokos) */
  'updates:status': none,
  'updates:check': none,

  'activity:recent': z.object({ limit: z.number().int().min(1).max(200) }).strict()
}
