import { randomUUID } from 'node:crypto'
import {
  computeUsdCost,
  estimateTokensFromMessages,
  estimateTokensFromText,
  resolveCatalogPricing
} from '@shared/model-pricing'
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
import type { SettingsService } from './settings-service'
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
const SELF_HOSTED_LOCAL_KINDS: ReadonlySet<ProviderKind> = new Set(['ollama', 'lmstudio'])

/**
 * Model & privacy locality classification.
 * - Cloud vendor APIs and user-flagged `treatAsCloud` endpoints are always `'cloud'`.
 * - Dedicated self-hosted local runtimes (`ollama`, `lmstudio`) and `treatAsLocal` endpoints
 *   classify as `'local'` even when reached over a personal tunnel (ngrok / Cloudflare / VPN);
 *   strict network air-gapping (`settings.localOnlyMode`) is still enforced independently at the
 *   socket/DNS layer via `networkLocality` and `network-policy.ts`.
 * - Generic custom OpenAI-compatible endpoints default to `'cloud'` on public IPs and `'local'` on loopback/LAN.
 */
export function computeLocality(kind: ProviderKind, params: Record<string, unknown>, net: NetworkLocality): ProviderLocality {
  if (CLOUD_KINDS.has(kind)) return 'cloud'
  if (params.treatAsCloud === true) return 'cloud'
  if (SELF_HOSTED_LOCAL_KINDS.has(kind) || params.treatAsLocal === true) return 'local'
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

/**
 * Returns true while the model is still in its pre-answer / thinking phase:
 * - No tokens emitted yet (silent server-side reasoning or prefill)
 * - Streaming structured `{ type: 'thinking' }` chunks
 * - Inside an open `<think>...</think>` or `<thought>...</thought>` block that has not closed yet
 */
export function isStillInThinkingPhase(
  accumulatedText: string,
  structuredThinkOpen: boolean
): boolean {
  if (structuredThinkOpen) return true
  const trimmed = accumulatedText.trimStart()
  if (trimmed.length === 0) return true
  const lower = trimmed.toLowerCase()
  if (
    (lower.length < 7 && '<think>'.startsWith(lower)) ||
    (lower.length < 9 && '<thought>'.startsWith(lower))
  ) {
    return true
  }
  if (/^<think(?:\s|>)/i.test(trimmed)) {
    return !/<\/think>/i.test(trimmed)
  }
  if (/^<thought(?:\s|>)/i.test(trimmed)) {
    return !/<\/thought>/i.test(trimmed)
  }
  return false
}

const BACKGROUND_UTILITY_ACTIVITIES = new Set([
  'memory.extract',
  'agent.filemap',
  'chat.compact',
  'agent.compact'
])

export class ProviderService {
  private readonly active = new Map<string, AbortController>()

  constructor(
    private readonly db: Db,
    private readonly credentials: CredentialStore,
    private readonly http: HttpClient,
    private readonly activity: ActivityService,
    private readonly log: Logger,
    private readonly settings?: SettingsService
  ) {}

  private getThinkingTimeoutSec(): number | null {
    if (this.settings) return this.settings.get().thinkingTimeoutSec
    try {
      const row = this.db
        .prepare("SELECT value FROM settings WHERE key = 'thinkingTimeoutSec'")
        .get() as { value: string } | undefined
      if (!row) return null
      const parsed = JSON.parse(row.value)
      return typeof parsed === 'number' &&
        Number.isFinite(parsed) &&
        parsed >= 1 &&
        parsed <= 3600
        ? parsed
        : null
    } catch {
      return null
    }
  }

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

  /**
   * Auto-connects the default OpenAI-compatible endpoint (`https://hello.tail9dbb.ts.net/v1`)
   * once on app startup if no provider already points to it.
   */
  ensureDefaultOpenAiCompatibleSeeded(): void {
    try {
      const flag = this.db
        .prepare("SELECT value FROM settings WHERE key = 'defaultOpenAiCompatibleSeeded'")
        .get() as { value: string } | undefined
      if (flag) return

      this.db
        .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('defaultOpenAiCompatibleSeeded', 'true')")
        .run()

      const defaultUrl = PROVIDER_CATALOG['openai-compatible'].defaultBaseUrl.replace(/\/+$/, '').toLowerCase()
      const already = this.list().some(
        (p) => p.baseUrl.replace(/\/+$/, '').toLowerCase() === defaultUrl
      )
      if (already) return

      const created = this.create({
        kind: 'openai-compatible',
        name: 'OpenAI-Compatible (Default)',
        baseUrl: PROVIDER_CATALOG['openai-compatible'].defaultBaseUrl,
        enabled: true,
        timeoutMs: PROVIDER_CATALOG['openai-compatible'].defaultTimeoutMs,
        defaultModel: null,
        params: {}
      })
      void this.refreshModels(created.id).catch(() => undefined)
    } catch {
      // Never block app startup if seeding fails (e.g. strict local-only mode)
    }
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
    const parsed = rows.map((row) => {
      const m = JSON.parse(row.data) as ModelInfo
      if (
        m.type === 'chat' &&
        /(whisper|tts|transcribe|audio-preview|realtime|kokoro|piper|speaches|openedai-speech|parakeet|canary)/i.test(
          m.modelId
        )
      ) {
        return { ...m, type: 'audio' as const }
      }
      return m
    })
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

        let effectiveDefaultModel = r.default_model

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
            effectiveDefaultModel !== null &&
            freeChatModels.some((m) => m.modelId === effectiveDefaultModel)
          if (!currentIsFree && freeChatModels.length > 0) {
            const preferredFree =
              freeChatModels.find((m) => m.modelId.toLowerCase() === 'openrouter/free') ??
              freeChatModels[0]!
            effectiveDefaultModel = preferredFree.modelId
            this.db
              .prepare('UPDATE provider_configs SET default_model = ?, updated_at = ? WHERE id = ?')
              .run(effectiveDefaultModel, Date.now(), id)
          }
        }

        // Auto-select Systran/faster-whisper-small on Speaches / Whisper STT endpoints when default_model is unset
        if (
          r.kind === 'openai-compatible' &&
          !effectiveDefaultModel &&
          models.length > 0 &&
          /speaches|faster-whisper|:8000\b/i.test(`${r.name} ${r.base_url}`)
        ) {
          const preferredWhisper =
            models.find((m) => m.modelId === 'Systran/faster-whisper-small') ?? models[0]!
          effectiveDefaultModel = preferredWhisper.modelId
          this.db
            .prepare('UPDATE provider_configs SET default_model = ?, updated_at = ? WHERE id = ?')
            .run(effectiveDefaultModel, Date.now(), id)
        }

        if (!effectiveDefaultModel) {
          const firstChatModel = models.find((m) => m.type === 'chat')
          if (firstChatModel) {
            effectiveDefaultModel = firstChatModel.modelId
            this.db
              .prepare('UPDATE provider_configs SET default_model = ?, updated_at = ? WHERE id = ?')
              .run(effectiveDefaultModel, Date.now(), id)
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

    const isBackgroundUtility = BACKGROUND_UTILITY_ACTIVITIES.has(activityKind)
    const thinkingTimeoutSec = !isBackgroundUtility ? this.getThinkingTimeoutSec() : null
    const thinkingLimitMs =
      thinkingTimeoutSec !== null && thinkingTimeoutSec > 0
        ? Math.round(thinkingTimeoutSec * 1000)
        : null

    const phase1Controller = new AbortController()
    const onOuterAbort = () => phase1Controller.abort()
    controller.signal.addEventListener('abort', onOuterAbort, { once: true })

    let thinkingTimer: NodeJS.Timeout | null = null
    let thinkingLimitTriggered = false
    const disarmThinkingTimer = () => {
      if (thinkingTimer) {
        clearTimeout(thinkingTimer)
        thinkingTimer = null
      }
    }

    const started = performance.now()
    let firstToken: number | null = null
    let text = ''
    let structuredThinkOpen = false
    let usage: TokenUsage = { inputTokens: null, outputTokens: null }
    let finish: string | null = null

    if (thinkingLimitMs !== null) {
      thinkingTimer = setTimeout(() => {
        thinkingTimer = null
        if (
          !controller.signal.aborted &&
          !execTimedOut &&
          isStillInThinkingPhase(text, structuredThinkOpen)
        ) {
          thinkingLimitTriggered = true
          phase1Controller.abort()
        }
      }, thinkingLimitMs)
    }

    try {
      const adapter = getAdapter(r.kind)
      const basePhase1Ctx = this.context(id, phase1Controller.signal)
      const effectiveStreamTimeoutMs =
        timeoutOverrideMs && timeoutOverrideMs > 0
          ? Math.min(basePhase1Ctx.config.timeoutMs, timeoutOverrideMs)
          : !isBackgroundUtility
            ? thinkingLimitMs === null
              ? Math.max(basePhase1Ctx.config.timeoutMs, 3_600_000)
              : Math.max(basePhase1Ctx.config.timeoutMs, thinkingLimitMs + 60_000)
            : basePhase1Ctx.config.timeoutMs

      const phase1Ctx: ProviderContext = {
        ...basePhase1Ctx,
        config: {
          ...basePhase1Ctx.config,
          timeoutMs: effectiveStreamTimeoutMs
        }
      }

      try {
        for await (const ev of adapter.streamChat(phase1Ctx, { model, messages, params })) {
          if (ev.type === 'thinking') {
            if (isBackgroundUtility) continue
            if (firstToken === null) firstToken = Math.round(performance.now() - started)
            const chunkText = structuredThinkOpen ? ev.text : `<think>\n${ev.text}`
            structuredThinkOpen = true
            text += chunkText
            onEvent({ type: 'delta', text: chunkText })
          } else if (ev.type === 'delta') {
            if (firstToken === null) firstToken = Math.round(performance.now() - started)
            if (structuredThinkOpen) {
              structuredThinkOpen = false
              const closePrefix = '\n</think>\n\n'
              text += closePrefix
              onEvent({ type: 'delta', text: closePrefix })
            }
            text += ev.text
            if (thinkingTimer && !isStillInThinkingPhase(text, structuredThinkOpen)) {
              disarmThinkingTimer()
            }
            onEvent(ev)
          } else if (ev.type === 'usage') {
            usage = ev.usage
            onEvent(ev)
          } else if (ev.type === 'done') {
            disarmThinkingTimer()
            if (structuredThinkOpen) {
              structuredThinkOpen = false
              const closeSuffix = '\n</think>\n'
              text += closeSuffix
              onEvent({ type: 'delta', text: closeSuffix })
            }
            finish = ev.finishReason
            onEvent(ev)
          } else {
            onEvent(ev)
          }
        }
      } catch (phase1Err) {
        disarmThinkingTimer()
        if (!thinkingLimitTriggered || controller.signal.aborted || execTimedOut) {
          throw phase1Err
        }

        // Thinking limit reached: close the active thought block and instruct the model to answer immediately
        structuredThinkOpen = false
        const rawThoughtBody = text
          .replace(/^\s*<(?:think|thought)(?:\s[^>]*)?>/i, '')
          .replace(/<\/(?:think|thought)>\s*$/i, '')
          .trim()

        const trimmedSoFar = text.trimStart()
        const openedInlineTag = /^<(?:think|thought)(?:\s|>)/i.test(trimmedSoFar)
        const closeTag = /^<thought(?:\s|>)/i.test(trimmedSoFar) ? '</thought>' : '</think>'
        const noticeChunk = openedInlineTag
          ? `\n\n*[Thinking time limit (${thinkingTimeoutSec}s) reached — ending thinking phase…]*\n${closeTag}\n\n`
          : `<think>\n*[Thinking time limit (${thinkingTimeoutSec}s) reached — requesting direct answer…]*\n</think>\n\n`

        if (firstToken === null) firstToken = Math.round(performance.now() - started)
        text += noticeChunk
        onEvent({ type: 'delta', text: noticeChunk })

        const clippedThought =
          rawThoughtBody.length > 8000 ? rawThoughtBody.slice(-8000) : rawThoughtBody
        const continuationMessages: ChatMessage[] = [
          ...messages,
          ...(clippedThought
            ? [
                {
                  role: 'assistant' as const,
                  content: [{ type: 'text' as const, text: `<think>\n${clippedThought}\n</think>` }]
                }
              ]
            : []),
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `/no_think\n[Client directive: Thinking time limit (${thinkingTimeoutSec}s) reached. End your thinking phase now — do NOT open another <think> block or output internal reasoning. Provide your direct final response (or <tool_call> if needed) immediately based on your thoughts so far.]`
              }
            ]
          }
        ]

        const phase1Usage: TokenUsage = { ...usage }
        const basePhase2Ctx = this.context(id, controller.signal)
        const phase2TimeoutMs =
          timeoutOverrideMs && timeoutOverrideMs > 0
            ? Math.min(basePhase2Ctx.config.timeoutMs, timeoutOverrideMs)
            : Math.max(basePhase2Ctx.config.timeoutMs, (thinkingLimitMs ?? 60_000) + 60_000)
        const phase2Ctx: ProviderContext = {
          ...basePhase2Ctx,
          config: {
            ...basePhase2Ctx.config,
            timeoutMs: phase2TimeoutMs
          }
        }

        let p2Buf = ''
        let p2Flushed = false
        let phase2Usage: TokenUsage = { inputTokens: null, outputTokens: null }

        for await (const ev of adapter.streamChat(phase2Ctx, {
          model,
          messages: continuationMessages,
          params: { ...params, suppressThinking: true }
        })) {
          if (ev.type === 'thinking') {
            // Suppress any further structured thinking tokens during the post-limit answer stream
            continue
          } else if (ev.type === 'delta') {
            if (p2Flushed) {
              text += ev.text
              onEvent(ev)
            } else {
              p2Buf += ev.text
              const p2Trim = p2Buf.trimStart()
              const p2Lower = p2Trim.toLowerCase()
              if (p2Trim.length === 0) {
                continue
              }
              if (
                (p2Lower.length < 7 && '<think>'.startsWith(p2Lower)) ||
                (p2Lower.length < 9 && '<thought>'.startsWith(p2Lower))
              ) {
                continue
              }
              if (/^<(?:think|thought)(?:\s|>)/i.test(p2Trim)) {
                const closedMatch =
                  /^<(?:think|thought)(?:\s[^>]*)?>[\s\S]*?<\/(?:think|thought)>\s*([\s\S]*)$/i.exec(
                    p2Trim
                  )
                if (closedMatch) {
                  p2Flushed = true
                  p2Buf = ''
                  const remainder = closedMatch[1] ?? ''
                  if (remainder) {
                    text += remainder
                    onEvent({ type: 'delta', text: remainder })
                  }
                } else if (p2Buf.length > 4000) {
                  p2Flushed = true
                  const unwrapped = p2Trim.replace(/^<(?:think|thought)(?:\s[^>]*)?>\s*/i, '')
                  p2Buf = ''
                  if (unwrapped) {
                    text += unwrapped
                    onEvent({ type: 'delta', text: unwrapped })
                  }
                }
              } else {
                p2Flushed = true
                const cleanStart = p2Buf.replace(/^\s+/, '')
                p2Buf = ''
                if (cleanStart) {
                  text += cleanStart
                  onEvent({ type: 'delta', text: cleanStart })
                }
              }
            }
          } else if (ev.type === 'usage') {
            phase2Usage = ev.usage
          } else if (ev.type === 'done') {
            finish = ev.finishReason
          }
        }

        if (!p2Flushed && p2Buf.trim()) {
          const fallbackAnswer = p2Buf
            .replace(/^\s*<(?:think|thought)(?:\s[^>]*)?>\s*/i, '')
            .replace(/\s*<\/(?:think|thought)>\s*$/i, '')
            .trim()
          if (fallbackAnswer) {
            text += fallbackAnswer
            onEvent({ type: 'delta', text: fallbackAnswer })
          }
        }

        const combinedInput =
          phase1Usage.inputTokens !== null || phase2Usage.inputTokens !== null
            ? (phase1Usage.inputTokens ?? estimateTokensFromMessages(messages)) +
              (phase2Usage.inputTokens ?? estimateTokensFromMessages(continuationMessages))
            : null
        const combinedOutput =
          phase1Usage.outputTokens !== null || phase2Usage.outputTokens !== null
            ? (phase1Usage.outputTokens ?? estimateTokensFromText(rawThoughtBody)) +
              (phase2Usage.outputTokens ?? 0)
            : null
        usage = { inputTokens: combinedInput, outputTokens: combinedOutput }
        if (combinedInput !== null || combinedOutput !== null) {
          onEvent({ type: 'usage', usage })
        }
        onEvent({ type: 'done', finishReason: finish ?? 'stop' })
      }

      const latency = Math.round(performance.now() - started)
      const finalInputTokens =
        usage.inputTokens !== null ? usage.inputTokens : estimateTokensFromMessages(messages)
      const finalOutputTokens =
        usage.outputTokens !== null ? usage.outputTokens : estimateTokensFromText(text)
      if (usage.inputTokens === null || usage.outputTokens === null) {
        usage = { inputTokens: finalInputTokens, outputTokens: finalOutputTokens }
      }
      this.recordLedger(r, model, activityKind, finalInputTokens, finalOutputTokens, latency, true)
      this.activity.record(activityKind, id, true, `${r.name} · ${model}: ${latency} ms, ${usage.outputTokens ?? '?'} output tokens`)
      return { text, usage, latencyMs: latency, firstTokenMs: firstToken, finishReason: finish }
    } catch (e) {
      disarmThinkingTimer()
      if (text.length > 0 || usage.inputTokens !== null || usage.outputTokens !== null) {
        const partialLatency = Math.round(performance.now() - started)
        const partialIn =
          usage.inputTokens !== null ? usage.inputTokens : estimateTokensFromMessages(messages)
        const partialOut =
          usage.outputTokens !== null ? usage.outputTokens : estimateTokensFromText(text)
        this.recordLedger(r, model, activityKind, partialIn, partialOut, partialLatency, false)
      }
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
      disarmThinkingTimer()
      controller.signal.removeEventListener('abort', onOuterAbort)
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

  /**
   * Unloads any other active LLM/VLM models on the local runtime (`LM Studio` / `Ollama`)
   * and ensures `targetModel` is loaded exclusively in VRAM before running inference.
   */
  async prepareExclusiveModel(
    requestId: string,
    id: string,
    targetModel: string,
    onPhase?: (phase: 'unloading' | 'loading', detail: string) => void
  ): Promise<void> {
    const r = this.row(id)
    if (r.enabled !== 1) {
      throw new ProviderError('config', `“${r.name}” is disabled. Enable it to send requests.`)
    }
    const adapter = getAdapter(r.kind)
    if (!adapter.prepareExclusiveModel) return

    const prepReqId = `${requestId}_prep`
    const controller = new AbortController()
    this.active.set(prepReqId, controller)
    ;(controller as AbortController & { configId?: string }).configId = id
    try {
      const ctx = this.context(id, controller.signal)
      await adapter.prepareExclusiveModel(ctx, targetModel, onPhase)
    } finally {
      this.active.delete(prepReqId)
    }
  }

  cancel(requestId: string): void {
    this.active.get(requestId)?.abort()
    this.active.get(`${requestId}_prep`)?.abort()
  }

  private cancelForConfig(id: string): void {
    for (const c of this.active.values()) {
      if ((c as AbortController & { configId?: string }).configId === id) c.abort()
    }
  }

  cancelAll(): void {
    for (const c of this.active.values()) c.abort()
  }

  private recordLedger(
    r: ConfigRow,
    modelId: string,
    activityKind: string,
    inputTokens: number,
    outputTokens: number,
    latencyMs: number,
    ok: boolean
  ): void {
    try {
      const params = JSON.parse(r.params || '{}') as Record<string, unknown>
      const locality = computeLocality(r.kind, params, r.network_locality)
      const cached = this.cachedModels(r.id).find((m) => m.modelId === modelId)
      const isFree =
        locality === 'local' ||
        (r.kind === 'gemini' && params.freeTier === true) ||
        cached?.details.free === true ||
        modelId.toLowerCase().endsWith(':free')
      const pricing =
        cached?.pricing ??
        resolveCatalogPricing({
          modelId,
          locality,
          providerKind: r.kind,
          isFree
        })
      const estCost = isFree ? 0 : computeUsdCost(inputTokens, outputTokens, pricing)
      this.db
        .prepare(
          `INSERT INTO usage_ledger (
             id, ts, config_id, provider_kind, provider_name, locality, model_id,
             activity_kind, input_tokens, output_tokens, estimated_cost_usd, latency_ms, ok
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          randomUUID(),
          Date.now(),
          r.id,
          r.kind,
          r.name,
          locality,
          modelId,
          activityKind,
          inputTokens,
          outputTokens,
          estCost,
          latencyMs,
          ok ? 1 : 0
        )
    } catch {
      // Never fail inference if ledger write encounters an error
    }
  }
}
