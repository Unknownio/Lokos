import type { ChatMessage, ModelInfo, StreamEvent } from '@shared/types'
import { parseSse } from '../net/stream-parsers'
import { ProviderError } from './errors'
import {
  baseModel,
  joinUrl,
  num,
  type ChatRequest,
  type ConnectionProbe,
  type ProviderAdapter,
  type ProviderContext,
  type ProviderFeatures
} from './types'

/**
 * Infers a model's type from its identifier for APIs whose /models endpoint
 * returns ids only. The result is labelled as inferred in `details.typeSource`
 * so the UI never presents it as provider-reported data.
 */
export function inferTypeFromId(id: string): ModelInfo['type'] {
  const s = id.toLowerCase()
  if (/embed/.test(s)) return 'embedding'
  if (/(^|\/)(dall-e|gpt-image|imagen|stable-diffusion|sdxl|flux)/.test(s)) return 'image'
  if (/(whisper|tts|transcribe|audio-preview|realtime|kokoro|piper|speaches|openedai-speech|parakeet|canary)/.test(s)) {
    return 'audio'
  }
  if (/(moderation|rerank)/.test(s)) return 'other'
  return 'chat'
}

export function toOpenAIMessages(messages: ChatMessage[]): unknown[] {
  return messages.map((m) => {
    const onlyText = m.content.every((p) => p.type === 'text')
    if (onlyText) return { role: m.role, content: m.content.map((p) => (p.type === 'text' ? p.text : '')).join('') }
    return {
      role: m.role,
      content: m.content.map((p) =>
        p.type === 'text'
          ? { type: 'text', text: p.text }
          : { type: 'image_url', image_url: { url: `data:${p.mimeType};base64,${p.dataBase64}` } }
      )
    }
  })
}

interface OpenAIToolCallChunk {
  index?: number
  id?: string
  type?: string
  function?: {
    name?: string
    arguments?: string | Record<string, unknown>
  }
}

interface OpenAIStreamChunk {
  choices?: {
    delta?: {
      content?: string | null
      reasoning_content?: string | null
      reasoning?: string | null
      tool_calls?: OpenAIToolCallChunk[] | null
      function_call?: { name?: string; arguments?: string | Record<string, unknown> } | null
    }
    message?: {
      tool_calls?: OpenAIToolCallChunk[] | null
    }
    finish_reason?: string | null
  }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null
  error?: { message?: string } | string
}

/**
 * Shared implementation for every provider that speaks the OpenAI REST dialect
 * (OpenAI, OpenRouter, LM Studio, vLLM, llama.cpp server, LocalAI, ...).
 * Subclasses override the hooks that differ.
 */
export abstract class OpenAICompatibleAdapter implements ProviderAdapter {
  abstract readonly kind: ProviderAdapter['kind']
  abstract readonly label: string
  readonly features: ProviderFeatures = { pullModels: false, listModels: true }
  /** Whether a missing key is an error before any request is made. */
  protected keyRequired = false
  /** Send stream_options.include_usage (not every compatible server accepts it). */
  protected streamUsage = true
  /** OpenAI's newer models require max_completion_tokens instead of max_tokens. */
  protected maxTokensField: 'max_tokens' | 'max_completion_tokens' = 'max_tokens'

  protected headers(ctx: ProviderContext): Record<string, string> {
    if (this.keyRequired && !ctx.apiKey) {
      throw new ProviderError('config', `${this.label} requires an API key. Add one in the provider settings.`)
    }
    return ctx.apiKey ? { authorization: `Bearer ${ctx.apiKey}` } : {}
  }

  protected req(ctx: ProviderContext) {
    return { timeoutMs: ctx.config.timeoutMs, signal: ctx.signal, label: `${this.label} (${ctx.config.name})` }
  }

  async testConnection(ctx: ProviderContext): Promise<ConnectionProbe> {
    const models = await this.listModels(ctx)
    return {
      message: models.length > 0 ? `Connected. ${models.length} model(s) available.` : 'Connected, but the server reports no models.',
      serverInfo: null,
      modelCount: models.length
    }
  }

  protected async fetchModelList(ctx: ProviderContext): Promise<Record<string, unknown>[]> {
    const res = await ctx.http.request({
      ...this.req(ctx),
      url: joinUrl(ctx.config.baseUrl, 'models'),
      headers: this.headers(ctx)
    })
    const body = await res.json<{ data?: unknown }>()
    if (!body || !Array.isArray(body.data)) {
      throw new ProviderError('bad_response', `${this.label} /models response did not contain a "data" array. Is the base URL correct?`)
    }
    return body.data as Record<string, unknown>[]
  }

  async listModels(ctx: ProviderContext): Promise<ModelInfo[]> {
    const list = await this.fetchModelList(ctx)
    return list
      .filter((m) => typeof m.id === 'string')
      .map((m) => this.mapModel(ctx, m))
      .sort((a, b) => a.modelId.localeCompare(b.modelId))
  }

  protected mapModel(ctx: ProviderContext, m: Record<string, unknown>): ModelInfo {
    const id = m.id as string
    const type = inferTypeFromId(id)
    const ctxWindow = num(m.context_length) ?? num(m.max_model_len) ?? num(m.context_window)
    return baseModel(ctx, id, {
      type,
      contextWindow: ctxWindow,
      capabilities: { streaming: null, tools: null, vision: null, embedding: type === 'embedding' ? true : null, reasoning: null },
      details: {
        typeSource: 'inferred from model id',
        ownedBy: typeof m.owned_by === 'string' ? m.owned_by : null
      }
    })
  }

  protected buildChatBody(ctx: ProviderContext, req: ChatRequest): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: req.model,
      messages: toOpenAIMessages(req.messages),
      stream: true
    }
    if (this.streamUsage) body.stream_options = { include_usage: true }
    if (req.params.temperature !== undefined) body.temperature = req.params.temperature
    if (req.params.topP !== undefined) body.top_p = req.params.topP
    if (req.params.maxOutputTokens !== undefined) body[this.maxTokensField] = req.params.maxOutputTokens
    return body
  }

  async *streamChat(ctx: ProviderContext, req: ChatRequest): AsyncGenerator<StreamEvent> {
    const res = await ctx.http.request({
      ...this.req(ctx),
      url: joinUrl(ctx.config.baseUrl, 'chat/completions'),
      headers: { ...this.headers(ctx), accept: 'text/event-stream' },
      body: this.buildChatBody(ctx, req)
    })
    let finish: string | null = null
    const streamedToolCalls = new Map<number, { id: string | null; name: string; arguments: string }>()
    let fallbackToolIdx = 0

    const recordToolCallChunks = (items: OpenAIToolCallChunk[]) => {
      for (const tc of items) {
        if (!tc) continue
        let idx: number
        if (typeof tc.index === 'number') {
          idx = tc.index
        } else if (tc.id) {
          const existingAtFallback = streamedToolCalls.get(fallbackToolIdx)
          if (existingAtFallback && existingAtFallback.id && existingAtFallback.id !== tc.id) {
            fallbackToolIdx++
          }
          idx = fallbackToolIdx
        } else {
          idx = fallbackToolIdx
        }
        const entry = streamedToolCalls.get(idx) ?? { id: tc.id ?? null, name: '', arguments: '' }
        if (tc.id && !entry.id) entry.id = tc.id
        if (tc.function?.name) entry.name += tc.function.name
        if (typeof tc.function?.arguments === 'string') {
          entry.arguments += tc.function.arguments
        } else if (tc.function?.arguments && typeof tc.function.arguments === 'object') {
          entry.arguments += JSON.stringify(tc.function.arguments)
        }
        streamedToolCalls.set(idx, entry)
      }
    }

    for await (const msg of parseSse(res.chunks())) {
      if (msg.data === '[DONE]') break
      let chunk: OpenAIStreamChunk
      try {
        chunk = JSON.parse(msg.data) as OpenAIStreamChunk
      } catch {
        continue // ignore non-JSON keep-alive payloads
      }
      if (chunk.error) {
        const m = typeof chunk.error === 'string' ? chunk.error : chunk.error.message ?? 'Unknown streaming error'
        throw new ProviderError('server', `${this.label}: ${m}`)
      }
      const choice = chunk.choices?.[0]
      const reasoning = choice?.delta?.reasoning_content ?? choice?.delta?.reasoning
      if (reasoning) yield { type: 'thinking', text: reasoning }
      const text = choice?.delta?.content
      if (text) yield { type: 'delta', text }
      if (Array.isArray(choice?.delta?.tool_calls) && choice.delta.tool_calls.length > 0) {
        recordToolCallChunks(choice.delta.tool_calls)
      } else if (choice?.delta?.function_call) {
        recordToolCallChunks([{ index: 0, function: choice.delta.function_call }])
      } else if (
        streamedToolCalls.size === 0 &&
        Array.isArray(choice?.message?.tool_calls) &&
        choice.message.tool_calls.length > 0
      ) {
        recordToolCallChunks(choice.message.tool_calls)
      }
      if (choice?.finish_reason) finish = choice.finish_reason
      if (chunk.usage) {
        yield {
          type: 'usage',
          usage: { inputTokens: chunk.usage.prompt_tokens ?? null, outputTokens: chunk.usage.completion_tokens ?? null }
        }
      }
    }

    if (streamedToolCalls.size > 0) {
      const ordered = [...streamedToolCalls.entries()].sort((a, b) => a[0] - b[0])
      for (const [, entry] of ordered) {
        const cleanName = entry.name.trim()
        if (!cleanName) continue
        let parsedArgs: unknown = {}
        const rawArgs = entry.arguments.trim()
        if (rawArgs) {
          try {
            parsedArgs = JSON.parse(rawArgs)
          } catch {
            parsedArgs = rawArgs
          }
        }
        yield {
          type: 'delta',
          text: `\n<tool_call>${JSON.stringify({ name: cleanName, arguments: parsedArgs })}</tool_call>`
        }
      }
    }

    yield { type: 'done', finishReason: finish }
  }
}
