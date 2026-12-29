import type {
  ActivityEventItem,
  ConversationItem,
  DashboardDateRange,
  DocumentItem,
  MessageItem
} from './client-vault'
import {
  DEFAULT_BASE_URLS,
  type CloudModelDTO,
  type CloudProviderKind,
  type ProviderDTO
} from './provider-types'

export interface ProviderCheckRecord {
  status: 'ok' | 'error'
  checkedAt: number
  latencyMs?: number
  modelCount?: number
  detail?: string
}

export type ProviderConnectionStatus =
  | 'connected'
  | 'disconnected'
  | 'auth_required'
  | 'error'

export interface ProviderFamilyOverviewCard {
  kind: CloudProviderKind
  label: string
  description: string
  isLocalFamily: boolean
  status: ProviderConnectionStatus
  statusLabel: 'Connected' | 'Disconnected' | 'Authentication required' | 'Connection error'
  localReachability: 'reachable' | 'unreachable' | 'untested' | null
  configuredInstances: ProviderDTO[]
  primaryProvider: ProviderDTO | null
  modelCount: number
  lastCheckedAt: number | null
  lastLatencyMs: number | null
  errorDetail: string | null
  defaultBaseUrl: string
}

export const PROVIDER_FAMILY_META: {
  kind: CloudProviderKind
  label: string
  description: string
  requiresApiKey: boolean
  isLocalFamily: boolean
}[] = [
  {
    kind: 'openai',
    label: 'OpenAI',
    description: 'GPT-4.1, GPT-4o, o3 & o4 reasoning models',
    requiresApiKey: true,
    isLocalFamily: false
  },
  {
    kind: 'gemini',
    label: 'Google Gemini',
    description: 'Gemini 2.5 Pro & Flash multimodal models',
    requiresApiKey: true,
    isLocalFamily: false
  },
  {
    kind: 'anthropic',
    label: 'Anthropic',
    description: 'Claude Opus, Sonnet & Haiku models',
    requiresApiKey: true,
    isLocalFamily: false
  },
  {
    kind: 'openrouter',
    label: 'OpenRouter',
    description: 'Unified router for 300+ cloud & free models',
    requiresApiKey: true,
    isLocalFamily: false
  },
  {
    kind: 'ollama',
    label: 'Ollama',
    description: 'Local open-weight models via Ollama runtime',
    requiresApiKey: false,
    isLocalFamily: true
  },
  {
    kind: 'lmstudio',
    label: 'LM Studio',
    description: 'Local GGUF / MLX inference server',
    requiresApiKey: false,
    isLocalFamily: true
  },
  {
    kind: 'openai-compatible',
    label: 'Custom OpenAI-Compatible',
    description: 'vLLM, Groq, Together, DeepSeek, or custom gateway',
    requiresApiKey: false,
    isLocalFamily: false
  }
]

export function isLocalProviderKind(kind?: string | null): boolean {
  return kind === 'ollama' || kind === 'lmstudio'
}

export function resolveProviderFamilyCards(
  providers: ProviderDTO[],
  models: CloudModelDTO[],
  checks: Record<string, ProviderCheckRecord>
): ProviderFamilyOverviewCard[] {
  return PROVIDER_FAMILY_META.map((meta) => {
    const instances = providers.filter((p) => p.kind === meta.kind)
    const primary = instances.find((p) => p.enabled) ?? instances[0] ?? null
    const familyModels = models.filter((m) =>
      instances.some((inst) => inst.id === m.providerId)
    )

    if (!primary) {
      return {
        kind: meta.kind,
        label: meta.label,
        description: meta.description,
        isLocalFamily: meta.isLocalFamily,
        status: 'disconnected',
        statusLabel: 'Disconnected',
        localReachability: meta.isLocalFamily ? 'untested' : null,
        configuredInstances: [],
        primaryProvider: null,
        modelCount: 0,
        lastCheckedAt: null,
        lastLatencyMs: null,
        errorDetail: null,
        defaultBaseUrl: DEFAULT_BASE_URLS[meta.kind]
      }
    }

    const check = checks[primary.id]
    const isLocal = meta.isLocalFamily || primary.locality === 'local'
    let status: ProviderConnectionStatus = 'connected'
    let statusLabel: ProviderFamilyOverviewCard['statusLabel'] = 'Connected'
    let localReachability: ProviderFamilyOverviewCard['localReachability'] = isLocal
      ? 'untested'
      : null

    if (!primary.enabled) {
      status = 'disconnected'
      statusLabel = 'Disconnected'
      if (isLocal) localReachability = 'untested'
    } else if (meta.requiresApiKey && !primary.hasKey) {
      status = 'auth_required'
      statusLabel = 'Authentication required'
    } else if (check?.status === 'error') {
      status = 'error'
      statusLabel = 'Connection error'
      if (isLocal) localReachability = 'unreachable'
    } else if (check?.status === 'ok' || familyModels.length > 0) {
      status = 'connected'
      statusLabel = 'Connected'
      if (isLocal) localReachability = 'reachable'
    } else {
      // Configured & enabled, awaiting first check
      status = isLocal ? 'disconnected' : 'connected'
      statusLabel = isLocal ? 'Disconnected' : 'Connected'
      if (isLocal) localReachability = 'untested'
    }

    return {
      kind: meta.kind,
      label: meta.label,
      description: meta.description,
      isLocalFamily: isLocal,
      status,
      statusLabel,
      localReachability,
      configuredInstances: instances,
      primaryProvider: primary,
      modelCount: check?.modelCount ?? familyModels.length,
      lastCheckedAt: check?.checkedAt ?? null,
      lastLatencyMs: check?.latencyMs ?? null,
      errorDetail: check?.status === 'error' ? (check.detail ?? 'Endpoint unreachable') : null,
      defaultBaseUrl: primary.baseUrl || DEFAULT_BASE_URLS[meta.kind]
    }
  })
}

export interface DailyAnalyticsBucket {
  dateKey: string
  label: string
  startMs: number
  userMessages: number
  assistantMessages: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  estimatedCostUsd: number
  avgLatencyMs: number | null
  avgFirstTokenMs: number | null
}

export interface ProviderSpendBreakdown {
  providerKey: string
  providerName: string
  providerKind: string
  locality: 'local' | 'cloud'
  requests: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  estimatedCostUsd: number
}

export interface ModelUsageBreakdown {
  key: string
  providerId: string | null
  providerName: string
  providerKind: string
  locality: 'local' | 'cloud'
  modelId: string
  requests: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  estimatedCostUsd: number
  avgLatencyMs: number | null
  avgFirstTokenMs: number | null
  avgTokensPerSec: number | null
  lastUsedAt: number
}

export interface WorkspaceAnalyticsSummary {
  dateRange: DashboardDateRange
  windowDays: number | null
  hasAnyData: boolean

  totalConversations: number
  allTimeConversations: number
  conversationsDeltaPct: number | null

  userMessagesSent: number
  recentMessages24h: number
  assistantResponses: number

  distinctModelsUsed: number
  mostFrequentModel: {
    modelId: string
    providerName: string
    requests: number
  } | null

  inputTokens: number
  outputTokens: number
  totalTokens: number
  avgTokensPerSec: number | null

  totalEstimatedCostUsd: number
  providerSpending: ProviderSpendBreakdown[]

  avgLatencyMs: number | null
  avgFirstTokenMs: number | null
  fastestModel: {
    modelId: string
    providerName: string
    avgLatencyMs: number
  } | null

  dailySeries: DailyAnalyticsBucket[]
  modelBreakdown: ModelUsageBreakdown[]
}

const DAY_MS = 24 * 60 * 60 * 1000

export function dateRangeToDays(range: DashboardDateRange): number | null {
  switch (range) {
    case '7d':
      return 7
    case '30d':
      return 30
    case '90d':
      return 90
    case 'all':
      return null
  }
}

function toLocalDayStart(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function formatDayKey(dayStartMs: number): string {
  const d = new Date(dayStartMs)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatShortDayLabel(dayStartMs: number): string {
  return new Date(dayStartMs).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric'
  })
}

export function computeWorkspaceAnalytics({
  conversations,
  messages,
  providers,
  dateRange,
  nowMs = Date.now()
}: {
  conversations: ConversationItem[]
  messages: MessageItem[]
  providers: ProviderDTO[]
  dateRange: DashboardDateRange
  nowMs?: number
}): WorkspaceAnalyticsSummary {
  const days = dateRangeToDays(dateRange)
  const todayStart = toLocalDayStart(nowMs)
  const cutoffMs = days !== null ? todayStart - (days - 1) * DAY_MS : 0
  const prevWindowStartMs = days !== null ? cutoffMs - days * DAY_MS : null

  const providerById = new Map(providers.map((p) => [p.id, p]))

  const activeConvs = conversations.filter((c) => !c.ephemeral)
  const convsInRange =
    days === null ? activeConvs : activeConvs.filter((c) => c.createdAt >= cutoffMs)

  let conversationsDeltaPct: number | null = null
  if (days !== null && prevWindowStartMs !== null) {
    const prevCount = activeConvs.filter(
      (c) => c.createdAt >= prevWindowStartMs && c.createdAt < cutoffMs
    ).length
    if (prevCount > 0) {
      conversationsDeltaPct = Math.round(((convsInRange.length - prevCount) / prevCount) * 100)
    }
  }

  const msgsInRange =
    days === null ? messages : messages.filter((m) => m.createdAt >= cutoffMs)

  const userMsgs = msgsInRange.filter((m) => m.role === 'user')
  const assistantMsgs = msgsInRange.filter((m) => m.role === 'assistant')
  const recentMessages24h = messages.filter(
    (m) => m.role === 'user' && m.createdAt >= nowMs - DAY_MS
  ).length

  let inputTokens = 0
  let outputTokens = 0
  let totalEstimatedCostUsd = 0
  let latencySum = 0
  let latencyCount = 0
  let ttftSum = 0
  let ttftCount = 0
  let throughputOutTokens = 0
  let throughputDurationSec = 0

  const providerMap = new Map<string, ProviderSpendBreakdown>()
  const modelMap = new Map<
    string,
    {
      providerId: string | null
      providerName: string
      providerKind: string
      locality: 'local' | 'cloud'
      modelId: string
      requests: number
      inputTokens: number
      outputTokens: number
      estimatedCostUsd: number
      latencySum: number
      latencyCount: number
      ttftSum: number
      ttftCount: number
      lastUsedAt: number
    }
  >()

  const resolveMessageLocality = (m: MessageItem): 'local' | 'cloud' => {
    if (m.providerId && providerById.has(m.providerId)) {
      return providerById.get(m.providerId)!.locality
    }
    return isLocalProviderKind(m.providerKind) ? 'local' : 'cloud'
  }

  const resolveMessageCost = (m: MessageItem, locality: 'local' | 'cloud'): number => {
    // Requirement 3: Local models must NEVER be assigned imaginary API costs.
    if (locality === 'local') return 0
    const raw = m.estimatedCostUsd
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return 0
    return raw
  }

  for (const m of assistantMsgs) {
    const locality = resolveMessageLocality(m)
    const inTok = Math.max(0, m.inputTokens ?? 0)
    const outTok = Math.max(0, m.outputTokens ?? 0)
    const cost = resolveMessageCost(m, locality)

    inputTokens += inTok
    outputTokens += outTok
    totalEstimatedCostUsd += cost

    if (typeof m.latencyMs === 'number' && m.latencyMs > 0) {
      latencySum += m.latencyMs
      latencyCount += 1
      if (outTok > 0) {
        throughputOutTokens += outTok
        throughputDurationSec += m.latencyMs / 1000
      }
    }
    if (typeof m.firstTokenMs === 'number' && m.firstTokenMs > 0) {
      ttftSum += m.firstTokenMs
      ttftCount += 1
    }

    const provObj = m.providerId ? providerById.get(m.providerId) : undefined
    const providerKind = provObj?.kind ?? m.providerKind ?? 'openai-compatible'
    const providerName = provObj?.name ?? m.providerName ?? 'AI Provider'
    const providerKey = m.providerId ?? `${providerKind}:${providerName}`

    const curProv = providerMap.get(providerKey) ?? {
      providerKey,
      providerName,
      providerKind,
      locality,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0
    }
    curProv.requests += 1
    curProv.inputTokens += inTok
    curProv.outputTokens += outTok
    curProv.totalTokens += inTok + outTok
    curProv.estimatedCostUsd += cost
    providerMap.set(providerKey, curProv)

    if (m.modelId) {
      const mKey = `${providerKey}::${m.modelId}`
      const curModel = modelMap.get(mKey) ?? {
        providerId: m.providerId ?? null,
        providerName,
        providerKind,
        locality,
        modelId: m.modelId,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        latencySum: 0,
        latencyCount: 0,
        ttftSum: 0,
        ttftCount: 0,
        lastUsedAt: m.createdAt
      }
      curModel.requests += 1
      curModel.inputTokens += inTok
      curModel.outputTokens += outTok
      curModel.estimatedCostUsd += cost
      if (typeof m.latencyMs === 'number' && m.latencyMs > 0) {
        curModel.latencySum += m.latencyMs
        curModel.latencyCount += 1
      }
      if (typeof m.firstTokenMs === 'number' && m.firstTokenMs > 0) {
        curModel.ttftSum += m.firstTokenMs
        curModel.ttftCount += 1
      }
      if (m.createdAt > curModel.lastUsedAt) {
        curModel.lastUsedAt = m.createdAt
      }
      modelMap.set(mKey, curModel)
    }
  }

  const modelBreakdown: ModelUsageBreakdown[] = Array.from(modelMap.entries())
    .map(([key, item]) => {
      const avgLat =
        item.latencyCount > 0 ? Math.round(item.latencySum / item.latencyCount) : null
      const avgTtft =
        item.ttftCount > 0 ? Math.round(item.ttftSum / item.ttftCount) : null
      const avgTps =
        item.latencySum > 0 && item.outputTokens > 0
          ? Number((item.outputTokens / (item.latencySum / 1000)).toFixed(1))
          : null
      return {
        key,
        providerId: item.providerId,
        providerName: item.providerName,
        providerKind: item.providerKind,
        locality: item.locality,
        modelId: item.modelId,
        requests: item.requests,
        inputTokens: item.inputTokens,
        outputTokens: item.outputTokens,
        totalTokens: item.inputTokens + item.outputTokens,
        estimatedCostUsd: item.estimatedCostUsd,
        avgLatencyMs: avgLat,
        avgFirstTokenMs: avgTtft,
        avgTokensPerSec: avgTps,
        lastUsedAt: item.lastUsedAt
      }
    })
    .sort((a, b) => b.requests - a.requests || b.totalTokens - a.totalTokens)

  const mostFrequentModel =
    modelBreakdown.length > 0
      ? {
          modelId: modelBreakdown[0]!.modelId,
          providerName: modelBreakdown[0]!.providerName,
          requests: modelBreakdown[0]!.requests
        }
      : null

  const modelsWithLatency = modelBreakdown.filter(
    (m): m is ModelUsageBreakdown & { avgLatencyMs: number } =>
      typeof m.avgLatencyMs === 'number' && m.avgLatencyMs > 0
  )
  modelsWithLatency.sort((a, b) => a.avgLatencyMs - b.avgLatencyMs)
  const fastestModel =
    modelsWithLatency.length > 0
      ? {
          modelId: modelsWithLatency[0]!.modelId,
          providerName: modelsWithLatency[0]!.providerName,
          avgLatencyMs: modelsWithLatency[0]!.avgLatencyMs
        }
      : null

  const providerSpending = Array.from(providerMap.values()).sort(
    (a, b) => b.estimatedCostUsd - a.estimatedCostUsd || b.totalTokens - a.totalTokens
  )

  // Build daily time-series buckets
  let seriesDays = days ?? 14
  if (days === null && msgsInRange.length > 0) {
    const earliest = msgsInRange.reduce(
      (min, m) => (m.createdAt < min ? m.createdAt : min),
      msgsInRange[0]!.createdAt
    )
    const spanDays = Math.floor((todayStart - toLocalDayStart(earliest)) / DAY_MS) + 1
    seriesDays = Math.min(90, Math.max(7, spanDays))
  }

  const seriesStartDay = todayStart - (seriesDays - 1) * DAY_MS
  const bucketByKey = new Map<
    string,
    DailyAnalyticsBucket & {
      _latSum: number
      _latCount: number
      _ttftSum: number
      _ttftCount: number
    }
  >()

  for (let i = 0; i < seriesDays; i++) {
    const dayStart = seriesStartDay + i * DAY_MS
    const key = formatDayKey(dayStart)
    bucketByKey.set(key, {
      dateKey: key,
      label: formatShortDayLabel(dayStart),
      startMs: dayStart,
      userMessages: 0,
      assistantMessages: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      avgLatencyMs: null,
      avgFirstTokenMs: null,
      _latSum: 0,
      _latCount: 0,
      _ttftSum: 0,
      _ttftCount: 0
    })
  }

  for (const m of msgsInRange) {
    const dayKey = formatDayKey(toLocalDayStart(m.createdAt))
    const bucket = bucketByKey.get(dayKey)
    if (!bucket) continue
    if (m.role === 'user') {
      bucket.userMessages += 1
    } else {
      const locality = resolveMessageLocality(m)
      const inTok = Math.max(0, m.inputTokens ?? 0)
      const outTok = Math.max(0, m.outputTokens ?? 0)
      const cost = resolveMessageCost(m, locality)
      bucket.assistantMessages += 1
      bucket.inputTokens += inTok
      bucket.outputTokens += outTok
      bucket.totalTokens += inTok + outTok
      bucket.estimatedCostUsd += cost
      if (typeof m.latencyMs === 'number' && m.latencyMs > 0) {
        bucket._latSum += m.latencyMs
        bucket._latCount += 1
      }
      if (typeof m.firstTokenMs === 'number' && m.firstTokenMs > 0) {
        bucket._ttftSum += m.firstTokenMs
        bucket._ttftCount += 1
      }
    }
  }

  const dailySeries: DailyAnalyticsBucket[] = Array.from(bucketByKey.values()).map((b) => ({
    dateKey: b.dateKey,
    label: b.label,
    startMs: b.startMs,
    userMessages: b.userMessages,
    assistantMessages: b.assistantMessages,
    inputTokens: b.inputTokens,
    outputTokens: b.outputTokens,
    totalTokens: b.totalTokens,
    estimatedCostUsd: b.estimatedCostUsd,
    avgLatencyMs: b._latCount > 0 ? Math.round(b._latSum / b._latCount) : null,
    avgFirstTokenMs: b._ttftCount > 0 ? Math.round(b._ttftSum / b._ttftCount) : null
  }))

  const hasAnyData =
    activeConvs.length > 0 || userMsgs.length > 0 || assistantMsgs.length > 0

  return {
    dateRange,
    windowDays: days,
    hasAnyData,
    totalConversations: convsInRange.length,
    allTimeConversations: activeConvs.length,
    conversationsDeltaPct,
    userMessagesSent: userMsgs.length,
    recentMessages24h,
    assistantResponses: assistantMsgs.length,
    distinctModelsUsed: modelBreakdown.length,
    mostFrequentModel,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    avgTokensPerSec:
      throughputDurationSec > 0 && throughputOutTokens > 0
        ? Number((throughputOutTokens / throughputDurationSec).toFixed(1))
        : null,
    totalEstimatedCostUsd,
    providerSpending,
    avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : null,
    avgFirstTokenMs: ttftCount > 0 ? Math.round(ttftSum / ttftCount) : null,
    fastestModel,
    dailySeries,
    modelBreakdown
  }
}

/**
 * Merges explicitly recorded ActivityEventItem timeline entries with real
 * timestamps from existing user conversations & documents (for accounts created
 * prior to activity event tracking), sorted newest-first without duplicates.
 */
export function buildRealActivityTimeline({
  activities,
  conversations,
  documents,
  limit = 25
}: {
  activities: ActivityEventItem[]
  conversations: ConversationItem[]
  documents: DocumentItem[]
  limit?: number
}): ActivityEventItem[] {
  const combined: ActivityEventItem[] = [...activities]
  const hasConvActivity = activities.some((a) => a.kind === 'conversation.created')
  const hasDocActivity = activities.some((a) => a.kind === 'document.uploaded')

  if (!hasConvActivity) {
    for (const c of conversations.slice(0, 10)) {
      combined.push({
        id: `derived_conv_${c.id}`,
        kind: 'conversation.created',
        title: `Conversation started: ${c.title}`,
        detail: c.modelId ? `Model: ${c.modelId}` : undefined,
        createdAt: c.createdAt
      })
    }
  }

  if (!hasDocActivity) {
    for (const d of documents.slice(0, 6)) {
      combined.push({
        id: `derived_doc_${d.id}`,
        kind: 'document.uploaded',
        title: `Document saved: ${d.name}`,
        detail: `${d.content.length.toLocaleString()} chars`,
        createdAt: d.createdAt
      })
    }
  }

  return combined.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)
}

export function formatRelativeTime(ts: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000))
  if (diffSec < 45) return 'Just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDays = Math.floor(diffHr / 24)
  if (diffDays < 7) return `${diffDays}d ago`
  return new Date(ts).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric'
  })
}

export function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`
  return n.toLocaleString()
}

export function formatEstimatedUsd(usd: number): string {
  if (usd <= 0) return '$0.00'
  if (usd < 0.01) return `$${usd.toFixed(4)}`
  return `$${usd.toFixed(2)}`
}
