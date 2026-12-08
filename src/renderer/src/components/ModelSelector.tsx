import type { ProviderConfigDTO, ProviderKind, RegistryModelDTO } from '@shared/types'
import clsx from 'clsx'
import {
  Check,
  ChevronDown,
  Cloud,
  HardDrive,
  Plus,
  Search,
  Sparkles,
  Star
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Badge, Input, ProviderGlyph, StatusDot } from './ui'

export interface ModelSelectionValue {
  configId: string
  modelId: string
}

interface SelectableEntry {
  key: string
  configId: string
  modelId: string
  providerName: string
  providerKind: ProviderKind
  locality: 'local' | 'cloud'
  availability: 'available' | 'untested' | 'unreachable' | 'disabled'
  favorite: boolean
  contextWindow: number | null
}

export function ModelSelector({
  value,
  onChange,
  providers,
  registryModels,
  allowAuto = true,
  autoSubLabel,
  onOpenModelsWorkspace,
  compact = false,
  align = 'right'
}: {
  value: ModelSelectionValue
  onChange: (next: ModelSelectionValue) => void
  providers: ProviderConfigDTO[]
  registryModels: RegistryModelDTO[]
  allowAuto?: boolean
  autoSubLabel?: string
  onOpenModelsWorkspace?: () => void
  compact?: boolean
  align?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [locTab, setLocTab] = useState<'all' | 'local' | 'cloud'>('all')
  const [manualModel, setManualModel] = useState('')

  const wrapRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open) return
    setTimeout(() => searchRef.current?.focus(), 10)
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const enabledProviders = useMemo(() => providers.filter((p) => p.enabled), [providers])

  const entries = useMemo<SelectableEntry[]>(() => {
    const list: SelectableEntry[] = []
    const seen = new Set<string>()
    for (const m of registryModels) {
      if (!m.providerEnabled || m.type === 'embedding' || m.type === 'image') continue
      const key = `${m.configId}::${m.modelId}`
      seen.add(key)
      list.push({
        key,
        configId: m.configId,
        modelId: m.modelId,
        providerName: m.providerName,
        providerKind: m.providerKind,
        locality: m.locality,
        availability: m.availability,
        favorite: m.favorite,
        contextWindow: m.contextWindow
      })
    }
    for (const p of enabledProviders) {
      if (p.defaultModel) {
        const key = `${p.id}::${p.defaultModel}`
        if (!seen.has(key)) {
          list.push({
            key,
            configId: p.id,
            modelId: p.defaultModel,
            providerName: p.name,
            providerKind: p.kind,
            locality: p.locality,
            availability: p.status === 'ok' ? 'available' : p.status === 'error' ? 'unreachable' : 'untested',
            favorite: false,
            contextWindow: null
          })
        }
      }
    }
    return list
  }, [registryModels, enabledProviders])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return entries.filter((e) => {
      if (locTab !== 'all' && e.locality !== locTab) return false
      if (!q) return true
      return (
        e.modelId.toLowerCase().includes(q) ||
        e.providerName.toLowerCase().includes(q) ||
        e.providerKind.toLowerCase().includes(q)
      )
    })
  }, [entries, query, locTab])

  const isAuto = value.configId === 'auto' || value.modelId === 'auto'
  const currentEntry = useMemo(
    () =>
      isAuto
        ? null
        : entries.find((e) => e.configId === value.configId && e.modelId === value.modelId) ?? null,
    [entries, isAuto, value.configId, value.modelId]
  )
  const currentProvider = useMemo(
    () => (isAuto ? null : providers.find((p) => p.id === value.configId) ?? null),
    [isAuto, providers, value.configId]
  )

  const statusTone = isAuto
    ? 'accent'
    : currentEntry?.availability === 'available' || currentProvider?.status === 'ok'
      ? 'ok'
      : currentEntry?.availability === 'unreachable' || currentProvider?.status === 'error'
        ? 'danger'
        : 'warn'

  return (
    <div ref={wrapRef} className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={clsx(
          'inline-flex items-center gap-2 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-left transition-colors hover:border-[var(--border-strong)] cursor-pointer select-none',
          compact ? 'h-7 px-2 text-[11.5px]' : 'h-7.5 px-2.5 text-[12px]'
        )}
      >
        {isAuto ? (
          <>
            <ProviderGlyph kind="auto" size="xs" />
            <span className="font-medium text-[var(--fg-primary)]">Auto Router</span>
            {autoSubLabel && (
              <span className="hidden text-[11px] text-[var(--fg-muted)] sm:inline">
                · {autoSubLabel}
              </span>
            )}
          </>
        ) : currentEntry || currentProvider ? (
          <>
            <ProviderGlyph
              kind={currentEntry?.providerKind ?? currentProvider?.kind ?? 'openai-compatible'}
              size="xs"
            />
            <span className="max-w-44 truncate font-mono text-[11.5px] font-medium text-[var(--fg-primary)]">
              {value.modelId || 'Select model'}
            </span>
            <StatusDot tone={statusTone} />
            <span
              className={clsx(
                'hidden text-[10px] font-medium uppercase tracking-wider md:inline',
                (currentEntry?.locality ?? currentProvider?.locality) === 'local'
                  ? 'text-[var(--ok)]'
                  : 'text-[var(--accent)]'
              )}
            >
              {currentEntry?.locality ?? currentProvider?.locality}
            </span>
          </>
        ) : (
          <>
            <StatusDot tone="muted" />
            <span className="text-[var(--fg-secondary)]">
              {enabledProviders.length === 0 ? 'No provider connected' : 'Select model'}
            </span>
          </>
        )}
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
      </button>

      {open && (
        <div
          className={clsx(
            'animate-popover absolute top-full z-50 mt-1.5 flex w-84 flex-col overflow-hidden rounded-[9px] border border-[var(--border-strong)] bg-[var(--bg-popover)] shadow-[var(--shadow-popover)]',
            align === 'right' ? 'right-0' : 'left-0'
          )}
        >
          {/* Search & Locality Filter Header */}
          <div className="space-y-2 border-b border-[var(--border-hairline)] p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--fg-muted)]" />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search models or providers…"
                className="h-7.5 w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-input)] pr-2.5 pl-8 text-[12px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] focus:border-[var(--border-focus)] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 text-[11px]">
              {(['all', 'local', 'cloud'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setLocTab(t)}
                  className={clsx(
                    'rounded-[5px] px-2 py-0.5 font-medium capitalize transition-colors cursor-pointer',
                    locTab === t
                      ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                      : 'text-[var(--fg-muted)] hover:text-[var(--fg-secondary)]'
                  )}
                >
                  {t}
                </button>
              ))}
              <span className="ml-auto font-mono text-[10.5px] text-[var(--fg-muted)]">
                {filtered.length} model{filtered.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>

          <div className="max-h-76 overflow-y-auto p-1.5">
            {/* Auto Intelligent Router Option */}
            {allowAuto && enabledProviders.length > 0 && !query.trim() && (
              <button
                type="button"
                onClick={() => {
                  onChange({ configId: 'auto', modelId: 'auto' })
                  setOpen(false)
                }}
                className={clsx(
                  'mb-1 flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-2 text-left transition-colors cursor-pointer',
                  isAuto
                    ? 'bg-[var(--violet-soft)] text-[var(--fg-primary)]'
                    : 'hover:bg-[var(--bg-hover)]'
                )}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <ProviderGlyph kind="auto" size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[12px] font-medium">
                      <span>Auto (Intelligent Router)</span>
                      <Sparkles className="h-3 w-3 text-[var(--violet)]" />
                    </div>
                    <div className="truncate text-[10.5px] text-[var(--fg-muted)]">
                      Matches task complexity, capabilities, cost &amp; privacy
                    </div>
                  </div>
                </div>
                {isAuto && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--violet)]" />}
              </button>
            )}

            {/* Model items */}
            {filtered.length === 0 ? (
              <div className="px-3 py-5 text-center text-[11.5px] text-[var(--fg-muted)]">
                {enabledProviders.length === 0
                  ? 'No AI providers configured yet.'
                  : 'No models matched your filter.'}
              </div>
            ) : (
              filtered.map((item) => {
                const selected =
                  !isAuto && value.configId === item.configId && value.modelId === item.modelId
                const dotTone =
                  item.availability === 'available'
                    ? 'ok'
                    : item.availability === 'unreachable'
                      ? 'danger'
                      : 'warn'
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      onChange({ configId: item.configId, modelId: item.modelId })
                      setOpen(false)
                    }}
                    className={clsx(
                      'flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.75 text-left transition-colors cursor-pointer',
                      selected ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-hover)]'
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ProviderGlyph kind={item.providerKind} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-[12px] font-medium text-[var(--fg-primary)]">
                            {item.modelId}
                          </span>
                          {item.favorite && (
                            <Star className="h-2.75 w-2.75 shrink-0 fill-[var(--warn)] text-[var(--warn)]" />
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--fg-muted)]">
                          <StatusDot tone={dotTone} />
                          <span className="truncate">{item.providerName}</span>
                          {item.contextWindow && (
                            <span className="font-mono">
                              · {Math.round(item.contextWindow / 1024)}k
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Badge tone={item.locality === 'local' ? 'ok' : 'accent'}>
                        {item.locality === 'local' ? (
                          <HardDrive className="h-2.5 w-2.5" />
                        ) : (
                          <Cloud className="h-2.5 w-2.5" />
                        )}
                        {item.locality}
                      </Badge>
                      {selected && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
                    </div>
                  </button>
                )
              })
            )}

            {/* Manual custom model ID entry when provider hasn't refreshed models yet */}
            {enabledProviders.length > 0 && entries.length === 0 && (
              <div className="mt-1 space-y-1.5 border-t border-[var(--border-hairline)] p-2">
                <div className="text-[11px] text-[var(--fg-secondary)]">
                  Enter model ID manually on {enabledProviders[0]?.name}:
                </div>
                <div className="flex gap-1.5">
                  <Input
                    value={manualModel}
                    onChange={(e) => setManualModel(e.target.value)}
                    placeholder="e.g. llama3.2 or gpt-4o-mini"
                    className="h-7 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={!manualModel.trim()}
                    onClick={() => {
                      if (!enabledProviders[0]) return
                      onChange({
                        configId: enabledProviders[0].id,
                        modelId: manualModel.trim()
                      })
                      setOpen(false)
                    }}
                    className="rounded-[6px] bg-[var(--accent)] px-2.5 text-[11.5px] font-medium text-white disabled:opacity-40 cursor-pointer"
                  >
                    Use
                  </button>
                </div>
              </div>
            )}
          </div>

          {onOpenModelsWorkspace && (
            <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-2.5 py-2">
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  onOpenModelsWorkspace()
                }}
                className="flex w-full items-center justify-between rounded-[5px] px-2 py-1 text-[11.5px] font-medium text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Plus className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Manage Models &amp; Providers
                </span>
                <span className="text-[10.5px] text-[var(--fg-muted)]">^7</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
