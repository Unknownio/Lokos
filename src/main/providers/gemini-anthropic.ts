import type { ChatMessage, ModelInfo, StreamEvent } from '@shared/types'
import { parseSse } from '../net/stream-parsers'
import { ProviderError } from './errors'
import {
  baseModel,
  joinUrl,
  num,
  requireKey,
  type ChatRequest,
  type ConnectionProbe,
  type ProviderAdapter,
  type ProviderContext
} from './types'

/* ============================== Google Gemini ============================== */

interface GeminiModel {
  name: string
  displayName?: string
  description?: string
  inputTokenLimit?: number
  outputTokenLimit?: number
  supportedGenerationMethods?: string[]
  thinking?: boolean
  version?: string
}

/**
 * Filters out retired, deprecated, shut-down, or incompatible Gemini API endpoints
 * (e.g. PaLM/Bison/Gecko/AQA, Gemini 1.0/1.5/2.0/2.5, retired 3.0/3.6/3.7, gemini-4-argon,
 * LearnLM 1.5/2.0, WebSocket-only -live models, and audio-only -tts/-transcribe endpoints).
 */
export function isUsableActiveGeminiModel(
  rawId: string,
  opts?: { description?: string | null; methods?: string[] }
): boolean {
  const id = rawId.replace(/^models\//, '').trim().toLowerCase()
  if (!id) return false

  // 1. If Google's API description explicitly flags the model as deprecated / discontinued / shut down
  if (
    opts?.description &&
    /\b(deprecated|discontinued|shut\s*down|retired|no longer available|will be removed)\b/i.test(
      opts.description
    )
  ) {
    return false
  }

  // 2. Legacy PaLM 2, Bison, Gecko, AQA, and retired text-embedding-004
  if (
    /^(chat-bison|text-bison|codechat-bison|code-bison|code-gecko|embedding-gecko|embedding-001|text-embedding-004|aqa)($|-)/i.test(
      id
    )
  ) {
    return false
  }

  // 3. Retired & deprecated Gemini generations (1.0, 1.5, 2.0, 2.5, 3.0, 3.6, 3.7, 4-argon, LearnLM 1.5/2.0)
  if (/^gemini-(pro|pro-vision|ultra)($|-)/i.test(id)) return false
  if (/^gemini-(1\.0|1\.5|2\.0|2\.5)($|-)/i.test(id)) return false
  if (/^gemini-(3\.0|3\.6|3\.7)($|-)/i.test(id)) return false
  if (/^gemini-4-argon($|-)/i.test(id)) return false
  if (/^learnlm-(1\.5|2\.0)($|-)/i.test(id)) return false

  // 4. Non-REST-chat specialized endpoints (WebSocket-only Live API, TTS-only, Transcribe-only, Veo video, Lyria audio, Imagen)
  if (/(-live($|-)|-native-audio|-tts($|-)|-transcribe($|-)|-image-generation)/i.test(id)) {
    return false
  }
  if (/^(veo-|lyria-|imagen-)/i.test(id)) return false

  // 5. When supportedGenerationMethods are provided, require standard REST generateContent or embedContent
  if (opts?.methods && opts.methods.length > 0) {
    const canChat = opts.methods.includes('generateContent')
    const canEmbed =
      opts.methods.includes('embedContent') || opts.methods.includes('batchEmbedContents')
    if (!canChat && !canEmbed) return false
  }

  return true
}

interface GeminiChunk {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[]
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number }
  promptFeedback?: { blockReason?: string }
  error?: { message?: string }
}

export function toGeminiRequest(messages: ChatMessage[]) {
  const system = messages.filter((m) => m.role === 'system')
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: m.content.map((p) =>
        p.type === 'text' ? { text: p.text } : { inline_data: { mime_type: p.mimeType, data: p.dataBase64 } }
      )
    }))
  const systemText = system.flatMap((m) => m.content).filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('\n\n')
  return { contents, systemInstruction: systemText ? { parts: [{ text: systemText }] } : undefined }
}

export class GeminiAdapter implements ProviderAdapter {
  readonly kind = 'gemini' as const
  readonly features = { pullModels: false, listModels: true }
  private readonly label = 'Gemini'

  private req(ctx: ProviderContext) {
    return {
      timeoutMs: ctx.config.timeoutMs,
      signal: ctx.signal,
      label: `${this.label} (${ctx.config.name})`,
      // Key goes in a header, never in the URL, so it cannot leak through URL logging.
      headers: { 'x-goog-api-key': requireKey(ctx, 'Google Gemini') }
    }
  }

  async testConnection(ctx: ProviderContext): Promise<ConnectionProbe> {
    const models = await this.listModels(ctx)
    const chat = models.filter((m) => m.type === 'chat').length
    return { message: `Key valid. ${models.length} model(s) available (${chat} for chat).`, serverInfo: null, modelCount: models.length }
  }

  async listModels(ctx: ProviderContext): Promise<ModelInfo[]> {
    const all: GeminiModel[] = []
    let pageToken: string | undefined
    for (let page = 0; page < 20; page++) {
      const qs = new URLSearchParams({ pageSize: '1000' })
      if (pageToken) qs.set('pageToken', pageToken)
      const res = await ctx.http.request({ ...this.req(ctx), url: joinUrl(ctx.config.baseUrl, `models?${qs}`) })
      const body = await res.json<{ models?: GeminiModel[]; nextPageToken?: string }>()
      if (!Array.isArray(body.models)) throw new ProviderError('bad_response', 'Gemini models response had no "models" array.')
      all.push(...body.models)
      pageToken = body.nextPageToken
      if (!pageToken) break
    }
    return all
      .filter((m) =>
        isUsableActiveGeminiModel(m.name, {
          description: m.description,
          methods: m.supportedGenerationMethods
        })
      )
      .map((m) => this.map(ctx, m))
      .sort((a, b) => a.modelId.localeCompare(b.modelId))
  }

  private map(ctx: ProviderContext, m: GeminiModel): ModelInfo {
    const id = m.name.replace(/^models\//, '')
    const methods = m.supportedGenerationMethods ?? []
    const chat = methods.includes('generateContent')
    const embed = methods.includes('embedContent') || methods.includes('batchEmbedContents')
    const isMultimodalGemini = chat && /^gemini-/i.test(id)
    const isFreeTier = ctx.config.params.freeTier === true
    return baseModel(ctx, id, {
      displayName: m.displayName ?? id,
      description: m.description ?? null,
      type: chat ? 'chat' : embed ? 'embedding' : 'other',
      contextWindow: num(m.inputTokenLimit),
      maxOutputTokens: num(m.outputTokenLimit),
      capabilities: {
        // streamGenerateContent is available for every active model supporting generateContent.
        streaming: chat ? true : null,
        tools: isMultimodalGemini ? true : null,
        vision: isMultimodalGemini ? true : null,
        embedding: embed,
        reasoning: typeof m.thinking === 'boolean' ? m.thinking : null
      },
      inputModalities: isMultimodalGemini ? ['text', 'image', 'audio'] : chat ? ['text'] : [],
      outputModalities: chat ? ['text'] : embed ? ['embedding'] : [],
      details: {
        methods: methods.join(', ') || null,
        version: m.version ?? null,
        free: isFreeTier ? true : null
      }
    })
  }

  async *streamChat(ctx: ProviderContext, req: ChatRequest): AsyncGenerator<StreamEvent> {
    const { contents, systemInstruction } = toGeminiRequest(req.messages)
    const generationConfig: Record<string, unknown> = {}
    if (req.params.temperature !== undefined) generationConfig.temperature = req.params.temperature
    if (req.params.topP !== undefined) generationConfig.topP = req.params.topP
    if (req.params.maxOutputTokens !== undefined) generationConfig.maxOutputTokens = req.params.maxOutputTokens
    const model = encodeURIComponent(req.model.replace(/^models\//, ''))
    const res = await ctx.http.request({
      ...this.req(ctx),
      url: joinUrl(ctx.config.baseUrl, `models/${model}:streamGenerateContent?alt=sse`),
      body: { contents, ...(systemInstruction ? { systemInstruction } : {}), generationConfig }
    })
    let finish: string | null = null
    let usage: GeminiChunk['usageMetadata'] | undefined
    for await (const msg of parseSse(res.chunks())) {
      let chunk: GeminiChunk
      try {
        chunk = JSON.parse(msg.data) as GeminiChunk
      } catch {
        continue
      }
      if (chunk.error) throw new ProviderError('server', `Gemini: ${chunk.error.message ?? 'unknown error'}`)
      if (chunk.promptFeedback?.blockReason) {
        throw new ProviderError('bad_request', `Gemini blocked the prompt (${chunk.promptFeedback.blockReason}).`)
      }
      const cand = chunk.candidates?.[0]
      for (const part of cand?.content?.parts ?? []) {
        if (part.text && part.thought) yield { type: 'thinking', text: part.text }
        else if (part.text) yield { type: 'delta', text: part.text }
      }
      if (cand?.finishReason) finish = cand.finishReason
      if (chunk.usageMetadata) usage = chunk.usageMetadata
    }
    if (usage) {
      const out = (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0)
      yield {
        type: 'usage',
        usage: { inputTokens: usage.promptTokenCount ?? null, outputTokens: usage.candidatesTokenCount !== undefined ? out : null }
      }
    }
    yield { type: 'done', finishReason: finish }
  }
}

/* ============================ Anthropic Claude ============================ */

interface AnthropicModel {
  id: string
  display_name?: string
  created_at?: string
  max_input_tokens?: number
  max_tokens?: number
}

export function toAnthropicRequest(messages: ChatMessage[]) {
  const system = messages
    .filter((m) => m.role === 'system')
    .flatMap((m) => m.content)
    .filter((p) => p.type === 'text')
    .map((p) => (p as { text: string }).text)
    .join('\n\n')
  const msgs = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role,
      content: m.content.map((p) =>
        p.type === 'text'
          ? { type: 'text', text: p.text }
          : { type: 'image', source: { type: 'base64', media_type: p.mimeType, data: p.dataBase64 } }
      )
    }))
  return { system: system || undefined, messages: msgs }
}

/** Anthropic requires max_tokens on every request. Used only when the caller sets nothing. */
const ANTHROPIC_DEFAULT_MAX_TOKENS = 4096

export class AnthropicAdapter implements ProviderAdapter {
  readonly kind = 'anthropic' as const
  readonly features = { pullModels: false, listModels: true }
  private readonly label = 'Anthropic'

  private req(ctx: ProviderContext) {
    const version = typeof ctx.config.params.anthropicVersion === 'string' && ctx.config.params.anthropicVersion.trim()
      ? ctx.config.params.anthropicVersion.trim()
      : '2023-06-01'
    return {
      timeoutMs: ctx.config.timeoutMs,
      signal: ctx.signal,
      label: `${this.label} (${ctx.config.name})`,
      headers: { 'x-api-key': requireKey(ctx, 'Anthropic'), 'anthropic-version': version }
    }
  }

  async testConnection(ctx: ProviderContext): Promise<ConnectionProbe> {
    const models = await this.listModels(ctx)
    return { message: `Key valid. ${models.length} model(s) available.`, serverInfo: null, modelCount: models.length }
  }

  async listModels(ctx: ProviderContext): Promise<ModelInfo[]> {
    const all: AnthropicModel[] = []
    let after: string | undefined
    for (let page = 0; page < 20; page++) {
      const qs = new URLSearchParams({ limit: '1000' })
      if (after) qs.set('after_id', after)
      const res = await ctx.http.request({ ...this.req(ctx), url: joinUrl(ctx.config.baseUrl, `models?${qs}`) })
      const body = await res.json<{ data?: AnthropicModel[]; has_more?: boolean; last_id?: string }>()
      if (!Array.isArray(body.data)) throw new ProviderError('bad_response', 'Anthropic models response had no "data" array.')
      all.push(...body.data)
      if (!body.has_more || !body.last_id) break
      after = body.last_id
    }
    return all.map((m) =>
      baseModel(ctx, m.id, {
        displayName: m.display_name ?? m.id,
        type: 'chat',
        contextWindow: num(m.max_input_tokens),
        maxOutputTokens: num(m.max_tokens),
        // The Messages API streams for every model; other capabilities are not reported by /models.
        capabilities: { streaming: true, tools: null, vision: null, embedding: false, reasoning: null },
        inputModalities: [],
        outputModalities: ['text'],
        details: { created: m.created_at ? m.created_at.slice(0, 10) : null }
      })
    )
  }

  async *streamChat(ctx: ProviderContext, req: ChatRequest): AsyncGenerator<StreamEvent> {
    const { system, messages } = toAnthropicRequest(req.messages)
    const body: Record<string, unknown> = {
      model: req.model,
      max_tokens: req.params.maxOutputTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS,
      messages,
      stream: true
    }
    if (system) body.system = system
    if (req.params.temperature !== undefined) body.temperature = req.params.temperature
    if (req.params.topP !== undefined) body.top_p = req.params.topP

    const res = await ctx.http.request({
      ...this.req(ctx),
      url: joinUrl(ctx.config.baseUrl, 'messages'),
      headers: { ...this.req(ctx).headers, accept: 'text/event-stream' },
      body
    })
    let inputTokens: number | null = null
    let outputTokens: number | null = null
    let finish: string | null = null
    for await (const msg of parseSse(res.chunks())) {
      let ev: Record<string, any>
      try {
        ev = JSON.parse(msg.data)
      } catch {
        continue
      }
      switch (ev.type) {
        case 'message_start':
          inputTokens = num(ev.message?.usage?.input_tokens)
          outputTokens = num(ev.message?.usage?.output_tokens)
          break
        case 'content_block_delta':
          if (ev.delta?.type === 'thinking_delta' && ev.delta.thinking) {
            yield { type: 'thinking', text: ev.delta.thinking }
          } else if (ev.delta?.type === 'text_delta' && ev.delta.text) {
            yield { type: 'delta', text: ev.delta.text }
          }
          break
        case 'message_delta':
          if (ev.delta?.stop_reason) finish = ev.delta.stop_reason
          if (ev.usage?.output_tokens !== undefined) outputTokens = num(ev.usage.output_tokens)
          if (ev.usage?.input_tokens !== undefined && ev.usage.input_tokens !== null) inputTokens = num(ev.usage.input_tokens)
          break
        case 'error':
          throw new ProviderError(ev.error?.type === 'overloaded_error' ? 'rate_limit' : 'server', `Anthropic: ${ev.error?.message ?? 'stream error'}`)
      }
    }
    yield { type: 'usage', usage: { inputTokens, outputTokens } }
    yield { type: 'done', finishReason: finish }
  }
}
