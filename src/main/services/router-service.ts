import { randomUUID } from 'node:crypto'
import type {
  ChatMessage,
  ChatTestResult,
  GenerationParams,
  MessageAttachmentInput,
  ProviderLocality,
  RegistryModelDTO,
  RejectedCandidateDTO,
  RoutedCandidateDTO,
  RoutingAttemptRecord,
  RoutingDecisionDTO,
  RoutingRuleDTO,
  RoutingRuleInput,
  StreamEvent,
  TaskCategory
} from '@shared/types'
import type { Db } from '../db/database'
import { ProviderError, toProviderError } from '../providers/errors'
import { inferTypeFromId } from '../providers/openai-compatible'
import type { ActivityService } from './activity-service'
import type { ModelRegistryService } from './model-registry-service'
import type { ProviderService } from './provider-service'
import type { SettingsService } from './settings-service'

interface RuleRow {
  id: string
  name: string
  enabled: number
  priority: number
  task_category: TaskCategory | null
  keyword_pattern: string | null
  min_context_tokens: number | null
  require_vision: number
  target_locality: ProviderLocality | null
  target_config_id: string | null
  target_model_id: string | null
  created_at: number
  updated_at: number
}

const CODE_EXT_RE = /\.(ts|tsx|js|jsx|py|rs|go|java|c|cpp|h|cs|sql|sh|ps1|rb|php|kt|swift)$/i
const PRIVATE_KEYWORDS_RE =
  /\b(private|confidential|nda|secret|hipaa|ssn|passport|local[- ]only|stay local|offline only|sensitive data)\b/i
const CODING_KEYWORDS_RE =
  /(```|\b(function|interface|class|typescript|javascript|python|rust|sql|regex|refactor|bug|stack trace|compile|exception|unit test|dockerfile|algorithm|api endpoint)\b)/i
const DOC_KEYWORDS_RE =
  /\b(summarize (this|these|the) (document|file|report|transcript|csv|json)|compare (these|both) (documents|files)|extract all)\b/i
const REASONING_KEYWORDS_RE =
  /\b(prove|theorem|trade-?offs?|architecture|step[- ]by[- ]step|root cause|derive|formalize|decision matrix|system design)\b/i

/** Rough ~4 chars/token heuristic for pre-flight context window & cost budgeting. */
export function estimateTokensFromText(text: string): number {
  if (!text) return 0
  return Math.max(1, Math.ceil(text.length / 4))
}

export function classifyTask(
  prompt: string,
  attachments: MessageAttachmentInput[],
  priorHistoryTokens = 0
): {
  taskCategory: TaskCategory
  complexity: 'low' | 'medium' | 'high'
  estimatedInputTokens: number
  requiresVision: boolean
} {
  const requiresVision = attachments.some((a) => a.kind === 'image')
  const attachmentTextTokens = attachments
    .filter((a) => a.kind === 'text')
    .reduce((sum, a) => sum + estimateTokensFromText(a.data), 0)
  const imageTokens = attachments.filter((a) => a.kind === 'image').length * 800
  const estimatedInputTokens =
    priorHistoryTokens + estimateTokensFromText(prompt) + attachmentTextTokens + imageTokens

  const hasCodeFile = attachments.some((a) => a.kind === 'text' && CODE_EXT_RE.test(a.name))

  let taskCategory: TaskCategory = 'simple'
  if (PRIVATE_KEYWORDS_RE.test(prompt)) {
    taskCategory = 'private'
  } else if (requiresVision) {
    taskCategory = 'vision'
  } else if (hasCodeFile || CODING_KEYWORDS_RE.test(prompt)) {
    taskCategory = 'coding'
  } else if (
    attachmentTextTokens > 1200 ||
    estimatedInputTokens > 3000 ||
    DOC_KEYWORDS_RE.test(prompt)
  ) {
    taskCategory = 'document'
  } else if (REASONING_KEYWORDS_RE.test(prompt) || prompt.trim().split(/\s+/).length > 140) {
    taskCategory = 'reasoning'
  }

  let complexity: 'low' | 'medium' | 'high' = 'low'
  if (
    taskCategory === 'reasoning' ||
    taskCategory === 'document' ||
    estimatedInputTokens > 2500
  ) {
    complexity = 'high'
  } else if (taskCategory !== 'simple' || estimatedInputTokens > 500) {
    complexity = 'medium'
  }

  return { taskCategory, complexity, estimatedInputTokens, requiresVision }
}

function estimateCandidateCostUsd(
  model: RegistryModelDTO,
  inputTokens: number,
  expectedOutputTokens: number
): number | null {
  if (model.locality === 'local') return 0
  if (
    !model.pricing ||
    model.pricing.inputPerMTok === null ||
    model.pricing.outputPerMTok === null
  ) {
    return null
  }
  const usd =
    (inputTokens / 1_000_000) * model.pricing.inputPerMTok +
    (expectedOutputTokens / 1_000_000) * model.pricing.outputPerMTok
  return Math.round(usd * 1e8) / 1e8
}

function isRetryableErrorCode(code: string): boolean {
  return code === 'network' || code === 'timeout' || code === 'rate_limit' || code === 'server'
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

export class RouterService {
  private readonly active = new Map<string, { cancelled: boolean; currentSubReqId: string | null }>()

  constructor(
    private readonly db: Db,
    private readonly providers: ProviderService,
    private readonly registry: ModelRegistryService,
    private readonly settings: SettingsService,
    private readonly activity: ActivityService
  ) {}

  /* ======================= User-Defined Routing Rules ======================= */

  private toRuleDTO(r: RuleRow): RoutingRuleDTO {
    return {
      id: r.id,
      name: r.name,
      enabled: r.enabled === 1,
      priority: r.priority,
      taskCategory: r.task_category,
      keywordPattern: r.keyword_pattern,
      minContextTokens: r.min_context_tokens,
      requireVision: r.require_vision === 1,
      targetLocality: r.target_locality,
      targetConfigId: r.target_config_id,
      targetModelId: r.target_model_id,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  listRules(): RoutingRuleDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM routing_rules ORDER BY priority ASC, created_at ASC')
      .all() as unknown as RuleRow[]
    return rows.map((r) => this.toRuleDTO(r))
  }

  private validateRuleInput(input: RoutingRuleInput): void {
    if (!input.name.trim()) throw new ProviderError('bad_request', 'Rule name is required.')
    if (input.keywordPattern && input.keywordPattern.trim()) {
      if (input.keywordPattern.length > 240) {
        throw new ProviderError('bad_request', 'Keyword pattern is too long (max 240 chars).')
      }
      try {
        new RegExp(input.keywordPattern, 'i')
      } catch (e) {
        throw new ProviderError(
          'bad_request',
          `Invalid keyword regular expression: ${(e as Error).message}`
        )
      }
    }
    if (!input.targetLocality && !input.targetConfigId) {
      throw new ProviderError(
        'bad_request',
        'Routing rule must specify either a target locality (local/cloud) or a target provider/model.'
      )
    }
  }

  createRule(input: RoutingRuleInput): RoutingRuleDTO {
    this.validateRuleInput(input)
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO routing_rules (
           id, name, enabled, priority, task_category, keyword_pattern, min_context_tokens,
           require_vision, target_locality, target_config_id, target_model_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name.trim(),
        input.enabled ? 1 : 0,
        input.priority,
        input.taskCategory,
        input.keywordPattern?.trim() || null,
        input.minContextTokens,
        input.requireVision ? 1 : 0,
        input.targetLocality,
        input.targetConfigId,
        input.targetModelId?.trim() || null,
        now,
        now
      )
    return this.getRule(id)
  }

  getRule(id: string): RoutingRuleDTO {
    const r = this.db.prepare('SELECT * FROM routing_rules WHERE id = ?').get(id) as
      | RuleRow
      | undefined
    if (!r) throw new ProviderError('not_found', 'Routing rule not found.')
    return this.toRuleDTO(r)
  }

  updateRule(id: string, input: RoutingRuleInput): RoutingRuleDTO {
    this.getRule(id)
    this.validateRuleInput(input)
    this.db
      .prepare(
        `UPDATE routing_rules
         SET name = ?, enabled = ?, priority = ?, task_category = ?, keyword_pattern = ?,
             min_context_tokens = ?, require_vision = ?, target_locality = ?,
             target_config_id = ?, target_model_id = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.name.trim(),
        input.enabled ? 1 : 0,
        input.priority,
        input.taskCategory,
        input.keywordPattern?.trim() || null,
        input.minContextTokens,
        input.requireVision ? 1 : 0,
        input.targetLocality,
        input.targetConfigId,
        input.targetModelId?.trim() || null,
        Date.now(),
        id
      )
    return this.getRule(id)
  }

  deleteRule(id: string): void {
    this.getRule(id)
    this.db.prepare('DELETE FROM routing_rules WHERE id = ?').run(id)
  }

  /* ==================== Historical Telemetry Lookup ==================== */

  private historicalLatencyMap(): Map<string, number> {
    const map = new Map<string, number>()
    const rows = this.db
      .prepare(
        `SELECT config_id, model_id, ROUND(AVG(latency_ms)) AS avg_ms FROM (
           SELECT config_id, model_id, latency_ms FROM messages
             WHERE role = 'assistant' AND status = 'complete' AND latency_ms IS NOT NULL
           UNION ALL
           SELECT config_id, model_id, latency_ms FROM comparison_results
             WHERE status = 'complete' AND latency_ms IS NOT NULL
         )
         WHERE config_id IS NOT NULL AND model_id IS NOT NULL
         GROUP BY config_id, model_id`
      )
      .all() as { config_id: string; model_id: string; avg_ms: number }[]
    for (const r of rows) {
      map.set(`${r.config_id}::${r.model_id}`, r.avg_ms)
    }
    return map
  }

  /* ========================== Routing Decision ========================== */

  decide(input: {
    prompt: string
    attachments?: MessageAttachmentInput[]
    priorHistoryTokens?: number
    expectedOutputTokens?: number
  }): RoutingDecisionDTO {
    const attachments = input.attachments ?? []
    const s = this.settings.get()
    const expectedOut =
      input.expectedOutputTokens ?? s.defaultMaxOutputTokens ?? 1024

    const classification = classifyTask(
      input.prompt,
      attachments,
      input.priorHistoryTokens ?? 0
    )

    // Evaluate enabled user-defined routing rules in priority order
    let matchedRule: RoutingRuleDTO | null = null
    for (const rule of this.listRules()) {
      if (!rule.enabled) continue
      if (rule.taskCategory && rule.taskCategory !== classification.taskCategory) continue
      if (rule.requireVision && !classification.requiresVision) continue
      if (
        rule.minContextTokens !== null &&
        classification.estimatedInputTokens < rule.minContextTokens
      ) {
        continue
      }
      if (rule.keywordPattern) {
        try {
          const re = new RegExp(rule.keywordPattern, 'i')
          if (!re.test(input.prompt)) continue
        } catch {
          continue
        }
      }
      matchedRule = rule
      break
    }

    // Privacy invariant: local-only mode, local-only router setting, 'private' task,
    // or a matched rule targeting 'local' strictly prohibits cloud candidates!
    const enforcedLocalOnly =
      s.localOnlyMode ||
      s.routerLocalityPreference === 'local-only' ||
      classification.taskCategory === 'private' ||
      matchedRule?.targetLocality === 'local'

    const requiredContext = classification.estimatedInputTokens + Math.min(expectedOut, 4096)
    const histLatency = this.historicalLatencyMap()
    const allModels = this.registry.listAll()
    const providersList = this.providers.list()
    const providerById = new Map(providersList.map((p) => [p.id, p]))

    // Also include synthetic defaultModel entries for enabled chat providers whose model list hasn't been fetched yet
    const seenKeys = new Set(allModels.map((m) => `${m.configId}::${m.modelId}`))
    const candidatesPool: RegistryModelDTO[] = [...allModels]
    for (const p of providersList) {
      if (p.enabled && p.defaultModel && !seenKeys.has(`${p.id}::${p.defaultModel}`)) {
        const inferredType = inferTypeFromId(p.defaultModel)
        const isSpeechOnlyServer =
          /:8880\b/i.test(p.baseUrl) ||
          /\b(kokoro|openedai-speech|speaches|faster-whisper|whisper-asr)\b/i.test(
            `${p.name} ${p.baseUrl}`
          )
        if (isSpeechOnlyServer || inferredType !== 'chat') {
          continue
        }
        candidatesPool.push({
          configId: p.id,
          providerKind: p.kind,
          providerName: p.name,
          providerEnabled: p.enabled,
          availability: p.status === 'ok' ? 'available' : p.status === 'error' ? 'unreachable' : 'untested',
          modelId: p.defaultModel,
          displayName: p.defaultModel,
          description: null,
          type: inferredType,
          contextWindow: null,
          maxOutputTokens: null,
          capabilities: { streaming: true, tools: null, vision: null, embedding: false, reasoning: null },
          reportedCapabilities: { streaming: true, tools: null, vision: null, embedding: false, reasoning: null },
          capabilityOverrides: {},
          contextWindowOverride: null,
          inputModalities: [],
          outputModalities: ['text'],
          pricing: null,
          locality: p.locality,
          favorite: false,
          hidden: false,
          hiddenOverride: null,
          isFree:
            p.locality === 'local' ||
            (p.kind === 'gemini' && p.params.freeTier === true) ||
            p.defaultModel.toLowerCase().endsWith(':free') ||
            p.defaultModel.toLowerCase() === 'openrouter/free',
          systemPromptId: null,
          details: {},
          fetchedAt: Date.now()
        })
      }
    }

    const rejected: RejectedCandidateDTO[] = []
    const scored: RoutedCandidateDTO[] = []

    for (const m of candidatesPool) {
      if (m.hidden) {
        rejected.push({
          configId: m.configId,
          providerName: m.providerName,
          modelId: m.modelId,
          locality: m.locality,
          reason: 'Hidden by user or OpenRouter free-only default'
        })
        continue
      }
      if (!m.providerEnabled) {
        rejected.push({
          configId: m.configId,
          providerName: m.providerName,
          modelId: m.modelId,
          locality: m.locality,
          reason: 'Provider configuration is disabled'
        })
        continue
      }
      if (m.type === 'embedding' || m.type === 'image' || m.type === 'audio' || m.type === 'other') {
        continue
      }
      if (s.routerLocalityPreference === 'free-only' && !m.isFree) {
        rejected.push({
          configId: m.configId,
          providerName: m.providerName,
          modelId: m.modelId,
          locality: m.locality,
          reason:
            m.providerKind === 'gemini'
              ? 'Excluded by Free & Local ($0) Only router mode (enable "AI Studio Free Tier" on Gemini if using a free key)'
              : 'Excluded by router Free & Local ($0) Only preference'
        })
        continue
      }
      if (s.localOnlyMode && providerById.get(m.configId)?.networkLocality === 'public') {
        rejected.push({
          configId: m.configId,
          providerName: m.providerName,
          modelId: m.modelId,
          locality: m.locality,
          reason: 'Excluded by Local-only Mode (public network address)'
        })
        continue
      }
      if (enforcedLocalOnly && m.locality === 'cloud') {
        rejected.push({
          configId: m.configId,
          providerName: m.providerName,
          modelId: m.modelId,
          locality: m.locality,
          reason: s.localOnlyMode
            ? 'Excluded by Local-only Mode'
            : classification.taskCategory === 'private'
              ? 'Excluded: private task stays strictly on local hardware'
              : matchedRule?.targetLocality === 'local'
                ? `Excluded by rule “${matchedRule.name}” (local-only)`
                : 'Excluded by router Local-only preference'
        })
        continue
      }
      if (matchedRule?.targetLocality === 'cloud' && m.locality !== 'cloud') {
        rejected.push({
          configId: m.configId,
          providerName: m.providerName,
          modelId: m.modelId,
          locality: m.locality,
          reason: `Excluded by rule “${matchedRule.name}” (cloud target)`
        })
        continue
      }
      if (classification.requiresVision && m.capabilities.vision === false) {
        rejected.push({
          configId: m.configId,
          providerName: m.providerName,
          modelId: m.modelId,
          locality: m.locality,
          reason: 'Does not support vision/image inputs'
        })
        continue
      }
      if (m.contextWindow !== null && m.contextWindow < requiredContext) {
        rejected.push({
          configId: m.configId,
          providerName: m.providerName,
          modelId: m.modelId,
          locality: m.locality,
          reason: `Context window (${m.contextWindow.toLocaleString()}) < required ~${requiredContext.toLocaleString()} tokens`
        })
        continue
      }

      const estCost = estimateCandidateCostUsd(
        m,
        classification.estimatedInputTokens,
        expectedOut
      )
      if (
        s.routerMaxCostUsd !== null &&
        estCost !== null &&
        estCost > s.routerMaxCostUsd
      ) {
        rejected.push({
          configId: m.configId,
          providerName: m.providerName,
          modelId: m.modelId,
          locality: m.locality,
          reason: `Estimated cost ~$${estCost.toFixed(5)} exceeds max cost limit $${s.routerMaxCostUsd}`
        })
        continue
      }

      // Compute multi-factor suitability score
      let score = 50
      const reasons: string[] = []

      // 1. User rule direct match
      if (matchedRule && matchedRule.targetConfigId === m.configId) {
        if (!matchedRule.targetModelId || matchedRule.targetModelId === m.modelId) {
          score += 120
          reasons.push(`Matched rule “${matchedRule.name}”`)
        }
      }

      // 2. Provider health & availability
      if (m.availability === 'available') {
        score += 20
        reasons.push('Verified online')
      } else if (m.availability === 'unreachable') {
        score -= 35
        reasons.push('Last health check failed')
      }

      // 3. User favorites & global default
      if (m.favorite) {
        score += 14
        reasons.push('Favorite model')
      }
      if (s.defaultConfigId === m.configId && s.defaultModelId === m.modelId) {
        score += 10
        reasons.push('Global preferred model')
      }

      // 4. Locality preference
      if (s.routerLocalityPreference === 'prefer-local' && m.locality === 'local') {
        score += 28
        reasons.push('Local hardware preferred')
      } else if (s.routerLocalityPreference === 'prefer-cloud' && m.locality === 'cloud') {
        score += 22
        reasons.push('Cloud API preferred')
      } else if (s.routerLocalityPreference === 'free-only' && m.isFree) {
        score += 24
        reasons.push(m.locality === 'local' ? 'Local ($0)' : 'Free ($0) model')
      } else if (enforcedLocalOnly && m.locality === 'local') {
        score += 30
        reasons.push('Local privacy boundary')
      }

      // 5. Task-specific capability & model family scoring
      const idLower = m.modelId.toLowerCase()
      switch (classification.taskCategory) {
        case 'simple': {
          if (estCost !== null && estCost <= 0.0008) {
            score += 18
            reasons.push(m.locality === 'local' ? 'Zero API cost' : 'Low token cost')
          }
          if (/\b(mini|nano|flash|haiku|small|1b|3b|4b|7b|8b)\b/.test(idLower)) {
            score += 16
            reasons.push('Fast lightweight tier for simple query')
          }
          break
        }
        case 'coding': {
          if (
            /(coder|codestral|sonnet|opus|gpt-4|gpt-5|o1|o3|o4|qwen2\.5|qwen3|deepseek|gemini-4|gemini-3\.8)/.test(
              idLower
            )
          ) {
            score += 24
            reasons.push('Strong programming model')
          }
          if (m.capabilities.tools === true) {
            score += 8
            reasons.push('Tool-capable')
          }
          if (m.contextWindow !== null && m.contextWindow >= 32000) {
            score += 8
          }
          break
        }
        case 'reasoning': {
          if (m.capabilities.reasoning === true || /(o1|o3|o4|r1|qwq|thinking|opus|sonnet|pro)/.test(idLower)) {
            score += 28
            reasons.push('Reasoning-capable model')
          }
          break
        }
        case 'document': {
          if (m.contextWindow !== null && m.contextWindow >= 128000) {
            score += 30
            reasons.push(`Large ${m.contextWindow.toLocaleString()} token context`)
          } else if (m.contextWindow !== null && m.contextWindow >= 32000) {
            score += 15
            reasons.push(`${m.contextWindow.toLocaleString()} token context`)
          }
          break
        }
        case 'vision': {
          if (m.capabilities.vision === true) {
            score += 35
            reasons.push('Confirmed vision support')
          } else {
            score -= 10
            reasons.push('Vision support unreported by server')
          }
          break
        }
        case 'private': {
          score += 25
          reasons.push('On-device / private execution')
          break
        }
      }

      // 6. Historical latency telemetry
      const obsLatency = histLatency.get(`${m.configId}::${m.modelId}`) ?? null
      if (obsLatency !== null) {
        if (s.routerMaxLatencyMs !== null && obsLatency > s.routerMaxLatencyMs) {
          score -= 25
          reasons.push(`Avg latency ${obsLatency} ms > target ${s.routerMaxLatencyMs} ms`)
        } else if (obsLatency < 2200) {
          score += 10
          reasons.push(`Fast avg response (${obsLatency} ms)`)
        }
      }

      scored.push({
        configId: m.configId,
        providerName: m.providerName,
        providerKind: m.providerKind,
        locality: m.locality,
        modelId: m.modelId,
        score,
        estimatedCostUsd: estCost,
        historicalLatencyMs: obsLatency,
        reasons
      })
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      const costA = a.estimatedCostUsd ?? 999
      const costB = b.estimatedCostUsd ?? 999
      if (costA !== costB) return costA - costB
      return a.modelId.localeCompare(b.modelId)
    })

    const primary = scored[0]
    if (!primary) {
      const hint = enforcedLocalOnly
        ? 'No eligible local model is available (Lokos never silently switches from local processing to a cloud provider). Start/configure Ollama or LM Studio, or adjust routing constraints.'
        : 'No eligible model matched your routing constraints (capabilities, context window, or max cost limit). Refresh models in Providers or relax router limits.'
      throw new ProviderError('config', hint)
    }

    // NON-NEGOTIABLE PRIVACY GUARANTEE:
    // If primary is local (or enforcedLocalOnly is true), fallback candidates MUST ALSO BE LOCAL.
    // Lokos will NEVER silently fall back from a local model to a cloud provider!
    const fallbacks = s.routerEnableFallback
      ? scored
          .slice(1)
          .filter((cand) =>
            primary.locality === 'local' || enforcedLocalOnly
              ? cand.locality === 'local'
              : true
          )
          .slice(0, 4)
      : []

    const summaryParts = [
      `Classified as ${classification.taskCategory} (${classification.complexity} complexity, ~${classification.estimatedInputTokens} input tok)`,
      matchedRule ? `rule “${matchedRule.name}”` : null,
      `selected ${primary.providerName} · ${primary.modelId} (${primary.locality})`,
      primary.reasons.slice(0, 2).join(', ')
    ].filter(Boolean)

    return {
      taskCategory: classification.taskCategory,
      complexity: classification.complexity,
      estimatedInputTokens: classification.estimatedInputTokens,
      requiresVision: classification.requiresVision,
      enforcedLocalOnly: enforcedLocalOnly || primary.locality === 'local',
      matchedRuleName: matchedRule?.name ?? null,
      summary: summaryParts.join(' → '),
      selected: primary,
      fallbacks,
      rejected: rejected.slice(0, 12)
    }
  }

  /* ================ Routed Execution with Retry & Safe Fallback ================ */

  async executeRoutedStream(
    requestId: string,
    decision: RoutingDecisionDTO,
    buildMessagesForCandidate: (configId: string, modelId: string) => ChatMessage[],
    params: GenerationParams,
    onCandidateStart: (cand: RoutedCandidateDTO) => void,
    onEvent: (e: StreamEvent) => void
  ): Promise<{
    winner: RoutedCandidateDTO
    result: ChatTestResult
    attempts: RoutingAttemptRecord[]
  }> {
    const s = this.settings.get()
    const chain: RoutedCandidateDTO[] = [decision.selected, ...decision.fallbacks]
    const maxRetries = Math.max(0, Math.min(3, s.routerMaxRetries))
    const retryDelay = Math.max(100, Math.min(10_000, s.routerRetryDelayMs))
    const timeoutLimit = s.routerMaxLatencyMs ?? undefined

    const state = { cancelled: false, currentSubReqId: null as string | null }
    this.active.set(requestId, state)

    const attempts: RoutingAttemptRecord[] = []
    let lastError: ProviderError | null = null

    try {
      for (const candidate of chain) {
        // Double-assert the privacy invariant at execution time!
        if (
          (decision.enforcedLocalOnly || decision.selected.locality === 'local') &&
          candidate.locality !== 'local'
        ) {
          continue
        }

        const totalTries = 1 + maxRetries
        for (let attempt = 1; attempt <= totalTries; attempt++) {
          if (state.cancelled) throw new ProviderError('cancelled', 'Request cancelled.')

          const subReqId = `${requestId}_c${attempts.length + 1}`
          state.currentSubReqId = subReqId
          let emittedAnyDelta = false

          try {
            const messages = buildMessagesForCandidate(candidate.configId, candidate.modelId)
            onCandidateStart(candidate)

            const res = await this.providers.streamMessages(
              subReqId,
              candidate.configId,
              candidate.modelId,
              messages,
              params,
              (ev) => {
                if (ev.type === 'delta') {
                  emittedAnyDelta = true
                  onEvent(ev)
                } else if (ev.type === 'usage' || ev.type === 'done') {
                  onEvent(ev)
                }
                // Suppress intermediate candidate 'error' events while fallbacks remain;
                // final error is emitted by caller if all candidates fail.
              },
              'router.turn',
              timeoutLimit
            )

            attempts.push({
              configId: candidate.configId,
              providerName: candidate.providerName,
              modelId: candidate.modelId,
              locality: candidate.locality,
              attemptNumber: attempt,
              ok: true,
              errorMessage: null
            })
            if (attempts.length > 1) {
              this.activity.record(
                'router.fallback',
                candidate.configId,
                true,
                `Router recovered on ${candidate.providerName} · ${candidate.modelId} (${candidate.locality}) after ${attempts.length - 1} failed attempt(s)`
              )
            }
            return { winner: candidate, result: res, attempts }
          } catch (e) {
            const pe = toProviderError(e)
            lastError = pe
            if (pe.code === 'cancelled' || state.cancelled) {
              throw new ProviderError('cancelled', 'Request cancelled.')
            }

            attempts.push({
              configId: candidate.configId,
              providerName: candidate.providerName,
              modelId: candidate.modelId,
              locality: candidate.locality,
              attemptNumber: attempt,
              ok: false,
              errorMessage: pe.message
            })

            // If partial tokens were already streamed to the UI, abort fallback so we never splice two models' prose.
            if (emittedAnyDelta) {
              throw pe
            }

            if (attempt < totalTries && isRetryableErrorCode(pe.code)) {
              await sleep(retryDelay)
              continue
            }
            // Move to next fallback candidate in chain
            break
          }
        }
      }

      const failSummary = attempts
        .map((a) => `${a.providerName}/${a.modelId} (#${a.attemptNumber}): ${a.errorMessage}`)
        .join(' | ')
      throw new ProviderError(
        lastError?.code ?? 'network',
        attempts.length > 1
          ? `All ${attempts.length} routed attempt(s) failed. ${failSummary}`
          : (lastError?.message ?? 'Routed execution failed.')
      )
    } finally {
      this.active.delete(requestId)
    }
  }

  cancel(requestId: string): boolean {
    const st = this.active.get(requestId)
    if (!st) return false
    st.cancelled = true
    if (st.currentSubReqId) this.providers.cancel(st.currentSubReqId)
    return true
  }
}
