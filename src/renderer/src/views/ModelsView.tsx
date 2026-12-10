import { PROVIDER_CATALOG, PROVIDER_KINDS } from '@shared/provider-catalog'
import type {
  ConnectionTestResult,
  ModelCapabilities,
  OllamaPullProgress,
  ProviderConfigDTO,
  ProviderConfigInput,
  ProviderKind,
  RegistryModelDTO
} from '@shared/types'
import clsx from 'clsx'
import {
  Check,
  ChevronDown,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  MessageSquarePlus,
  PanelRight,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Square,
  Star,
  Trash2
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Modal } from '../components/Overlays'
import {
  Badge,
  Button,
  IconButton,
  Input,
  ProviderGlyph,
  Select,
  StatusDot,
  Switch,
  formatRelativeTime
} from '../components/ui'
import { ipcInvoke, ipcOn } from '../lib/ipc-client'
import { useAppStore } from '../store/app-store'

const CAP_KEYS: (keyof ModelCapabilities)[] = [
  'streaming',
  'tools',
  'vision',
  'reasoning',
  'embedding'
]

function makeDraft(kind: ProviderKind, existingCount: number): ProviderConfigInput {
  const cat = PROVIDER_CATALOG[kind]
  return {
    kind,
    name: existingCount > 0 ? `${cat.label} ${existingCount + 1}` : cat.label,
    baseUrl: cat.defaultBaseUrl,
    enabled: true,
    timeoutMs: cat.defaultTimeoutMs,
    defaultModel: null,
    params: {},
    apiKey: undefined
  }
}

export function ModelsView() {
  const providers = useAppStore((s) => s.providers)
  const registryModels = useAppStore((s) => s.registryModels)
  const settings = useAppStore((s) => s.settings)
  const testingIds = useAppStore((s) => s.testingIds)
  const refreshingIds = useAppStore((s) => s.refreshingIds)
  const inspectedModelKey = useAppStore((s) => s.inspectedModelKey)
  const setInspectedModelKey = useAppStore((s) => s.setInspectedModelKey)
  const toggleContextPanel = useAppStore((s) => s.toggleContextPanel)
  const createProvider = useAppStore((s) => s.createProvider)
  const updateProvider = useAppStore((s) => s.updateProvider)
  const deleteProvider = useAppStore((s) => s.deleteProvider)
  const testProvider = useAppStore((s) => s.testProvider)
  const loadModels = useAppStore((s) => s.loadModels)
  const setModelPreference = useAppStore((s) => s.setModelPreference)
  const setBulkModelsHidden = useAppStore((s) => s.setBulkModelsHidden)
  const setChatTarget = useAppStore((s) => s.setChatTarget)
  const beginBlankChat = useAppStore((s) => s.beginBlankChat)
  const pushToast = useAppStore((s) => s.pushToast)

  // Modal state: null | { mode: 'create' } | { mode: 'edit'; provider: ProviderConfigDTO } | { mode: 'ollama-pull'; provider: ProviderConfigDTO }
  const [modalState, setModalState] = useState<
    | null
    | { mode: 'create'; initialKind?: ProviderKind }
    | { mode: 'edit'; provider: ProviderConfigDTO }
    | { mode: 'ollama-pull'; provider: ProviderConfigDTO }
  >(null)

  // Model table filters & visibility controls
  const [query, setQuery] = useState('')
  const [providerFilter, setProviderFilter] = useState<string>('all')
  const [localityFilter, setLocalityFilter] = useState<'all' | 'local' | 'cloud'>('all')
  const [capFilter, setCapFilter] = useState<
    'all' | 'favorites' | 'tools' | 'vision' | 'embedding'
  >('all')
  const [visibilityFilter, setVisibilityFilter] = useState<
    'visible' | 'free' | 'hidden' | 'all'
  >('visible')
  const [hideBoxOpen, setHideBoxOpen] = useState(false)
  const [hideBoxQuery, setHideBoxQuery] = useState('')
  const hideBoxRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!hideBoxOpen) return
    const onDown = (e: MouseEvent) => {
      if (hideBoxRef.current && !hideBoxRef.current.contains(e.target as Node)) {
        setHideBoxOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHideBoxOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [hideBoxOpen])

  const counts = useMemo(() => {
    let visible = 0
    let hidden = 0
    let free = 0
    let favorites = 0
    for (const m of registryModels) {
      if (m.hidden) hidden++
      else visible++
      if (!m.hidden && m.isFree) free++
      if (m.favorite) favorites++
    }
    return { visible, hidden, free, favorites }
  }, [registryModels])

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase()
    return registryModels.filter((m) => {
      if (visibilityFilter === 'visible' && m.hidden) return false
      if (visibilityFilter === 'free' && (m.hidden || !m.isFree)) return false
      if (visibilityFilter === 'hidden' && !m.hidden) return false
      if (providerFilter !== 'all' && m.configId !== providerFilter) return false
      if (localityFilter !== 'all' && m.locality !== localityFilter) return false
      if (capFilter === 'favorites' && !m.favorite) return false
      if (capFilter === 'tools' && m.capabilities.tools !== true) return false
      if (capFilter === 'vision' && m.capabilities.vision !== true) return false
      if (
        capFilter === 'embedding' &&
        m.type !== 'embedding' &&
        m.capabilities.embedding !== true
      ) {
        return false
      }
      if (!q) return true
      return (
        m.modelId.toLowerCase().includes(q) ||
        m.displayName.toLowerCase().includes(q) ||
        m.providerName.toLowerCase().includes(q)
      )
    })
  }, [registryModels, query, providerFilter, localityFilter, capFilter, visibilityFilter])

  const hideBoxModels = useMemo(() => {
    const q = hideBoxQuery.trim().toLowerCase()
    const base =
      providerFilter === 'all'
        ? registryModels
        : registryModels.filter((m) => m.configId === providerFilter)
    if (!q) return base.slice(0, 180)
    return base
      .filter(
        (m) =>
          m.modelId.toLowerCase().includes(q) ||
          m.displayName.toLowerCase().includes(q) ||
          m.providerName.toLowerCase().includes(q)
      )
      .slice(0, 180)
  }, [registryModels, providerFilter, hideBoxQuery])

  const toggleOpenRouterFree = async (p: ProviderConfigDTO, next: boolean) => {
    await updateProvider(p.id, {
      kind: p.kind,
      name: p.name,
      baseUrl: p.baseUrl,
      enabled: p.enabled,
      timeoutMs: p.timeoutMs,
      defaultModel: p.defaultModel,
      params: { ...p.params, freeModelsOnly: next }
    })
  }

  const toggleGeminiFreeTier = async (p: ProviderConfigDTO, next: boolean) => {
    await updateProvider(p.id, {
      kind: p.kind,
      name: p.name,
      baseUrl: p.baseUrl,
      enabled: p.enabled,
      timeoutMs: p.timeoutMs,
      defaultModel: p.defaultModel,
      params: { ...p.params, freeTier: next }
    })
  }

  const refreshAll = async () => {
    await Promise.allSettled(
      providers.filter((p) => p.enabled).map((p) => loadModels(p.id, true))
    )
  }

  const launchChat = (m: RegistryModelDTO) => {
    setChatTarget({ configId: m.configId, modelId: m.modelId })
    beginBlankChat()
  }

  return (
    <div className="mx-auto max-w-[1240px] space-y-6 p-6">
      {/* ====================================================================
          SECTION 1: COMPACT PROVIDERS BAR
          ==================================================================== */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[16px] font-semibold tracking-tight text-[var(--fg-primary)]">
              Providers &amp; Unified Model Registry
            </h1>
            <p className="text-[12.5px] text-[var(--fg-muted)]">
              Connect local runtimes and cloud endpoints, verify connectivity, and manage discovered models.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {providers.length > 0 && (
              <Button
                size="sm"
                variant="secondary"
                disabled={Object.values(refreshingIds).some(Boolean)}
                onClick={() => void refreshAll()}
              >
                <RefreshCw
                  className={clsx(
                    'h-3.5 w-3.5',
                    Object.values(refreshingIds).some(Boolean) && 'animate-spin'
                  )}
                />
                Sync Models
              </Button>
            )}
            <Button
              size="sm"
              variant="primary"
              onClick={() => setModalState({ mode: 'create' })}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Provider
            </Button>
          </div>
        </div>

        {providers.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-[9px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)]/60 px-5 py-4">
            <div className="space-y-0.5">
              <div className="text-[13px] font-medium text-[var(--fg-primary)]">
                No AI providers configured
              </div>
              <p className="text-[12px] text-[var(--fg-muted)]">
                Connect Ollama or LM Studio locally with zero API keys, or configure OpenAI, Gemini, Anthropic, OpenRouter, or a custom endpoint.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['ollama', 'lmstudio', 'openai', 'anthropic', 'gemini', 'openrouter'] as ProviderKind[]).map(
                (k) => (
                  <Button
                    key={k}
                    size="xs"
                    variant="secondary"
                    onClick={() => setModalState({ mode: 'create', initialKind: k })}
                  >
                    + {PROVIDER_CATALOG[k].label}
                  </Button>
                )
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {providers.map((p) => {
              const pModels = registryModels.filter((m) => m.configId === p.id)
              const count = pModels.length
              const visibleCount = pModels.filter((m) => !m.hidden).length
              const freeCount = pModels.filter((m) => m.isFree).length
              const testing = Boolean(testingIds[p.id])
              const refreshing = Boolean(refreshingIds[p.id])
              const selectedFilter = providerFilter === p.id
              const dotTone = !p.enabled
                ? 'muted'
                : p.status === 'ok'
                  ? 'ok'
                  : p.status === 'error'
                    ? 'danger'
                    : 'warn'

              return (
                <div
                  key={p.id}
                  className={clsx(
                    'flex flex-col justify-between rounded-[8px] border bg-[var(--bg-surface)] p-3 transition-colors',
                    selectedFilter
                      ? 'border-[var(--accent)]/55'
                      : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  )}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setProviderFilter((cur) => (cur === p.id ? 'all' : p.id))
                        }
                        title="Click to filter models by this provider"
                        className="flex min-w-0 items-center gap-2 text-left cursor-pointer"
                      >
                        <ProviderGlyph kind={p.kind} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[12.5px] font-medium text-[var(--fg-primary)]">
                              {p.name}
                            </span>
                            <StatusDot tone={dotTone} title={p.statusMessage ?? p.status} />
                          </div>
                          <div className="truncate font-mono text-[10.5px] text-[var(--fg-muted)]">
                            {PROVIDER_CATALOG[p.kind].label}
                          </div>
                        </div>
                      </button>

                      <Badge tone={p.locality === 'local' ? 'ok' : 'accent'}>
                        {p.locality === 'local' ? (
                          <HardDrive className="h-2.5 w-2.5" />
                        ) : (
                          <Cloud className="h-2.5 w-2.5" />
                        )}
                        {p.locality}
                      </Badge>
                    </div>

                    {p.statusMessage && (
                      <p className="mt-2 line-clamp-1 text-[11px] text-[var(--fg-muted)]">
                        {p.statusMessage}
                      </p>
                    )}

                    {p.kind === 'openrouter' && (
                      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-1.5 text-[11px]">
                        <div className="min-w-0">
                          <span className="font-medium text-[var(--fg-secondary)]">
                            Free models by default
                          </span>
                          {count > 0 && (
                            <span className="ml-1.5 font-mono text-[10px] text-[var(--ok)]">
                              ({freeCount} free)
                            </span>
                          )}
                        </div>
                        <Switch
                          checked={p.params.freeModelsOnly === true}
                          label="Select free OpenRouter models by default"
                          onChange={(next) => void toggleOpenRouterFree(p, next)}
                        />
                      </div>
                    )}

                    {p.kind === 'gemini' && (
                      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-1.5 text-[11px]">
                        <div className="min-w-0">
                          <span className="font-medium text-[var(--fg-secondary)]">
                            AI Studio Free Tier ($0)
                          </span>
                        </div>
                        <Switch
                          checked={p.params.freeTier === true}
                          label="Treat this Gemini key as Google AI Studio $0 Free Tier"
                          onChange={(next) => void toggleGeminiFreeTier(p, next)}
                        />
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2 text-[11px]">
                    <span className="font-mono text-[var(--fg-muted)] tabular-nums">
                      {visibleCount < count
                        ? `${visibleCount}/${count} visible`
                        : `${count} model${count === 1 ? '' : 's'}`}
                      {!p.enabled ? ' · off' : ''}
                    </span>

                    <div className="flex items-center gap-0.5">
                      {p.kind === 'ollama' && (
                        <IconButton
                          size="sm"
                          title="Pull Ollama model"
                          onClick={() => setModalState({ mode: 'ollama-pull', provider: p })}
                        >
                          <Download className="h-3.25 w-3.25" />
                        </IconButton>
                      )}
                      <IconButton
                        size="sm"
                        title="Test connection & refresh models"
                        disabled={testing || refreshing}
                        onClick={async () => {
                          const res = await testProvider(p.id)
                          if (res.ok) void loadModels(p.id, true).catch(() => undefined)
                        }}
                      >
                        <RefreshCw
                          className={clsx(
                            'h-3.25 w-3.25',
                            (testing || refreshing) && 'animate-spin'
                          )}
                        />
                      </IconButton>
                      <IconButton
                        size="sm"
                        title="Configure provider"
                        onClick={() => setModalState({ mode: 'edit', provider: p })}
                      >
                        <Settings2 className="h-3.25 w-3.25" />
                      </IconButton>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* ====================================================================
          SECTION 2: COMPACT MODEL REGISTRY LIST
          ==================================================================== */}
      <section className="space-y-2.5">
        {/* Filter Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative min-w-60 flex-1 max-w-sm">
            <Search className="pointer-events-none absolute top-2.25 left-2.75 h-3.5 w-3.5 text-[var(--fg-muted)]" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter models by name or provider…"
              className="h-8 pl-8 text-[12px]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
            {providerFilter !== 'all' && (
              <Button
                size="xs"
                variant="subtle"
                onClick={() => setProviderFilter('all')}
              >
                Provider filtered ×
              </Button>
            )}

            <div className="flex items-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
              {(['all', 'local', 'cloud'] as const).map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => setLocalityFilter(loc)}
                  className={clsx(
                    'rounded-[4px] px-2 py-0.5 font-medium capitalize transition-colors cursor-pointer',
                    localityFilter === loc
                      ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                      : 'text-[var(--fg-muted)] hover:text-[var(--fg-secondary)]'
                  )}
                >
                  {loc}
                </button>
              ))}
            </div>

            <div className="flex items-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
              {(['all', 'favorites', 'tools', 'vision', 'embedding'] as const).map((cap) => (
                <button
                  key={cap}
                  type="button"
                  onClick={() => setCapFilter(cap)}
                  className={clsx(
                    'rounded-[4px] px-2 py-0.5 font-medium capitalize transition-colors cursor-pointer',
                    capFilter === cap
                      ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                      : 'text-[var(--fg-muted)] hover:text-[var(--fg-secondary)]'
                  )}
                >
                  {cap}
                </button>
              ))}
            </div>

            {/* Visibility Filter Dropdown */}
            <Select
              aria-label="Filter by model visibility"
              value={visibilityFilter}
              onChange={(e) =>
                setVisibilityFilter(
                  e.target.value as 'visible' | 'free' | 'hidden' | 'all'
                )
              }
              className="h-7.5 w-auto min-w-40 text-[11.5px]"
            >
              <option value="visible">Visible models ({counts.visible})</option>
              <option value="free">Free &amp; Local ($0) ({counts.free})</option>
              <option value="hidden">Hidden models ({counts.hidden})</option>
              <option value="all">All models ({registryModels.length})</option>
            </Select>

            {/* Hide Other Models Dropdown Box */}
            {registryModels.length > 0 && (
              <div ref={hideBoxRef} className="relative">
                <button
                  type="button"
                  onClick={() => setHideBoxOpen((v) => !v)}
                  aria-expanded={hideBoxOpen}
                  className={clsx(
                    'inline-flex h-7.5 items-center gap-1.5 rounded-[7px] border px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer',
                    hideBoxOpen || counts.hidden > 0
                      ? 'border-[var(--accent)]/45 bg-[var(--bg-elevated)] text-[var(--fg-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]'
                  )}
                >
                  <EyeOff className="h-3.25 w-3.25 text-[var(--accent)]" />
                  <span>Hide Models</span>
                  {counts.hidden > 0 && (
                    <span className="rounded-[4px] bg-[var(--accent-soft)] px-1.25 py-0.25 font-mono text-[10px] text-[var(--accent)]">
                      {counts.hidden}
                    </span>
                  )}
                  <ChevronDown className="h-3.25 w-3.25 text-[var(--fg-muted)]" />
                </button>

                {hideBoxOpen && (
                  <div className="animate-popover absolute right-0 top-full z-40 mt-1.5 flex w-92 flex-col overflow-hidden rounded-[9px] border border-[var(--border-strong)] bg-[var(--bg-popover)] shadow-[var(--shadow-popover)]">
                    <div className="border-b border-[var(--border-hairline)] px-3 py-2">
                      <div className="text-[12px] font-semibold text-[var(--fg-primary)]">
                        Hide &amp; Filter Active Models
                      </div>
                      <p className="text-[10.5px] text-[var(--fg-muted)]">
                        Hidden models are removed from AI Chat, Model Arena, and Auto Router.
                      </p>
                    </div>

                    {/* Quick Bulk Actions */}
                    <div className="space-y-1 border-b border-[var(--border-hairline)] p-2 text-[11.5px]">
                      <button
                        type="button"
                        disabled={counts.favorites === 0}
                        onClick={() => {
                          const others = registryModels
                            .filter((m) => !m.favorite && !m.hidden)
                            .map((m) => ({ configId: m.configId, modelId: m.modelId }))
                          void setBulkModelsHidden(
                            others,
                            true,
                            `Hid ${others.length} non-favorite model(s)`
                          )
                        }}
                        className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[var(--fg-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer"
                      >
                        <span>Hide all except Favorites</span>
                        <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                          keep {counts.favorites}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const paid = registryModels
                            .filter((m) => !m.isFree && !m.favorite && !m.hidden)
                            .map((m) => ({ configId: m.configId, modelId: m.modelId }))
                          void setBulkModelsHidden(
                            paid,
                            true,
                            `Hid ${paid.length} paid cloud model(s)`
                          )
                        }}
                        className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[var(--fg-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                      >
                        <span>Hide paid cloud models (keep Local &amp; $0 Free)</span>
                        <span className="font-mono text-[10.5px] text-[var(--ok)]">$0 only</span>
                      </button>

                      {filteredModels.length > 0 &&
                        filteredModels.length < registryModels.length && (
                          <button
                            type="button"
                            onClick={() => {
                              const keepKeys = new Set(
                                filteredModels.map((m) => `${m.configId}::${m.modelId}`)
                              )
                              const others = registryModels
                                .filter((m) => !keepKeys.has(`${m.configId}::${m.modelId}`))
                                .map((m) => ({ configId: m.configId, modelId: m.modelId }))
                              void setBulkModelsHidden(
                                others,
                                true,
                                `Kept ${filteredModels.length} filtered model(s) and hid ${others.length} others`
                              )
                            }}
                            className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[var(--fg-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                          >
                            <span>Hide other models (keep current list)</span>
                            <span className="font-mono text-[10.5px] text-[var(--accent)]">
                              keep {filteredModels.length}
                            </span>
                          </button>
                        )}

                      {filteredModels.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const items = filteredModels.map((m) => ({
                              configId: m.configId,
                              modelId: m.modelId
                            }))
                            void setBulkModelsHidden(
                              items,
                              true,
                              `Hid ${items.length} listed model(s)`
                            )
                          }}
                          className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                        >
                          <span>Hide currently listed models</span>
                          <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                            {filteredModels.length}
                          </span>
                        </button>
                      )}

                      {counts.hidden > 0 && (
                        <div className="flex gap-1 pt-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              const all = registryModels.map((m) => ({
                                configId: m.configId,
                                modelId: m.modelId
                              }))
                              void setBulkModelsHidden(all, null, 'Reset visibility overrides')
                            }}
                            className="flex flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Reset to defaults
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const hiddenItems = registryModels
                                .filter((m) => m.hidden)
                                .map((m) => ({ configId: m.configId, modelId: m.modelId }))
                              void setBulkModelsHidden(
                                hiddenItems,
                                false,
                                `Unhid ${hiddenItems.length} model(s)`
                              )
                            }}
                            className="flex flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--fg-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                          >
                            <Eye className="h-3 w-3 text-[var(--ok)]" />
                            Unhide all ({counts.hidden})
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Searchable Checklist Box to toggle individual models */}
                    <div className="border-b border-[var(--border-hairline)] p-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute top-1.75 left-2.5 h-3.25 w-3.25 text-[var(--fg-muted)]" />
                        <input
                          value={hideBoxQuery}
                          onChange={(e) => setHideBoxQuery(e.target.value)}
                          placeholder="Toggle specific models on / off…"
                          className="h-7 w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-input)] pr-2.5 pl-7.5 text-[11.5px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="max-h-56 overflow-y-auto p-1.5">
                      {hideBoxModels.map((m) => {
                        const visible = !m.hidden
                        return (
                          <button
                            key={`${m.configId}::${m.modelId}`}
                            type="button"
                            onClick={() =>
                              void setModelPreference(m.configId, m.modelId, {
                                hidden: visible
                              })
                            }
                            className="flex w-full items-center justify-between gap-2 rounded-[5px] px-2 py-1.25 text-left text-[11.5px] hover:bg-[var(--bg-hover)] cursor-pointer"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className={clsx(
                                  'flex h-3.75 w-3.75 shrink-0 items-center justify-center rounded-[4px] border transition-colors',
                                  visible
                                    ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                                    : 'border-[var(--border-strong)] bg-[var(--bg-input)]'
                                )}
                              >
                                {visible && <Check className="h-2.5 w-2.5" />}
                              </span>
                              <span
                                className={clsx(
                                  'truncate font-mono text-[11px]',
                                  visible
                                    ? 'text-[var(--fg-primary)]'
                                    : 'text-[var(--fg-muted)] line-through'
                                )}
                              >
                                {m.modelId}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {m.locality === 'cloud' && m.isFree && (
                                <Badge tone="ok">Free</Badge>
                              )}
                              <span className="max-w-22 truncate text-[10px] text-[var(--fg-muted)]">
                                {m.providerName}
                              </span>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Compact Model Table */}
        <div className="overflow-hidden rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {registryModels.length === 0 ? (
            <div className="px-6 py-10 text-center text-[12.5px] text-[var(--fg-muted)]">
              No models indexed yet. Add a provider above and click the sync icon to discover available models.
            </div>
          ) : (
            <>
              <div className="max-h-[calc(100vh-340px)] overflow-y-auto">
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead className="sticky top-0 z-10 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[11px] text-[var(--fg-muted)]">
                    <tr>
                      <th className="w-8 px-3 py-2 font-medium" />
                      <th className="px-3 py-2 font-medium">Model</th>
                      <th className="px-3 py-2 font-medium">Provider</th>
                      <th className="px-3 py-2 font-medium">Runtime</th>
                      <th className="px-3 py-2 font-medium">Capabilities</th>
                      <th className="px-3 py-2 text-right font-medium">Context</th>
                      <th className="px-3 py-2 text-right font-medium">Pricing / 1M</th>
                      <th className="px-3 py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {filteredModels.slice(0, 400).map((m) => {
                      const key = `${m.configId}::${m.modelId}`
                      const isInspected = inspectedModelKey === key
                      const isDefault =
                        settings.defaultConfigId === m.configId &&
                        settings.defaultModelId === m.modelId
                      const statusTone =
                        m.availability === 'available'
                          ? 'ok'
                          : m.availability === 'unreachable'
                            ? 'danger'
                            : m.availability === 'disabled'
                              ? 'muted'
                              : 'warn'

                      return (
                        <tr
                          key={key}
                          onClick={() => {
                            setInspectedModelKey(key)
                          }}
                          className={clsx(
                            'group transition-colors cursor-pointer',
                            isInspected ? 'bg-[var(--accent-soft)]/45' : 'hover:bg-[var(--bg-hover)]'
                          )}
                        >
                          <td
                            className="px-3 py-2"
                            onClick={(e) => {
                              e.stopPropagation()
                              void setModelPreference(m.configId, m.modelId, {
                                favorite: !m.favorite
                              })
                            }}
                          >
                            <Star
                              className={clsx(
                                'h-3.5 w-3.5 transition-colors',
                                m.favorite
                                  ? 'fill-[var(--warn)] text-[var(--warn)]'
                                  : 'text-[var(--fg-faint)] hover:text-[var(--fg-secondary)]'
                              )}
                            />
                          </td>

                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={clsx(
                                  'font-mono text-[12px] font-medium',
                                  m.hidden
                                    ? 'text-[var(--fg-muted)] line-through'
                                    : 'text-[var(--fg-primary)]'
                                )}
                              >
                                {m.modelId}
                              </span>
                              {isDefault && <Badge tone="accent">Default</Badge>}
                              {m.locality === 'cloud' && m.isFree && <Badge tone="ok">Free</Badge>}
                              {m.hidden && <Badge tone="warn">Hidden</Badge>}
                            </div>
                          </td>

                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1.75">
                              <StatusDot tone={statusTone} />
                              <span className="text-[var(--fg-secondary)]">{m.providerName}</span>
                            </div>
                          </td>

                          <td className="px-3 py-2">
                            <Badge tone={m.locality === 'local' ? 'ok' : 'accent'}>
                              {m.locality}
                            </Badge>
                          </td>

                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1">
                              {CAP_KEYS.filter((k) => m.capabilities[k] === true).map((k) => (
                                <Badge
                                  key={k}
                                  tone={
                                    m.capabilityOverrides[k] !== undefined ? 'violet' : 'neutral'
                                  }
                                >
                                  {k}
                                </Badge>
                              ))}
                              {CAP_KEYS.every((k) => m.capabilities[k] !== true) && (
                                <span className="text-[11px] text-[var(--fg-faint)]">—</span>
                              )}
                            </div>
                          </td>

                          <td className="px-3 py-2 text-right font-mono text-[11.5px] text-[var(--fg-secondary)] tabular-nums">
                            {m.contextWindow ? `${Math.round(m.contextWindow / 1024)}k` : '—'}
                          </td>

                          <td className="px-3 py-2 text-right font-mono text-[11.5px] text-[var(--fg-secondary)] tabular-nums">
                            {m.locality === 'local'
                              ? 'Local'
                              : m.isFree
                                ? '$0 Free'
                                : m.pricing
                                  ? `$${m.pricing.inputPerMTok ?? '?'} / $${m.pricing.outputPerMTok ?? '?'}`
                                  : '—'}
                          </td>

                          <td
                            className="px-3 py-2 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1">
                              <IconButton
                                size="sm"
                                title={m.hidden ? 'Unhide model' : 'Hide model'}
                                onClick={() =>
                                  void setModelPreference(m.configId, m.modelId, {
                                    hidden: !m.hidden
                                  })
                                }
                              >
                                {m.hidden ? (
                                  <Eye className="h-3.25 w-3.25 text-[var(--accent)]" />
                                ) : (
                                  <EyeOff className="h-3.25 w-3.25" />
                                )}
                              </IconButton>
                              <IconButton
                                size="sm"
                                title="Inspect in right panel"
                                onClick={() => {
                                  setInspectedModelKey(key)
                                  toggleContextPanel(true)
                                }}
                              >
                                <PanelRight className="h-3.25 w-3.25" />
                              </IconButton>
                              {m.type !== 'embedding' && (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  disabled={!m.providerEnabled}
                                  onClick={() => launchChat(m)}
                                >
                                  <MessageSquarePlus className="h-3 w-3" />
                                  Chat
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/45 px-3.5 py-1.75 text-[11px] text-[var(--fg-muted)]">
                <span>
                  Showing {Math.min(filteredModels.length, 400)} of {filteredModels.length} matching (
                  {counts.visible} visible · {counts.hidden} hidden)
                </span>
                <span>Click any row + ^I to configure capability overrides</span>
              </div>
            </>
          )}
        </div>
      </section>

      {/* ====================================================================
          MODAL: CREATE / EDIT PROVIDER CONFIGURATION
          ==================================================================== */}
      {modalState && (modalState.mode === 'create' || modalState.mode === 'edit') && (
        <ProviderConfigModal
          mode={modalState.mode}
          initialKind={modalState.mode === 'create' ? modalState.initialKind : undefined}
          provider={modalState.mode === 'edit' ? modalState.provider : undefined}
          existingProviders={providers}
          providerModels={
            modalState.mode === 'edit'
              ? registryModels.filter((m) => m.configId === modalState.provider.id)
              : []
          }
          onClose={() => setModalState(null)}
          onCreate={async (input) => {
            const created = await createProvider(input)
            const res = await testProvider(created.id)
            if (res.ok) void loadModels(created.id, true).catch(() => undefined)
            setModalState(null)
          }}
          onUpdate={async (id, input) => {
            await updateProvider(id, input)
            setModalState(null)
          }}
          onDelete={async (id) => {
            await deleteProvider(id)
            setModalState(null)
          }}
          onTest={testProvider}
        />
      )}

      {/* ====================================================================
          MODAL: OLLAMA MODEL PULL
          ==================================================================== */}
      {modalState && modalState.mode === 'ollama-pull' && (
        <OllamaPullModal
          provider={modalState.provider}
          onClose={() => setModalState(null)}
          onPulled={() => void loadModels(modalState.provider.id, true)}
          pushToast={pushToast}
        />
      )}
    </div>
  )
}

/* =================== Sectioned Provider Dialog Modal =================== */

function ProviderConfigModal({
  mode,
  initialKind = 'ollama',
  provider,
  existingProviders,
  providerModels,
  onClose,
  onCreate,
  onUpdate,
  onDelete,
  onTest
}: {
  mode: 'create' | 'edit'
  initialKind?: ProviderKind
  provider?: ProviderConfigDTO
  existingProviders: ProviderConfigDTO[]
  providerModels: RegistryModelDTO[]
  onClose: () => void
  onCreate: (input: ProviderConfigInput) => Promise<void>
  onUpdate: (id: string, input: ProviderConfigInput) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onTest: (id: string) => Promise<ConnectionTestResult>
}) {
  const [kind, setKind] = useState<ProviderKind>(provider?.kind ?? initialKind)
  const [tab, setTab] = useState<'connection' | 'advanced' | 'verify'>('connection')
  const [draft, setDraft] = useState<ProviderConfigInput>(() =>
    provider
      ? {
          kind: provider.kind,
          name: provider.name,
          baseUrl: provider.baseUrl,
          enabled: provider.enabled,
          timeoutMs: provider.timeoutMs,
          defaultModel: provider.defaultModel,
          params: { ...provider.params }
        }
      : makeDraft(
          initialKind,
          existingProviders.filter((p) => p.kind === initialKind).length
        )
  )
  const [apiKeyText, setApiKeyText] = useState('')
  const [clearKey, setClearKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  // Live probe state in Edit mode
  const [probeRes, setProbeRes] = useState<ConnectionTestResult | null>(null)
  const [probing, setProbing] = useState(false)
  const [streamModel, setStreamModel] = useState(provider?.defaultModel ?? '')
  const [streamPrompt, setStreamPrompt] = useState('Confirm connectivity in one short sentence.')
  const [streamReqId, setStreamReqId] = useState<string | null>(null)
  const [streamOut, setStreamOut] = useState('')

  useEffect(() => {
    return ipcOn('chat:event', ({ requestId, event }) => {
      if (requestId === streamReqId && event.type === 'delta') {
        setStreamOut((prev) => prev + event.text)
      }
    })
  }, [streamReqId])

  const catalog = PROVIDER_CATALOG[kind]

  const switchKind = (next: ProviderKind) => {
    setKind(next)
    setDraft(makeDraft(next, existingProviders.filter((p) => p.kind === next).length))
    setApiKeyText('')
    setError(null)
  }

  const submit = async () => {
    setSaving(true)
    setError(null)
    try {
      let apiKey: string | null | undefined = undefined
      if (clearKey) apiKey = null
      else if (apiKeyText.trim()) apiKey = apiKeyText.trim()

      if (mode === 'create') {
        await onCreate({ ...draft, apiKey })
      } else if (provider) {
        await onUpdate(provider.id, { ...draft, apiKey })
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const runStreamTest = async () => {
    if (!provider || !streamModel.trim()) return
    const reqId = `probe_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    setStreamReqId(reqId)
    setStreamOut('')
    try {
      await ipcInvoke('providers:chatTest', {
        requestId: reqId,
        id: provider.id,
        model: streamModel.trim(),
        prompt: streamPrompt.trim(),
        params: { maxOutputTokens: 128 }
      })
    } catch (e) {
      setStreamOut(`Error: ${(e as Error).message}`)
    } finally {
      setStreamReqId(null)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      width="xl"
      title={mode === 'create' ? 'Add AI Provider' : `Configure ${provider?.name ?? catalog.label}`}
      subtitle={catalog.description}
      footer={
        <div className="flex w-full items-center justify-between">
          <div>
            {mode === 'edit' && provider && (
              confirmDelete ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="danger"
                    onClick={() => void onDelete(provider.id)}
                  >
                    Confirm Delete
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => setConfirmDelete(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button size="sm" variant="danger" onClick={() => setConfirmDelete(true)}>
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </Button>
              )
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void ipcInvoke('app:openExternal', { url: catalog.docsUrl })}
            >
              Docs
              <ExternalLink className="h-3 w-3" />
            </Button>
            <Button size="sm" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" disabled={saving} onClick={() => void submit()}>
              {saving ? 'Saving…' : mode === 'create' ? 'Add & Connect' : 'Save Changes'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Adapter type picker in create mode */}
        {mode === 'create' && (
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {PROVIDER_KINDS.map((k) => {
              const entry = PROVIDER_CATALOG[k]
              const active = k === kind
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => switchKind(k)}
                  className={clsx(
                    'flex items-center gap-2 rounded-[7px] border px-2.5 py-2 text-left text-[12px] transition-colors cursor-pointer',
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-[var(--fg-secondary)] hover:border-[var(--border-strong)]'
                  )}
                >
                  <ProviderGlyph kind={k} size="xs" />
                  <span className="truncate font-medium">{entry.label}</span>
                </button>
              )
            })}
          </div>
        )}

        {/* Organised Section Tabs */}
        <div className="flex items-center gap-1 border-b border-[var(--border-hairline)] pb-2 text-[12px]">
          <button
            type="button"
            onClick={() => setTab('connection')}
            className={clsx(
              'rounded-[6px] px-2.5 py-1 font-medium cursor-pointer',
              tab === 'connection'
                ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                : 'text-[var(--fg-muted)] hover:text-[var(--fg-secondary)]'
            )}
          >
            Connection &amp; Auth
          </button>
          <button
            type="button"
            onClick={() => setTab('advanced')}
            className={clsx(
              'rounded-[6px] px-2.5 py-1 font-medium cursor-pointer',
              tab === 'advanced'
                ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                : 'text-[var(--fg-muted)] hover:text-[var(--fg-secondary)]'
            )}
          >
            Timeouts &amp; Parameters
          </button>
          {mode === 'edit' && provider && (
            <button
              type="button"
              onClick={() => setTab('verify')}
              className={clsx(
                'rounded-[6px] px-2.5 py-1 font-medium cursor-pointer',
                tab === 'verify'
                  ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg-secondary)]'
              )}
            >
              Diagnostics &amp; Stream Probe
            </button>
          )}
        </div>

        {tab === 'connection' && (
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
                  Configuration Name
                </label>
                <Input
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                />
              </div>
              <div className="flex items-end justify-between pb-1">
                <span className="text-[12px] text-[var(--fg-secondary)]">Enabled</span>
                <Switch
                  checked={draft.enabled}
                  label="Enable provider"
                  onChange={(enabled) => setDraft((d) => ({ ...d, enabled }))}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
                API Base URL
              </label>
              <Input
                value={draft.baseUrl}
                onChange={(e) => setDraft((d) => ({ ...d, baseUrl: e.target.value }))}
                className="font-mono"
              />
              <p className="mt-1 text-[11px] text-[var(--fg-muted)]">{catalog.baseUrlHelp}</p>
            </div>

            {catalog.apiKey !== 'none' && (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--fg-secondary)]">
                    <KeyRound className="h-3.25 w-3.25" />
                    API Key ({catalog.apiKey})
                  </label>
                  {provider?.hasApiKey && !clearKey && (
                    <div className="flex items-center gap-2">
                      <Badge tone="ok">Stored in OS Keystore</Badge>
                      <button
                        type="button"
                        onClick={() => {
                          setClearKey(true)
                          setApiKeyText('')
                        }}
                        className="text-[11px] text-[var(--danger)] hover:underline cursor-pointer"
                      >
                        Remove key
                      </button>
                    </div>
                  )}
                  {clearKey && (
                    <button
                      type="button"
                      onClick={() => setClearKey(false)}
                      className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      Keep existing key
                    </button>
                  )}
                </div>
                <Input
                  type="password"
                  autoComplete="off"
                  value={apiKeyText}
                  onChange={(e) => {
                    setApiKeyText(e.target.value)
                    if (e.target.value) setClearKey(false)
                  }}
                  placeholder={
                    provider?.hasApiKey && !clearKey
                      ? '•••••••••••• (leave blank to keep stored key)'
                      : 'Enter API key…'
                  }
                  className="font-mono"
                />
                <p className="mt-1 text-[11px] text-[var(--fg-muted)]">{catalog.apiKeyHelp}</p>
              </div>
            )}

            {kind === 'gemini' && (
              <div className="flex items-start justify-between gap-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 p-3">
                <div className="space-y-0.5">
                  <div className="text-[12px] font-medium text-[var(--fg-primary)]">
                    Google AI Studio Free Tier key ($0)
                  </div>
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    Enable if your Gemini API key uses Google AI Studio’s $0 free tier (no Cloud Billing attached). Gemini will then be included in Free ($0) filters and Free-only Auto Routing. Deprecated Gemini generations are hidden automatically.
                  </p>
                </div>
                <Switch
                  checked={draft.params.freeTier === true}
                  label="Google AI Studio Free Tier ($0)"
                  onChange={(v) =>
                    setDraft((d) => ({
                      ...d,
                      params: { ...d.params, freeTier: v }
                    }))
                  }
                />
              </div>
            )}

            {kind === 'openrouter' && (
              <div className="flex items-start justify-between gap-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 p-3">
                <div className="space-y-0.5">
                  <div className="text-[12px] font-medium text-[var(--fg-primary)]">
                    Select free models by default ($0 / :free)
                  </div>
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    Automatically show and select free OpenRouter models by default while hiding paid OpenRouter models unless starred or manually unhidden.
                  </p>
                </div>
                <Switch
                  checked={draft.params.freeModelsOnly === true}
                  label="Select free OpenRouter models by default"
                  onChange={(v) =>
                    setDraft((d) => ({
                      ...d,
                      defaultModel:
                        v && !d.defaultModel ? 'openrouter/free' : d.defaultModel,
                      params: { ...d.params, freeModelsOnly: v }
                    }))
                  }
                />
              </div>
            )}
          </div>
        )}

        {tab === 'advanced' && (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
                Request Timeout (ms)
              </label>
              <Input
                type="number"
                min={1000}
                step={1000}
                value={draft.timeoutMs}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    timeoutMs: Math.max(1000, Number(e.target.value) || 30000)
                  }))
                }
                className="font-mono"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
                Fallback Default Model ID
              </label>
              <Input
                value={draft.defaultModel ?? ''}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, defaultModel: e.target.value.trim() || null }))
                }
                placeholder={
                  kind === 'openrouter' && draft.params.freeModelsOnly === true
                    ? 'openrouter/free'
                    : 'Optional model identifier…'
                }
                className="font-mono"
              />
              {kind === 'openrouter' && providerModels.some((m) => m.isFree) && (
                <Select
                  value=""
                  onChange={(e) => {
                    if (e.target.value) {
                      setDraft((d) => ({ ...d, defaultModel: e.target.value }))
                    }
                  }}
                  className="mt-1.5 h-7.5 text-[11px]"
                >
                  <option value="">Pick a discovered free ($0) OpenRouter model…</option>
                  {providerModels
                    .filter((m) => m.isFree && m.type !== 'embedding' && m.type !== 'image')
                    .map((m) => (
                      <option key={m.modelId} value={m.modelId}>
                        {m.modelId}
                      </option>
                    ))}
                </Select>
              )}
            </div>

            {catalog.params.map((spec) => (
              <div key={spec.key} className="sm:col-span-2">
                <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
                  {spec.label}
                </label>
                {spec.type === 'boolean' ? (
                  <div className="flex items-center gap-2.5">
                    <Switch
                      checked={draft.params[spec.key] === true}
                      label={spec.label}
                      onChange={(v) =>
                        setDraft((d) => ({ ...d, params: { ...d.params, [spec.key]: v } }))
                      }
                    />
                    <span className="text-[11.5px] text-[var(--fg-muted)]">{spec.help}</span>
                  </div>
                ) : (
                  <>
                    <Input
                      type={spec.type === 'number' ? 'number' : 'text'}
                      value={
                        draft.params[spec.key] !== undefined && draft.params[spec.key] !== null
                          ? String(draft.params[spec.key])
                          : ''
                      }
                      placeholder={spec.placeholder}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          params: {
                            ...d.params,
                            [spec.key]:
                              e.target.value === ''
                                ? null
                                : spec.type === 'number'
                                  ? Number(e.target.value)
                                  : e.target.value
                          }
                        }))
                      }
                    />
                    <p className="mt-1 text-[11px] text-[var(--fg-muted)]">{spec.help}</p>
                  </>
                )}
              </div>
            ))}
          </div>
        )}

        {tab === 'verify' && provider && (
          <div className="space-y-3.5 text-[12px]">
            <div className="flex items-center justify-between rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
              <div>
                <div className="font-medium">Endpoint Health Check</div>
                <div className="text-[11px] text-[var(--fg-muted)]">
                  Last checked: {formatRelativeTime(provider.lastCheckedAt)} · net:{' '}
                  {provider.networkLocality}
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={probing}
                onClick={async () => {
                  setProbing(true)
                  try {
                    setProbeRes(await onTest(provider.id))
                  } finally {
                    setProbing(false)
                  }
                }}
              >
                <RefreshCw className={clsx('h-3.5 w-3.5', probing && 'animate-spin')} />
                Test Now
              </Button>
            </div>

            {probeRes && (
              <div
                className={clsx(
                  'rounded-[7px] border p-2.5 text-[11.5px]',
                  probeRes.ok
                    ? 'border-[var(--ok)]/35 bg-[var(--ok-soft)] text-[var(--fg-primary)]'
                    : 'border-[var(--danger)]/40 bg-[var(--danger-soft)] text-[var(--danger)]'
                )}
              >
                <div>{probeRes.message}</div>
                {probeRes.serverInfo && (
                  <div className="mt-0.5 text-[11px] opacity-80">{probeRes.serverInfo}</div>
                )}
              </div>
            )}

            <div className="space-y-2 rounded-[8px] border border-[var(--border-subtle)] p-3">
              <div className="font-medium">Live Streaming Probe</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Input
                  value={streamModel}
                  onChange={(e) => setStreamModel(e.target.value)}
                  placeholder="Model ID…"
                  className="font-mono text-xs"
                />
                <div className="flex gap-1.5 sm:col-span-2">
                  <Input
                    value={streamPrompt}
                    onChange={(e) => setStreamPrompt(e.target.value)}
                    className="text-xs"
                  />
                  {streamReqId ? (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        void ipcInvoke('providers:cancel', { requestId: streamReqId })
                      }
                    >
                      <Square className="h-3 w-3" />
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!streamModel.trim()}
                      onClick={() => void runStreamTest()}
                    >
                      <Play className="h-3 w-3" />
                    </Button>
                  )}
                </div>
              </div>
              {streamOut && (
                <pre className="max-h-36 overflow-y-auto rounded-[6px] bg-[var(--bg-code)] p-2.5 font-mono text-[11px] whitespace-pre-wrap">
                  {streamOut}
                </pre>
              )}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-[7px] border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
            {error}
          </div>
        )}
      </div>
    </Modal>
  )
}

/* ======================== Ollama Pull Modal ======================== */

function OllamaPullModal({
  provider,
  onClose,
  onPulled,
  pushToast
}: {
  provider: ProviderConfigDTO
  onClose: () => void
  onPulled: () => void
  pushToast: (kind: 'ok' | 'error' | 'info', msg: string) => void
}) {
  const [tag, setTag] = useState('')
  const [reqId, setReqId] = useState<string | null>(null)
  const [progress, setProgress] = useState<OllamaPullProgress | null>(null)

  useEffect(() => {
    return ipcOn('ollama:pullProgress', ({ requestId, progress: p }) => {
      if (requestId === reqId) setProgress(p)
    })
  }, [reqId])

  const startPull = async () => {
    if (!tag.trim()) return
    const id = `pull_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    setReqId(id)
    setProgress({ status: 'starting…', completed: null, total: null })
    try {
      await ipcInvoke('ollama:pull', { requestId: id, id: provider.id, model: tag.trim() })
      pushToast('ok', `Pulled ${tag.trim()}`)
      onPulled()
      onClose()
    } catch (e) {
      pushToast('error', (e as Error).message)
    } finally {
      setReqId(null)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      width="md"
      title={`Pull Model on ${provider.name}`}
      subtitle="Download open-weights models directly to your Ollama server."
      footer={
        <>
          {reqId ? (
            <Button
              size="sm"
              variant="danger"
              onClick={() => void ipcInvoke('providers:cancel', { requestId: reqId })}
            >
              Cancel Download
            </Button>
          ) : (
            <>
              <Button size="sm" variant="ghost" onClick={onClose}>
                Close
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={!tag.trim()}
                onClick={() => void startPull()}
              >
                <Download className="h-3.5 w-3.5" />
                Pull Model
              </Button>
            </>
          )}
        </>
      }
    >
      <div className="space-y-3">
        <Input
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          placeholder="e.g. llama3.2:3b, qwen2.5-coder:7b, nomic-embed-text"
          disabled={Boolean(reqId)}
          className="font-mono"
          autoFocus
        />
        {progress && (
          <div className="space-y-1.5 text-[11.5px] text-[var(--fg-secondary)]">
            <div className="flex justify-between font-mono">
              <span>{progress.status}</span>
              {progress.total && progress.completed !== null && (
                <span>{Math.round((progress.completed / progress.total) * 100)}%</span>
              )}
            </div>
            {progress.total && progress.completed !== null && (
              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-active)]">
                <div
                  className="h-full bg-[var(--accent)] transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((progress.completed / progress.total) * 100))}%`
                  }}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
