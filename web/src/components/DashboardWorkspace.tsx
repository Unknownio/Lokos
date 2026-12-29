'use client'

import clsx from 'clsx'
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Columns2,
  Cpu,
  Database,
  DollarSign,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  HardDrive,
  Library,
  Loader2,
  MessageSquare,
  Pin,
  PlugZap,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Wrench,
  X,
  Zap
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  DEFAULT_DASHBOARD_PREFS,
  DEFAULT_DASHBOARD_WIDGET_ORDER,
  type ActivityEventItem,
  type CloudSettings,
  type ConversationItem,
  type DashboardDateRange,
  type DashboardPreferences,
  type DashboardWidgetId,
  type DefaultLanding,
  type DocumentItem,
  type MessageItem
} from '@/lib/client-vault'
import type {
  CloudModelDTO,
  CloudProviderKind,
  ProviderDTO
} from '@/lib/provider-types'
import {
  buildRealActivityTimeline,
  computeWorkspaceAnalytics,
  formatCompactTokens,
  formatEstimatedUsd,
  formatRelativeTime,
  resolveProviderFamilyCards,
  type ProviderCheckRecord
} from '@/lib/workspace-analytics'
import {
  DateRangeSegmentedControl,
  InteractiveUsageCharts
} from './InteractiveUsageCharts'
import { modelKey } from './ModelSelectorPopover'
import { ProviderLogo } from './ProviderLogo'
import type { ActiveWorkspaceView } from './WorkspaceSidebar'

interface DashboardStatusApiPayload {
  status: 'healthy' | 'degraded'
  backend: { ok: boolean; checkedAt: number }
  database: { ok: boolean; latencyMs: number }
  providers: {
    configuredCount: number
    enabledCount: number
    localConfiguredCount: number
    authRequiredCount: number
  }
}

const WIDGET_LABELS: Record<DashboardWidgetId, { title: string; description: string }> = {
  stats: {
    title: 'Statistics Overview',
    description: 'Conversations, messages, models used, token usage, estimated spend & latency'
  },
  quickActions: {
    title: 'Quick Actions Panel',
    description: 'Compact one-click launchers for core workspace tools'
  },
  recentConversations: {
    title: 'Recent Conversations',
    description: 'Latest active threads with inline rename, pin, archive & delete'
  },
  providers: {
    title: 'Connected AI Providers',
    description: 'Live status, model counts & connection testing across all 7 provider families'
  },
  models: {
    title: 'Your Models',
    description: 'Favorites & recently used models with search, locality & capability filters'
  },
  usageAnalytics: {
    title: 'Usage Analytics Preview',
    description: 'Interactive charts for daily messages, tokens, spend, distribution & latency'
  },
  systemStatus: {
    title: 'System & Model Status',
    description: 'Backend API, database health, local server reachability & active model'
  },
  activityFeed: {
    title: 'Workspace Activity Feed',
    description: 'Chronological timeline of real recorded events in your account'
  }
}

function getTimeOfDayGreeting(now = new Date()): string {
  const hr = now.getHours()
  if (hr < 5) return 'Good evening'
  if (hr < 12) return 'Good morning'
  if (hr < 18) return 'Good afternoon'
  return 'Good evening'
}

export function DashboardWorkspace({
  username,
  settings,
  conversations,
  messages,
  documents,
  activities,
  providers,
  models,
  providerChecks,
  selectedProviderId,
  selectedModelId,
  onUpdateSettings,
  onNavigateView,
  onNewChat,
  onStartChatWithModel,
  onSelectConversation,
  onRenameConversation,
  onPinConversation,
  onArchiveConversation,
  onDeleteConversation,
  onConfigureProviderKind,
  onTestProvider,
  onToggleFavoriteModel
}: {
  username: string
  settings: CloudSettings
  conversations: ConversationItem[]
  messages: MessageItem[]
  documents: DocumentItem[]
  activities: ActivityEventItem[]
  providers: ProviderDTO[]
  models: CloudModelDTO[]
  providerChecks: Record<string, ProviderCheckRecord>
  selectedProviderId: string
  selectedModelId: string
  onUpdateSettings: (patch: Partial<CloudSettings>) => void
  onNavigateView: (view: ActiveWorkspaceView) => void
  onNewChat: () => void
  onStartChatWithModel: (providerId: string, modelId: string) => void
  onSelectConversation: (id: string) => void
  onRenameConversation: (id: string, title: string) => void
  onPinConversation: (id: string, pinned: boolean) => void
  onArchiveConversation: (id: string, archived: boolean) => void
  onDeleteConversation: (id: string) => void
  onConfigureProviderKind: (kind?: CloudProviderKind | null) => void
  onTestProvider: (provider: ProviderDTO) => Promise<{ ok: boolean; detail: string }>
  onToggleFavoriteModel: (key: string) => void
}) {
  const prefs: DashboardPreferences = useMemo(() => {
    const raw = settings.dashboardPrefs
    if (!raw) return DEFAULT_DASHBOARD_PREFS
    const seen = new Set(raw.widgetOrder)
    const completeOrder: DashboardWidgetId[] = [
      ...raw.widgetOrder.filter((w) => w in WIDGET_LABELS),
      ...DEFAULT_DASHBOARD_WIDGET_ORDER.filter((w) => !seen.has(w))
    ]
    return {
      widgetOrder: completeOrder,
      hiddenWidgets: raw.hiddenWidgets ?? [],
      dateRange: raw.dateRange ?? '30d'
    }
  }, [settings.dashboardPrefs])

  const [customizeOpen, setCustomizeOpen] = useState(false)
  const [greeting, setGreeting] = useState(() => getTimeOfDayGreeting())
  const [testingProvId, setTestingProvId] = useState<string | null>(null)

  // Recent Conversations inline state
  const [renamingConvId, setRenamingConvId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmDeleteConvId, setConfirmDeleteConvId] = useState<string | null>(null)

  // Your Models filters
  const [modelSearch, setModelSearch] = useState('')
  const [modelProviderFilter, setModelProviderFilter] = useState<string>('all')
  const [modelLocalityFilter, setModelLocalityFilter] = useState<'all' | 'cloud' | 'local'>('all')
  const [showAllConfiguredModels, setShowAllConfiguredModels] = useState(false)

  // Live backend/DB status
  const [sysStatus, setSysStatus] = useState<DashboardStatusApiPayload | null>(null)
  const [sysChecking, setSysChecking] = useState(false)
  const [sysError, setSysError] = useState<string | null>(null)

  useEffect(() => {
    setGreeting(getTimeOfDayGreeting())
    const timer = window.setInterval(() => setGreeting(getTimeOfDayGreeting()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const fetchSystemStatus = useCallback(async () => {
    setSysChecking(true)
    setSysError(null)
    try {
      const res = await fetch('/api/dashboard/status', { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as DashboardStatusApiPayload
      setSysStatus(data)
    } catch {
      setSysError('Backend status check unreachable')
    } finally {
      setSysChecking(false)
    }
  }, [])

  useEffect(() => {
    void fetchSystemStatus()
  }, [fetchSystemStatus, providers.length])

  const updatePrefs = (patch: Partial<DashboardPreferences>) => {
    onUpdateSettings({
      dashboardPrefs: {
        ...prefs,
        ...patch
      }
    })
  }

  const setDateRange = (dateRange: DashboardDateRange) => {
    updatePrefs({ dateRange })
  }

  const analytics = useMemo(
    () =>
      computeWorkspaceAnalytics({
        conversations,
        messages,
        providers,
        dateRange: prefs.dateRange
      }),
    [conversations, messages, providers, prefs.dateRange]
  )

  const providerCards = useMemo(
    () => resolveProviderFamilyCards(providers, models, providerChecks),
    [providers, models, providerChecks]
  )

  // Last message snippet map per conversation
  const lastMsgByConv = useMemo(() => {
    const map = new Map<
      string,
      { preview: string; modelId: string | null; providerName: string | null; providerKind: string | null }
    >()
    for (const m of messages) {
      const existing = map.get(m.conversationId)
      if (!existing || m.createdAt >= 0) {
        map.set(m.conversationId, {
          preview: m.content.replace(/<(think|thought)>[\s\S]*?<\/\1>/gi, '').replace(/\s+/g, ' ').trim(),
          modelId: m.modelId ?? existing?.modelId ?? null,
          providerName: m.providerName ?? existing?.providerName ?? null,
          providerKind: m.providerKind ?? existing?.providerKind ?? null
        })
      }
    }
    return map
  }, [messages])

  const recentConversations = useMemo(
    () =>
      conversations
        .filter((c) => !c.archived)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 6),
    [conversations]
  )

  // Build "Your Models" list (Favorites + Recently Used + Used in Analytics, or all configured if toggled/searched)
  const modelLastUsedMap = useMemo(() => {
    const map = new Map<string, number>()
    for (const m of messages) {
      if (m.role === 'assistant' && m.providerId && m.modelId) {
        const k = modelKey({ providerId: m.providerId, modelId: m.modelId })
        const cur = map.get(k) ?? 0
        if (m.createdAt > cur) map.set(k, m.createdAt)
      }
    }
    return map
  }, [messages])

  const filteredYourModels = useMemo(() => {
    const favSet = new Set(settings.favoriteModels)
    const recentSet = new Set(settings.recentModels)
    const q = modelSearch.trim().toLowerCase()

    const basePool = models.filter((m) => {
      const k = modelKey(m)
      const isPersonal = favSet.has(k) || recentSet.has(k) || modelLastUsedMap.has(k)
      if (!showAllConfiguredModels && !q && (favSet.size > 0 || recentSet.size > 0 || modelLastUsedMap.size > 0)) {
        return isPersonal
      }
      return true
    })

    const effectivePool = basePool.length > 0 ? basePool : models.slice(0, 8)

    return effectivePool
      .filter((m) => {
        if (modelProviderFilter !== 'all' && m.providerKind !== modelProviderFilter) return false
        if (modelLocalityFilter !== 'all' && m.locality !== modelLocalityFilter) return false
        if (q) {
          return (
            m.displayName.toLowerCase().includes(q) ||
            m.modelId.toLowerCase().includes(q) ||
            m.providerName.toLowerCase().includes(q)
          )
        }
        return true
      })
      .sort((a, b) => {
        const ka = modelKey(a)
        const kb = modelKey(b)
        const fa = favSet.has(ka) ? 1 : 0
        const fb = favSet.has(kb) ? 1 : 0
        if (fa !== fb) return fb - fa
        const la = modelLastUsedMap.get(ka) ?? 0
        const lb = modelLastUsedMap.get(kb) ?? 0
        return lb - la
      })
      .slice(0, 12)
  }, [
    modelLastUsedMap,
    modelLocalityFilter,
    modelProviderFilter,
    modelSearch,
    models,
    settings.favoriteModels,
    settings.recentModels,
    showAllConfiguredModels
  ])

  const activityTimeline = useMemo(
    () =>
      buildRealActivityTimeline({
        activities,
        conversations,
        documents,
        limit: 12
      }),
    [activities, conversations, documents]
  )

  const activeModelObj = useMemo(
    () =>
      models.find(
        (m) => m.providerId === selectedProviderId && m.modelId === selectedModelId
      ) ?? null,
    [models, selectedModelId, selectedProviderId]
  )

  const visibleWidgets = useMemo(
    () => prefs.widgetOrder.filter((id) => !prefs.hiddenWidgets.includes(id)),
    [prefs.hiddenWidgets, prefs.widgetOrder]
  )

  const moveWidget = (id: DashboardWidgetId, dir: -1 | 1) => {
    const idx = prefs.widgetOrder.indexOf(id)
    if (idx < 0) return
    const nextIdx = idx + dir
    if (nextIdx < 0 || nextIdx >= prefs.widgetOrder.length) return
    const copy = [...prefs.widgetOrder]
    const [item] = copy.splice(idx, 1)
    copy.splice(nextIdx, 0, item!)
    updatePrefs({ widgetOrder: copy })
  }

  const toggleWidgetVisibility = (id: DashboardWidgetId) => {
    const hidden = prefs.hiddenWidgets.includes(id)
      ? prefs.hiddenWidgets.filter((x) => x !== id)
      : [...prefs.hiddenWidgets, id]
    updatePrefs({ hiddenWidgets: hidden })
  }

  const renderWidget = (widgetId: DashboardWidgetId) => {
    switch (widgetId) {
      /* ==================== 3. STATISTICS OVERVIEW ==================== */
      case 'stats': {
        return (
          <section key="stats" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-[12px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                  Workspace Overview
                </h3>
                {settings.nerdMode && (
                  <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.25 font-mono text-[10px] text-[var(--accent)]">
                    NERD TELEMETRY
                  </span>
                )}
              </div>
              <DateRangeSegmentedControl value={prefs.dateRange} onChange={setDateRange} />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {/* Card 1: Total Conversations */}
              <div
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4 transition-colors hover:border-[var(--border-strong)]"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <div className="flex items-center justify-between text-[12px] text-[var(--fg-muted)]">
                  <span>Total Conversations</span>
                  <MessageSquare className="h-3.75 w-3.75 text-[var(--accent)]" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-mono text-[24px] font-semibold tracking-tight text-[var(--fg-primary)]">
                    {analytics.totalConversations.toLocaleString()}
                  </span>
                  {analytics.conversationsDeltaPct !== null && (
                    <span
                      className={clsx(
                        'rounded px-1.5 py-0.25 font-mono text-[11px] font-medium',
                        analytics.conversationsDeltaPct >= 0
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-rose-500/15 text-rose-400'
                      )}
                    >
                      {analytics.conversationsDeltaPct >= 0 ? '+' : ''}
                      {analytics.conversationsDeltaPct}%
                    </span>
                  )}
                </div>
                <div className="mt-1 text-[11.5px] text-[var(--fg-muted)]">
                  {analytics.allTimeConversations === 0
                    ? 'No conversations created yet'
                    : prefs.dateRange === 'all'
                      ? `${analytics.allTimeConversations.toLocaleString()} lifetime threads`
                      : `${analytics.allTimeConversations.toLocaleString()} total all-time`}
                </div>
              </div>

              {/* Card 2: Messages Sent */}
              <div
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4 transition-colors hover:border-[var(--border-strong)]"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <div className="flex items-center justify-between text-[12px] text-[var(--fg-muted)]">
                  <span>Messages Sent</span>
                  <Sparkles className="h-3.75 w-3.75 text-[var(--accent)]" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-mono text-[24px] font-semibold tracking-tight text-[var(--fg-primary)]">
                    {analytics.userMessagesSent.toLocaleString()}
                  </span>
                  <span className="text-[11.5px] text-[var(--fg-muted)]">
                    ({analytics.assistantResponses.toLocaleString()} AI replies)
                  </span>
                </div>
                <div className="mt-1 text-[11.5px] text-[var(--fg-muted)]">
                  {analytics.userMessagesSent === 0
                    ? 'Start a chat to record message activity'
                    : `${analytics.recentMessages24h.toLocaleString()} sent in the last 24h`}
                </div>
              </div>

              {/* Card 3: Models Used */}
              <div
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4 transition-colors hover:border-[var(--border-strong)]"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <div className="flex items-center justify-between text-[12px] text-[var(--fg-muted)]">
                  <span>Models Used</span>
                  <Cpu className="h-3.75 w-3.75 text-[var(--accent)]" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-mono text-[24px] font-semibold tracking-tight text-[var(--fg-primary)]">
                    {analytics.distinctModelsUsed}
                  </span>
                  <span className="text-[11.5px] text-[var(--fg-muted)]">
                    of {models.length} available
                  </span>
                </div>
                <div className="mt-1 truncate text-[11.5px] text-[var(--fg-muted)]">
                  {analytics.mostFrequentModel
                    ? `Top: ${analytics.mostFrequentModel.modelId} (${analytics.mostFrequentModel.requests}×)`
                    : 'No model invocations recorded yet'}
                </div>
              </div>

              {/* Card 4: API Usage (Tokens) */}
              <div
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4 transition-colors hover:border-[var(--border-strong)]"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <div className="flex items-center justify-between text-[12px] text-[var(--fg-muted)]">
                  <span>API Token Usage</span>
                  <Activity className="h-3.75 w-3.75 text-[var(--accent)]" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-mono text-[24px] font-semibold tracking-tight text-[var(--fg-primary)]">
                    {formatCompactTokens(analytics.totalTokens)}
                  </span>
                  {settings.nerdMode && analytics.avgTokensPerSec !== null && (
                    <span className="font-mono text-[11px] text-[var(--accent)]">
                      {analytics.avgTokensPerSec} tok/s
                    </span>
                  )}
                </div>
                <div className="mt-1 font-mono text-[11px] text-[var(--fg-muted)]">
                  {analytics.totalTokens === 0
                    ? '0 input · 0 output tokens'
                    : `In ${formatCompactTokens(analytics.inputTokens)} · Out ${formatCompactTokens(
                        analytics.outputTokens
                      )}`}
                </div>
              </div>

              {/* Card 5: Estimated Spending */}
              <div
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4 transition-colors hover:border-[var(--border-strong)]"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <div className="flex items-center justify-between text-[12px] text-[var(--fg-muted)]">
                  <span>Estimated API Spend</span>
                  <DollarSign className="h-3.75 w-3.75 text-[var(--accent)]" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-mono text-[24px] font-semibold tracking-tight text-[var(--fg-primary)]">
                    {formatEstimatedUsd(analytics.totalEstimatedCostUsd)}
                  </span>
                  <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-0.25 text-[10px] text-[var(--fg-muted)]">
                    ESTIMATE
                  </span>
                </div>
                <div className="mt-1 truncate text-[11px] text-[var(--fg-muted)]">
                  {analytics.providerSpending.length === 0
                    ? 'Est. from token rates (not provider invoice) · Local $0'
                    : analytics.providerSpending
                        .slice(0, 2)
                        .map(
                          (p) =>
                            `${p.providerName}: ${
                              p.locality === 'local' ? '$0 (Local)' : formatEstimatedUsd(p.estimatedCostUsd)
                            }`
                        )
                        .join(' · ')}
                </div>
              </div>

              {/* Card 6: Average Response Time */}
              <div
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4 transition-colors hover:border-[var(--border-strong)]"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <div className="flex items-center justify-between text-[12px] text-[var(--fg-muted)]">
                  <span>Average Response Time</span>
                  <Zap className="h-3.75 w-3.75 text-[var(--accent)]" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="font-mono text-[24px] font-semibold tracking-tight text-[var(--fg-primary)]">
                    {analytics.avgLatencyMs !== null
                      ? `${analytics.avgLatencyMs.toLocaleString()} ms`
                      : '—'}
                  </span>
                  {settings.nerdMode && analytics.avgFirstTokenMs !== null && (
                    <span className="font-mono text-[11px] text-[var(--fg-secondary)]">
                      TTFT {analytics.avgFirstTokenMs}ms
                    </span>
                  )}
                </div>
                <div className="mt-1 truncate text-[11.5px] text-[var(--fg-muted)]">
                  {analytics.fastestModel
                    ? `Fastest: ${analytics.fastestModel.modelId} (${analytics.fastestModel.avgLatencyMs} ms)`
                    : 'No response timings recorded yet'}
                </div>
              </div>
            </div>
          </section>
        )
      }

      /* ==================== 8. QUICK ACTIONS PANEL ==================== */
      case 'quickActions': {
        const actions: {
          id: string
          title: string
          subtitle: string
          icon: React.ComponentType<{ className?: string }>
          onClick: () => void
        }[] = [
          {
            id: 'qa_chat',
            title: 'New Conversation',
            subtitle: 'Start a fresh multi-provider thread',
            icon: MessageSquare,
            onClick: onNewChat
          },
          {
            id: 'qa_compare',
            title: 'Compare Models',
            subtitle: 'Stream 2–4 models side by side',
            icon: Columns2,
            onClick: () => onNavigateView('compare')
          },
          {
            id: 'qa_upload',
            title: 'Upload Document',
            subtitle: 'Attach specs, code, or notes',
            icon: Upload,
            onClick: () => onNavigateView('documents')
          },
          {
            id: 'qa_agent',
            title: 'Create AI Agent',
            subtitle: 'Custom role, tools & knowledge',
            icon: Bot,
            onClick: () => onNavigateView('agents')
          },
          {
            id: 'qa_provider',
            title: 'Add AI Provider',
            subtitle: 'Cloud APIs or local runtimes',
            icon: PlugZap,
            onClick: () => onConfigureProviderKind(null)
          },
          {
            id: 'qa_models',
            title: 'Explore Models',
            subtitle: 'Search & favorite capabilities',
            icon: Library,
            onClick: () => onNavigateView('models')
          }
        ]

        return (
          <section key="quickActions" className="space-y-2.5">
            <h3 className="text-[12px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
              Quick Actions
            </h3>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
              {actions.map((act) => {
                const Icon = act.icon
                return (
                  <button
                    key={act.id}
                    type="button"
                    onClick={act.onClick}
                    className="group flex flex-col items-start justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3 text-left transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                    style={{ borderRadius: 'var(--radius-md)' }}
                  >
                    <div className="flex h-7.5 w-7.5 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--accent)] transition-transform group-hover:scale-105">
                      <Icon className="h-3.75 w-3.75" />
                    </div>
                    <div className="mt-2.5">
                      <div className="text-[12.5px] font-semibold text-[var(--fg-primary)]">
                        {act.title}
                      </div>
                      <div className="mt-0.5 line-clamp-1 text-[11px] text-[var(--fg-muted)]">
                        {act.subtitle}
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        )
      }

      /* ==================== 4. RECENT CONVERSATIONS ==================== */
      case 'recentConversations': {
        return (
          <section key="recentConversations" className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[12px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                Recent Conversations
              </h3>
              <button
                type="button"
                onClick={() => onNavigateView('conversations')}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
              >
                <span>View all conversations</span>
                <ArrowRight className="h-3.25 w-3.25" />
              </button>
            </div>

            {recentConversations.length === 0 ? (
              <div
                className="flex flex-col items-center justify-center border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/30 px-4 py-10 text-center"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <MessageSquare className="mb-2 h-6 w-6 text-[var(--fg-muted)] opacity-55" />
                <div className="text-[13px] font-medium text-[var(--fg-primary)]">
                  No conversations yet
                </div>
                <p className="mt-0.5 max-w-sm text-[12px] text-[var(--fg-muted)]">
                  Start your first conversation with any cloud or local model — everything is
                  encrypted end-to-end.
                </p>
                <button
                  type="button"
                  onClick={onNewChat}
                  className="mt-3.5 inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3.5 text-[12px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] cursor-pointer"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Start a New Chat
                </button>
              </div>
            ) : (
              <div
                className="divide-y divide-[var(--border-hairline)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                {recentConversations.map((c) => {
                  const meta = lastMsgByConv.get(c.id)
                  const prov = providers.find((p) => p.id === c.providerId)
                  const provKind = prov?.kind ?? meta?.providerKind ?? 'openai-compatible'
                  const provName = prov?.name ?? meta?.providerName ?? 'Workspace'
                  const modelLabel = c.modelId ?? meta?.modelId ?? 'Ready'
                  const isRenaming = renamingConvId === c.id
                  const isConfirmDelete = confirmDeleteConvId === c.id

                  return (
                    <div
                      key={c.id}
                      className="group flex flex-col justify-between gap-2 px-4 py-3 transition-colors hover:bg-[var(--bg-hover)]/65 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 flex-1">
                        {isRenaming ? (
                          <div className="flex max-w-md items-center gap-1.5">
                            <input
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && renameDraft.trim()) {
                                  onRenameConversation(c.id, renameDraft.trim())
                                  setRenamingConvId(null)
                                } else if (e.key === 'Escape') {
                                  setRenamingConvId(null)
                                }
                              }}
                              autoFocus
                              className="h-7 flex-1 rounded border border-[var(--accent)] bg-[var(--bg-canvas)] px-2 text-[12.5px] text-[var(--fg-primary)] outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (renameDraft.trim()) {
                                  onRenameConversation(c.id, renameDraft.trim())
                                }
                                setRenamingConvId(null)
                              }}
                              className="h-7 rounded bg-[var(--accent)] px-2.5 text-[11.5px] font-medium text-[var(--accent-fg)] cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSelectConversation(c.id)}
                            className="flex w-full flex-col text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-2">
                              {c.pinned && (
                                <Pin className="h-3.25 w-3.25 shrink-0 text-[var(--accent)]" />
                              )}
                              <span className="truncate text-[13px] font-semibold text-[var(--fg-primary)]">
                                {c.title}
                              </span>
                              <span className="shrink-0 text-[11px] text-[var(--fg-muted)]">
                                · {formatRelativeTime(c.updatedAt)}
                              </span>
                            </div>
                            <p className="mt-0.5 line-clamp-1 text-[12px] text-[var(--fg-muted)]">
                              {meta?.preview || 'Empty conversation thread'}
                            </p>
                          </button>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-0.75 text-[11px] text-[var(--fg-secondary)]">
                          <ProviderLogo kind={provKind} className="h-3 w-3 shrink-0" />
                          <span className="max-w-[110px] truncate">{provName}</span>
                          <span className="text-[var(--fg-muted)]">·</span>
                          <span className="max-w-[130px] truncate font-mono text-[10.5px]">
                            {modelLabel}
                          </span>
                        </span>

                        {isConfirmDelete ? (
                          <div className="inline-flex items-center gap-1 rounded border border-[var(--danger)]/45 bg-[var(--danger-soft)] px-2 py-0.75 text-[11px]">
                            <span className="text-[var(--danger)]">Delete?</span>
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteConversation(c.id)
                                setConfirmDeleteConvId(null)
                              }}
                              className="font-semibold text-[var(--danger)] hover:underline cursor-pointer"
                            >
                              Yes
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteConvId(null)}
                              className="text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => onSelectConversation(c.id)}
                              className="rounded px-2 py-1 text-[11.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              title="Rename"
                              onClick={() => {
                                setRenameDraft(c.title)
                                setRenamingConvId(c.id)
                              }}
                              className="rounded p-1.25 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] cursor-pointer"
                            >
                              <Edit3 className="h-3.25 w-3.25" />
                            </button>
                            <button
                              type="button"
                              title={c.pinned ? 'Unpin' : 'Pin'}
                              onClick={() => onPinConversation(c.id, !c.pinned)}
                              className={clsx(
                                'rounded p-1.25 hover:bg-[var(--bg-elevated)] cursor-pointer',
                                c.pinned
                                  ? 'text-[var(--accent)]'
                                  : 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                              )}
                            >
                              <Pin className="h-3.25 w-3.25" />
                            </button>
                            <button
                              type="button"
                              title="Archive conversation"
                              onClick={() => onArchiveConversation(c.id, true)}
                              className="rounded p-1.25 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] cursor-pointer"
                            >
                              <Archive className="h-3.25 w-3.25" />
                            </button>
                            <button
                              type="button"
                              title="Delete conversation"
                              onClick={() => setConfirmDeleteConvId(c.id)}
                              className="rounded p-1.25 text-[var(--fg-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] cursor-pointer"
                            >
                              <Trash2 className="h-3.25 w-3.25" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        )
      }

      /* ==================== 5. CONNECTED AI PROVIDERS ==================== */
      case 'providers': {
        return (
          <section key="providers" className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[12px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                  Connected AI Providers
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onConfigureProviderKind(null)}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
              >
                <span>Manage credentials</span>
                <ArrowRight className="h-3.25 w-3.25" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {providerCards.map((card) => {
                const isTesting =
                  card.primaryProvider !== null && testingProvId === card.primaryProvider.id
                const dotColor =
                  card.status === 'connected'
                    ? 'bg-emerald-400'
                    : card.status === 'auth_required'
                      ? 'bg-amber-400'
                      : card.status === 'error'
                        ? 'bg-rose-400'
                        : 'bg-[var(--fg-muted)]/45'
                const badgeTone =
                  card.status === 'connected'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                    : card.status === 'auth_required'
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                      : card.status === 'error'
                        ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--fg-muted)]'

                return (
                  <div
                    key={card.kind}
                    className="flex flex-col justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-3.5 transition-colors hover:border-[var(--border-strong)]"
                    style={{ borderRadius: 'var(--radius-lg)' }}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)]">
                            <ProviderLogo kind={card.kind} className="h-4.5 w-4.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-semibold text-[var(--fg-primary)]">
                              {card.label}
                            </div>
                            <div className="text-[11px] text-[var(--fg-muted)]">
                              {card.modelCount} {card.modelCount === 1 ? 'model' : 'models'}
                              {card.configuredInstances.length > 1
                                ? ` · ${card.configuredInstances.length} endpoints`
                                : ''}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        <span
                          className={clsx(
                            'inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[10.5px] font-medium',
                            badgeTone
                          )}
                        >
                          <span className={clsx('h-1.5 w-1.5 rounded-full', dotColor)} />
                          {card.statusLabel}
                        </span>

                        {card.isLocalFamily && (
                          <span
                            className={clsx(
                              'rounded border px-1.5 py-0.5 font-mono text-[10px]',
                              card.localReachability === 'reachable'
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                                : card.localReachability === 'unreachable'
                                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--fg-muted)]'
                            )}
                          >
                            {card.localReachability === 'reachable'
                              ? 'Endpoint reachable'
                              : card.localReachability === 'unreachable'
                                ? 'Endpoint unreachable'
                                : 'Local endpoint'}
                          </span>
                        )}
                      </div>

                      <div className="mt-2 text-[11px] text-[var(--fg-muted)]">
                        {card.lastCheckedAt ? (
                          <>
                            Checked {formatRelativeTime(card.lastCheckedAt)}
                            {settings.nerdMode && card.lastLatencyMs != null
                              ? ` · ${card.lastLatencyMs} ms`
                              : ''}
                          </>
                        ) : card.primaryProvider ? (
                          'Configured · Ready to test'
                        ) : (
                          card.description
                        )}
                      </div>

                      {card.errorDetail && (
                        <div className="mt-1 line-clamp-1 text-[10.5px] text-[var(--danger)]">
                          {card.errorDetail}
                        </div>
                      )}
                    </div>

                    <div className="mt-3.5 flex items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                      {card.primaryProvider && (
                        <button
                          type="button"
                          disabled={isTesting}
                          onClick={async () => {
                            if (!card.primaryProvider) return
                            setTestingProvId(card.primaryProvider.id)
                            try {
                              await onTestProvider(card.primaryProvider)
                            } finally {
                              setTestingProvId(null)
                            }
                          }}
                          className="inline-flex h-7 flex-1 items-center justify-center gap-1 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11.5px] font-medium text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] disabled:opacity-50 cursor-pointer"
                          style={{ borderRadius: 'var(--radius-sm)' }}
                        >
                          {isTesting ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3 w-3" />
                          )}
                          <span>Test</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onConfigureProviderKind(card.primaryProvider ? null : card.kind)
                        }
                        className={clsx(
                          'inline-flex h-7 flex-1 items-center justify-center gap-1 px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer',
                          card.primaryProvider
                            ? 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-primary)] hover:bg-[var(--bg-elevated)]'
                            : 'bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]'
                        )}
                        style={{ borderRadius: 'var(--radius-sm)' }}
                      >
                        <span>Configure</span>
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )
      }

      /* ==================== 6. YOUR MODELS OVERVIEW ==================== */
      case 'models': {
        return (
          <section key="models" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-[12px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                  Your Models
                </h3>
                <button
                  type="button"
                  onClick={() => setShowAllConfiguredModels((v) => !v)}
                  className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
                >
                  {showAllConfiguredModels ? 'Showing All Catalog' : 'Favorites & Recent'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="Search models…"
                  className="h-7.5 w-40 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11.5px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none focus:border-[var(--accent)]"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                />
                <select
                  value={modelProviderFilter}
                  onChange={(e) => setModelProviderFilter(e.target.value)}
                  aria-label="Filter models by provider"
                  className="h-7.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--fg-secondary)] outline-none"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                >
                  <option value="all">All Providers</option>
                  <option value="openai">OpenAI</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="openrouter">OpenRouter</option>
                  <option value="ollama">Ollama</option>
                  <option value="lmstudio">LM Studio</option>
                  <option value="openai-compatible">Custom API</option>
                </select>
                <select
                  value={modelLocalityFilter}
                  onChange={(e) =>
                    setModelLocalityFilter(e.target.value as 'all' | 'cloud' | 'local')
                  }
                  aria-label="Filter models by locality"
                  className="h-7.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] text-[var(--fg-secondary)] outline-none"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                >
                  <option value="all">Cloud &amp; Local</option>
                  <option value="cloud">Cloud Only</option>
                  <option value="local">Local Only</option>
                </select>
                <button
                  type="button"
                  onClick={() => onNavigateView('models')}
                  className="inline-flex h-7.5 items-center gap-1 px-2 text-[11.5px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  <span>Full Library</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>

            {models.length === 0 ? (
              <div
                className="flex flex-col items-center justify-center border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/30 px-4 py-8 text-center"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <Cpu className="mb-2 h-6 w-6 text-[var(--fg-muted)] opacity-55" />
                <div className="text-[13px] font-medium text-[var(--fg-primary)]">
                  No models synced yet
                </div>
                <p className="mt-0.5 text-[12px] text-[var(--fg-muted)]">
                  Connect OpenAI, Gemini, Anthropic, OpenRouter, Ollama, or LM Studio to populate
                  your model workspace.
                </p>
                <button
                  type="button"
                  onClick={() => onConfigureProviderKind(null)}
                  className="mt-3 inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3.5 text-[12px] font-medium text-[var(--accent-fg)] cursor-pointer"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                >
                  Configure Provider
                </button>
              </div>
            ) : filteredYourModels.length === 0 ? (
              <div
                className="border border-dashed border-[var(--border-subtle)] py-8 text-center text-[12px] text-[var(--fg-muted)]"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                No models match the active search or filter.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {filteredYourModels.map((m) => {
                  const k = modelKey(m)
                  const isFav = settings.favoriteModels.includes(k)
                  const lastUsed = modelLastUsedMap.get(k)
                  const caps = m.capabilities ?? ['chat']

                  return (
                    <div
                      key={k}
                      className="flex flex-col justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-3.5 transition-colors hover:border-[var(--border-strong)]"
                      style={{ borderRadius: 'var(--radius-lg)' }}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <ProviderLogo kind={m.providerKind} className="h-4 w-4 shrink-0" />
                            <div className="min-w-0">
                              <div className="truncate text-[13px] font-semibold text-[var(--fg-primary)]">
                                {m.displayName}
                              </div>
                              <div className="truncate text-[11px] text-[var(--fg-muted)]">
                                {m.providerName}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            title={isFav ? 'Remove from favorites' : 'Add to favorites'}
                            onClick={() => onToggleFavoriteModel(k)}
                            className={clsx(
                              'rounded p-1 transition-colors cursor-pointer',
                              isFav
                                ? 'text-amber-400'
                                : 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                            )}
                          >
                            <Star className={clsx('h-3.75 w-3.75', isFav && 'fill-amber-400')} />
                          </button>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-1.25">
                          <span
                            className={clsx(
                              'rounded px-1.5 py-0.25 font-mono text-[10px] font-medium uppercase',
                              m.locality === 'local'
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            )}
                          >
                            {m.locality === 'local' ? 'LOCAL' : 'CLOUD'}
                          </span>

                          {typeof m.contextWindow === 'number' && m.contextWindow > 0 && (
                            <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-0.25 font-mono text-[10px] text-[var(--fg-secondary)]">
                              {m.contextWindow >= 1_000_000
                                ? `${(m.contextWindow / 1_000_000).toFixed(1)}M ctx`
                                : `${Math.round(m.contextWindow / 1000)}K ctx`}
                            </span>
                          )}

                          {m.isFree && m.locality !== 'local' && (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.25 font-mono text-[10px] text-emerald-400">
                              $0 FREE
                            </span>
                          )}

                          {caps
                            .filter((c) => c !== 'chat')
                            .map((cap) => (
                              <span
                                key={cap}
                                className="rounded border border-[var(--border-hairline)] px-1.5 py-0.25 text-[10px] capitalize text-[var(--fg-muted)]"
                              >
                                {cap}
                              </span>
                            ))}
                        </div>
                      </div>

                      <div className="mt-3 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2.5 text-[11px]">
                        <span className="text-[var(--fg-muted)]">
                          {lastUsed ? `Used ${formatRelativeTime(lastUsed)}` : 'Ready'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onConfigureProviderKind(null)}
                            className="rounded px-2 py-0.75 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] cursor-pointer"
                          >
                            Config
                          </button>
                          <button
                            type="button"
                            onClick={() => onStartChatWithModel(m.providerId, m.modelId)}
                            className="rounded bg-[var(--bg-elevated)] px-2.25 py-0.75 font-medium text-[var(--fg-primary)] hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] cursor-pointer"
                          >
                            Use Model
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        )
      }

      /* ==================== 7. USAGE ANALYTICS PREVIEW ==================== */
      case 'usageAnalytics': {
        return (
          <section key="usageAnalytics" className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <h3 className="text-[12px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                  Usage Analytics
                </h3>
                <DateRangeSegmentedControl value={prefs.dateRange} onChange={setDateRange} />
              </div>
              <button
                type="button"
                onClick={() => onNavigateView('analytics')}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
              >
                <span>Open full analytics</span>
                <ArrowRight className="h-3.25 w-3.25" />
              </button>
            </div>

            <InteractiveUsageCharts analytics={analytics} nerdMode={settings.nerdMode} />
          </section>
        )
      }

      /* ==================== 9. SYSTEM & MODEL STATUS ==================== */
      case 'systemStatus': {
        const connectedProvidersCount = providerCards.filter(
          (c) => c.status === 'connected'
        ).length
        const localCards = providerCards.filter((c) => c.isLocalFamily)
        const reachableLocalCount = localCards.filter(
          (c) => c.localReachability === 'reachable'
        ).length
        const anyIssue =
          Boolean(sysError) ||
          sysStatus?.database.ok === false ||
          providerCards.some((c) => c.status === 'error' || c.status === 'auth_required')

        return (
          <section key="systemStatus" className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[12px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                System &amp; Model Status
              </h3>
              <button
                type="button"
                onClick={() => void fetchSystemStatus()}
                className="inline-flex items-center gap-1 text-[11.5px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <RefreshCw className={clsx('h-3 w-3', sysChecking && 'animate-spin')} />
                <span>Refresh status</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              {/* Backend API */}
              <div
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3"
                style={{ borderRadius: 'var(--radius-md)' }}
              >
                <div className="flex items-center justify-between text-[11.5px] text-[var(--fg-muted)]">
                  <span>Backend API</span>
                  <Server className="h-3.5 w-3.5" />
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--fg-primary)]">
                  <span
                    className={clsx(
                      'h-2 w-2 rounded-full',
                      sysError ? 'bg-rose-400' : 'bg-emerald-400'
                    )}
                  />
                  <span>{sysError ? 'Unavailable' : 'Operational'}</span>
                </div>
              </div>

              {/* Database */}
              <div
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3"
                style={{ borderRadius: 'var(--radius-md)' }}
              >
                <div className="flex items-center justify-between text-[11.5px] text-[var(--fg-muted)]">
                  <span>Database</span>
                  <Database className="h-3.5 w-3.5" />
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--fg-primary)]">
                  <span
                    className={clsx(
                      'h-2 w-2 rounded-full',
                      sysStatus?.database.ok
                        ? 'bg-emerald-400'
                        : sysChecking
                          ? 'bg-amber-400'
                          : 'bg-rose-400'
                    )}
                  />
                  <span>
                    {sysStatus?.database.ok
                      ? 'Connected'
                      : sysChecking
                        ? 'Checking…'
                        : 'Degraded'}
                  </span>
                  {settings.nerdMode && sysStatus?.database.ok && (
                    <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                      ({sysStatus.database.latencyMs}ms)
                    </span>
                  )}
                </div>
              </div>

              {/* Provider Availability */}
              <div
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3"
                style={{ borderRadius: 'var(--radius-md)' }}
              >
                <div className="flex items-center justify-between text-[11.5px] text-[var(--fg-muted)]">
                  <span>AI Providers</span>
                  <PlugZap className="h-3.5 w-3.5" />
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--fg-primary)]">
                  <span
                    className={clsx(
                      'h-2 w-2 rounded-full',
                      connectedProvidersCount > 0 ? 'bg-emerald-400' : 'bg-amber-400'
                    )}
                  />
                  <span>{connectedProvidersCount} Ready</span>
                </div>
              </div>

              {/* Local AI Server */}
              <div
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3"
                style={{ borderRadius: 'var(--radius-md)' }}
              >
                <div className="flex items-center justify-between text-[11.5px] text-[var(--fg-muted)]">
                  <span>Local AI Servers</span>
                  <HardDrive className="h-3.5 w-3.5" />
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--fg-primary)]">
                  <span
                    className={clsx(
                      'h-2 w-2 rounded-full',
                      reachableLocalCount > 0
                        ? 'bg-emerald-400'
                        : localCards.some((c) => c.primaryProvider)
                          ? 'bg-amber-400'
                          : 'bg-[var(--fg-muted)]/45'
                    )}
                  />
                  <span>
                    {reachableLocalCount > 0
                      ? `${reachableLocalCount} Reachable`
                      : localCards.some((c) => c.primaryProvider)
                        ? 'Offline / Untested'
                        : 'Not configured'}
                  </span>
                </div>
              </div>

              {/* Active Model */}
              <div
                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3"
                style={{ borderRadius: 'var(--radius-md)' }}
              >
                <div className="flex items-center justify-between text-[11.5px] text-[var(--fg-muted)]">
                  <span>Active Model</span>
                  <Cpu className="h-3.5 w-3.5" />
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 truncate text-[12.5px] font-medium text-[var(--fg-primary)]">
                  <span
                    className={clsx(
                      'h-2 w-2 shrink-0 rounded-full',
                      activeModelObj ? 'bg-emerald-400' : 'bg-amber-400'
                    )}
                  />
                  <span className="truncate">
                    {activeModelObj ? activeModelObj.displayName : 'None selected'}
                  </span>
                </div>
              </div>
            </div>

            {anyIssue && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 border border-[var(--warn)]/35 bg-[var(--warn-soft)]/50 px-3.5 py-2.5 text-[12px]"
                style={{ borderRadius: 'var(--radius-md)' }}
              >
                <div className="flex items-center gap-2 text-[var(--fg-primary)]">
                  <Wrench className="h-3.75 w-3.75 shrink-0 text-[var(--warn)]" />
                  <span>
                    {sysError
                      ? 'Backend API health check failed. Verify network connectivity and retry.'
                      : 'One or more configured providers require an API key or have an unreachable endpoint.'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onConfigureProviderKind(null)}
                  className="font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Troubleshoot Providers →
                </button>
              </div>
            )}
          </section>
        )
      }

      /* ==================== 10. ACTIVITY FEED ==================== */
      case 'activityFeed': {
        return (
          <section key="activityFeed" className="space-y-2.5">
            <h3 className="text-[12px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
              Recent Workspace Activity
            </h3>

            {activityTimeline.length === 0 ? (
              <div
                className="border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/30 py-8 text-center text-[12px] text-[var(--fg-muted)]"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <Clock className="mx-auto mb-1.5 h-5 w-5 opacity-45" />
                No workspace activity recorded yet. Events appear as you create chats, connect
                providers, or run comparisons.
              </div>
            ) : (
              <div
                className="divide-y divide-[var(--border-hairline)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                {activityTimeline.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-[12px]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--accent)]">
                        {renderActivityIcon(ev.kind)}
                      </span>
                      <div className="min-w-0">
                        <span className="font-medium text-[var(--fg-primary)]">{ev.title}</span>
                        {ev.detail && (
                          <span className="ml-2 text-[11.5px] text-[var(--fg-muted)]">
                            {ev.detail}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[var(--fg-muted)]">
                      {formatRelativeTime(ev.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )
      }
    }
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-7">
      <div className="mx-auto max-w-7xl space-y-7">
        {/* ==================== 2. PERSONALIZED WELCOME SECTION ==================== */}
        <section className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-5 lg:flex-row lg:items-end">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 px-2.5 py-0.5 text-[11px] text-[var(--fg-secondary)]">
              <CheckCircle2 className="h-3 w-3 text-emerald-400" />
              <span>AI Command Center · End-to-End Encrypted</span>
            </div>
            <h2 className="mt-2 text-[22px] font-semibold tracking-tight text-[var(--fg-primary)] sm:text-[25px]">
              {greeting}, <span className="text-[var(--accent)]">@{username}</span>.
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--fg-muted)]">
              Your AI workspace is ready. Here&apos;s what&apos;s happening.
            </p>

            {/* Hero Quick Actions */}
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onNewChat}
                className="inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3.25 text-[12px] font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                Start a new chat
              </button>
              <button
                type="button"
                onClick={() => onNavigateView('compare')}
                className="inline-flex h-8 items-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--fg-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <Columns2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                Compare models
              </button>
              <button
                type="button"
                onClick={() => onNavigateView('models')}
                className="inline-flex h-8 items-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <Library className="h-3.5 w-3.5" />
                Open model library
              </button>
              <button
                type="button"
                onClick={() => onConfigureProviderKind(null)}
                className="inline-flex h-8 items-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <PlugZap className="h-3.5 w-3.5" />
                Configure a provider
              </button>
              <button
                type="button"
                onClick={() => onNavigateView('agents')}
                className="inline-flex h-8 items-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <Bot className="h-3.5 w-3.5" />
                Create an AI agent
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start lg:self-end">
            <button
              type="button"
              onClick={() => setCustomizeOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] cursor-pointer"
              style={{ borderRadius: 'var(--radius-sm)' }}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Customize</span>
            </button>
          </div>
        </section>

        {/* ==================== DYNAMIC CUSTOMIZABLE SECTIONS ==================== */}
        {visibleWidgets.length === 0 ? (
          <div
            className="border border-dashed border-[var(--border-subtle)] py-14 text-center"
            style={{ borderRadius: 'var(--radius-lg)' }}
          >
            <p className="text-[13px] text-[var(--fg-muted)]">
              All dashboard widgets are currently hidden.
            </p>
            <button
              type="button"
              onClick={() => updatePrefs(DEFAULT_DASHBOARD_PREFS)}
              className="mt-3 inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3.5 text-[12px] font-medium text-[var(--accent-fg)] cursor-pointer"
              style={{ borderRadius: 'var(--radius-sm)' }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore Default Layout
            </button>
          </div>
        ) : (
          <div className="space-y-8">{visibleWidgets.map(renderWidget)}</div>
        )}
      </div>

      {/* ==================== 11. DASHBOARD CUSTOMIZATION MODAL ==================== */}
      {customizeOpen && (
        <div
          onClick={() => setCustomizeOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg border border-[var(--border-strong)] bg-[var(--bg-popover)] p-5"
            style={{
              borderRadius: 'var(--radius-xl)',
              boxShadow: 'var(--shadow-popover)'
            }}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <div className="flex items-center gap-2">
                <Settings2 className="h-4 w-4 text-[var(--accent)]" />
                <h3 className="text-[14.5px] font-semibold text-[var(--fg-primary)]">
                  Customize Workspace Dashboard
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCustomizeOpen(false)}
                className="rounded p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {/* Default Landing & Date Range */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
                    Default Landing View
                  </label>
                  <select
                    value={settings.defaultLanding}
                    onChange={(e) =>
                      onUpdateSettings({ defaultLanding: e.target.value as DefaultLanding })
                    }
                    className="h-8 w-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--fg-primary)] outline-none"
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  >
                    <option value="dashboard">AI Workspace Dashboard</option>
                    <option value="new-chat">New Blank Chat</option>
                    <option value="last-chat">Last Active Conversation</option>
                    <option value="documents">Documents Workspace</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
                    Default Statistics Window
                  </label>
                  <select
                    value={prefs.dateRange}
                    onChange={(e) => setDateRange(e.target.value as DashboardDateRange)}
                    className="h-8 w-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--fg-primary)] outline-none"
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  >
                    <option value="7d">Last 7 Days</option>
                    <option value="30d">Last 30 Days</option>
                    <option value="90d">Last 90 Days</option>
                    <option value="all">All Time</option>
                  </select>
                </div>
              </div>

              {/* Widget Reorder & Visibility */}
              <div>
                <div className="mb-1.5 text-[11.5px] font-medium text-[var(--fg-secondary)]">
                  Sections &amp; Order
                </div>
                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                  {prefs.widgetOrder.map((id, idx) => {
                    const meta = WIDGET_LABELS[id]
                    const hidden = prefs.hiddenWidgets.includes(id)
                    return (
                      <div
                        key={id}
                        className={clsx(
                          'flex items-center justify-between gap-2 border px-3 py-2 text-[12px]',
                          hidden
                            ? 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 opacity-60'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                        )}
                        style={{ borderRadius: 'var(--radius-md)' }}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[var(--fg-primary)]">
                            {meta.title}
                          </div>
                          <div className="truncate text-[11px] text-[var(--fg-muted)]">
                            {meta.description}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            title="Move up"
                            onClick={() => moveWidget(id, -1)}
                            className="rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === prefs.widgetOrder.length - 1}
                            title="Move down"
                            onClick={() => moveWidget(id, 1)}
                            className="rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title={hidden ? 'Show widget' : 'Hide widget'}
                            onClick={() => toggleWidgetVisibility(id)}
                            className={clsx(
                              'rounded p-1 cursor-pointer',
                              hidden
                                ? 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                                : 'text-[var(--accent)] hover:bg-[var(--accent-soft)]'
                            )}
                          >
                            {hidden ? (
                              <EyeOff className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-[var(--border-hairline)] pt-3">
              <button
                type="button"
                onClick={() => updatePrefs(DEFAULT_DASHBOARD_PREFS)}
                className="inline-flex items-center gap-1.5 text-[12px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <RotateCcw className="h-3.25 w-3.25" />
                Reset layout
              </button>
              <button
                type="button"
                onClick={() => setCustomizeOpen(false)}
                className="inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-4 text-[12px] font-medium text-[var(--accent-fg)] cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <Check className="h-3.5 w-3.5" />
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function renderActivityIcon(kind: ActivityEventItem['kind']) {
  switch (kind) {
    case 'conversation.created':
      return <MessageSquare className="h-3.25 w-3.25" />
    case 'provider.connected':
    case 'provider.updated':
    case 'provider.tested':
      return <PlugZap className="h-3.25 w-3.25" />
    case 'document.uploaded':
      return <FileText className="h-3.25 w-3.25" />
    case 'agent.created':
      return <Bot className="h-3.25 w-3.25" />
    case 'comparison.completed':
      return <Columns2 className="h-3.25 w-3.25" />
    case 'api.usage':
      return <BarChart3 className="h-3.25 w-3.25" />
    default:
      return <AlertTriangle className="h-3.25 w-3.25" />
  }
}
