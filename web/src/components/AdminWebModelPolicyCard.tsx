'use client'

import clsx from 'clsx'
import {
  Check,
  Laptop,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  AdminCatalogModelDTO,
  ProviderDTO,
  WebModelPolicyDTO,
  WebModelPolicyMode
} from '@/lib/provider-types'
import { ProviderLogo } from './ProviderLogo'

const POLICY_MODES: {
  id: WebModelPolicyMode
  title: string
  description: string
}[] = [
  {
    id: 'small_only',
    title: 'Smaller Models Only (Default)',
    description:
      'Loads fast, compact models (≤12B & lightweight cloud tiers) by default and avoids big models on Web.'
  },
  {
    id: 'all',
    title: 'Show Every Non-Coding Model',
    description:
      'Exposes both small and large general models on Web. Dedicated coding models remain Desktop App only.'
  },
  {
    id: 'specific',
    title: 'Specific Models Only',
    description:
      'Only the exact models you approve below will load for Web users (coding models stay Desktop App only).'
  }
]

export function AdminWebModelPolicyCard({
  providers,
  openRouterFreeOnly,
  initialPolicy,
  onPolicySaved
}: {
  providers: ProviderDTO[]
  openRouterFreeOnly: boolean
  initialPolicy: WebModelPolicyDTO | null
  onPolicySaved: (next: WebModelPolicyDTO) => void
}) {
  const [mode, setMode] = useState<WebModelPolicyMode>(
    initialPolicy?.mode ?? 'small_only'
  )
  const [allowedModels, setAllowedModels] = useState<string[]>(
    initialPolicy?.allowedModels ?? []
  )
  const [catalog, setCatalog] = useState<AdminCatalogModelDTO[]>([])
  const [loadingCatalog, setLoadingCatalog] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedNotice, setSavedNotice] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [customModelInput, setCustomModelInput] = useState('')
  const [showCatalogPreview, setShowCatalogPreview] = useState(false)

  useEffect(() => {
    if (!initialPolicy) return
    setMode(initialPolicy.mode)
    setAllowedModels(initialPolicy.allowedModels)
  }, [initialPolicy])

  const loadFullAdminCatalog = useCallback(async () => {
    const enabled = providers.filter((p) => p.enabled)
    if (enabled.length === 0) {
      setCatalog([])
      return
    }
    setLoadingCatalog(true)
    try {
      const merged: AdminCatalogModelDTO[] = []
      await Promise.all(
        enabled.map(async (p) => {
          const params = new URLSearchParams({ includeCatalog: '1' })
          if (p.kind === 'openrouter' && openRouterFreeOnly) {
            params.set('freeOnly', '1')
          }
          const res = await fetch(`/api/providers/${p.id}/models?${params.toString()}`, {
            cache: 'no-store'
          })
          if (!res.ok) return
          const d = (await res.json()) as { adminCatalog?: AdminCatalogModelDTO[] }
          if (Array.isArray(d.adminCatalog)) {
            merged.push(...d.adminCatalog)
          }
        })
      )
      setCatalog(merged)
    } finally {
      setLoadingCatalog(false)
    }
  }, [openRouterFreeOnly, providers])

  useEffect(() => {
    if (mode === 'specific' || showCatalogPreview) {
      void loadFullAdminCatalog()
    }
  }, [loadFullAdminCatalog, mode, showCatalogPreview])

  const allowedLowerSet = useMemo(
    () => new Set(allowedModels.map((x) => x.trim().toLowerCase())),
    [allowedModels]
  )

  const toggleAllowedModelId = (modelId: string) => {
    const norm = modelId.trim().toLowerCase()
    if (allowedLowerSet.has(norm)) {
      setAllowedModels((prev) => prev.filter((x) => x.trim().toLowerCase() !== norm))
    } else {
      setAllowedModels((prev) => [...prev, modelId.trim()])
    }
  }

  const addCustomModelEntry = (e: React.FormEvent) => {
    e.preventDefault()
    const raw = customModelInput.trim()
    if (!raw) return
    if (!allowedLowerSet.has(raw.toLowerCase())) {
      setAllowedModels((prev) => [...prev, raw])
    }
    setCustomModelInput('')
  }

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase()
    return catalog.filter((m) => {
      if (!q) return true
      return (
        m.displayName.toLowerCase().includes(q) ||
        m.modelId.toLowerCase().includes(q) ||
        m.providerName.toLowerCase().includes(q) ||
        m.tier.includes(q)
      )
    })
  }, [catalog, search])

  const stats = useMemo(() => {
    let small = 0
    let large = 0
    let coding = 0
    for (const m of catalog) {
      if (m.tier === 'coding_desktop_only') coding++
      else if (m.tier === 'large') large++
      else small++
    }
    return { small, large, coding }
  }, [catalog])

  const savePolicy = async () => {
    setSaving(true)
    setErrorMsg(null)
    setSavedNotice(null)
    try {
      const res = await fetch('/api/model-policy', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode,
          allowedModels
        })
      })
      const data = (await res.json()) as {
        policy?: WebModelPolicyDTO
        error?: { message?: string }
      }
      if (!res.ok || !data.policy) {
        throw new Error(data.error?.message || 'Failed to update Web Model Policy.')
      }
      setMode(data.policy.mode)
      setAllowedModels(data.policy.allowedModels)
      onPolicySaved(data.policy)
      setSavedNotice('Web Model Policy saved and applied across Web.')
      setTimeout(() => setSavedNotice(null), 3500)
    } catch (err) {
      setErrorMsg((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="space-y-4 border border-[var(--accent)]/35 bg-[var(--bg-surface)]/65 p-4"
      style={{ borderRadius: 'var(--radius-lg)' }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-[13.5px] font-semibold text-[var(--fg-primary)]">
                Web Model Visibility Policy
              </h3>
              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.25 font-mono text-[10px] font-semibold text-[var(--accent)]">
                ADMIN
              </span>
            </div>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
              Control which AI models load on Lokos Web. Dedicated coding models are always
              exclusive to the <strong>Lokos Desktop App</strong>, where the full unfiltered catalog
              is shown.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowCatalogPreview((v) => !v)}
          className="text-[11.5px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
        >
          {showCatalogPreview || mode === 'specific'
            ? 'Refresh / Inspect Catalog'
            : 'Inspect Full Provider Catalog'}
        </button>
      </div>

      {/* 3 Policy Mode Cards */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {POLICY_MODES.map((opt) => {
          const active = mode === opt.id
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMode(opt.id)}
              className={clsx(
                'flex flex-col justify-between border p-3 text-left transition-colors cursor-pointer',
                active
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]/55 hover:border-[var(--border-strong)]'
              )}
              style={{ borderRadius: 'var(--radius-md)' }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[12.5px] font-semibold text-[var(--fg-primary)]">
                  {opt.title}
                </span>
                {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
              </div>
              <p className="mt-1.5 text-[11px] leading-snug text-[var(--fg-muted)]">
                {opt.description}
              </p>
            </button>
          )
        })}
      </div>

      {/* Specific Model Selector & Full Catalog Inspector */}
      {(mode === 'specific' || showCatalogPreview) && (
        <div
          className="space-y-3 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3.5"
          style={{ borderRadius: 'var(--radius-md)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            <div className="flex flex-wrap items-center gap-2 text-[var(--fg-secondary)]">
              <span className="font-medium text-[var(--fg-primary)]">
                Provider Catalog ({catalog.length})
              </span>
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.25 font-mono text-[10px] text-emerald-400">
                {stats.small} small
              </span>
              <span className="rounded bg-amber-500/15 px-1.5 py-0.25 font-mono text-[10px] text-amber-300">
                {stats.large} big
              </span>
              <span className="rounded bg-violet-500/15 px-1.5 py-0.25 font-mono text-[10px] text-violet-300">
                {stats.coding} coding (Desktop App only)
              </span>
            </div>

            <div className="flex items-center gap-2">
              {mode === 'specific' && catalog.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const smallIds = Array.from(
                        new Set(
                          catalog
                            .filter((m) => m.tier === 'small')
                            .map((m) => m.modelId)
                        )
                      )
                      setAllowedModels(smallIds)
                    }}
                    className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    Select small
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllowedModels([])}
                    className="text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    Clear
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void loadFullAdminCatalog()}
                title="Reload catalog"
                className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.75 text-[11px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <RefreshCw className={clsx('h-3 w-3', loadingCatalog && 'animate-spin')} />
                <span>Sync</span>
              </button>
            </div>
          </div>

          {mode === 'specific' && (
            <form onSubmit={addCustomModelEntry} className="flex items-center gap-1.5">
              <input
                value={customModelInput}
                onChange={(e) => setCustomModelInput(e.target.value)}
                placeholder="Add specific model ID manually (e.g. llama3.2:3b or gpt-4o-mini)…"
                className="h-7.5 flex-1 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 font-mono text-[11.5px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none focus:border-[var(--accent)]"
                style={{ borderRadius: 'var(--radius-sm)' }}
              />
              <button
                type="submit"
                className="inline-flex h-7.5 items-center gap-1 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11.5px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <Plus className="h-3.25 w-3.25" />
                Add ID
              </button>
            </form>
          )}

          {mode === 'specific' && allowedModels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.25">
              {allowedModels.map((entry) => (
                <span
                  key={entry}
                  className="inline-flex items-center gap-1 rounded border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--accent)]"
                >
                  <span>{entry}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${entry}`}
                    onClick={() =>
                      setAllowedModels((prev) => prev.filter((x) => x !== entry))
                    }
                    className="hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    <X className="h-2.75 w-2.75" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--fg-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter discovered models by name, ID, provider, or tier…"
              className="h-7.5 w-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-2.5 pl-8 text-[11.5px] outline-none focus:border-[var(--accent)]"
              style={{ borderRadius: 'var(--radius-sm)' }}
            />
          </div>

          <div className="max-h-56 divide-y divide-[var(--border-hairline)] overflow-y-auto border border-[var(--border-hairline)] bg-[var(--bg-surface)]/50">
            {loadingCatalog ? (
              <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-[var(--fg-muted)]">
                <Loader2 className="h-3.75 w-3.75 animate-spin text-[var(--accent)]" />
                Loading full provider catalog…
              </div>
            ) : filteredCatalog.length === 0 ? (
              <div className="py-6 text-center text-[11.5px] text-[var(--fg-muted)]">
                No models found in connected providers.
              </div>
            ) : (
              filteredCatalog.map((m) => {
                const isCoding = m.tier === 'coding_desktop_only'
                const isChecked =
                  !isCoding &&
                  (mode === 'all' ||
                    (mode === 'small_only' && m.tier === 'small') ||
                    (mode === 'specific' &&
                      allowedLowerSet.has(m.modelId.trim().toLowerCase())))

                return (
                  <div
                    key={`${m.providerId}::${m.modelId}`}
                    onClick={() => {
                      if (mode === 'specific' && !isCoding) {
                        toggleAllowedModelId(m.modelId)
                      }
                    }}
                    className={clsx(
                      'flex items-center justify-between gap-2 px-3 py-2 text-[12px]',
                      isCoding
                        ? 'opacity-65'
                        : mode === 'specific'
                          ? 'cursor-pointer hover:bg-[var(--bg-hover)]'
                          : ''
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {mode === 'specific' ? (
                        isCoding ? (
                          <Lock className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                        ) : (
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleAllowedModelId(m.modelId)}
                            onClick={(e) => e.stopPropagation()}
                            className="h-3.75 w-3.75 shrink-0 accent-[var(--accent)]"
                          />
                        )
                      ) : null}
                      <ProviderLogo kind={m.providerKind} className="h-3.5 w-3.5 shrink-0" />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--fg-primary)]">
                          {m.displayName}
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-[var(--fg-muted)]">
                          {m.providerName} · {m.modelId}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {isCoding ? (
                        <span className="inline-flex items-center gap-1 rounded bg-violet-500/15 px-1.75 py-0.5 font-mono text-[10px] text-violet-300">
                          <Laptop className="h-2.75 w-2.75" />
                          CODING · APP ONLY
                        </span>
                      ) : m.tier === 'large' ? (
                        <span className="rounded bg-amber-500/15 px-1.75 py-0.5 font-mono text-[10px] text-amber-300">
                          BIG MODEL
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-500/15 px-1.75 py-0.5 font-mono text-[10px] text-emerald-400">
                          SMALL
                        </span>
                      )}
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* Save Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="text-[11.5px]">
          {errorMsg ? (
            <span className="text-[var(--danger)]">{errorMsg}</span>
          ) : savedNotice ? (
            <span className="text-emerald-400">{savedNotice}</span>
          ) : (
            <span className="text-[var(--fg-muted)]">
              Applies to all Web sessions immediately. Lokos Desktop App always displays all models.
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void savePolicy()}
          className="inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3.5 text-[12px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50 cursor-pointer"
          style={{ borderRadius: 'var(--radius-sm)' }}
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          <span>Save Web Policy</span>
        </button>
      </div>
    </div>
  )
}
