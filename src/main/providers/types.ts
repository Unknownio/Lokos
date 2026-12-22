import type {
  ChatMessage,
  GenerationParams,
  ModelInfo,
  OllamaPullProgress,
  ProviderKind,
  ProviderLocality,
  StreamEvent
} from '@shared/types'
import type { HttpClient } from '../net/http'
import { ProviderError } from './errors'

/** Configuration record as seen by adapters (includes the decrypted key, main process only). */
export interface ProviderRuntimeConfig {
  id: string
  kind: ProviderKind
  name: string
  baseUrl: string
  timeoutMs: number
  params: Record<string, unknown>
  locality: ProviderLocality
}

export interface ProviderContext {
  config: ProviderRuntimeConfig
  apiKey: string | null
  http: HttpClient
  signal?: AbortSignal
}

export interface ChatRequest {
  model: string
  messages: ChatMessage[]
  params: GenerationParams
}

export interface ConnectionProbe {
  message: string
  serverInfo: string | null
  modelCount: number | null
}

export interface ProviderFeatures {
  /** Can download models on the server (Ollama). */
  pullModels: boolean
  /** Model list endpoint exists. */
  listModels: boolean
}

/**
 * Standard interface every provider integration implements.
 * Adding a provider = implement this + register it in registry.ts + add a catalog entry.
 */
export interface ProviderAdapter {
  readonly kind: ProviderKind
  readonly features: ProviderFeatures
  testConnection(ctx: ProviderContext): Promise<ConnectionProbe>
  listModels(ctx: ProviderContext): Promise<ModelInfo[]>
  streamChat(ctx: ProviderContext, req: ChatRequest): AsyncGenerator<StreamEvent>
  pullModel?(ctx: ProviderContext, model: string, onProgress: (p: OllamaPullProgress) => void): Promise<void>
  /**
   * Unloads any other currently-loaded LLM/VLM models from VRAM and explicitly loads `targetModel`
   * before starting inference (used by Model Arena so 2–6 local models swap cleanly one-by-one).
   */
  prepareExclusiveModel?(
    ctx: ProviderContext,
    targetModel: string,
    onPhase?: (phase: 'unloading' | 'loading', detail: string) => void
  ): Promise<void>
}

export function requireKey(ctx: ProviderContext, label: string): string {
  if (!ctx.apiKey) {
    throw new ProviderError('config', `${label} requires an API key. Add one in the provider settings.`)
  }
  return ctx.apiKey
}

export function joinUrl(base: string, path: string): string {
  return base.replace(/\/+$/, '') + '/' + path.replace(/^\/+/, '')
}

export function baseModel(
  ctx: ProviderContext,
  modelId: string,
  partial: Partial<ModelInfo> = {}
): ModelInfo {
  return {
    configId: ctx.config.id,
    providerKind: ctx.config.kind,
    modelId,
    displayName: modelId,
    description: null,
    type: 'unknown',
    contextWindow: null,
    maxOutputTokens: null,
    capabilities: { streaming: null, tools: null, vision: null, embedding: null, reasoning: null },
    inputModalities: [],
    outputModalities: [],
    pricing: null,
    locality: ctx.config.locality,
    details: {},
    fetchedAt: Date.now(),
    ...partial
  }
}

export function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v)
  return null
}
