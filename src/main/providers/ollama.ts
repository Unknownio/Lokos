import type { ChatMessage, ModelInfo, OllamaPullProgress, StreamEvent } from '@shared/types'
import { parseNdjson } from '../net/stream-parsers'
import { ProviderError } from './errors'
import {
  baseModel,
  joinUrl,
  num,
  type ChatRequest,
  type ConnectionProbe,
  type ProviderAdapter,
  type ProviderContext
} from './types'

interface OllamaTag {
  name: string
  model?: string
  size?: number
  digest?: string
  modified_at?: string
  details?: { family?: string; parameter_size?: string; quantization_level?: string; format?: string }
}

interface OllamaShow {
  capabilities?: string[]
  model_info?: Record<string, unknown>
  details?: { family?: string; parameter_size?: string; quantization_level?: string }
}

interface OllamaChatChunk {
  message?: {
    content?: string
    thinking?: string
    tool_calls?: {
      function?: {
        name?: string
        arguments?: Record<string, unknown> | string
      }
    }[]
  }
  done?: boolean
  done_reason?: string
  prompt_eval_count?: number
  eval_count?: number
  error?: string
}

function gb(bytes: number | undefined): string | null {
  return typeof bytes === 'number' ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : null
}

function toOllamaMessages(messages: ChatMessage[]) {
  return messages.map((m) => {
    const text = m.content.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('')
    const images = m.content.filter((p) => p.type === 'image').map((p) => (p as { dataBase64: string }).dataBase64)
    return images.length ? { role: m.role, content: text, images } : { role: m.role, content: text }
  })
}

/** Runs async tasks with bounded concurrency. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++
        out[idx] = await fn(items[idx]!)
      }
    })
  )
  return out
}

export class OllamaAdapter implements ProviderAdapter {
  readonly kind = 'ollama' as const
  readonly features = { pullModels: true, listModels: true }
  private readonly label = 'Ollama'

  private headers(ctx: ProviderContext): Record<string, string> {
    return ctx.apiKey ? { authorization: `Bearer ${ctx.apiKey}` } : {}
  }

  private req(ctx: ProviderContext, timeoutMs = ctx.config.timeoutMs) {
    return { timeoutMs, signal: ctx.signal, label: `${this.label} (${ctx.config.name})`, headers: this.headers(ctx) }
  }

  async testConnection(ctx: ProviderContext): Promise<ConnectionProbe> {
    const res = await ctx.http.request({ ...this.req(ctx, Math.min(ctx.config.timeoutMs, 15_000)), url: joinUrl(ctx.config.baseUrl, 'api/version') })
    const v = await res.json<{ version?: string }>()
    if (!v.version) throw new ProviderError('bad_response', 'The server answered but did not identify as Ollama (no version). Check the base URL.')
    const tags = await this.fetchTags(ctx)
    return {
      message: tags.length ? `Connected. ${tags.length} model(s) installed.` : 'Connected. No models installed yet — pull one below.',
      serverInfo: `Ollama ${v.version}`,
      modelCount: tags.length
    }
  }

  private async fetchTags(ctx: ProviderContext): Promise<OllamaTag[]> {
    const res = await ctx.http.request({ ...this.req(ctx), url: joinUrl(ctx.config.baseUrl, 'api/tags') })
    const body = await res.json<{ models?: OllamaTag[] }>()
    if (!Array.isArray(body.models)) throw new ProviderError('bad_response', 'Ollama /api/tags response had no "models" array.')
    return body.models
  }

  private async show(ctx: ProviderContext, model: string): Promise<OllamaShow | null> {
    try {
      const res = await ctx.http.request({ ...this.req(ctx), url: joinUrl(ctx.config.baseUrl, 'api/show'), body: { model } })
      return await res.json<OllamaShow>()
    } catch (e) {
      if (e instanceof ProviderError && (e.code === 'cancelled' || e.code === 'policy')) throw e
      return null // details are optional; the model is still listed
    }
  }

  async listModels(ctx: ProviderContext): Promise<ModelInfo[]> {
    const tags = await this.fetchTags(ctx)
    const shows = await mapLimit(tags, 4, (t) => this.show(ctx, t.name))
    return tags
      .map((t, i) => {
        const s = shows[i]
        const caps = s?.capabilities
        let ctxLen: number | null = null
        if (s?.model_info) {
          for (const [k, v] of Object.entries(s.model_info)) {
            if (k.endsWith('.context_length')) ctxLen = num(v)
          }
        }
        const isEmbed = caps ? caps.includes('embedding') && !caps.includes('completion') : null
        const vision = caps ? caps.includes('vision') : null
        return baseModel(ctx, t.name, {
          type: isEmbed === null ? 'unknown' : isEmbed ? 'embedding' : 'chat',
          contextWindow: ctxLen,
          capabilities: {
            streaming: isEmbed === null ? null : !isEmbed,
            tools: caps ? caps.includes('tools') : null,
            vision,
            embedding: caps ? caps.includes('embedding') : null,
            reasoning: caps ? caps.includes('thinking') : null
          },
          inputModalities: caps ? (vision ? ['text', 'image'] : ['text']) : [],
          outputModalities: caps ? (isEmbed ? ['embedding'] : ['text']) : [],
          details: {
            size: gb(t.size),
            family: t.details?.family ?? s?.details?.family ?? null,
            parameters: t.details?.parameter_size ?? null,
            quantization: t.details?.quantization_level ?? null,
            format: t.details?.format ?? null,
            modified: t.modified_at ? t.modified_at.slice(0, 10) : null,
            capabilitySource: caps ? 'provider' : 'not reported (older Ollama)'
          }
        })
      })
      .sort((a, b) => a.modelId.localeCompare(b.modelId))
  }

  async *streamChat(ctx: ProviderContext, req: ChatRequest): AsyncGenerator<StreamEvent> {
    const options: Record<string, unknown> = {}
    if (req.params.temperature !== undefined) options.temperature = req.params.temperature
    if (req.params.topP !== undefined) options.top_p = req.params.topP
    if (req.params.maxOutputTokens !== undefined) options.num_predict = req.params.maxOutputTokens
    const numCtx = num(ctx.config.params.numCtx)
    if (numCtx) options.num_ctx = numCtx
    const body: Record<string, unknown> = { model: req.model, messages: toOllamaMessages(req.messages), stream: true, options }
    if (req.params.suppressThinking === true) body.think = false
    const keepAlive = ctx.config.params.keepAlive
    if (typeof keepAlive === 'string' && keepAlive.trim()) body.keep_alive = keepAlive.trim()

    const res = await ctx.http.request({ ...this.req(ctx), url: joinUrl(ctx.config.baseUrl, 'api/chat'), body })
    let finish: string | null = null
    for await (const chunk of parseNdjson<OllamaChatChunk>(res.chunks())) {
      if (chunk.error) throw new ProviderError('server', `Ollama: ${chunk.error}`)
      if (chunk.message?.thinking) yield { type: 'thinking', text: chunk.message.thinking }
      if (chunk.message?.content) yield { type: 'delta', text: chunk.message.content }
      if (Array.isArray(chunk.message?.tool_calls) && chunk.message.tool_calls.length > 0) {
        for (const tc of chunk.message.tool_calls) {
          const fnName = tc.function?.name?.trim()
          if (!fnName) continue
          let fnArgs: unknown = tc.function?.arguments ?? {}
          if (typeof fnArgs === 'string') {
            try {
              fnArgs = JSON.parse(fnArgs)
            } catch {
              // leave string as-is for normalizer
            }
          }
          yield {
            type: 'delta',
            text: `\n<tool_call>${JSON.stringify({ name: fnName, arguments: fnArgs })}</tool_call>`
          }
        }
      }
      if (chunk.done) {
        finish = chunk.done_reason ?? 'stop'
        yield { type: 'usage', usage: { inputTokens: chunk.prompt_eval_count ?? null, outputTokens: chunk.eval_count ?? null } }
      }
    }
    yield { type: 'done', finishReason: finish }
  }

  async prepareExclusiveModel(
    ctx: ProviderContext,
    targetModel: string,
    onPhase?: (phase: 'unloading' | 'loading', detail: string) => void
  ): Promise<void> {
    let runningModels: { name?: string; model?: string }[] = []
    try {
      const psRes = await ctx.http.request({
        ...this.req(ctx, Math.min(ctx.config.timeoutMs, 15_000)),
        url: joinUrl(ctx.config.baseUrl, 'api/ps')
      })
      const body = await psRes.json<{ models?: { name?: string; model?: string }[] }>()
      if (Array.isArray(body?.models)) runningModels = body.models
    } catch (e) {
      if (e instanceof ProviderError && (e.code === 'cancelled' || e.code === 'policy')) throw e
      return
    }

    const targetNorm = targetModel.trim().toLowerCase()
    let targetLoaded = false
    const toUnload: string[] = []
    for (const m of runningModels) {
      const name = (m.model ?? m.name ?? '').trim()
      if (!name) continue
      if (name.toLowerCase() === targetNorm) {
        targetLoaded = true
      } else {
        toUnload.push(name)
      }
    }

    if (toUnload.length > 0) {
      onPhase?.('unloading', `Unloading ${toUnload.join(', ')} from memory…`)
      for (const modelName of toUnload) {
        if (ctx.signal?.aborted) throw new ProviderError('cancelled', 'Request cancelled.')
        try {
          const r = await ctx.http.request({
            ...this.req(ctx, Math.min(Math.max(ctx.config.timeoutMs, 30_000), 90_000)),
            url: joinUrl(ctx.config.baseUrl, 'api/generate'),
            body: { model: modelName, keep_alive: 0 }
          })
          await r.text()
        } catch (e) {
          if (e instanceof ProviderError && (e.code === 'cancelled' || e.code === 'policy')) throw e
        }
      }
      await new Promise((r) => setTimeout(r, 300))
    }

    if (!targetLoaded) {
      onPhase?.('loading', `Loading ${targetModel} into memory…`)
    }
  }

  async pullModel(ctx: ProviderContext, model: string, onProgress: (p: OllamaPullProgress) => void): Promise<void> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._\-/:]{0,199}$/.test(model)) {
      throw new ProviderError('bad_request', 'Invalid model name. Use names like "llama3.2" or "qwen2.5:7b".')
    }
    const res = await ctx.http.request({ ...this.req(ctx), url: joinUrl(ctx.config.baseUrl, 'api/pull'), body: { model, stream: true } })
    for await (const p of parseNdjson<{ status?: string; completed?: number; total?: number; error?: string }>(res.chunks())) {
      if (p.error) throw new ProviderError('server', `Ollama pull failed: ${p.error}`)
      onProgress({ status: p.status ?? '', completed: p.completed ?? null, total: p.total ?? null })
    }
  }
}
