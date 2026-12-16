import {
  computeUsdCost,
  estimateTokensFromText,
  resolveCatalogPricing
} from '@shared/model-pricing'
import type {
  AnalyticsModelRowDTO,
  AnalyticsSourceBreakdownDTO,
  AnalyticsSummaryDTO,
  ProviderBillingSnapshotDTO,
  ProviderKind,
  ProviderLocality
} from '@shared/types'
import type { Db } from '../db/database'
import type { HttpClient } from '../net/http'
import type { CredentialStore } from '../security/credentials'
import type { ModelRegistryService } from './model-registry-service'
import type { ProviderService } from './provider-service'
import type { SettingsService } from './settings-service'

interface SampleEntry {
  configId: string | null
  providerKind: ProviderKind | null
  providerName: string
  locality: ProviderLocality
  modelId: string
  source: 'chat' | 'agents' | 'arena' | 'background'
  ok: boolean
  inputTokens: number
  outputTokens: number
  costUsd: number
  latencyMs: number | null
}

function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

function classifyActivitySource(kind: string): 'chat' | 'agents' | 'arena' | 'background' {
  if (kind.startsWith('agent.step')) return 'agents'
  if (kind.startsWith('comparison')) return 'arena'
  if (
    kind.includes('compact') ||
    kind.includes('filemap') ||
    kind.includes('memory') ||
    kind.includes('index')
  ) {
    return 'background'
  }
  return 'chat'
}

export class AnalyticsService {
  private cachedBilling: { fetchedAt: number; items: ProviderBillingSnapshotDTO[] } | null = null

  constructor(
    private readonly db: Db,
    private readonly providers: ProviderService,
    private readonly registry: ModelRegistryService,
    private readonly credentials: CredentialStore,
    private readonly settings: SettingsService,
    private readonly http: HttpClient
  ) {}

  private resolveCost(opts: {
    configId: string | null
    providerKind: ProviderKind | null
    providerName: string | null
    locality: ProviderLocality
    modelId: string
    inputTokens: number
    outputTokens: number
    storedCostUsd: number | null
  }): number {
    if (opts.storedCostUsd !== null && Number.isFinite(opts.storedCostUsd)) {
      return opts.storedCostUsd
    }
    if (opts.locality === 'local') return 0
    const allReg = this.registry.listAll()
    const reg =
      (opts.configId
        ? this.registry.getModel(opts.configId, opts.modelId)
        : undefined) ??
      allReg.find(
        (m) =>
          m.modelId === opts.modelId &&
          (!opts.providerName || m.providerName === opts.providerName)
      )
    if (reg?.isFree) return 0
    const pricing =
      reg?.pricing ??
      resolveCatalogPricing({
        modelId: opts.modelId,
        locality: opts.locality,
        providerKind: opts.providerKind ?? reg?.providerKind ?? null,
        isFree: false
      })
    return computeUsdCost(opts.inputTokens, opts.outputTokens, pricing) ?? 0
  }

  private async fetchProviderBilling(forceRefresh: boolean): Promise<ProviderBillingSnapshotDTO[]> {
    if (this.settings.get().localOnlyMode) return []
    const now = Date.now()
    if (!forceRefresh && this.cachedBilling && now - this.cachedBilling.fetchedAt < 45_000) {
      return this.cachedBilling.items
    }

    // Query OpenRouter /key even if the provider is currently toggled disabled (so users who turn off a paid provider still see their real historical spend)
    const openRouters = this.providers
      .list()
      .filter((p) => p.kind === 'openrouter' && p.hasApiKey)

    const results = await Promise.all(
      openRouters.map(async (p): Promise<ProviderBillingSnapshotDTO | null> => {
        const apiKey = this.credentials.get(p.id)
        if (!apiKey) return null
        try {
          const res = await this.http.request({
            url: joinUrl(p.baseUrl, 'key'),
            headers: {
              authorization: `Bearer ${apiKey}`,
              'x-title': 'Lokos'
            },
            timeoutMs: 6_000,
            label: `OpenRouter Billing (${p.name})`
          })
          if (res.status < 200 || res.status >= 300) return null
          const json = await res.json<{
            data?: {
              usage?: number
              usage_daily?: number
              usage_monthly?: number
              limit?: number | null
              limit_remaining?: number | null
              is_free_tier?: boolean
            }
          }>()
          const d = json.data
          if (!d || typeof d.usage !== 'number') return null
          return {
            configId: p.id,
            providerName: p.name,
            providerKind: p.kind,
            usageUsd: Math.round(d.usage * 1e6) / 1e6,
            usageDailyUsd:
              typeof d.usage_daily === 'number' ? Math.round(d.usage_daily * 1e6) / 1e6 : null,
            usageMonthlyUsd:
              typeof d.usage_monthly === 'number'
                ? Math.round(d.usage_monthly * 1e6) / 1e6
                : null,
            limitUsd: typeof d.limit === 'number' ? d.limit : null,
            limitRemainingUsd:
              typeof d.limit_remaining === 'number'
                ? Math.round(d.limit_remaining * 1e6) / 1e6
                : null,
            isFreeTier: Boolean(d.is_free_tier)
          }
        } catch {
          return null
        }
      })
    )

    const items = results.filter((x): x is ProviderBillingSnapshotDTO => x !== null)
    this.cachedBilling = { fetchedAt: now, items }
    return items
  }

  async getSummary(opts?: { refreshBilling?: boolean }): Promise<AnalyticsSummaryDTO> {
    const samples: SampleEntry[] = []

    // 1. Load all usage_ledger entries (records every LLM call after Migration v8)
    const ledgerRows = this.db
      .prepare('SELECT * FROM usage_ledger ORDER BY ts ASC')
      .all() as {
      id: string
      ts: number
      config_id: string | null
      provider_kind: ProviderKind
      provider_name: string
      locality: ProviderLocality
      model_id: string
      activity_kind: string
      input_tokens: number
      output_tokens: number
      estimated_cost_usd: number | null
      latency_ms: number | null
      ok: number
    }[]

    const minLedgerTs =
      ledgerRows.length > 0
        ? Math.min(...ledgerRows.map((r) => r.ts - (r.latency_ms ?? 0) - 2_000))
        : Number.POSITIVE_INFINITY

    for (const row of ledgerRows) {
      const costUsd = this.resolveCost({
        configId: row.config_id,
        providerKind: row.provider_kind,
        providerName: row.provider_name,
        locality: row.locality,
        modelId: row.model_id,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        storedCostUsd: row.estimated_cost_usd
      })
      samples.push({
        configId: row.config_id,
        providerKind: row.provider_kind,
        providerName: row.provider_name,
        locality: row.locality,
        modelId: row.model_id,
        source: classifyActivitySource(row.activity_kind),
        ok: row.ok === 1,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        costUsd,
        latencyMs: row.latency_ms
      })
    }

    // 2. Include all pre-ledger historical Chat messages (created_at < minLedgerTs)
    const histChat = this.db
      .prepare(
        `SELECT m.*,
                (SELECT u.content FROM messages u
                 WHERE u.conversation_id = m.conversation_id AND u.seq < m.seq AND u.role = 'user'
                 ORDER BY u.seq DESC LIMIT 1) AS prev_user_content
         FROM messages m
         WHERE m.role = 'assistant' AND m.created_at < ?`
      )
      .all(minLedgerTs) as {
      config_id: string | null
      provider_kind: ProviderKind | null
      provider_name: string | null
      locality: ProviderLocality | null
      model_id: string | null
      content: string
      prev_user_content: string | null
      status: string
      input_tokens: number | null
      output_tokens: number | null
      estimated_cost_usd: number | null
      latency_ms: number | null
      created_at: number
    }[]

    const coveredWindows: {
      source: 'chat' | 'agents' | 'arena'
      modelId: string
      startTs: number
      endTs: number
    }[] = []

    for (const m of histChat) {
      const modelId = m.model_id ?? 'unknown'
      coveredWindows.push({
        source: 'chat',
        modelId,
        startTs: m.created_at - 2_000,
        endTs: m.created_at + (m.latency_ms ?? 30_000) + 3_000
      })
      const locality: ProviderLocality = m.locality ?? 'local'
      const outTok = m.output_tokens ?? estimateTokensFromText(m.content)
      const inTok = m.input_tokens ?? estimateTokensFromText(m.prev_user_content ?? 'prompt')
      const costUsd = this.resolveCost({
        configId: m.config_id,
        providerKind: m.provider_kind,
        providerName: m.provider_name,
        locality,
        modelId,
        inputTokens: inTok,
        outputTokens: outTok,
        storedCostUsd: m.estimated_cost_usd
      })
      samples.push({
        configId: m.config_id,
        providerKind: m.provider_kind,
        providerName: m.provider_name ?? 'Unknown',
        locality,
        modelId,
        source: 'chat',
        ok: m.status !== 'error',
        inputTokens: inTok,
        outputTokens: outTok,
        costUsd,
        latencyMs: m.latency_ms
      })
    }

    // 3. Include all pre-ledger historical Model Arena comparison_results
    const histCmp = this.db
      .prepare(
        `SELECT r.*, c.prompt AS run_prompt
         FROM comparison_results r
         JOIN comparison_runs c ON c.id = r.run_id
         WHERE r.created_at < ?`
      )
      .all(minLedgerTs) as {
      config_id: string | null
      provider_kind: ProviderKind
      provider_name: string
      locality: ProviderLocality
      model_id: string
      content: string
      run_prompt: string
      status: string
      input_tokens: number | null
      output_tokens: number | null
      estimated_cost_usd: number | null
      latency_ms: number | null
      created_at: number
    }[]

    for (const r of histCmp) {
      coveredWindows.push({
        source: 'arena',
        modelId: r.model_id,
        startTs: r.created_at - 2_000,
        endTs: r.created_at + (r.latency_ms ?? 30_000) + 3_000
      })
      const outTok = r.output_tokens ?? estimateTokensFromText(r.content)
      const inTok = r.input_tokens ?? estimateTokensFromText(r.run_prompt)
      const costUsd = this.resolveCost({
        configId: r.config_id,
        providerKind: r.provider_kind,
        providerName: r.provider_name,
        locality: r.locality,
        modelId: r.model_id,
        inputTokens: inTok,
        outputTokens: outTok,
        storedCostUsd: r.estimated_cost_usd
      })
      samples.push({
        configId: r.config_id,
        providerKind: r.provider_kind,
        providerName: r.provider_name,
        locality: r.locality,
        modelId: r.model_id,
        source: 'arena',
        ok: r.status !== 'error',
        inputTokens: inTok,
        outputTokens: outTok,
        costUsd,
        latencyMs: r.latency_ms
      })
    }

    // 4. Include all pre-ledger historical Agent turns (which previously had no token/cost columns!)
    const histAgents = this.db
      .prepare(
        `SELECT t.*,
                (SELECT u.content FROM agent_turns u
                 WHERE u.run_id = t.run_id AND u.seq < t.seq AND u.role = 'user'
                 ORDER BY u.seq DESC LIMIT 1) AS prev_user_content
         FROM agent_turns t
         WHERE t.role = 'assistant' AND t.created_at < ?`
      )
      .all(minLedgerTs) as {
      provider_name: string | null
      model_id: string | null
      locality: ProviderLocality | null
      content: string
      tool_traces: string
      prev_user_content: string | null
      status: string
      input_tokens?: number | null
      output_tokens?: number | null
      estimated_cost_usd?: number | null
      latency_ms: number | null
      created_at: number
    }[]

    const providersList = this.providers.list()
    const providersById = new Map(providersList.map((p) => [p.id, p]))
    const providersByName = new Map(providersList.map((p) => [p.name, p]))
    for (const t of histAgents) {
      const matchedProv = t.provider_name ? providersByName.get(t.provider_name) : undefined
      const locality: ProviderLocality = t.locality ?? matchedProv?.locality ?? 'local'
      const modelId = t.model_id ?? 'unknown'
      coveredWindows.push({
        source: 'agents',
        modelId,
        startTs: t.created_at - 2_000,
        endTs: t.created_at + (t.latency_ms ?? 60_000) + 3_000
      })
      let traces: { step?: number; args?: unknown; output?: string }[] = []
      try {
        traces = JSON.parse(t.tool_traces || '[]')
      } catch {
        traces = []
      }
      const stepsCount = Math.max(1, new Set(traces.map((tr) => tr.step ?? 1)).size + 1)
      const traceArgsChars = traces.reduce(
        (acc, tr) => acc + JSON.stringify(tr.args ?? {}).length,
        0
      )
      const traceOutChars = traces.reduce((acc, tr) => acc + (tr.output?.length ?? 0), 0)
      const outTok =
        t.output_tokens ?? estimateTokensFromText(t.content) + Math.ceil(traceArgsChars / 4)
      const inTok =
        t.input_tokens ??
        estimateTokensFromText(t.prev_user_content ?? 'agent prompt') * stepsCount +
          Math.ceil(traceOutChars / 4) +
          stepsCount * 450
      const costUsd = this.resolveCost({
        configId: matchedProv?.id ?? null,
        providerKind: matchedProv?.kind ?? null,
        providerName: t.provider_name,
        locality,
        modelId,
        inputTokens: inTok,
        outputTokens: outTok,
        storedCostUsd: t.estimated_cost_usd ?? null
      })
      samples.push({
        configId: matchedProv?.id ?? null,
        providerKind: matchedProv?.kind ?? null,
        providerName: t.provider_name ?? 'Unknown',
        locality,
        modelId,
        source: 'agents',
        ok: t.status !== 'error',
        inputTokens: inTok,
        outputTokens: outTok,
        costUsd,
        latencyMs: t.latency_ms
      })
    }

    // 4b. Recover deleted pre-ledger threads, deleted agent sessions & background runs from activity_log
    const activityRows = this.db
      .prepare('SELECT ts, kind, config_id, ok, message FROM activity_log WHERE ts < ? ORDER BY ts ASC')
      .all(minLedgerTs) as {
      ts: number
      kind: string
      config_id: string | null
      ok: number
      message: string
    }[]

    const activitySuccessRe = /^(.+?) \u00b7 (.+?): (\d+) ms, (\d+|\?) output tokens$/
    for (const act of activityRows) {
      const match = activitySuccessRe.exec(act.message)
      if (!match) continue
      const provName = match[1]!.trim()
      const modelId = match[2]!.trim()
      const latencyMs = Number(match[3])
      const rawOut = match[4]!
      const outTok = rawOut === '?' ? 120 : Number(rawOut)
      const source = classifyActivitySource(act.kind)

      // Skip if this activity entry belongs to a surviving pre-ledger Chat, Arena, or Agent turn already loaded above
      if (source !== 'background') {
        const callStart = act.ts - latencyMs
        const alreadyCounted = coveredWindows.some(
          (w) =>
            w.source === source &&
            w.modelId === modelId &&
            act.ts >= w.startTs &&
            callStart <= w.endTs
        )
        if (alreadyCounted) continue
      }

      const prov =
        (act.config_id ? providersById.get(act.config_id) : undefined) ??
        providersByName.get(provName)
      const locality: ProviderLocality =
        prov?.locality ??
        (/ollama|lm\s*studio|local|kokoro/i.test(provName) ? 'local' : 'cloud')
      const estInTok =
        source === 'agents'
          ? Math.max(1_800, Math.round(outTok * 2.5))
          : source === 'background'
            ? 1_100
            : Math.max(160, Math.round(outTok * 1.5))
      const costUsd = this.resolveCost({
        configId: prov?.id ?? act.config_id,
        providerKind: prov?.kind ?? null,
        providerName: provName,
        locality,
        modelId,
        inputTokens: estInTok,
        outputTokens: outTok,
        storedCostUsd: null
      })
      samples.push({
        configId: prov?.id ?? act.config_id,
        providerKind: prov?.kind ?? null,
        providerName: provName,
        locality,
        modelId,
        source,
        ok: act.ok === 1,
        inputTokens: estInTok,
        outputTokens: outTok,
        costUsd,
        latencyMs
      })
    }

    // 5. Aggregate local metrics
    const totalRequests = samples.length
    const failedRequests = samples.filter((s) => !s.ok).length
    const localRequests = samples.filter((s) => s.locality === 'local').length
    const cloudRequests = samples.filter((s) => s.locality === 'cloud').length
    const totalInputTokens = samples.reduce((a, s) => a + s.inputTokens, 0)
    const totalOutputTokens = samples.reduce((a, s) => a + s.outputTokens, 0)
    const localTrackedCostUsd =
      Math.round(samples.reduce((a, s) => a + s.costUsd, 0) * 1e8) / 1e8

    const latencies = samples
      .map((s) => s.latencyMs)
      .filter((l): l is number => l !== null && l > 0)
    const avgLatencyMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : null

    const bySource: AnalyticsSourceBreakdownDTO = {
      chatCostUsd: 0,
      chatCalls: 0,
      agentsCostUsd: 0,
      agentsCalls: 0,
      arenaCostUsd: 0,
      arenaCalls: 0,
      backgroundCostUsd: 0,
      backgroundCalls: 0
    }
    const byModelMap = new Map<
      string,
      {
        modelId: string
        providerName: string
        locality: ProviderLocality
        count: number
        inputTokens: number
        outputTokens: number
        estimatedCostUsd: number
        latencySum: number
        latencyCount: number
      }
    >()

    for (const s of samples) {
      if (s.source === 'chat') {
        bySource.chatCalls += 1
        bySource.chatCostUsd += s.costUsd
      } else if (s.source === 'agents') {
        bySource.agentsCalls += 1
        bySource.agentsCostUsd += s.costUsd
      } else if (s.source === 'arena') {
        bySource.arenaCalls += 1
        bySource.arenaCostUsd += s.costUsd
      } else {
        bySource.backgroundCalls += 1
        bySource.backgroundCostUsd += s.costUsd
      }

      const key = `${s.providerName}::${s.modelId}`
      const cur = byModelMap.get(key) ?? {
        modelId: s.modelId,
        providerName: s.providerName,
        locality: s.locality,
        count: 0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        latencySum: 0,
        latencyCount: 0
      }
      cur.count += 1
      cur.inputTokens += s.inputTokens
      cur.outputTokens += s.outputTokens
      cur.estimatedCostUsd += s.costUsd
      if (s.latencyMs !== null && s.latencyMs > 0) {
        cur.latencySum += s.latencyMs
        cur.latencyCount += 1
      }
      byModelMap.set(key, cur)
    }

    bySource.chatCostUsd = Math.round(bySource.chatCostUsd * 1e6) / 1e6
    bySource.agentsCostUsd = Math.round(bySource.agentsCostUsd * 1e6) / 1e6
    bySource.arenaCostUsd = Math.round(bySource.arenaCostUsd * 1e6) / 1e6
    bySource.backgroundCostUsd = Math.round(bySource.backgroundCostUsd * 1e6) / 1e6

    const modelRows: AnalyticsModelRowDTO[] = [...byModelMap.values()]
      .map((m) => ({
        modelId: m.modelId,
        providerName: m.providerName,
        locality: m.locality,
        count: m.count,
        inputTokens: m.inputTokens,
        outputTokens: m.outputTokens,
        estimatedCostUsd: Math.round(m.estimatedCostUsd * 1e6) / 1e6,
        avgLatencyMs: m.latencyCount > 0 ? Math.round(m.latencySum / m.latencyCount) : null
      }))
      .sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd || b.count - a.count)

    // 6. Query live verified provider billing (e.g. OpenRouter /key exact account usage)
    const providerBilling = await this.fetchProviderBilling(Boolean(opts?.refreshBilling))
    const billedConfigIds = new Set(providerBilling.map((b) => b.configId))
    const billedProviderNames = new Set(providerBilling.map((b) => b.providerName))

    let providerBilledUsd: number | null = null
    let effectiveTotalCostUsd = localTrackedCostUsd

    if (providerBilling.length > 0) {
      providerBilledUsd =
        Math.round(providerBilling.reduce((a, b) => a + b.usageUsd, 0) * 1e6) / 1e6

      // Sum local tracked spend for providers NOT already covered by verified /key billing
      const nonBilledCloudUsd = samples
        .filter(
          (s) =>
            !(s.configId && billedConfigIds.has(s.configId)) &&
            !billedProviderNames.has(s.providerName)
        )
        .reduce((a, s) => a + s.costUsd, 0)

      // For billed providers, take max(verified account usage, local tracked sum for those providers)
      const billedLocalSum = samples
        .filter(
          (s) =>
            (s.configId && billedConfigIds.has(s.configId)) ||
            billedProviderNames.has(s.providerName)
        )
        .reduce((a, s) => a + s.costUsd, 0)

      effectiveTotalCostUsd =
        Math.round((Math.max(providerBilledUsd, billedLocalSum) + nonBilledCloudUsd) * 1e6) / 1e6
    }

    return {
      totalRequests,
      failedRequests,
      localRequests,
      cloudRequests,
      totalInputTokens,
      totalOutputTokens,
      avgLatencyMs,
      localTrackedCostUsd,
      providerBilledUsd,
      effectiveTotalCostUsd,
      providerBilling,
      bySource,
      modelRows
    }
  }
}
