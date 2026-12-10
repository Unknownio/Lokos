import { randomUUID } from 'node:crypto'
import { PROVIDER_CATALOG } from '@shared/provider-catalog'
import type {
  ChatMessage,
  ChatTestResult,
  ConnectionTestResult,
  GenerationParams,
  ModelInfo,
  NetworkLocality,
  OllamaPullProgress,
  ProviderConfigDTO,
  ProviderConfigInput,
  ProviderKind,
  ProviderLocality,
  StreamEvent,
  TokenUsage
} from '@shared/types'
import { tx, type Db } from '../db/database'
import type { HttpClient } from '../net/http'
import { ProviderError, toProviderError } from '../providers/errors'
import { isUsableActiveGeminiModel } from '../providers/gemini-anthropic'
import { getAdapter } from '../providers/registry'
import type { ProviderContext, ProviderRuntimeConfig } from '../providers/types'
import type { CredentialStore } from '../security/credentials'
import { classifyHostLiteral, PolicyError, toNetworkLocality, validateBaseUrl } from '../security/network-policy'
import type { ActivityService } from './activity-service'
import type { Logger } from '../logger'

interface ConfigRow {
  id: string
  kind: ProviderKind
  name: string
  base_url: string
  enabled: number
  timeout_ms: number
  default_model: string | null
  params: string
  status: 'unknown' | 'ok' | 'error'
  status_message: string | null
  last_checked_at: number | null
  network_locality: NetworkLocality
  created_at: number
  updated_at: number
}

const CLOUD_KINDS: ReadonlySet<ProviderKind> = new Set(['openai', 'gemini', 'anthropic', 'openrouter'])

/**
 * Privacy classification. A provider is "local" only when its traffic stays on this
 * machine or LAN. Cloud vendors, user-flagged endpoints and anything resolving to a
 * public address are "cloud".
 */
export function computeLocality(kind: ProviderKind, params: Record<string, unknown>, net: NetworkLocality): ProviderLocality {
  if (CLOUD_KINDS.has(kind)) return 'cloud'
  if (params.treatAsCloud === true) return 'cloud'
  if (net === 'public') return 'cloud'
  return 'local'
}

function literalLocality(baseUrl: string): NetworkLocality {
  try {
    return toNetworkLocality(classifyHostLiteral(new URL(baseUrl).hostname))
  } catch {
    return 'unknown'
  }
}

export class ProviderService {
  private readonly active = new Map<string, AbortController>()

  constructor(
    private readonly db: Db,
    private readonly credentials: CredentialStore,
    private readonly http: HttpClient,
    private readonly activity: ActivityService,
    private readonly log: Logger
  ) {}

  /* ------------------------------ CRUD ------------------------------ */

  private row(id: string): ConfigRow {
    const r = this.db.prepare('SELECT * FROM provider_configs WHERE id = ?').get(id) as ConfigRow | undefined
    if (!r) throw new ProviderError('not_found', 'Provider configuration not found. It may have been deleted.')
    return r
  }

  private toDTO(r: ConfigRow): ProviderConfigDTO {
    const params = JSON.parse(r.params) as Record<string, unknown>
    return {
      id: r.id,
      kind: r.kind,
      name: r.name,
      baseUrl: r.base_url,
      enabled: r.enabled === 1,
      timeoutMs: r.timeout_ms,
      defaultModel: r.default_model,
      params,
      hasApiKey: this.credentials.has(r.id),
      locality: computeLocality(r.kind, params, r.network_locality),
      status: r.status,
      statusMessage: r.status_message,
      lastCheckedAt: r.last_checked_at,
      networkLocality: r.network_locality,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  list(): ProviderConfigDTO[] {
    const rows = this.db.prepare('SELECT * FROM provider_configs ORDER BY sort_order, created_at').all() as unknown as ConfigRow[]
    return rows.map((r) => this.toDTO(r))
  }

  get(id: string): ProviderConfigDTO {
    return this.toDTO(this.row(id))
  }

  private normalize(input: ProviderConfigInput) {
    const catalog = PROVIDER_CATALOG[input.kind]
    if (!catalog) throw new ProviderError('config', `Unknown provider type "${input.kind}".`)
    let baseUrl: string
    try {
      baseUrl = validateBaseUrl(input.baseUrl)
    } catch (e) {
      throw new ProviderError('config', (e as PolicyError).message)
    }
    const name = input.name.trim() || catalog.label
    // Only keep declared params, coerced to their declared types.
    const params: Record<string, unknown> = {}
    for (const spec of catalog.params) {
      const v = input.params[spec.key]
      if (v === undefined || v === null || v === '') continue
      if (spec.type === 'number') {
        const n = Number(v)
        if (!Number.isFinite(n) || n <= 0) throw new ProviderError('config', `${spec.label} must be a positive number.`)
        params[spec.key] = n
      } else if (spec.type === 'boolean') params[spec.key] = v === true
      else params[spec.key] = String(v).trim().slice(0, 500)
    }
    return { baseUrl, name, params, defaultModel: input.defaultModel?.trim() || null }
  }

  private applyKey(id: string, kind: ProviderKind, apiKey: string | null | undefined): void {
    if (apiKey === undefined) return
    if (apiKey === null || apiKey.trim() === '') {
      this.credentials.remove(id)
      return
    }
    if (PROVIDER_CATALOG[kind].apiKey === 'none') return
    this.credentials.set(id, apiKey)
  }

  async createAsync(input: ProviderConfigInput): Promise<ProviderConfigDTO> {
    const created = this.create({ ...input, apiKey: undefined })
    if (input.apiKey !== undefined) {
      if (input.apiKey === null || input.apiKey.trim() === '') {
        this.credentials.remove(created.id)
      } else if (PROVIDER_CATALOG[input.kind].apiKey !== 'none') {
        await this.credentials.setAsync(created.id, input.apiKey)
      }
    }
    return this.get(created.id)
  }

  async updateAsync(id: string, input: ProviderConfigInput): Promise<ProviderConfigDTO> {
    const keyChanged = input.apiKey !== undefined
    this.update(id, { ...input, apiKey: undefined })
    if (keyChanged) {
      if (input.apiKey === null || input.apiKey?.trim() === '') {
        this.credentials.remove(id)
      } else if (input.apiKey && PROVIDER_CATALOG[input.kind].apiKey !== 'none') {
        await this.credentials.setAsync(id, input.apiKey)
      }
      this.db
        .prepare(`UPDATE provider_configs SET status = 'unknown', status_message = NULL WHERE id = ?`)
        .run(id)
    }
    return this.get(id)
  }

  create(input: ProviderConfigInput): ProviderConfigDTO {
    const n = this.normalize(input)
    const id = randomUUID()
    const now = Date.now()
    tx(this.db, () => {
      const order = (this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS o FROM provider_configs').get() as { o: number }).o
      this.db
        .prepare(
          `INSERT INTO provider_configs (id, kind, name, base_url, enabled, timeout_ms, default_model, params, network_locality, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, input.kind, n.name, n.baseUrl, input.enabled ? 1 : 0, input.timeoutMs, n.defaultModel, JSON.stringify(n.params), literalLocality(n.baseUrl), order, now, now)
      this.applyKey(id, input.kind, input.apiKey)
    })
    this.activity.record('provider.created', id, true, `Added provider “${n.name}” (${PROVIDER_CATALOG[input.kind].label})`)
    this.log.info('provider created', { id, kind: input.kind })
    return this.get(id)
  }

  update(id: string, input: ProviderConfigInput): ProviderConfigDTO {
    const existing = this.row(id)
    if (existing.kind !== input.kind) throw new ProviderError('config', 'The provider type of an existing configuration cannot be changed.')
    const n = this.normalize(input)
    let nextDefaultModel = n.defaultModel
    if (existing.kind === 'openrouter' && n.params.freeModelsOnly === true) {
      const cached = this.cachedModels(id).filter(
        (m) =>
          m.type !== 'embedding' &&
          m.type !== 'image' &&
          (m.details.free === true ||
            (m.pricing !== null && m.pricing.inputPerMTok === 0 && m.pricing.outputPerMTok === 0) ||
            m.modelId.toLowerCase().endsWith(':free') ||
            m.modelId.toLowerCase() === 'openrouter/free')
      )
      const isCurrentFree =
        nextDefaultModel !== null &&
        (cached.some((m) => m.modelId === nextDefaultModel) ||
          nextDefaultModel.toLowerCase().endsWith(':free') ||
          nextDefaultModel.toLowerCase() === 'openrouter/free')
      if (!isCurrentFree && cached.length > 0 && (!nextDefaultModel || nextDefaultModel === existing.default_model)) {
        const pick = cached.find((m) => m.modelId.toLowerCase() === 'openrouter/free') ?? cached[0]!
        nextDefaultModel = pick.modelId
      }
    }
    const urlChanged = existing.base_url !== n.baseUrl
    tx(this.db, () => {
      this.db
        .prepare(
          `UPDATE provider_configs SET name = ?, base_url = ?, enabled = ?, timeout_ms = ?, default_model = ?, params = ?, updated_at = ?,
             network_locality = CASE WHEN ? THEN ? ELSE network_locality END,
             status = CASE WHEN ? THEN 'unknown' ELSE status END,
             status_message = CASE WHEN ? THEN NULL ELSE status_message END
           WHERE id = ?`
        )
        .run(n.name, n.baseUrl, input.enabled ? 1 : 0, input.timeoutMs, nextDefaultModel, JSON.stringify(n.params), Date.now(),
          urlChanged ? 1 : 0, literalLocality(n.baseUrl), urlChanged || input.apiKey !== undefined ? 1 : 0, urlChanged || input.apiKey !== undefined ? 1 : 0, id)
      if (urlChanged) this.db.prepare('DELETE FROM provider_models WHERE config_id = ?').run(id)
      this.applyKey(id, input.kind, input.apiKey)
    })
    return this.get(id)
  }

  delete(id: string): void {
    const r = this.row(id)
    this.cancelForConfig(id)
    tx(this.db, () => {
      this.credentials.remove(id)
      this.db.prepare('DELETE FROM provider_configs WHERE id = ?').run(id)
    })
    this.activity.record('provider.deleted', null, true, `Removed provider “${r.name}” and its stored credentials`)
  }

  /* ---------------------------- Runtime ---------------------------- */

  private context(id: string, signal?: AbortSignal): ProviderContext {
    const r = this.row(id)
    const params = JSON.parse(r.params) as Record<string, unknown>
    const config: ProviderRuntimeConfig = {
      id: r.id,
      kind: r.kind,
      name: r.name,
      baseUrl: r.base_url,
      timeoutMs: r.timeout_ms,
      params,
      locality: computeLocality(r.kind, params, r.network_locality)
    }
    let apiKey: string | null
    try {
      apiKey = this.credentials.get(id)
    } catch (e) {
      throw new ProviderError('config', (e as Error).message)
    }
    if (!apiKey && PROVIDER_CATALOG[r.kind].apiKey === 'required') {
      throw new ProviderError('config', `${PROVIDER_CATALOG[r.kind].label} requires an API key. Edit the provider to add one.`)
    }
    return { config, apiKey, http: this.http, signal }
  }

  private setStatus(id: string, ok: boolean, message: string, net?: NetworkLocality): void {
    this.db
      .prepare(
        `UPDATE provider_configs SET status = ?, status_message = ?, last_checked_at = ?, network_locality = COALESCE(?, network_locality) WHERE id = ?`
      )
      .run(ok ? 'ok' : 'error', message.slice(0, 500), Date.now(), net ?? null, id)
  }

  async test(id: string): Promise<ConnectionTestResult> {
    const r = this.row(id)
    const started = performance.now()
    let net: NetworkLocality = r.network_locality
    try {
      const ctx = this.context(id, AbortSignal.timeout(r.timeout_ms + 5_000))
      net = toNetworkLocality(await this.http.preflight(ctx.config.baseUrl).catch((e) => {
        throw e instanceof PolicyError ? new ProviderError('policy', e.message) : e
      }))
      const probe = await getAdapter(r.kind).testConnection(ctx)
      const latency = Math.round(performance.now() - started)
      this.setStatus(id, true, probe.message, net)
      this.activity.record('provider.test', id, true, `${r.name}: ${probe.message}`)
      return { ok: true, latencyMs: latency, message: probe.message, serverInfo: probe.serverInfo, modelCount: probe.modelCount, networkLocality: net }
    } catch (e) {
      const pe = toProviderError(e)
      this.setStatus(id, false, pe.message, net)
      this.activity.record('provider.test', id, false, `${r.name}: ${pe.message}`)
      this.log.warn('connection test failed', { id, kind: r.kind, code: pe.code, message: pe.message })
      return { ok: false, latencyMs: null, message: pe.message, serverInfo: null, modelCount: null, networkLocality: net }
    }
  }

  cachedModels(id: string): ModelInfo[] {
    const r = this.row(id)
    const rows = this.db.prepare('SELECT data FROM provider_models WHERE config_id = ? ORDER BY model_id').all(id) as { data: string }[]
    const parsed = rows.map((row) => JSON.parse(row.data) as ModelInfo)
    if (r.kind === 'gemini') {
      return parsed.filter((m) =>
        isUsableActiveGeminiModel(m.modelId, { description: m.description })
      )
    }
    return parsed
  }

  async refreshModels(id: string): Promise<ModelInfo[]> {
    const r = this.row(id)
    try {
      const ctx = this.context(id)
      const models = await getAdapter(r.kind).listModels(ctx)
      tx(this.db, () => {
        this.db.prepare('DELETE FROM provider_models WHERE config_id = ?').run(id)
        const ins = this.db.prepare('INSERT INTO provider_models (config_id, model_id, data, fetched_at) VALUES (?, ?, ?, ?)')
        for (const m of models) ins.run(id, m.modelId, JSON.stringify(m), m.fetchedAt)

        // When OpenRouter has freeModelsOnly enabled and no defaultModel (or a paid defaultModel), pick a free model by default
        if (r.kind === 'openrouter' && ctx.config.params.freeModelsOnly === true) {
          const freeChatModels = models.filter(
            (m) =>
              m.type !== 'embedding' &&
              m.type !== 'image' &&
              (m.details.free === true ||
                (m.pricing !== null && m.pricing.inputPerMTok === 0 && m.pricing.outputPerMTok === 0) ||
                m.modelId.toLowerCase().endsWith(':free'))
          )
          const currentIsFree =
            r.default_model !== null && freeChatModels.some((m) => m.modelId === r.default_model)
          if (!currentIsFree && freeChatModels.length > 0) {
            const preferredFree =
              freeChatModels.find((m) => m.modelId.toLowerCase() === 'openrouter/free') ??
              freeChatModels[0]!
            this.db
              .prepare('UPDATE provider_configs SET default_model = ?, updated_at = ? WHERE id = ?')
              .run(preferredFree.modelId, Date.now(), id)
          }
        }
      })
      this.activity.record('models.refresh', id, true, `${r.name}: ${models.length} model(s) discovered`)
      return models
    } catch (e) {
      const pe = toProviderError(e)
      this.activity.record('models.refresh', id, false, `${r.name}: ${pe.message}`)
      throw pe
    }
  }

  /** Streams a multi-turn ChatMessage[] conversation through any configured provider adapter. */
  async streamMessages(
    requestId: string,
    id: string,
    model: string,
    messages: ChatMessage[],
    params: GenerationParams,
    onEvent: (e: StreamEvent) => void,
    activityKind = 'chat.stream',
    timeoutOverrideMs?: number
  ): Promise<ChatTestResult> {
    const r = this.row(id)
    if (r.enabled !== 1) throw new ProviderError('config', `“${r.name}” is disabled. Enable it to send requests.`)
    if (this.active.has(requestId)) throw new ProviderError('bad_request', 'Duplicate request id.')
    const controller = new AbortController()
    this.active.set(requestId, controller)
    ;(controller as AbortController & { configId?: string }).configId = id

    let execTimer: NodeJS.Timeout | null = null
    let execTimedOut = false
    if (timeoutOverrideMs && timeoutOverrideMs > 0) {
      execTimer = setTimeout(() => {
        execTimedOut = true
        controller.abort()
      }, timeoutOverrideMs)
    }

    const started = performance.now()
    let firstToken: number | null = null
    let text = ''
    let usage: TokenUsage = { inputTokens: null, outputTokens: null }
    let finish: string | null = null
    try {
      const baseCtx = this.context(id, controller.signal)
      const ctx =
        timeoutOverrideMs && timeoutOverrideMs > 0
          ? {
              ...baseCtx,
              config: {
                ...baseCtx.config,
                timeoutMs: Math.min(baseCtx.config.timeoutMs, timeoutOverrideMs)
              }
            }
          : baseCtx
      for await (const ev of getAdapter(r.kind).streamChat(ctx, { model, messages, params })) {
        if (ev.type === 'delta') {
          if (firstToken === null) firstToken = Math.round(performance.now() - started)
          text += ev.text
        } else if (ev.type === 'usage') usage = ev.usage
        else if (ev.type === 'done') finish = ev.finishReason
        onEvent(ev)
      }
      const latency = Math.round(performance.now() - started)
      this.activity.record(activityKind, id, true, `${r.name} · ${model}: ${latency} ms, ${usage.outputTokens ?? '?'} output tokens`)
      return { text, usage, latencyMs: latency, firstTokenMs: firstToken, finishReason: finish }
    } catch (e) {
      const pe = execTimedOut
        ? new ProviderError(
            'timeout',
            `${r.name} (${model}) exceeded execution time limit of ${timeoutOverrideMs} ms.`
          )
        : toProviderError(e)
      if (pe.code !== 'cancelled') this.activity.record(activityKind, id, false, `${r.name} · ${model}: ${pe.message}`)
      onEvent({ type: 'error', message: pe.message })
      throw pe
    } finally {
      if (execTimer) clearTimeout(execTimer)
      this.active.delete(requestId)
    }
  }

  /** Streams a single-turn test generation. */
  async chatTest(
    requestId: string,
    id: string,
    model: string,
    prompt: string,
    systemPrompt: string | undefined,
    params: GenerationParams,
    onEvent: (e: StreamEvent) => void
  ): Promise<ChatTestResult> {
    const messages: ChatMessage[] = []
    if (systemPrompt?.trim()) messages.push({ role: 'system', content: [{ type: 'text', text: systemPrompt }] })
    messages.push({ role: 'user', content: [{ type: 'text', text: prompt }] })
    return this.streamMessages(requestId, id, model, messages, params, onEvent, 'chat.test')
  }

  async pull(requestId: string, id: string, model: string, onProgress: (p: OllamaPullProgress) => void): Promise<void> {
    const r = this.row(id)
    const adapter = getAdapter(r.kind)
    if (!adapter.pullModel) throw new ProviderError('unsupported', `${PROVIDER_CATALOG[r.kind].label} does not support pulling models.`)
    const controller = new AbortController()
    this.active.set(requestId, controller)
    try {
      const ctx = this.context(id, controller.signal)
      // Pulls can take a long time; the idle timeout still applies between progress messages.
      await adapter.pullModel({ ...ctx, config: { ...ctx.config, timeoutMs: Math.max(ctx.config.timeoutMs, 120_000) } }, model, onProgress)
      this.activity.record('ollama.pull', id, true, `${r.name}: pulled ${model}`)
    } catch (e) {
      const pe = toProviderError(e)
      this.activity.record('ollama.pull', id, false, `${r.name}: pull ${model} failed — ${pe.message}`)
      throw pe
    } finally {
      this.active.delete(requestId)
    }
  }

  cancel(requestId: string): void {
    this.active.get(requestId)?.abort()
  }

  private cancelForConfig(id: string): void {
    for (const c of this.active.values()) {
      if ((c as AbortController & { configId?: string }).configId === id) c.abort()
    }
  }

  cancelAll(): void {
    for (const c of this.active.values()) c.abort()
  }
}
