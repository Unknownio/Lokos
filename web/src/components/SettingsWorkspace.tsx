'use client'

import clsx from 'clsx'
import {
  Activity,
  ArrowLeft,
  Check,
  Cpu,
  Gauge,
  Loader2,
  MessageSquare,
  Palette,
  PlugZap,
  Plus,
  Settings,
  Sliders,
  Smartphone,
  Trash2
} from 'lucide-react'
import { useMemo, useState } from 'react'
import type {
  AccentColorId,
  ChatWidthMode,
  CloudSettings,
  CornerRadiusMode,
  DefaultLanding,
  FontSizeScale,
  MessageItem,
  SidebarBehavior,
  ThemeMode,
  UiDensity,
  UiLanguage
} from '@/lib/client-vault'
import {
  DEFAULT_BASE_URLS,
  type CloudModelDTO,
  type CloudProviderKind,
  type ProviderDTO
} from '@/lib/provider-types'
import { ProviderLogo } from './ProviderLogo'

export type SettingsTabId = 'general' | 'providers' | 'chat' | 'appearance' | 'advanced'

export interface ClientLogEntry {
  id: string
  ts: number
  level: 'info' | 'warn' | 'error'
  event: string
  detail: string
}

export interface DeviceSessionInfo {
  id: string
  deviceLabel: string
  createdAt: number
  lastSeen: number
  current: boolean
}

const PROVIDER_CARDS: {
  kind: CloudProviderKind
  label: string
  subtitle: string
  needsUrl?: boolean
  keyPlaceholder: string
}[] = [
  {
    kind: 'openai',
    label: 'OpenAI',
    subtitle: 'GPT-4.1, GPT-4o, o3 & o4 reasoning models',
    keyPlaceholder: 'sk-proj-…'
  },
  {
    kind: 'gemini',
    label: 'Google Gemini',
    subtitle: 'Gemini 2.5 Pro & Flash with 1M token context',
    keyPlaceholder: 'AIzaSy…'
  },
  {
    kind: 'anthropic',
    label: 'Anthropic',
    subtitle: 'Claude Opus 4.5, Sonnet 4.5 & Haiku 3.5',
    keyPlaceholder: 'sk-ant-…'
  },
  {
    kind: 'openrouter',
    label: 'OpenRouter',
    subtitle: 'Unified router for 300+ models including $0 Free endpoints',
    keyPlaceholder: 'sk-or-v1-…'
  },
  {
    kind: 'ollama',
    label: 'Ollama',
    subtitle: 'Local Ollama server (use public http:// or https:// URL when hosted on Vercel)',
    needsUrl: true,
    keyPlaceholder: 'Optional bearer token'
  },
  {
    kind: 'lmstudio',
    label: 'LM Studio',
    subtitle: 'Local LM Studio server (use public http:// or https:// URL when hosted on Vercel)',
    needsUrl: true,
    keyPlaceholder: 'Optional bearer token'
  },
  {
    kind: 'openai-compatible',
    label: 'Custom OpenAI-Compatible API',
    subtitle: 'vLLM, Together, Groq, Fireworks, DeepSeek, or enterprise gateway',
    needsUrl: true,
    keyPlaceholder: 'API key (optional)'
  }
]

const ACCENT_SWATCHES: { id: AccentColorId; label: string; hex: string }[] = [
  { id: 'blue', label: 'Blue', hex: '#4f8cff' },
  { id: 'indigo', label: 'Indigo', hex: '#6e7bf2' },
  { id: 'emerald', label: 'Emerald', hex: '#2bb673' },
  { id: 'violet', label: 'Violet', hex: '#9b7bf7' },
  { id: 'amber', label: 'Amber', hex: '#e59a2d' },
  { id: 'rose', label: 'Rose', hex: '#e6647a' }
]

function Toggle({
  checked,
  onChange,
  label
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={clsx(
        'relative inline-flex h-5.5 w-10 shrink-0 items-center rounded-full border transition-colors cursor-pointer',
        checked
          ? 'border-[var(--accent)] bg-[var(--accent)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
      )}
    >
      <span
        className={clsx(
          'inline-block h-4 w-4 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-5' : 'translate-x-0.5'
        )}
      />
    </button>
  )
}

function SettingRow({
  title,
  description,
  children
}: {
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col justify-between gap-3 border-b border-[var(--border-hairline)] py-3.5 last:border-b-0 sm:flex-row sm:items-center">
      <div className="max-w-md">
        <div className="text-[13px] font-medium text-[var(--fg-primary)]">{title}</div>
        <div className="mt-0.5 text-[12px] leading-relaxed text-[var(--fg-muted)]">
          {description}
        </div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function SettingsWorkspace({
  settings,
  providers,
  models,
  messages,
  logs,
  devices,
  usedBytes,
  quotaBytes,
  onBackToChat,
  onUpdateSettings,
  onAddProvider,
  onUpdateProvider,
  onDeleteProvider,
  onTestProvider,
  onTestMcp,
  onClearLogs,
  onRevokeDevice,
  onChangeRecoveryPassword
}: {
  settings: CloudSettings
  providers: ProviderDTO[]
  models: CloudModelDTO[]
  messages: MessageItem[]
  logs: ClientLogEntry[]
  devices: DeviceSessionInfo[]
  usedBytes: number
  quotaBytes: number
  onBackToChat: () => void
  onUpdateSettings: (patch: Partial<CloudSettings>) => void
  onAddProvider: (input: {
    kind: CloudProviderKind
    name: string
    baseUrl?: string
    apiKey?: string | null
  }) => Promise<void>
  onUpdateProvider: (
    id: string,
    patch: { name?: string; baseUrl?: string; apiKey?: string | null; enabled?: boolean }
  ) => Promise<void>
  onDeleteProvider: (id: string) => Promise<void>
  onTestProvider: (p: ProviderDTO) => Promise<{ ok: boolean; detail: string }>
  onTestMcp: (url: string) => Promise<string[]>
  onClearLogs: () => void
  onRevokeDevice: (id: string) => Promise<void>
  onChangeRecoveryPassword: (cur: string, next: string) => Promise<void>
}) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('general')

  // Provider configuration modal/accordion state
  const [addingKind, setAddingKind] = useState<CloudProviderKind | null>(null)
  const [draftName, setDraftName] = useState('')
  const [draftUrl, setDraftUrl] = useState('')
  const [draftKey, setDraftKey] = useState('')
  const [savingProv, setSavingProv] = useState(false)
  const [testResults, setTestResults] = useState<Record<string, { busy: boolean; text: string; ok?: boolean }>>({})
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null)
  const [rotateKeyDraft, setRotateKeyDraft] = useState('')

  // MCP test state
  const [testingMcp, setTestingMcp] = useState(false)
  const [mcpTools, setMcpTools] = useState<string[] | null>(null)

  // Recovery password rotation
  const [curPw, setCurPw] = useState('')
  const [nextPw, setNextPw] = useState('')
  const [changingPw, setChangingPw] = useState(false)

  // Computed telemetry for Advanced tab
  const telemetry = useMemo(() => {
    const aiMsgs = messages.filter((m) => m.role === 'assistant')
    let promptTokens = 0
    let completionTokens = 0
    let totalSpend = 0
    let latencySum = 0
    let latencyCount = 0
    let ttftSum = 0
    let ttftCount = 0
    const byModel = new Map<string, { count: number; tokens: number; cost: number }>()

    for (const m of aiMsgs) {
      const p = m.inputTokens ?? 0
      const c = m.outputTokens ?? 0
      const cost = m.estimatedCostUsd ?? 0
      promptTokens += p
      completionTokens += c
      totalSpend += cost
      if (m.latencyMs && m.latencyMs > 0) {
        latencySum += m.latencyMs
        latencyCount++
      }
      if (m.firstTokenMs && m.firstTokenMs > 0) {
        ttftSum += m.firstTokenMs
        ttftCount++
      }
      const label = m.modelId ? `${m.providerName ?? 'Provider'} · ${m.modelId}` : 'Unknown'
      const cur = byModel.get(label) ?? { count: 0, tokens: 0, cost: 0 }
      cur.count += 1
      cur.tokens += p + c
      cur.cost += cost
      byModel.set(label, cur)
    }

    const avgLatencyMs = latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0
    const avgTtftMs = ttftCount > 0 ? Math.round(ttftSum / ttftCount) : 0
    const avgTokPerSec =
      latencySum > 0 && completionTokens > 0
        ? ((completionTokens / (latencySum / 1000)) || 0).toFixed(1)
        : '0.0'

    return {
      aiCount: aiMsgs.length,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      totalSpend,
      avgLatencyMs,
      avgTtftMs,
      avgTokPerSec,
      byModel: Array.from(byModel.entries()).sort((a, b) => b[1].tokens - a[1].tokens)
    }
  }, [messages])

  const navItems: { id: SettingsTabId; label: string; icon: typeof Settings }[] = [
    { id: 'general', label: 'General', icon: Settings },
    { id: 'providers', label: 'Models & Providers', icon: Cpu },
    { id: 'chat', label: 'Chat Preferences', icon: MessageSquare },
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'advanced', label: 'Advanced', icon: Activity }
  ]

  const beginAddProvider = (kind: CloudProviderKind, label: string) => {
    setAddingKind(kind)
    setDraftName(label)
    setDraftUrl(DEFAULT_BASE_URLS[kind] || '')
    setDraftKey('')
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {/* Settings Header */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToChat}
            className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-[12.5px] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <ArrowLeft className="h-3.75 w-3.75" />
            <span>Back to Chat</span>
          </button>
          <span className="text-[var(--border-strong)]">/</span>
          <h1 className="text-[14px] font-semibold text-[var(--fg-primary)]">Settings</h1>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Category Navigation */}
        <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/55 p-2 md:w-56 md:flex-col md:border-r md:border-b-0 md:p-3">
          {navItems.map((item) => {
            const Icon = item.icon
            const active = activeTab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={clsx(
                  'flex shrink-0 items-center gap-2.25 px-3 py-2 text-[12.5px] whitespace-nowrap transition-colors cursor-pointer',
                  active
                    ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
                    : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
                )}
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <Icon className="h-3.75 w-3.75 shrink-0" />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>

        {/* Settings Pane */}
        <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-8">
          <div className="mx-auto max-w-2xl space-y-6">
            {/* ==================== 1. GENERAL ==================== */}
            {activeTab === 'general' && (
              <section>
                <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">General</h2>
                <p className="mt-0.5 mb-3 text-[12px] text-[var(--fg-muted)]">
                  Core workspace preferences, localization, and startup behavior.
                </p>

                <div
                  className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 px-4"
                  style={{ borderRadius: 'var(--radius-lg)' }}
                >
                  <SettingRow
                    title="Theme"
                    description="Choose dark charcoal (#0D0F12), crisp light mode, or follow your OS."
                  >
                    <select
                      value={settings.theme}
                      onChange={(e) => onUpdateSettings({ theme: e.target.value as ThemeMode })}
                      className="h-8 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--fg-primary)] outline-none"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      <option value="dark">Dark (#0D0F12)</option>
                      <option value="light">Light</option>
                      <option value="system">System</option>
                    </select>
                  </SettingRow>

                  <SettingRow
                    title="Language"
                    description="Interface language for navigation, composer prompts, and actions."
                  >
                    <select
                      value={settings.language}
                      onChange={(e) =>
                        onUpdateSettings({ language: e.target.value as UiLanguage })
                      }
                      className="h-8 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--fg-primary)] outline-none"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      <option value="en">English</option>
                      <option value="sq">Shqip (Albanian)</option>
                      <option value="es">Español</option>
                      <option value="de">Deutsch</option>
                      <option value="fr">Français</option>
                      <option value="ja">日本語</option>
                    </select>
                  </SettingRow>

                  <SettingRow
                    title="Font Size"
                    description="Adjust conversation typography and code block scale."
                  >
                    <select
                      value={settings.fontSize}
                      onChange={(e) =>
                        onUpdateSettings({ fontSize: e.target.value as FontSizeScale })
                      }
                      className="h-8 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--fg-primary)] outline-none"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      <option value="small">Small (13px)</option>
                      <option value="medium">Medium (14.5px)</option>
                      <option value="large">Large (16px)</option>
                    </select>
                  </SettingRow>

                  <SettingRow
                    title="Interface Density"
                    description="Control vertical spacing across sidebar lists and conversation turns."
                  >
                    <select
                      value={settings.density}
                      onChange={(e) => onUpdateSettings({ density: e.target.value as UiDensity })}
                      className="h-8 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--fg-primary)] outline-none"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      <option value="compact">Compact</option>
                      <option value="comfortable">Comfortable</option>
                      <option value="spacious">Spacious</option>
                    </select>
                  </SettingRow>

                  <SettingRow
                    title="Press Enter to Send"
                    description="When off, Enter inserts a new line and Ctrl/⌘ + Enter sends."
                  >
                    <Toggle
                      checked={settings.enterToSend}
                      onChange={(enterToSend) => onUpdateSettings({ enterToSend })}
                      label="Press Enter to send"
                    />
                  </SettingRow>

                  <SettingRow
                    title="Default Landing Page"
                    description="View opened automatically when launching Lokos."
                  >
                    <select
                      value={settings.defaultLanding}
                      onChange={(e) =>
                        onUpdateSettings({ defaultLanding: e.target.value as DefaultLanding })
                      }
                      className="h-8 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--fg-primary)] outline-none"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      <option value="new-chat">New Blank Chat</option>
                      <option value="last-chat">Last Active Conversation</option>
                      <option value="documents">Documents Workspace</option>
                    </select>
                  </SettingRow>
                </div>
              </section>
            )}

            {/* ==================== 2. MODELS & PROVIDERS ==================== */}
            {activeTab === 'providers' && (
              <section className="space-y-5">
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
                    Models &amp; Providers
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[var(--fg-muted)]">
                    API keys are AES-256-GCM encrypted at rest on the server and never sent back to
                    the browser.
                  </p>
                </div>

                {/* Default Model & OpenRouter Free Filter */}
                <div
                  className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 px-4"
                  style={{ borderRadius: 'var(--radius-lg)' }}
                >
                  <SettingRow
                    title="Default Model"
                    description="Used automatically when starting new conversations."
                  >
                    <select
                      value={
                        settings.defaultProviderId && settings.defaultModelId
                          ? `${settings.defaultProviderId}::${settings.defaultModelId}`
                          : ''
                      }
                      onChange={(e) => {
                        if (!e.target.value) {
                          onUpdateSettings({ defaultProviderId: null, defaultModelId: null })
                          return
                        }
                        const [pid, ...rest] = e.target.value.split('::')
                        onUpdateSettings({
                          defaultProviderId: pid ?? null,
                          defaultModelId: rest.join('::')
                        })
                      }}
                      className="h-8 max-w-[240px] truncate border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] text-[var(--fg-primary)] outline-none"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      <option value="">First available model</option>
                      {models.map((m) => (
                        <option
                          key={`${m.providerId}::${m.modelId}`}
                          value={`${m.providerId}::${m.modelId}`}
                        >
                          {m.displayName} ({m.providerName})
                        </option>
                      ))}
                    </select>
                  </SettingRow>

                  <SettingRow
                    title="OpenRouter Free ($0) Models Only"
                    description="Filter OpenRouter model discovery to zero-cost :free endpoints by default."
                  >
                    <Toggle
                      checked={settings.openRouterFreeOnly}
                      onChange={(openRouterFreeOnly) => onUpdateSettings({ openRouterFreeOnly })}
                      label="OpenRouter free models only"
                    />
                  </SettingRow>
                </div>

                {/* Configured Connections */}
                {providers.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                      Configured Connections ({providers.length})
                    </div>
                    {providers.map((p) => {
                      const tr = testResults[p.id]
                      const rotating = editingKeyId === p.id
                      return (
                        <div
                          key={p.id}
                          className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-3.5"
                          style={{ borderRadius: 'var(--radius-md)' }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)]">
                                <ProviderLogo kind={p.kind} className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="truncate text-[13px] font-medium text-[var(--fg-primary)]">
                                    {p.name}
                                  </span>
                                  <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.25 font-mono text-[10px] text-[var(--fg-muted)]">
                                    {p.hasKey ? 'KEY ENCRYPTED' : 'NO KEY'}
                                  </span>
                                </div>
                                <div className="truncate font-mono text-[11px] text-[var(--fg-muted)]">
                                  {p.baseUrl}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <Toggle
                                checked={p.enabled}
                                onChange={(enabled) => void onUpdateProvider(p.id, { enabled })}
                                label={`Enable ${p.name}`}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingKeyId(rotating ? null : p.id)
                                  setRotateKeyDraft('')
                                }}
                                className="h-7 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.25 text-[11.5px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
                                style={{ borderRadius: 'var(--radius-sm)' }}
                              >
                                API Key
                              </button>
                              <button
                                type="button"
                                disabled={tr?.busy}
                                onClick={async () => {
                                  setTestResults((prev) => ({
                                    ...prev,
                                    [p.id]: { busy: true, text: 'Testing…' }
                                  }))
                                  const res = await onTestProvider(p)
                                  setTestResults((prev) => ({
                                    ...prev,
                                    [p.id]: { busy: false, text: res.detail, ok: res.ok }
                                  }))
                                }}
                                className="inline-flex h-7 items-center gap-1 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.25 text-[11.5px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
                                style={{ borderRadius: 'var(--radius-sm)' }}
                              >
                                {tr?.busy && <Loader2 className="h-3 w-3 animate-spin" />}
                                <span>Test</span>
                              </button>
                              <button
                                type="button"
                                title="Remove provider"
                                onClick={() => void onDeleteProvider(p.id)}
                                className="rounded p-1 text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {rotating && (
                            <div className="mt-2.5 flex items-center gap-2 border-t border-[var(--border-hairline)] pt-2.5">
                              <input
                                type="password"
                                value={rotateKeyDraft}
                                onChange={(e) => setRotateKeyDraft(e.target.value)}
                                placeholder="Enter new API key (leave blank to clear)…"
                                className="h-7.5 flex-1 border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 font-mono text-[12px] outline-none focus:border-[var(--accent)]"
                                style={{ borderRadius: 'var(--radius-sm)' }}
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  await onUpdateProvider(p.id, {
                                    apiKey: rotateKeyDraft.trim() || null
                                  })
                                  setEditingKeyId(null)
                                  setRotateKeyDraft('')
                                }}
                                className="h-7.5 rounded bg-[var(--accent)] px-3 text-[12px] font-medium text-[var(--accent-fg)] cursor-pointer"
                              >
                                Update Key
                              </button>
                            </div>
                          )}

                          {tr && !tr.busy && (
                            <div
                              className={clsx(
                                'mt-2 text-[11.5px]',
                                tr.ok ? 'text-[var(--ok)]' : 'text-[var(--danger)]'
                              )}
                            >
                              {tr.text}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                {/* Add Provider Catalog */}
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                    Add Provider Connection
                  </div>

                  {addingKind && (
                    <div
                      className="space-y-3 border border-[var(--accent)]/45 bg-[var(--bg-surface)] p-4"
                      style={{ borderRadius: 'var(--radius-lg)' }}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-[13px] font-semibold">
                          <ProviderLogo kind={addingKind} className="h-4 w-4" />
                          <span>
                            Connect {PROVIDER_CARDS.find((c) => c.kind === addingKind)?.label}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAddingKind(null)}
                          className="text-[12px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                            Connection Name
                          </label>
                          <input
                            value={draftName}
                            onChange={(e) => setDraftName(e.target.value)}
                            className="h-8 w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-[12.5px] outline-none focus:border-[var(--accent)]"
                            style={{ borderRadius: 'var(--radius-sm)' }}
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                            Base URL
                          </label>
                          <input
                            value={draftUrl}
                            onChange={(e) => setDraftUrl(e.target.value)}
                            placeholder="https://hello.tail9dbb.ts.net/v1"
                            className="h-8 w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 font-mono text-[12px] outline-none focus:border-[var(--accent)]"
                            style={{ borderRadius: 'var(--radius-sm)' }}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                            API Key
                          </label>
                          <input
                            type="password"
                            value={draftKey}
                            onChange={(e) => setDraftKey(e.target.value)}
                            placeholder={
                              PROVIDER_CARDS.find((c) => c.kind === addingKind)?.keyPlaceholder
                            }
                            className="h-8 w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 font-mono text-[12px] outline-none focus:border-[var(--accent)]"
                            style={{ borderRadius: 'var(--radius-sm)' }}
                          />
                        </div>
                      </div>

                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={savingProv || !draftName.trim()}
                          onClick={async () => {
                            setSavingProv(true)
                            try {
                              await onAddProvider({
                                kind: addingKind,
                                name: draftName.trim(),
                                baseUrl: draftUrl.trim() || undefined,
                                apiKey: draftKey.trim() || null
                              })
                              setAddingKind(null)
                            } finally {
                              setSavingProv(false)
                            }
                          }}
                          className="inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3.5 text-[12.5px] font-medium text-[var(--accent-fg)] disabled:opacity-40 cursor-pointer"
                          style={{ borderRadius: 'var(--radius-sm)' }}
                        >
                          {savingProv && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          <span>Save &amp; Sync Models</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {PROVIDER_CARDS.map((card) => (
                      <button
                        key={card.kind}
                        type="button"
                        onClick={() => beginAddProvider(card.kind, card.label)}
                        className="flex items-start justify-between gap-2.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 p-3 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] cursor-pointer"
                        style={{ borderRadius: 'var(--radius-md)' }}
                      >
                        <div className="flex items-start gap-2.5">
                          <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)]">
                            <ProviderLogo kind={card.kind} className="h-3.5 w-3.5" />
                          </div>
                          <div>
                            <div className="text-[12.5px] font-medium text-[var(--fg-primary)]">
                              {card.label}
                            </div>
                            <p className="mt-0.5 text-[11px] leading-snug text-[var(--fg-muted)]">
                              {card.subtitle}
                            </p>
                          </div>
                        </div>
                        <Plus className="mt-0.5 h-3.75 w-3.75 shrink-0 text-[var(--fg-muted)]" />
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* ==================== 3. CHAT PREFERENCES ==================== */}
            {activeTab === 'chat' && (
              <section className="space-y-4">
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
                    Chat Preferences
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[var(--fg-muted)]">
                    Generation parameters, streaming behavior, formatting, and web search.
                  </p>
                </div>

                <div
                  className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 p-4"
                  style={{ borderRadius: 'var(--radius-lg)' }}
                >
                  <label className="mb-1.5 block text-[13px] font-medium text-[var(--fg-primary)]">
                    Default System Prompt
                  </label>
                  <textarea
                    rows={3}
                    value={settings.defaultSystemPrompt}
                    onChange={(e) =>
                      onUpdateSettings({ defaultSystemPrompt: e.target.value })
                    }
                    placeholder="Applied automatically to new conversations when no per-chat override is selected…"
                    className="w-full resize-none border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-[12.5px] text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  />

                  <SettingRow
                    title={`Temperature (${settings.temperature.toFixed(2)})`}
                    description="Lower values (0.1–0.3) make code deterministic; higher values increase creativity."
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.05}
                        value={settings.temperature}
                        onChange={(e) =>
                          onUpdateSettings({ temperature: Number(e.target.value) })
                        }
                        className="w-32 accent-[var(--accent)]"
                      />
                      <input
                        type="number"
                        min={0}
                        max={2}
                        step={0.1}
                        value={settings.temperature}
                        onChange={(e) =>
                          onUpdateSettings({
                            temperature: Math.min(2, Math.max(0, Number(e.target.value) || 0))
                          })
                        }
                        className="h-7.5 w-16 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-mono text-[12px] outline-none"
                        style={{ borderRadius: 'var(--radius-sm)' }}
                      />
                    </div>
                  </SettingRow>

                  <SettingRow
                    title="Maximum Output Tokens"
                    description="Upper token ceiling per assistant completion."
                  >
                    <input
                      type="number"
                      min={128}
                      max={32768}
                      step={256}
                      value={settings.maxOutputTokens}
                      onChange={(e) =>
                        onUpdateSettings({
                          maxOutputTokens: Math.min(
                            32768,
                            Math.max(128, Number(e.target.value) || 4096)
                          )
                        })
                      }
                      className="h-8 w-28 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-mono text-[12.5px] outline-none"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    />
                  </SettingRow>

                  <SettingRow
                    title="Streaming Responses"
                    description="Render tokens incrementally in real time as the model generates."
                  >
                    <Toggle
                      checked={settings.streamResponses}
                      onChange={(streamResponses) => onUpdateSettings({ streamResponses })}
                      label="Streaming responses"
                    />
                  </SettingRow>

                  <SettingRow
                    title="Auto-Save Conversations"
                    description="Persist and sync chats end-to-end encrypted. Turn off for ephemeral memory-only sessions."
                  >
                    <Toggle
                      checked={settings.autoSaveConversations}
                      onChange={(autoSaveConversations) =>
                        onUpdateSettings({ autoSaveConversations })
                      }
                      label="Auto-save conversations"
                    />
                  </SettingRow>

                  <SettingRow
                    title="Render Markdown & Tables"
                    description="Format headings, GFM tables, lists, and syntax-highlighted code blocks."
                  >
                    <Toggle
                      checked={settings.renderMarkdown}
                      onChange={(renderMarkdown) => onUpdateSettings({ renderMarkdown })}
                      label="Render Markdown"
                    />
                  </SettingRow>

                  <SettingRow
                    title="Render LaTeX Math (KaTeX)"
                    description="Typeset inline ($…$) and display ($$…$$) mathematical formulas."
                  >
                    <Toggle
                      checked={settings.renderLatex}
                      onChange={(renderLatex) => onUpdateSettings({ renderLatex })}
                      label="Render LaTeX"
                    />
                  </SettingRow>

                  <SettingRow
                    title="Wrap Long Code Lines"
                    description="Soft-wrap long lines inside fenced code blocks instead of horizontal scrolling."
                  >
                    <Toggle
                      checked={settings.wrapCodeLines}
                      onChange={(wrapCodeLines) => onUpdateSettings({ wrapCodeLines })}
                      label="Wrap code lines"
                    />
                  </SettingRow>

                  <SettingRow
                    title="Web Search (Parallel Search MCP)"
                    description="HTTP MCP endpoint used when Web Search is active or current events are asked."
                  >
                    <div className="flex items-center gap-1.5">
                      <input
                        value={settings.mcpSearchUrl}
                        onChange={(e) => onUpdateSettings({ mcpSearchUrl: e.target.value })}
                        className="h-7.5 w-48 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-mono text-[11.5px] outline-none"
                        style={{ borderRadius: 'var(--radius-sm)' }}
                      />
                      <button
                        type="button"
                        disabled={testingMcp}
                        onClick={async () => {
                          setTestingMcp(true)
                          try {
                            const tools = await onTestMcp(settings.mcpSearchUrl)
                            setMcpTools(tools)
                          } finally {
                            setTestingMcp(false)
                          }
                        }}
                        className="h-7.5 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11.5px] cursor-pointer"
                        style={{ borderRadius: 'var(--radius-sm)' }}
                      >
                        {testingMcp ? '…' : 'Test'}
                      </button>
                    </div>
                  </SettingRow>
                  {mcpTools && (
                    <div className="pt-1 font-mono text-[11px] text-[var(--ok)]">
                      Connected MCP tools: {mcpTools.join(', ') || 'none'}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* ==================== 4. APPEARANCE ==================== */}
            {activeTab === 'appearance' && (
              <section className="space-y-4">
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
                    Appearance
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[var(--fg-muted)]">
                    Visual theme, restrained accent color, layout geometry, and Nerd Mode visibility.
                  </p>
                </div>

                <div
                  className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 px-4"
                  style={{ borderRadius: 'var(--radius-lg)' }}
                >
                  <SettingRow
                    title="Color Theme"
                    description="Switch between deep charcoal dark (#0D0F12) and clean light surfaces."
                  >
                    <div className="inline-flex border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5" style={{ borderRadius: 'var(--radius-sm)' }}>
                      {(['dark', 'light', 'system'] as ThemeMode[]).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => onUpdateSettings({ theme: t })}
                          className={clsx(
                            'px-2.5 py-1 text-[12px] capitalize cursor-pointer',
                            settings.theme === t
                              ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
                              : 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                          )}
                          style={{ borderRadius: 'calc(var(--radius-sm) - 2px)' }}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </SettingRow>

                  <SettingRow
                    title="Accent Color"
                    description="Restrained highlight used for active controls, focus rings, and badges."
                  >
                    <div className="flex items-center gap-2">
                      {ACCENT_SWATCHES.map((sw) => {
                        const active = settings.accentColor === sw.id
                        return (
                          <button
                            key={sw.id}
                            type="button"
                            title={sw.label}
                            onClick={() => onUpdateSettings({ accentColor: sw.id })}
                            style={{ backgroundColor: sw.hex }}
                            className={clsx(
                              'flex h-6 w-6 items-center justify-center rounded-full transition-transform cursor-pointer',
                              active && 'scale-110 ring-2 ring-[var(--fg-primary)] ring-offset-2 ring-offset-[var(--bg-canvas)]'
                            )}
                          >
                            {active && <Check className="h-3.25 w-3.25 text-white" />}
                          </button>
                        )
                      })}
                    </div>
                  </SettingRow>

                  <SettingRow
                    title="Sidebar Behavior"
                    description="Default desktop sidebar state (drag the sidebar edge anytime to resize)."
                  >
                    <select
                      value={settings.sidebarBehavior}
                      onChange={(e) =>
                        onUpdateSettings({
                          sidebarBehavior: e.target.value as SidebarBehavior
                        })
                      }
                      className="h-8 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] outline-none"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      <option value="expanded">Expanded</option>
                      <option value="collapsed">Collapsed</option>
                      <option value="auto">Auto (Collapse on tablet/mobile)</option>
                    </select>
                  </SettingRow>

                  <SettingRow
                    title="Conversation Reading Width"
                    description="Maximum centered column width for chat threads and composer."
                  >
                    <select
                      value={settings.chatWidth}
                      onChange={(e) =>
                        onUpdateSettings({ chatWidth: e.target.value as ChatWidthMode })
                      }
                      className="h-8 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] outline-none"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      <option value="narrow">Focused (680px)</option>
                      <option value="standard">Standard (780px)</option>
                      <option value="wide">Wide (960px)</option>
                      <option value="full">Full Width</option>
                    </select>
                  </SettingRow>

                  <SettingRow
                    title="Corner Radius"
                    description="Border radius profile across cards, popovers, and inputs."
                  >
                    <select
                      value={settings.roundedCorners}
                      onChange={(e) =>
                        onUpdateSettings({
                          roundedCorners: e.target.value as CornerRadiusMode
                        })
                      }
                      className="h-8 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12.5px] outline-none"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      <option value="sharp">Sharp</option>
                      <option value="medium">Medium (Linear Default)</option>
                      <option value="soft">Soft</option>
                    </select>
                  </SettingRow>

                  <SettingRow
                    title="Subtle UI Animations"
                    description="Enable smooth 150ms sidebar and message entrance transitions."
                  >
                    <Toggle
                      checked={settings.animationsEnabled}
                      onChange={(animationsEnabled) =>
                        onUpdateSettings({ animationsEnabled })
                      }
                      label="Enable animations"
                    />
                  </SettingRow>

                  <SettingRow
                    title="Nerd Mode (Hover Telemetry)"
                    description="Visibility toggle only — telemetry is always collected internally. When ON, hover (or tap on mobile) any AI response to reveal ms, TTFT, tok/s, token counts, cost, and context usage."
                  >
                    <Toggle
                      checked={settings.nerdMode}
                      onChange={(nerdMode) => onUpdateSettings({ nerdMode })}
                      label="Nerd Mode visibility"
                    />
                  </SettingRow>
                </div>
              </section>
            )}

            {/* ==================== 5. ADVANCED ==================== */}
            {activeTab === 'advanced' && (
              <section className="space-y-5">
                <div>
                  <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
                    Advanced &amp; Telemetry
                  </h2>
                  <p className="mt-0.5 text-[var(--fg-muted)] text-[12px]">
                    Diagnostics, token accounting, API cost ledger, performance monitoring, and
                    vault security.
                  </p>
                </div>

                {/* Performance & Token Metrics Grid */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div
                    className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3"
                    style={{ borderRadius: 'var(--radius-md)' }}
                  >
                    <div className="text-[11px] text-[var(--fg-muted)]">Total Tokens</div>
                    <div className="mt-1 font-mono text-[16px] font-semibold text-[var(--fg-primary)]">
                      {telemetry.totalTokens.toLocaleString()}
                    </div>
                    <div className="mt-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                      {telemetry.promptTokens.toLocaleString()} in ·{' '}
                      {telemetry.completionTokens.toLocaleString()} out
                    </div>
                  </div>

                  <div
                    className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3"
                    style={{ borderRadius: 'var(--radius-md)' }}
                  >
                    <div className="text-[11px] text-[var(--fg-muted)]">Est. API Usage</div>
                    <div className="mt-1 font-mono text-[16px] font-semibold text-[var(--fg-primary)]">
                      ${telemetry.totalSpend.toFixed(4)}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-[var(--fg-muted)]">
                      {telemetry.aiCount} completions
                    </div>
                  </div>

                  <div
                    className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3"
                    style={{ borderRadius: 'var(--radius-md)' }}
                  >
                    <div className="text-[11px] text-[var(--fg-muted)]">Avg TTFT / Latency</div>
                    <div className="mt-1 font-mono text-[16px] font-semibold text-[var(--fg-primary)]">
                      {telemetry.avgTtftMs}ms
                    </div>
                    <div className="mt-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                      {telemetry.avgLatencyMs}ms total
                    </div>
                  </div>

                  <div
                    className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3"
                    style={{ borderRadius: 'var(--radius-md)' }}
                  >
                    <div className="text-[11px] text-[var(--fg-muted)]">Throughput / Vault</div>
                    <div className="mt-1 font-mono text-[16px] font-semibold text-[var(--fg-primary)]">
                      {telemetry.avgTokPerSec} t/s
                    </div>
                    <div className="mt-0.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                      {(usedBytes / (1024 * 1024)).toFixed(2)} /{' '}
                      {Math.round(quotaBytes / (1024 * 1024))} MB
                    </div>
                  </div>
                </div>

                {/* Usage Breakdown by Model */}
                {telemetry.byModel.length > 0 && (
                  <div
                    className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 p-3.5"
                    style={{ borderRadius: 'var(--radius-lg)' }}
                  >
                    <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                      <Gauge className="h-3.25 w-3.25" />
                      Usage by Model
                    </div>
                    <div className="space-y-1.5">
                      {telemetry.byModel.map(([label, stat]) => (
                        <div
                          key={label}
                          className="flex items-center justify-between font-mono text-[11.5px]"
                        >
                          <span className="truncate text-[var(--fg-secondary)]">{label}</span>
                          <span className="shrink-0 text-[var(--fg-muted)]">
                            {stat.count} turns · {stat.tokens.toLocaleString()}t · $
                            {stat.cost.toFixed(4)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Debug & Logging Switches */}
                <div
                  className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 px-4"
                  style={{ borderRadius: 'var(--radius-lg)' }}
                >
                  <SettingRow
                    title="Debug Mode"
                    description="Auto-expand technical request inspector panels inside Nerd Mode."
                  >
                    <Toggle
                      checked={settings.debugMode}
                      onChange={(debugMode) => onUpdateSettings({ debugMode })}
                      label="Debug Mode"
                    />
                  </SettingRow>

                  <SettingRow
                    title="Client Request Logging"
                    description="Record non-sensitive request lifecycle events in memory for diagnostics."
                  >
                    <Toggle
                      checked={settings.clientLogging}
                      onChange={(clientLogging) => onUpdateSettings({ clientLogging })}
                      label="Client logging"
                    />
                  </SettingRow>

                  <SettingRow
                    title="Live Performance Banner"
                    description="Display a subtle real-time ms & tok/s indicator in the header while streaming."
                  >
                    <Toggle
                      checked={settings.perfMonitoring}
                      onChange={(perfMonitoring) => onUpdateSettings({ perfMonitoring })}
                      label="Performance monitoring"
                    />
                  </SettingRow>
                </div>

                {/* Live Client Diagnostic Logs */}
                <div
                  className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 p-3.5"
                  style={{ borderRadius: 'var(--radius-lg)' }}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                      <Sliders className="h-3.25 w-3.25" />
                      Diagnostic Event Log ({logs.length})
                    </span>
                    {logs.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearLogs}
                        className="text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {logs.length === 0 ? (
                    <p className="text-[11.5px] text-[var(--fg-muted)]">No events recorded yet.</p>
                  ) : (
                    <div className="max-h-40 space-y-1 overflow-y-auto font-mono text-[11px]">
                      {logs.slice(0, 40).map((l) => (
                        <div key={l.id} className="flex gap-2 text-[var(--fg-secondary)]">
                          <span className="shrink-0 text-[var(--fg-muted)]">
                            {new Date(l.ts).toLocaleTimeString()}
                          </span>
                          <span
                            className={clsx(
                              'shrink-0 uppercase',
                              l.level === 'error'
                                ? 'text-[var(--danger)]'
                                : l.level === 'warn'
                                  ? 'text-[var(--warn)]'
                                  : 'text-[var(--accent)]'
                            )}
                          >
                            {l.event}
                          </span>
                          <span className="truncate">{l.detail}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Active Devices & Vault Password Re-encryption */}
                <div
                  className="space-y-3 border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 p-4"
                  style={{ borderRadius: 'var(--radius-lg)' }}
                >
                  <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--fg-primary)]">
                    <Smartphone className="h-4 w-4 text-[var(--accent)]" />
                    <span>Active Sessions &amp; E2E Key Rotation</span>
                  </div>

                  <div className="space-y-1.5">
                    {devices.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-[12px]"
                        style={{ borderRadius: 'var(--radius-sm)' }}
                      >
                        <div>
                          <span className="font-medium text-[var(--fg-primary)]">
                            {d.deviceLabel || 'Web Session'}
                          </span>
                          {d.current && (
                            <span className="ml-2 text-[11px] text-[var(--ok)]">Current</span>
                          )}
                        </div>
                        {!d.current && (
                          <button
                            type="button"
                            onClick={() => void onRevokeDevice(d.id)}
                            className="text-[11.5px] text-[var(--danger)] hover:underline cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 gap-2 border-t border-[var(--border-hairline)] pt-3 sm:grid-cols-2">
                    <input
                      type="password"
                      value={curPw}
                      onChange={(e) => setCurPw(e.target.value)}
                      placeholder="Current Recovery Password"
                      className="h-8 border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-[12px] outline-none focus:border-[var(--accent)]"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    />
                    <input
                      type="password"
                      value={nextPw}
                      onChange={(e) => setNextPw(e.target.value)}
                      placeholder="New Recovery Password (12+ chars)"
                      className="h-8 border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-[12px] outline-none focus:border-[var(--accent)]"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    />
                  </div>
                  <button
                    type="button"
                    disabled={changingPw || !curPw || nextPw.length < 12}
                    onClick={async () => {
                      setChangingPw(true)
                      try {
                        await onChangeRecoveryPassword(curPw, nextPw)
                        setCurPw('')
                        setNextPw('')
                      } finally {
                        setChangingPw(false)
                      }
                    }}
                    className="inline-flex h-8 items-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-[12px] font-medium text-[var(--fg-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 cursor-pointer"
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  >
                    {changingPw ? 'Re-encrypting vault…' : 'Rotate Recovery Password'}
                  </button>
                </div>
              </section>
            )}

            {/* Quick jump helper to MCP */}
            {activeTab !== 'chat' && (
              <div className="flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                <span>All changes persist automatically to local storage &amp; E2E vault.</span>
                <span className="inline-flex items-center gap-1">
                  <PlugZap className="h-3 w-3 text-[var(--accent)]" />
                  Lokos Workspace v0.4
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
