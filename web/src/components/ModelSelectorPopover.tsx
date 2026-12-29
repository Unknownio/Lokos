'use client'

import clsx from 'clsx'
import { Check, ChevronDown, Cloud, HardDrive, Laptop, Search, Settings, Star } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CloudModelDTO } from '@/lib/provider-types'
import { ProviderLogo } from './ProviderLogo'

const DESKTOP_RELEASES_URL = 'https://github.com/Unknownio/Lokos/releases'

function formatCtx(ctx: number | null): string {
  if (!ctx || ctx <= 0) return ''
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M ctx`
  return `${Math.round(ctx / 1000)}K ctx`
}

export function modelKey(m: { providerId: string; modelId: string }): string {
  return `${m.providerId}::${m.modelId}`
}

export function ModelSelectorPopover({
  models,
  selectedProviderId,
  selectedModelId,
  favoriteKeys,
  recentKeys,
  onSelect,
  onToggleFavorite,
  onOpenProvidersSettings,
  compact = false
}: {
  models: CloudModelDTO[]
  selectedProviderId: string
  selectedModelId: string
  favoriteKeys: string[]
  recentKeys: string[]
  onSelect: (providerId: string, modelId: string) => void
  onToggleFavorite: (key: string) => void
  onOpenProvidersSettings: () => void
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)

  const activeModel = useMemo(
    () =>
      models.find(
        (m) => m.providerId === selectedProviderId && m.modelId === selectedModelId
      ) ?? models[0] ?? null,
    [models, selectedProviderId, selectedModelId]
  )

  useEffect(() => {
    if (!open) return
    setQuery('')
    setTimeout(() => searchRef.current?.focus(), 10)
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return models
    return models.filter(
      (m) =>
        m.displayName.toLowerCase().includes(q) ||
        m.modelId.toLowerCase().includes(q) ||
        m.providerName.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q)
    )
  }, [models, query])

  const favSet = useMemo(() => new Set(favoriteKeys), [favoriteKeys])
  const favoriteModels = useMemo(
    () => filtered.filter((m) => favSet.has(modelKey(m))),
    [filtered, favSet]
  )
  const recentModels = useMemo(() => {
    if (query.trim()) return []
    const out: CloudModelDTO[] = []
    for (const k of recentKeys) {
      if (favSet.has(k)) continue
      const hit = filtered.find((m) => modelKey(m) === k)
      if (hit) out.push(hit)
      if (out.length >= 4) break
    }
    return out
  }, [filtered, recentKeys, favSet, query])

  const groupedByProvider = useMemo(() => {
    const groups = new Map<string, CloudModelDTO[]>()
    for (const m of filtered) {
      const list = groups.get(m.providerName) ?? []
      list.push(m)
      groups.set(m.providerName, list)
    }
    return Array.from(groups.entries())
  }, [filtered])

  const renderRow = (m: CloudModelDTO, keyPrefix: string) => {
    const k = modelKey(m)
    const selected =
      m.providerId === selectedProviderId && m.modelId === selectedModelId
    const fav = favSet.has(k)
    const ctxText = formatCtx(m.contextWindow)

    return (
      <div
        key={`${keyPrefix}:${k}`}
        onClick={() => {
          onSelect(m.providerId, m.modelId)
          setOpen(false)
        }}
        className={clsx(
          'group flex cursor-pointer items-start justify-between gap-2.5 px-2.5 py-2 transition-colors',
          selected
            ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
            : 'hover:bg-[var(--bg-hover)]'
        )}
        style={{ borderRadius: 'var(--radius-sm)' }}
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--fg-secondary)]">
            <ProviderLogo kind={m.providerKind} className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-[12.5px] font-medium text-[var(--fg-primary)]">
                {m.displayName}
              </span>
              {m.locality === 'local' ? (
                <span className="inline-flex items-center gap-1 rounded bg-[var(--ok-soft)] px-1.5 py-0.25 text-[10px] font-medium text-[var(--ok)]">
                  <HardDrive className="h-2.5 w-2.5" />
                  LOCAL
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-surface)] px-1.5 py-0.25 text-[10px] text-[var(--fg-muted)]">
                  <Cloud className="h-2.5 w-2.5" />
                  CLOUD
                </span>
              )}
              {m.isFree && (
                <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.25 font-mono text-[10px] font-medium text-[var(--accent)]">
                  $0
                </span>
              )}
              {ctxText && (
                <span className="font-mono text-[10px] text-[var(--fg-muted)]">
                  {ctxText}
                </span>
              )}
            </div>
            <p className="mt-0.5 line-clamp-1 text-[11px] text-[var(--fg-muted)]">
              {m.description}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            title={fav ? 'Remove from favorites' : 'Pin to favorites'}
            onClick={(e) => {
              e.stopPropagation()
              onToggleFavorite(k)
            }}
            className={clsx(
              'rounded p-1 transition-colors cursor-pointer',
              fav
                ? 'text-amber-400'
                : 'text-[var(--fg-muted)] opacity-0 group-hover:opacity-100 hover:text-[var(--fg-primary)]'
            )}
          >
            <Star className={clsx('h-3.25 w-3.25', fav && 'fill-current')} />
          </button>
          {selected && <Check className="h-3.5 w-3.5 text-[var(--accent)]" />}
        </div>
      </div>
    )
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={clsx(
          'inline-flex items-center gap-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] cursor-pointer',
          compact ? 'h-7.5 px-2.5 text-[12px]' : 'h-8 px-2.75 text-[12.5px]'
        )}
        style={{ borderRadius: 'var(--radius-sm)' }}
      >
        {activeModel ? (
          <>
            <ProviderLogo kind={activeModel.providerKind} className="h-3.5 w-3.5 shrink-0" />
            <span className="max-w-[145px] truncate font-medium text-[var(--fg-primary)] sm:max-w-[220px]">
              {activeModel.displayName}
            </span>
            {activeModel.locality === 'local' && (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ok)]" title="Local model" />
            )}
          </>
        ) : (
          <span className="text-[var(--fg-muted)]">Select model…</span>
        )}
        <ChevronDown className="h-3.25 w-3.25 shrink-0 text-[var(--fg-muted)]" />
      </button>

      {open && (
        <div
          className="absolute bottom-full left-0 z-50 mb-2 w-[340px] max-w-[92vw] overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-popover)] sm:w-[410px]"
          style={{
            borderRadius: 'var(--radius-lg)',
            boxShadow: 'var(--shadow-popover)'
          }}
        >
          <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] px-3 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search models, providers, capabilities…"
              className="w-full bg-transparent text-[12.5px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none"
            />
          </div>

          <div className="max-h-[340px] overflow-y-auto p-1.5">
            {models.length === 0 ? (
              <div className="px-3 py-6 text-center text-[12px] text-[var(--fg-muted)]">
                <p>No active models configured yet.</p>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    onOpenProvidersSettings()
                  }}
                  className="mt-2 inline-flex items-center gap-1.5 rounded bg-[var(--accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--accent-fg)] cursor-pointer"
                >
                  <Settings className="h-3.25 w-3.25" />
                  Configure Providers
                </button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-3 py-6 text-center text-[12px] text-[var(--fg-muted)]">
                No models matching &ldquo;{query}&rdquo;
              </div>
            ) : (
              <div className="space-y-2">
                {favoriteModels.length > 0 && (
                  <div>
                    <div className="px-2.5 py-1 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                      Favorites
                    </div>
                    {favoriteModels.map((m) => renderRow(m, 'fav'))}
                  </div>
                )}

                {recentModels.length > 0 && (
                  <div>
                    <div className="px-2.5 py-1 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                      Recently Used
                    </div>
                    {recentModels.map((m) => renderRow(m, 'rec'))}
                  </div>
                )}

                {groupedByProvider.map(([provName, list]) => (
                  <div key={provName}>
                    <div className="px-2.5 py-1 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                      {provName}
                    </div>
                    {list.map((m) => renderRow(m, 'all'))}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/50 px-3 py-2 text-[11px] text-[var(--fg-muted)]">
            <div className="flex items-center justify-between">
              <span>{models.length} Web models ready</span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  onOpenProvidersSettings()
                }}
                className="text-[var(--accent)] hover:underline cursor-pointer"
              >
                Manage Providers →
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 text-[10.5px]">
              <span className="inline-flex items-center gap-1 truncate">
                <Laptop className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                <span>Coding &amp; large models run in Lokos Desktop</span>
              </span>
              <a
                href={DESKTOP_RELEASES_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="shrink-0 font-medium text-[var(--accent)] hover:underline"
              >
                Get App ↗
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
