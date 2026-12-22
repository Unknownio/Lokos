import type { ChatContentPart, ChatMessage, ModelInfo } from '@shared/types'
import { OpenAICompatibleAdapter, inferTypeFromId } from './openai-compatible'
import { ProviderError } from './errors'
import {
  baseModel,
  joinUrl,
  num,
  type ChatRequest,
  type ConnectionProbe,
  type ProviderContext
} from './types'

/* ------------------------------ OpenAI ------------------------------ */

export class OpenAIAdapter extends OpenAICompatibleAdapter {
  readonly kind = 'openai' as const
  readonly label = 'OpenAI'
  protected override keyRequired = true
  protected override maxTokensField = 'max_completion_tokens' as const

  protected override headers(ctx: ProviderContext): Record<string, string> {
    const h = super.headers(ctx)
    const org = ctx.config.params.organization
    const project = ctx.config.params.project
    if (typeof org === 'string' && org.trim()) h['openai-organization'] = org.trim()
    if (typeof project === 'string' && project.trim()) h['openai-project'] = project.trim()
    return h
  }

  protected override mapModel(ctx: ProviderContext, m: Record<string, unknown>): ModelInfo {
    const model = super.mapModel(ctx, m)
    const created = num(m.created)
    model.details.created = created ? new Date(created * 1000).toISOString().slice(0, 10) : null
    return model
  }
}

/* ---------------------------- OpenRouter ---------------------------- */

interface OpenRouterModel {
  id: string
  name?: string
  description?: string
  context_length?: number
  architecture?: { input_modalities?: string[]; output_modalities?: string[]; modality?: string }
  pricing?: { prompt?: string; completion?: string }
  top_provider?: { max_completion_tokens?: number | null; context_length?: number | null }
  supported_parameters?: string[]
}

const MODALITIES = new Set(['text', 'image', 'audio', 'video', 'file'])

function perMTok(v: unknown): number | null {
  const n = num(v)
  if (n === null || n < 0) return null // OpenRouter uses -1 for variable-priced routers
  return Math.round(n * 1_000_000 * 1e6) / 1e6
}

export class OpenRouterAdapter extends OpenAICompatibleAdapter {
  readonly kind = 'openrouter' as const
  readonly label = 'OpenRouter'
  protected override keyRequired = true

  protected override headers(ctx: ProviderContext): Record<string, string> {
    const h = super.headers(ctx)
    const title = ctx.config.params.appTitle
    h['x-title'] = typeof title === 'string' && title.trim() ? title.trim() : 'Lokos'
    return h
  }

  override async testConnection(ctx: ProviderContext): Promise<ConnectionProbe> {
    // /models is public on OpenRouter, so validate the key explicitly.
    const res = await ctx.http.request({
      ...this.req(ctx),
      url: joinUrl(ctx.config.baseUrl, 'key'),
      headers: this.headers(ctx)
    })
    const body = await res.json<{ data?: { label?: string; limit?: number | null; usage?: number; is_free_tier?: boolean } }>()
    const d = body.data
    if (!d) throw new ProviderError('bad_response', 'OpenRouter /key response had no data.')
    const models = await this.listModels(ctx)
    const usage = typeof d.usage === 'number' ? `usage $${d.usage.toFixed(4)}` : null
    const limit = typeof d.limit === 'number' ? `limit $${d.limit}` : 'no credit limit'
    return {
      message: `Key valid. ${models.length} model(s) available.`,
      serverInfo: [d.label ? `key “${d.label}”` : null, usage, limit, d.is_free_tier ? 'free tier' : null].filter(Boolean).join(' · '),
      modelCount: models.length
    }
  }

  protected override mapModel(ctx: ProviderContext, raw: Record<string, unknown>): ModelInfo {
    const m = raw as unknown as OpenRouterModel
    const inputs = (m.architecture?.input_modalities ?? []).filter((x) => MODALITIES.has(x)) as ModelInfo['inputModalities']
    const outputs = (m.architecture?.output_modalities ?? []).filter((x) => MODALITIES.has(x)) as ModelInfo['outputModalities']
    const params = m.supported_parameters
    const prompt = perMTok(m.pricing?.prompt)
    const completion = perMTok(m.pricing?.completion)
    const isFree =
      (prompt === 0 && completion === 0) || m.id.toLowerCase().endsWith(':free') || m.id.toLowerCase() === 'openrouter/free'
    return baseModel(ctx, m.id, {
      displayName: m.name ?? m.id,
      description: m.description ?? null,
      type: outputs.includes('image') && !outputs.includes('text') ? 'image' : 'chat',
      contextWindow: num(m.context_length) ?? num(m.top_provider?.context_length),
      maxOutputTokens: num(m.top_provider?.max_completion_tokens),
      capabilities: {
        streaming: true, // all OpenRouter chat models stream (documented API behaviour)
        tools: params ? params.includes('tools') : null,
        vision: inputs.length ? inputs.includes('image') : null,
        embedding: false,
        reasoning: params ? params.includes('reasoning') || params.includes('include_reasoning') : null
      },
      inputModalities: inputs,
      outputModalities: outputs,
      pricing: prompt !== null || completion !== null ? { inputPerMTok: prompt, outputPerMTok: completion, source: 'provider-api' } : null,
      details: { vendor: m.id.split('/')[0] ?? null, free: isFree }
    })
  }
}

/* ----------------------------- LM Studio ---------------------------- */

interface LmStudioModel {
  id: string
  type?: 'llm' | 'vlm' | 'embeddings' | string
  publisher?: string
  arch?: string
  compatibility_type?: string
  quantization?: string
  state?: 'loaded' | 'not-loaded' | string
  max_context_length?: number
  capabilities?: string[]
}

export class LMStudioAdapter extends OpenAICompatibleAdapter {
  readonly kind = 'lmstudio' as const
  readonly label = 'LM Studio'

  protected override buildChatBody(ctx: ProviderContext, req: ChatRequest): Record<string, unknown> {
    return super.buildChatBody(ctx, {
      ...req,
      messages: normalizeLMStudioMessages(req.messages)
    })
  }

  /** LM Studio's native REST API lives at <root>/api/v0 and <root>/api/v1, next to the OpenAI-compatible /v1. */
  private nativeRoot(baseUrl: string): string {
    return baseUrl.replace(/\/v1\/?$/, '')
  }

  /**
   * Explicitly unloads any other active LLM/VLM instances in LM Studio via `POST /api/v1/models/unload`
   * and loads `targetModel` via `POST /api/v1/models/load` so multi-model Arena runs never exhaust VRAM.
   */
  async prepareExclusiveModel(
    ctx: ProviderContext,
    targetModel: string,
    onPhase?: (phase: 'unloading' | 'loading', detail: string) => void
  ): Promise<void> {
    const root = this.nativeRoot(ctx.config.baseUrl)
    const headers = this.headers(ctx)

    interface LmStudioV1ModelEntry {
      type?: string
      key?: string
      selected_variant?: string
      loaded_instances?: { id?: string }[]
    }

    let v1Models: LmStudioV1ModelEntry[] | null = null
    try {
      const listRes = await ctx.http.request({
        ...this.req(ctx),
        timeoutMs: Math.min(ctx.config.timeoutMs, 15_000),
        url: joinUrl(root, 'api/v1/models'),
        headers
      })
      const body = await listRes.json<{ models?: LmStudioV1ModelEntry[] }>()
      if (Array.isArray(body?.models)) {
        v1Models = body.models
      }
    } catch (e) {
      // Older LM Studio versions (< 0.4) or minimal mock servers lack /api/v1/models — proceed normally.
      if (e instanceof ProviderError && (e.code === 'cancelled' || e.code === 'policy')) throw e
      return
    }

    if (!v1Models) return

    const targetNorm = targetModel.trim().toLowerCase()
    const instancesToUnload: string[] = []
    let targetAlreadyLoaded = false

    for (const m of v1Models) {
      if (m.type === 'embedding' || m.type === 'embeddings') continue
      const instances = Array.isArray(m.loaded_instances) ? m.loaded_instances : []
      if (instances.length === 0) continue

      const keyNorm = (m.key ?? '').trim().toLowerCase()
      const variantNorm = (m.selected_variant ?? '').trim().toLowerCase()
      for (const inst of instances) {
        const instId = (inst?.id ?? '').trim()
        if (!instId) continue
        const instNorm = instId.toLowerCase()
        const matchesTarget =
          keyNorm === targetNorm ||
          variantNorm === targetNorm ||
          instNorm === targetNorm ||
          instNorm.startsWith(`${targetNorm}:`)
        if (matchesTarget && !targetAlreadyLoaded) {
          targetAlreadyLoaded = true
        } else {
          instancesToUnload.push(instId)
        }
      }
    }

    if (instancesToUnload.length > 0) {
      onPhase?.(
        'unloading',
        `Unloading ${instancesToUnload.join(', ')} from memory…`
      )
      for (const instanceId of instancesToUnload) {
        if (ctx.signal?.aborted) throw new ProviderError('cancelled', 'Request cancelled.')
        try {
          const unloadRes = await ctx.http.request({
            ...this.req(ctx),
            timeoutMs: Math.min(Math.max(ctx.config.timeoutMs, 45_000), 120_000),
            url: joinUrl(root, 'api/v1/models/unload'),
            headers,
            body: { instance_id: instanceId }
          })
          await unloadRes.text()
        } catch (e) {
          if (e instanceof ProviderError && (e.code === 'cancelled' || e.code === 'policy')) {
            throw e
          }
          // Ignore if instance already unloaded concurrently
        }
      }
      // Give GPU driver (CUDA / Vulkan / Metal) a brief moment to release VRAM pages cleanly
      await new Promise((r) => setTimeout(r, 400))
    }

    if (!targetAlreadyLoaded) {
      if (ctx.signal?.aborted) throw new ProviderError('cancelled', 'Request cancelled.')
      onPhase?.('loading', `Loading ${targetModel} into memory…`)
      const loadRes = await ctx.http.request({
        ...this.req(ctx),
        timeoutMs: Math.max(ctx.config.timeoutMs, 300_000),
        url: joinUrl(root, 'api/v1/models/load'),
        headers,
        body: { model: targetModel }
      })
      await loadRes.text()
    }
  }

  override async listModels(ctx: ProviderContext): Promise<ModelInfo[]> {
    try {
      const res = await ctx.http.request({
        ...this.req(ctx),
        url: joinUrl(this.nativeRoot(ctx.config.baseUrl), 'api/v0/models'),
        headers: this.headers(ctx)
      })
      const body = await res.json<{ data?: LmStudioModel[] }>()
      if (Array.isArray(body.data)) {
        return body.data.map((m) => this.mapNative(ctx, m)).sort((a, b) => a.modelId.localeCompare(b.modelId))
      }
    } catch (e) {
      // Older LM Studio builds lack /api/v0 - fall back to the OpenAI-compatible list.
      if (e instanceof ProviderError && e.code !== 'not_found' && e.code !== 'bad_response') throw e
    }
    return super.listModels(ctx)
  }

  private mapNative(ctx: ProviderContext, m: LmStudioModel): ModelInfo {
    const type: ModelInfo['type'] = m.type === 'embeddings' ? 'embedding' : m.type === 'llm' || m.type === 'vlm' ? 'chat' : 'unknown'
    return baseModel(ctx, m.id, {
      type,
      contextWindow: num(m.max_context_length),
      capabilities: {
        streaming: type === 'chat' ? true : null,
        tools: Array.isArray(m.capabilities) ? m.capabilities.includes('tool_use') : null,
        vision: m.type === 'vlm' ? true : m.type === 'llm' ? false : null,
        embedding: type === 'embedding',
        reasoning: null
      },
      inputModalities: m.type === 'vlm' ? ['text', 'image'] : type === 'chat' ? ['text'] : [],
      outputModalities: type === 'chat' ? ['text'] : type === 'embedding' ? ['embedding'] : [],
      details: {
        state: m.state ?? null,
        publisher: m.publisher ?? null,
        arch: m.arch ?? null,
        format: m.compatibility_type ?? null,
        quantization: m.quantization ?? null
      }
    })
  }
}

export function normalizeLMStudioMessages(messages: ChatMessage[]): ChatMessage[] {
  const appendContent = (
    current: ChatContentPart[],
    next: ChatContentPart[]
  ): ChatContentPart[] => [
    ...current,
    ...(current.length > 0 && next.length > 0 ? [{ type: 'text' as const, text: '\n\n' }] : []),
    ...next
  ]
  const systemMessages = messages.filter((message) => message.role === 'system')
  const conversationMessages = messages.filter((message) => message.role !== 'system')
  const normalized: ChatMessage[] = []

  for (const message of conversationMessages) {
    const previous = normalized[normalized.length - 1]
    if (previous?.role === message.role) {
      previous.content = appendContent(previous.content, message.content)
    } else {
      normalized.push({ role: message.role, content: [...message.content] })
    }
  }

  if (systemMessages.length === 0) return normalized
  const systemContent = systemMessages.reduce<ChatContentPart[]>(
    (content, message) => appendContent(content, message.content),
    []
  )
  return [{ role: 'system', content: systemContent }, ...normalized]
}

/* ------------------------ Custom OpenAI-compatible ------------------------ */

const SPEACHES_DEFAULT_WHISPER_MODEL = 'Systran/faster-whisper-small'

const SPEACHES_CURATED_WHISPER_MODELS: { id: string; description: string }[] = [
  {
    id: 'Systran/faster-whisper-small',
    description: 'Recommended balanced local Whisper STT (~240 MB, fast CPU & high accuracy)'
  },
  {
    id: 'Systran/faster-whisper-base',
    description: 'Lightweight fast CPU Whisper STT (~145 MB)'
  },
  {
    id: 'Systran/faster-whisper-tiny',
    description: 'Ultra-fast minimal-RAM Whisper STT (~75 MB)'
  },
  {
    id: 'Systran/faster-whisper-medium',
    description: 'High-accuracy multilingual Whisper STT (~1.5 GB)'
  },
  {
    id: 'deepdml/faster-whisper-large-v3-turbo-ct2',
    description: 'Studio-grade Faster-Whisper Large v3 Turbo STT'
  }
]

export class CustomOpenAIAdapter extends OpenAICompatibleAdapter {
  readonly kind = 'openai-compatible' as const
  readonly label = 'Custom endpoint'
  // Not every compatible server accepts stream_options; omit it for maximum compatibility.
  protected override streamUsage = false

  private isSpeachesEndpoint(ctx: ProviderContext): boolean {
    return /speaches|faster-whisper|:8000\b/i.test(`${ctx.config.name} ${ctx.config.baseUrl}`)
  }

  override async listModels(ctx: ProviderContext): Promise<ModelInfo[]> {
    const installed = await super.listModels(ctx)
    if (!this.isSpeachesEndpoint(ctx)) {
      return installed
    }

    const installedIds = new Set(installed.map((m) => m.modelId))

    // Fresh Speaches Docker containers return {"data": []} from /v1/models until a Whisper model is pulled.
    // Kick off a non-blocking auto-download of faster-whisper-small and expose Speaches' Whisper registry models.
    if (installed.length === 0) {
      void ctx.http
        .request({
          url: joinUrl(
            ctx.config.baseUrl,
            `models/${encodeURIComponent(SPEACHES_DEFAULT_WHISPER_MODEL)}`
          ),
          method: 'POST',
          headers: this.headers(ctx),
          timeoutMs: 180_000,
          label: `${this.label} (${ctx.config.name}) Whisper auto-install`
        })
        .catch(() => undefined)
    }

    const registryDiscovered: { id: string; description: string | null }[] = []
    try {
      const regRes = await ctx.http.request({
        ...this.req(ctx),
        timeoutMs: Math.min(ctx.config.timeoutMs, 8_000),
        url: joinUrl(ctx.config.baseUrl, 'registry'),
        headers: this.headers(ctx)
      })
      const regBody = await regRes.json<{ data?: unknown } | unknown[]>()
      const rawItems = Array.isArray(regBody)
        ? regBody
        : Array.isArray((regBody as { data?: unknown })?.data)
          ? ((regBody as { data: unknown[] }).data ?? [])
          : []
      for (const item of rawItems) {
        if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
          const id = (item as { id: string }).id
          if (/whisper|parakeet|canary|asr|transcri/i.test(id)) {
            registryDiscovered.push({ id, description: 'Speaches downloadable Whisper STT model' })
          }
        }
      }
    } catch {
      // Older or custom Whisper builds without /v1/registry fall back to curated Faster-Whisper IDs
    }

    const merged = [...installed]
    const seen = new Set(installedIds)
    const catalog = [
      ...SPEACHES_CURATED_WHISPER_MODELS,
      ...registryDiscovered.slice(0, 25)
    ]

    for (const entry of catalog) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      merged.push(
        baseModel(ctx, entry.id, {
          displayName: entry.id,
          description: entry.description,
          type: 'audio',
          inputModalities: ['audio'],
          outputModalities: ['text'],
          capabilities: {
            streaming: false,
            tools: false,
            vision: false,
            embedding: false,
            reasoning: false
          },
          details: {
            typeSource: 'speaches whisper stt catalog',
            state: installedIds.has(entry.id) ? 'installed' : 'auto-downloads on use'
          }
        })
      )
    }

    return merged
  }

  protected override mapModel(ctx: ProviderContext, m: Record<string, unknown>): ModelInfo {
    const model = super.mapModel(ctx, m)
    model.type = inferTypeFromId(model.modelId)
    if (this.isSpeachesEndpoint(ctx) && model.type === 'chat') {
      model.type = 'audio'
    }
    return model
  }
}
