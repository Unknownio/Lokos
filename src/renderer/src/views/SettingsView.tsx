import { PROVIDER_CATALOG } from '@shared/provider-catalog'
import type { RouterLocalityPreference } from '@shared/types'
import clsx from 'clsx'
import {
  ArrowUpCircle,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  GitBranch,
  Globe,
  Loader2,
  Palette,
  PlugZap,
  Plus,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  Volume2
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Badge,
  Button,
  Input,
  Kbd,
  ProviderGlyph,
  Select,
  StatusDot,
  Switch,
  Textarea,
  formatRelativeTime
} from '../components/ui'
import { ipcInvoke } from '../lib/ipc-client'
import { listSystemVoices, previewVoice, stopSpeaking } from '../lib/voice'
import { useAppStore } from '../store/app-store'

type SettingsCategory =
  | 'general'
  | 'appearance'
  | 'ai'
  | 'providers'
  | 'network'
  | 'privacy'
  | 'storage'
  | 'advanced'

const CATEGORIES: {
  id: SettingsCategory
  label: string
  icon: typeof Settings
  keywords: string
}[] = [
  {
    id: 'general',
    label: 'General',
    icon: Settings,
    keywords: 'default model provider startup version update updates github release language general'
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: Palette,
    keywords: 'theme dark light system font size small normal big large text sidebar context panel shortcuts appearance'
  },
  {
    id: 'ai',
    label: 'AI',
    icon: Cpu,
    keywords: 'temperature top p max output tokens global system prompt router fallback memory compact voice speech tts stt kokoro speaches whisper transcribe human neural thinking wait limit timeout web search research nemotron mcp model context protocol documents'
  },
  {
    id: 'providers',
    label: 'Providers',
    icon: PlugZap,
    keywords: 'openai gemini anthropic openrouter free ollama lm studio endpoint api key'
  },
  {
    id: 'network',
    label: 'Network',
    icon: Globe,
    keywords: 'lan local network retries retry delay timeout ssrf dns'
  },
  {
    id: 'privacy',
    label: 'Privacy',
    icon: Shield,
    keywords: 'local only mode privacy application memory facts telemetry cloud block'
  },
  {
    id: 'storage',
    label: 'Storage',
    icon: Database,
    keywords: 'database sqlite path folder export prompts delete conversations storage'
  },
  {
    id: 'advanced',
    label: 'Advanced',
    icon: Terminal,
    keywords: 'keystore dpapi keychain sandbox csp schema diagnostics logs advanced'
  }
]

function SettingRow({
  title,
  description,
  children
}: {
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-hairline)] py-3.5 last:border-b-0">
      <div className="max-w-md space-y-0.5">
        <div className="text-[13px] font-medium text-[var(--fg-primary)]">{title}</div>
        <p className="text-[11.5px] leading-relaxed text-[var(--fg-muted)]">{description}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  )
}

export function SettingsView() {
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const appInfo = useAppStore((s) => s.appInfo)
  const security = useAppStore((s) => s.security)
  const providers = useAppStore((s) => s.providers)
  const registryModels = useAppStore((s) => s.registryModels)
  const ttsVoices = useAppStore((s) => s.ttsVoices)
  const memoryItems = useAppStore((s) => s.memoryItems)
  const conversations = useAppStore((s) => s.conversations)
  const activity = useAppStore((s) => s.activity)
  const testingIds = useAppStore((s) => s.testingIds)
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed)
  const contextPanelOpen = useAppStore((s) => s.contextPanelOpen)
  const toggleSidebar = useAppStore((s) => s.toggleSidebar)
  const toggleContextPanel = useAppStore((s) => s.toggleContextPanel)
  const testProvider = useAppStore((s) => s.testProvider)
  const updateProvider = useAppStore((s) => s.updateProvider)
  const createMemory = useAppStore((s) => s.createMemory)
  const updateMemory = useAppStore((s) => s.updateMemory)
  const deleteMemory = useAppStore((s) => s.deleteMemory)
  const clearMemory = useAppStore((s) => s.clearMemory)
  const exportPrompts = useAppStore((s) => s.exportPrompts)
  const deleteConversation = useAppStore((s) => s.deleteConversation)
  const updateStatus = useAppStore((s) => s.updateStatus)
  const checkForUpdates = useAppStore((s) => s.checkForUpdates)
  const applyUpdate = useAppStore((s) => s.applyUpdate)
  const relaunchForUpdate = useAppStore((s) => s.relaunchForUpdate)
  const setUpdateModalOpen = useAppStore((s) => s.setUpdateModalOpen)
  const setSection = useAppStore((s) => s.setSection)
  const pushToast = useAppStore((s) => s.pushToast)

  const [activeCat, setActiveCat] = useState<SettingsCategory>('general')
  const [search, setSearch] = useState('')
  const [sysVoices, setSysVoices] = useState<SpeechSynthesisVoice[]>([])
  const [previewingVoice, setPreviewingVoice] = useState(false)

  useEffect(() => {
    const sync = () => setSysVoices(listSystemVoices())
    sync()
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = sync
    }
    return () => {
      stopSpeaking()
    }
  }, [])

  const kokoroVoices = useMemo(
    () => ttsVoices.filter((v) => v.engine === 'kokoro'),
    [ttsVoices]
  )
  const neuralVoices = useMemo(
    () => ttsVoices.filter((v) => v.engine === 'neural'),
    [ttsVoices]
  )
  const studioVoices = useMemo(
    () => ttsVoices.filter((v) => v.engine === 'openai'),
    [ttsVoices]
  )
  const sttEligibleProviders = useMemo(
    () =>
      providers.filter((p) => {
        if (!p.enabled) return false
        if (
          p.kind !== 'gemini' &&
          p.kind !== 'openai' &&
          p.kind !== 'openai-compatible' &&
          p.kind !== 'openrouter'
        ) {
          return false
        }
        if (p.kind === 'openai-compatible' && p.params.sttEnabled !== true) {
          const sig = `${p.name} ${p.baseUrl}`
          const isTtsOnly =
            /kokoro|piper|openedai-speech|\btts\b/i.test(sig) &&
            !/whisper|speaches|stt|transcri/i.test(sig)
          if (isTtsOnly) return false
        }
        return true
      }),
    [providers]
  )

  // Editable numeric/text drafts
  const [temp, setTemp] = useState(
    settings.defaultTemperature !== null ? String(settings.defaultTemperature) : ''
  )
  const [topP, setTopP] = useState(
    settings.defaultTopP !== null ? String(settings.defaultTopP) : ''
  )
  const [maxTok, setMaxTok] = useState(
    settings.defaultMaxOutputTokens !== null ? String(settings.defaultMaxOutputTokens) : ''
  )
  const [globalPrompt, setGlobalPrompt] = useState(settings.globalSystemPrompt)
  const [autoCompactTokens, setAutoCompactTokens] = useState(
    settings.autoCompactThresholdTokens !== null
      ? String(settings.autoCompactThresholdTokens)
      : ''
  )
  const [thinkingSecDraft, setThinkingSecDraft] = useState(
    settings.thinkingTimeoutSec !== null ? String(settings.thinkingTimeoutSec) : ''
  )
  const [customThinkingMode, setCustomThinkingMode] = useState(
    () =>
      settings.thinkingTimeoutSec !== null &&
      ![15, 30, 45, 60, 120, 180, 300].includes(settings.thinkingTimeoutSec)
  )

  useEffect(() => {
    setThinkingSecDraft(
      settings.thinkingTimeoutSec !== null ? String(settings.thinkingTimeoutSec) : ''
    )
    if (settings.thinkingTimeoutSec === null) {
      setCustomThinkingMode(false)
    } else if (![15, 30, 45, 60, 120, 180, 300].includes(settings.thinkingTimeoutSec)) {
      setCustomThinkingMode(true)
    }
  }, [settings.thinkingTimeoutSec])
  const [retries, setRetries] = useState(String(settings.routerMaxRetries))
  const [retryDelay, setRetryDelay] = useState(String(settings.routerRetryDelayMs))

  // Memory inspection toggle (collapsed by default — models manage memory automatically)
  const [showSavedMemories, setShowSavedMemories] = useState(false)
  const [confirmPurgeChats, setConfirmPurgeChats] = useState(false)

  const visibleCategories = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return [activeCat]
    return CATEGORIES.filter(
      (c) => c.label.toLowerCase().includes(q) || c.keywords.includes(q)
    ).map((c) => c.id)
  }, [search, activeCat])

  const chatModels = useMemo(
    () =>
      registryModels.filter(
        (m) =>
          m.providerEnabled &&
          m.type !== 'embedding' &&
          m.type !== 'image' &&
          m.type !== 'audio' &&
          m.type !== 'other' &&
          (!m.hidden ||
            (settings.defaultConfigId === m.configId && settings.defaultModelId === m.modelId))
      ),
    [registryModels, settings.defaultConfigId, settings.defaultModelId]
  )
  const researchModels = useMemo(
    () =>
      registryModels.filter(
        (m) =>
          m.providerEnabled &&
          !m.hidden &&
          m.type !== 'embedding' &&
          m.type !== 'image' &&
          m.type !== 'audio' &&
          m.type !== 'other'
      ),
    [registryModels]
  )
  const recommendedResearchModels = useMemo(
    () =>
      researchModels.filter(
        (model) =>
          model.locality === 'local' &&
          /nemotron/i.test(`${model.modelId} ${model.displayName}`)
      ),
    [researchModels]
  )
  const otherResearchModels = useMemo(
    () => researchModels.filter((model) => !recommendedResearchModels.includes(model)),
    [researchModels, recommendedResearchModels]
  )

  const saveAiParams = async () => {
    await updateSettings({
      defaultTemperature:
        temp.trim() !== '' && Number.isFinite(Number(temp))
          ? Math.min(2, Math.max(0, Number(temp)))
          : null,
      defaultTopP:
        topP.trim() !== '' && Number.isFinite(Number(topP))
          ? Math.min(1, Math.max(0, Number(topP)))
          : null,
      defaultMaxOutputTokens:
        maxTok.trim() !== '' && Number.isFinite(Number(maxTok))
          ? Math.max(1, Math.round(Number(maxTok)))
          : null,
      globalSystemPrompt: globalPrompt,
      autoCompactThresholdTokens:
        autoCompactTokens.trim() !== '' && Number.isFinite(Number(autoCompactTokens))
          ? Math.max(2000, Math.round(Number(autoCompactTokens)))
          : null,
      thinkingTimeoutSec:
        thinkingSecDraft.trim() !== '' && Number.isFinite(Number(thinkingSecDraft))
          ? Math.min(3600, Math.max(5, Math.round(Number(thinkingSecDraft))))
          : null
    })
    pushToast('ok', 'Saved AI parameters')
  }

  const saveNetworkPolicy = async () => {
    await updateSettings({
      routerMaxRetries: Math.min(3, Math.max(0, Math.round(Number(retries) || 0))),
      routerRetryDelayMs: Math.min(10000, Math.max(100, Math.round(Number(retryDelay) || 800)))
    })
    pushToast('ok', 'Saved network retry policy')
  }

  return (
    <div className="flex h-full min-h-0">
      {/* Left-Side Settings Navigation */}
      <nav
        aria-label="Settings sections"
        className="flex w-56 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/60 p-3 select-none"
      >
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute top-2.25 left-2.5 h-3.5 w-3.5 text-[var(--fg-muted)]" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search settings…"
            className="h-8 pl-8 text-[12px]"
          />
        </div>

        <div className="space-y-0.5">
          {CATEGORIES.map((cat) => {
            const Icon = cat.icon
            const active = search.trim()
              ? visibleCategories.includes(cat.id)
              : activeCat === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setSearch('')
                  setActiveCat(cat.id)
                }}
                className={clsx(
                  'flex h-8 w-full items-center gap-2.25 rounded-[6px] px-2.5 text-[12.5px] transition-colors cursor-pointer',
                  active
                    ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
                    : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
                )}
              >
                <Icon
                  className={clsx(
                    'h-3.75 w-3.75',
                    active ? 'text-[var(--accent)]' : 'text-[var(--fg-muted)]'
                  )}
                />
                <span>{cat.label}</span>
              </button>
            )
          })}
        </div>
      </nav>

      {/* Central Settings Content */}
      <div className="min-w-0 flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-2xl space-y-8">
          {visibleCategories.length === 0 && (
            <p className="py-12 text-center text-[13px] text-[var(--fg-muted)]">
              No settings matched “{search}”.
            </p>
          )}

          {/* 1. GENERAL */}
          {visibleCategories.includes('general') && (
            <section className="space-y-2">
              <header className="border-b border-[var(--border-subtle)] pb-2">
                <h2 className="text-[15px] font-semibold tracking-tight">General</h2>
                <p className="text-[12px] text-[var(--fg-muted)]">
                  Default model preferences and workspace startup behavior.
                </p>
              </header>

              <div>
                <SettingRow
                  title="Preferred Default Model"
                  description="Used automatically when starting new conversations unless overridden."
                >
                  <Select
                    value={
                      settings.defaultConfigId && settings.defaultModelId
                        ? `${settings.defaultConfigId}::${settings.defaultModelId}`
                        : ''
                    }
                    onChange={(e) => {
                      const v = e.target.value
                      if (!v) {
                        void updateSettings({ defaultConfigId: null, defaultModelId: null })
                      } else {
                        const i = v.indexOf('::')
                        void updateSettings({
                          defaultConfigId: v.slice(0, i),
                          defaultModelId: v.slice(i + 2)
                        })
                      }
                    }}
                    className="w-60 font-mono text-[12px]"
                  >
                    <option value="">Automatic / First Favorite</option>
                    {chatModels.map((m) => (
                      <option
                        key={`${m.configId}::${m.modelId}`}
                        value={`${m.configId}::${m.modelId}`}
                      >
                        {m.modelId} ({m.providerName})
                      </option>
                    ))}
                  </Select>
                </SettingRow>

                <SettingRow
                  title="Application Version & Updates"
                  description={
                    updateStatus.stageLabel &&
                    (updateStatus.state === 'downloading' || updateStatus.state === 'installing')
                      ? updateStatus.stageLabel
                      : updateStatus.message
                        ? `${updateStatus.message}${updateStatus.checkedAt ? ` (checked ${formatRelativeTime(updateStatus.checkedAt)})` : ''}`
                        : 'Checks GitHub Releases and main branch commits from github.com/Unknownio/Lokos, with 1-click in-app updating.'
                  }
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[12px] text-[var(--fg-secondary)]">
                      v{appInfo?.version ?? updateStatus.currentVersion}
                      {updateStatus.currentCommit
                        ? ` (${updateStatus.currentCommit.slice(0, 7)})`
                        : ''}
                    </span>

                    <Badge tone="neutral">
                      <GitBranch className="h-2.75 w-2.75" />
                      {updateStatus.installKind === 'git' ? 'Git Workspace' : 'Desktop Package'}
                    </Badge>

                    {updateStatus.state === 'up-to-date' && (
                      <Badge tone="ok">
                        <CheckCircle2 className="h-2.75 w-2.75" />
                        Up to date
                      </Badge>
                    )}

                    {(updateStatus.state === 'downloading' ||
                      updateStatus.state === 'installing') && (
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => setUpdateModalOpen(true)}
                      >
                        <Loader2 className="h-3 w-3 animate-spin" />
                        {updateStatus.state === 'downloading'
                          ? `Downloading${updateStatus.progressPercent !== null ? ` ${updateStatus.progressPercent}%` : '…'}`
                          : `Updating${updateStatus.progressPercent !== null ? ` ${updateStatus.progressPercent}%` : '…'}`}
                      </Button>
                    )}

                    {updateStatus.state === 'ready-to-restart' && (
                      <Button
                        size="xs"
                        variant="primary"
                        onClick={() => void relaunchForUpdate()}
                      >
                        <RotateCw className="h-3 w-3" />
                        {updateStatus.downloadedInstallerPath
                          ? 'Install & Quit'
                          : 'Restart to Apply'}
                      </Button>
                    )}

                    {updateStatus.state === 'update-available' && (
                      <>
                        {updateStatus.canAutoInstall ? (
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() => void applyUpdate()}
                          >
                            <Download className="h-3 w-3" />
                            {updateStatus.installKind === 'git'
                              ? 'Pull & Update Now'
                              : `Install v${updateStatus.latestVersion ?? ''}`}
                          </Button>
                        ) : (
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() =>
                              void ipcInvoke('app:openExternal', { url: updateStatus.releaseUrl })
                            }
                          >
                            <ArrowUpCircle className="h-3 w-3" />
                            Download v{updateStatus.latestVersion ?? ''}
                            <ExternalLink className="h-2.75 w-2.75" />
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() => setUpdateModalOpen(true)}
                        >
                          Changelog
                        </Button>
                      </>
                    )}

                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={
                        updateStatus.state === 'checking' ||
                        updateStatus.state === 'downloading' ||
                        updateStatus.state === 'installing'
                      }
                      onClick={() => void checkForUpdates(true)}
                    >
                      <RefreshCw
                        className={clsx(
                          'h-3 w-3',
                          updateStatus.state === 'checking' && 'animate-spin'
                        )}
                      />
                      {updateStatus.state === 'checking' ? 'Checking…' : 'Check for Updates'}
                    </Button>

                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setUpdateModalOpen(true)}
                    >
                      Update Center
                    </Button>
                  </div>
                </SettingRow>

                <SettingRow
                  title="Automatic Update Checks on Startup"
                  description="Query Unknownio/Lokos on startup to notify you when a new release is published. Automatically skipped whenever Strict Local-Only Mode is active."
                >
                  <Switch
                    checked={settings.checkUpdatesOnStartup}
                    onChange={(checkUpdatesOnStartup) =>
                      void updateSettings({ checkUpdatesOnStartup })
                    }
                    label="Check for updates on startup"
                  />
                </SettingRow>
              </div>
            </section>
          )}

          {/* 2. APPEARANCE */}
          {visibleCategories.includes('appearance') && (
            <section className="space-y-2">
              <header className="border-b border-[var(--border-subtle)] pb-2">
                <h2 className="text-[15px] font-semibold tracking-tight">Appearance</h2>
                <p className="text-[12px] text-[var(--fg-muted)]">
                  Color theme, workspace panels and keyboard navigation.
                </p>
              </header>

              <div>
                <SettingRow
                  title="Color Theme"
                  description="Dark-first deep charcoal theme by default, or sync with system appearance."
                >
                  <div className="flex items-center rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[12px]">
                    {(['dark', 'light', 'system'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => void updateSettings({ theme: t })}
                        className={clsx(
                          'rounded-[5px] px-3 py-1 font-medium capitalize transition-colors cursor-pointer',
                          settings.theme === t
                            ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                            : 'text-[var(--fg-muted)] hover:text-[var(--fg-secondary)]'
                        )}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </SettingRow>

                <SettingRow
                  title="Font Size"
                  description="Adjust message, code block, and composer text size across AI Chat and Agents."
                >
                  <div className="inline-flex rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.75 text-[11.5px]">
                    {(
                      [
                        { id: 'small', label: 'Small' },
                        { id: 'normal', label: 'Normal' },
                        { id: 'large', label: 'Big' }
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => void updateSettings({ fontSize: opt.id })}
                        className={clsx(
                          'rounded-[5px] px-3 py-1 font-medium transition-colors cursor-pointer',
                          (settings.fontSize || 'normal') === opt.id
                            ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                            : 'text-[var(--fg-muted)] hover:text-[var(--fg-secondary)]'
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </SettingRow>

                <SettingRow
                  title="Compact Icon-Only Sidebar"
                  description="Collapse the left navigation sidebar into a 52px icon rail with tooltips."
                >
                  <Switch
                    checked={sidebarCollapsed}
                    onChange={() => toggleSidebar()}
                    label="Collapse left sidebar"
                  />
                </SettingRow>

                <SettingRow
                  title="Right Context Inspector"
                  description="Show contextual model, parameter and prompt controls beside the workspace."
                >
                  <Switch
                    checked={contextPanelOpen}
                    onChange={(v) => toggleContextPanel(v)}
                    label="Show right context panel"
                  />
                </SettingRow>

                <div className="pt-3">
                  <div className="mb-2 text-[12px] font-medium text-[var(--fg-secondary)]">
                    Keyboard Shortcuts
                  </div>
                  <div className="grid grid-cols-2 gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-[11.5px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--fg-secondary)]">New conversation</span>
                      <Kbd>Ctrl + N</Kbd>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--fg-secondary)]">Quick jump &amp; search</span>
                      <Kbd>Ctrl + K</Kbd>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--fg-secondary)]">Toggle left sidebar</span>
                      <Kbd>Ctrl + B</Kbd>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--fg-secondary)]">Toggle context panel</span>
                      <Kbd>Ctrl + I</Kbd>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--fg-secondary)]">Switch workspaces</span>
                      <Kbd>Ctrl + 1…7</Kbd>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--fg-secondary)]">Open settings</span>
                      <Kbd>Ctrl + ,</Kbd>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* 3. AI */}
          {visibleCategories.includes('ai') && (
            <section className="space-y-3">
              <header className="border-b border-[var(--border-subtle)] pb-2">
                <h2 className="text-[15px] font-semibold tracking-tight">AI &amp; Orchestration</h2>
                <p className="text-[12px] text-[var(--fg-muted)]">
                  Default generation parameters, global instructions and Intelligent Router ceilings.
                </p>
              </header>

              <SettingRow
                title="Web Research Model"
                description="Lokos searches the web and passes results to this model for a sourced brief; your chat model then writes the answer. Automatic prefers an enabled local Nemotron model, then another available Nemotron, and otherwise uses your chat model. Local-only Mode blocks web searches."
              >
                <Select
                  aria-label="Web research model"
                  value={
                    settings.webResearchConfigId && settings.webResearchModelId
                      ? `${settings.webResearchConfigId}::${settings.webResearchModelId}`
                      : 'auto'
                  }
                  onChange={(e) => {
                    const value = e.target.value
                    if (value === 'auto') {
                      void updateSettings({
                        webResearchConfigId: null,
                        webResearchModelId: null
                      })
                      return
                    }
                    const separator = value.indexOf('::')
                    void updateSettings({
                      webResearchConfigId: value.slice(0, separator),
                      webResearchModelId: value.slice(separator + 2)
                    })
                  }}
                  className="w-72 text-[12px]"
                >
                  <option value="auto">
                    {recommendedResearchModels.length > 0
                      ? 'Automatic — prefer local Nemotron'
                      : 'Automatic — use Nemotron if available'}
                  </option>
                  {recommendedResearchModels.length > 0 && (
                    <optgroup label="Local Nemotron — Recommended for web research">
                      {recommendedResearchModels.map((model) => (
                        <option
                          key={`${model.configId}::${model.modelId}`}
                          value={`${model.configId}::${model.modelId}`}
                        >
                          {model.modelId} ({model.providerName}) — Local, recommended
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Other research models">
                    {otherResearchModels.map((model) => (
                      <option
                        key={`${model.configId}::${model.modelId}`}
                        value={`${model.configId}::${model.modelId}`}
                      >
                        {model.modelId} ({model.providerName})
                      </option>
                    ))}
                  </optgroup>
                </Select>
              </SettingRow>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                    Default Temperature (0–2)
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={temp}
                    onChange={(e) => setTemp(e.target.value)}
                    placeholder="Provider default"
                    className="font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                    Default Top P (0–1)
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    value={topP}
                    onChange={(e) => setTopP(e.target.value)}
                    placeholder="Provider default"
                    className="font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                    Max Output Tokens
                  </label>
                  <Input
                    type="number"
                    min={1}
                    step={256}
                    value={maxTok}
                    onChange={(e) => setMaxTok(e.target.value)}
                    placeholder="Provider default"
                    className="font-mono"
                  />
                </div>
              </div>

              <SettingRow
                title="AI Thinking Time Limit"
                description="Choose how long Lokos waits while a reasoning model is thinking before telling it to end thinking and answer immediately — or select No Limit to wait as long as needed."
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      aria-label="AI thinking time limit"
                      value={
                        settings.thinkingTimeoutSec === null
                          ? 'none'
                          : customThinkingMode
                            ? 'custom'
                            : String(settings.thinkingTimeoutSec)
                      }
                      onChange={(e) => {
                        const v = e.target.value
                        if (v === 'none') {
                          setCustomThinkingMode(false)
                          setThinkingSecDraft('')
                          void updateSettings({ thinkingTimeoutSec: null })
                        } else if (v === 'custom') {
                          setCustomThinkingMode(true)
                          const fallbackSec = settings.thinkingTimeoutSec ?? 45
                          setThinkingSecDraft(String(fallbackSec))
                          void updateSettings({ thinkingTimeoutSec: fallbackSec })
                        } else {
                          const sec = Number(v)
                          setCustomThinkingMode(false)
                          setThinkingSecDraft(String(sec))
                          void updateSettings({ thinkingTimeoutSec: sec })
                        }
                      }}
                      className="w-64 text-[12px]"
                    >
                      <option value="none">No Limit (Wait until finished)</option>
                      <option value="15">15 seconds</option>
                      <option value="30">30 seconds</option>
                      <option value="45">45 seconds</option>
                      <option value="60">1 minute (60s)</option>
                      <option value="120">2 minutes (120s)</option>
                      <option value="180">3 minutes (180s)</option>
                      <option value="300">5 minutes (300s)</option>
                      <option value="custom">Custom duration (seconds)…</option>
                    </Select>

                    {settings.thinkingTimeoutSec !== null && (
                      <div className="flex items-center gap-1.5">
                        <Input
                          type="number"
                          min={5}
                          max={3600}
                          step={5}
                          aria-label="Custom thinking wait time in seconds"
                          value={thinkingSecDraft}
                          onChange={(e) => {
                            setThinkingSecDraft(e.target.value)
                            const n = Number(e.target.value)
                            if (
                              e.target.value.trim() !== '' &&
                              Number.isFinite(n) &&
                              ![15, 30, 45, 60, 120, 180, 300].includes(Math.round(n))
                            ) {
                              setCustomThinkingMode(true)
                            }
                          }}
                          onBlur={() => {
                            if (thinkingSecDraft.trim() === '') {
                              setCustomThinkingMode(false)
                              void updateSettings({ thinkingTimeoutSec: null })
                              return
                            }
                            const clamped = Math.min(
                              3600,
                              Math.max(5, Math.round(Number(thinkingSecDraft) || 30))
                            )
                            setThinkingSecDraft(String(clamped))
                            setCustomThinkingMode(![15, 30, 45, 60, 120, 180, 300].includes(clamped))
                            void updateSettings({ thinkingTimeoutSec: clamped })
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              ;(e.currentTarget as HTMLInputElement).blur()
                            }
                          }}
                          className="w-22 font-mono text-[12px]"
                        />
                        <span className="text-[11.5px] text-[var(--fg-muted)]">sec</span>
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    {settings.thinkingTimeoutSec === null
                      ? 'Active: No limit — deep reasoning models can think indefinitely without client timeout.'
                      : `Active: After ${settings.thinkingTimeoutSec}s of thinking, Lokos closes the thought block and prompts the model to deliver its final answer immediately.`}
                  </p>
                </div>
              </SettingRow>

              <SettingRow
                title="Router Locality Preference"
                description="Controls how Auto Router weighs local hardware against cloud frontier models."
              >
                <Select
                  value={settings.routerLocalityPreference}
                  onChange={(e) =>
                    void updateSettings({
                      routerLocalityPreference: e.target.value as RouterLocalityPreference
                    })
                  }
                  className="w-52 text-[12px]"
                >
                  <option value="balanced">Balanced</option>
                  <option value="free-only">Free &amp; Local ($0) Only</option>
                  <option value="prefer-local">Prefer Local</option>
                  <option value="local-only">Strict Local-Only</option>
                  <option value="prefer-cloud">Prefer Cloud</option>
                </Select>
              </SettingRow>

              <SettingRow
                title="Automatic Provider Fallback"
                description="Fail over to ranked fallback models on transient failure (local tasks never switch to cloud)."
              >
                <Switch
                  checked={settings.routerEnableFallback}
                  onChange={(routerEnableFallback) =>
                    void updateSettings({ routerEnableFallback })
                  }
                  label="Automatic provider fallback"
                />
              </SettingRow>

              <SettingRow
                title="Automatic Cross-Model Memory"
                description="While you talk to any model, it automatically saves useful context in the background and checks saved memory whenever unsure so every model stays in sync."
              >
                <Switch
                  checked={settings.memoryEnabled}
                  onChange={(memoryEnabled) => void updateSettings({ memoryEnabled })}
                  label="Enable automatic cross-model memory"
                />
              </SettingRow>

              <SettingRow
                title="Live Read-Aloud While Generating (AI Chat)"
                description="Start speaking AI Chat responses sentence-by-sentence immediately while the model is still generating text (Agents use the Speak toggle in the Agent toolbar)."
              >
                <Switch
                  checked={Boolean(settings.chatAutoSpeak)}
                  onChange={(chatAutoSpeak) => {
                    if (!chatAutoSpeak) stopSpeaking()
                    void updateSettings({ chatAutoSpeak })
                  }}
                  label="Read AI Chat replies out loud while generating"
                />
              </SettingRow>

              <SettingRow
                title="Human Voice Output (Chat & Agents)"
                description="Automatically prefers your local Kokoro Docker TTS when enabled, plus 14 native Kokoro voices, 30 Human Neural voices ($0 free), OpenAI studio voices, or offline OS voices."
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={settings.ttsVoiceId || 'auto'}
                      onChange={(e) => {
                        stopSpeaking()
                        setPreviewingVoice(false)
                        void updateSettings({ ttsVoiceId: e.target.value })
                      }}
                      className="w-72"
                    >
                      <option value="auto">
                        Automatic (Prefer Local Kokoro → Human Neural)
                      </option>
                      {kokoroVoices.length > 0 && (
                        <optgroup label="Local Kokoro 82M Voices ($0 Docker)">
                          {kokoroVoices.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {neuralVoices.length > 0 && (
                        <optgroup label="Human Neural Voices ($0 Free)">
                          {neuralVoices.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {studioVoices.length > 0 && (
                        <optgroup label="OpenAI / Studio Voices">
                          {studioVoices.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="System OS Voices (Offline · Instant 0ms)">
                        <option value="system:default">System Default Voice (Instant)</option>
                        {sysVoices.map((v) => (
                          <option key={v.voiceURI} value={`system:${v.voiceURI}`}>
                            {v.name} ({v.lang})
                          </option>
                        ))}
                      </optgroup>
                    </Select>
                    <Select
                      aria-label="Speech speed"
                      value={String(settings.ttsRate ?? 1)}
                      onChange={(e) => void updateSettings({ ttsRate: Number(e.target.value) })}
                      className="w-22"
                    >
                      <option value="0.85">0.85×</option>
                      <option value="0.95">0.95×</option>
                      <option value="1">1.00×</option>
                      <option value="1.05">1.05×</option>
                      <option value="1.15">1.15×</option>
                      <option value="1.25">1.25×</option>
                    </Select>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => {
                        if (previewingVoice) {
                          stopSpeaking()
                          setPreviewingVoice(false)
                        } else {
                          const vid = settings.ttsVoiceId || 'auto'
                          const matched = ttsVoices.find((v) => v.id === vid)
                          setPreviewingVoice(true)
                          previewVoice({
                            voiceId: vid,
                            voiceLabel:
                              matched?.label ??
                              (kokoroVoices.length > 0 ? 'Ava' : 'Ava'),
                            rate: settings.ttsRate ?? 1.0,
                            onEnd: () => setPreviewingVoice(false),
                            onError: (msg) => pushToast('error', msg)
                          })
                        }
                      }}
                    >
                      {previewingVoice ? (
                        <>
                          <Square className="h-3 w-3" /> Stop
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.25 w-3.25" /> Preview
                        </>
                      )}
                    </Button>
                  </div>
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    Tip: System OS Voices start in &lt;50ms with zero network latency. For local neural speech, connect Kokoro or Piper via a local OpenAI-compatible endpoint.
                  </p>
                </div>
              </SettingRow>

              <SettingRow
                title="Voice Input — Speech-to-Text (Chat & Agents)"
                description="Select which engine transcribes your microphone speech (kept completely separate from TTS reading voices like Kokoro)."
              >
                <div className="space-y-1.5">
                  <Select
                    value={settings.sttProviderId || 'auto'}
                    onChange={(e) => void updateSettings({ sttProviderId: e.target.value })}
                    className="w-72"
                  >
                    <option value="auto">
                      Automatic (Local Whisper STT → Gemini → OpenAI)
                    </option>
                    <option value="webspeech">
                      Browser Offline WebSpeech Only (No API calls)
                    </option>
                    {sttEligibleProviders.length > 0 && (
                      <optgroup label="Connected STT-Capable Providers">
                        {sttEligibleProviders.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({PROVIDER_CATALOG[p.kind].label})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </Select>
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    For local Docker Whisper STT, run <code className="rounded bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[10.5px]">ghcr.io/speaches-ai/speaches:latest-cpu</code> on port <code className="font-mono">8000</code> and add <code className="font-mono">http://127.0.0.1:8000/v1</code>.
                  </p>
                </div>
              </SettingRow>

              <SettingRow
                title="Auto-Compact Threshold (tokens)"
                description="Automatically compress older conversation history once uncompacted tokens exceed this threshold (leave blank for manual compaction only)."
              >
                <Input
                  type="number"
                  min={2000}
                  step={2000}
                  value={autoCompactTokens}
                  onChange={(e) => setAutoCompactTokens(e.target.value)}
                  placeholder="Manual only (e.g. 24000)"
                  className="w-52 font-mono"
                />
              </SettingRow>

              <SettingRow
                title="Model Context Protocol (MCP) & Documents Bridge"
                description="Connect external MCP servers (stdio commands, HTTP endpoints, or LM Studio / Claude mcp.json) so Agents can inspect documents, folders, databases, and external tools."
              >
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={() => useAppStore.getState().setMcpModalOpen(true)}
                >
                  <PlugZap className="h-3.25 w-3.25 text-[var(--accent)]" />
                  Manage MCP Servers (mcp.json)
                </Button>
              </SettingRow>

              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-medium">Global System Instructions</span>
                  <Switch
                    checked={settings.globalSystemPromptEnabled}
                    onChange={(globalSystemPromptEnabled) =>
                      void updateSettings({ globalSystemPromptEnabled })
                    }
                    label="Enable global system instructions"
                  />
                </div>
                <Textarea
                  rows={3}
                  value={globalPrompt}
                  onChange={(e) => setGlobalPrompt(e.target.value)}
                  placeholder="Instructions prepended across all conversations when enabled…"
                />
              </div>

              <div className="flex justify-end">
                <Button size="sm" variant="primary" onClick={() => void saveAiParams()}>
                  <Save className="h-3.5 w-3.5" />
                  Save AI Settings
                </Button>
              </div>
            </section>
          )}

          {/* 4. PROVIDERS */}
          {visibleCategories.includes('providers') && (
            <section className="space-y-3">
              <header className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
                <div>
                  <h2 className="text-[15px] font-semibold tracking-tight">Providers</h2>
                  <p className="text-[12px] text-[var(--fg-muted)]">
                    Connected inference servers and cloud API configurations.
                  </p>
                </div>
                <Button size="xs" variant="primary" onClick={() => setSection('models')}>
                  <SlidersHorizontal className="h-3 w-3" />
                  Manage in Models &amp; Providers
                </Button>
              </header>

              {providers.length === 0 ? (
                <p className="py-4 text-[12.5px] text-[var(--fg-muted)]">
                  No providers configured yet.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  {providers.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[12px]"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <ProviderGlyph kind={p.kind} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-medium">
                            <span className="truncate">{p.name}</span>
                            <StatusDot
                              tone={
                                !p.enabled
                                  ? 'muted'
                                  : p.status === 'ok'
                                    ? 'ok'
                                    : p.status === 'error'
                                      ? 'danger'
                                      : 'warn'
                              }
                            />
                            <Badge tone={p.locality === 'local' ? 'ok' : 'accent'}>
                              {p.locality}
                            </Badge>
                          </div>
                          <div className="truncate font-mono text-[11px] text-[var(--fg-muted)]">
                            {PROVIDER_CATALOG[p.kind].label} · {p.baseUrl}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5">
                        {p.kind === 'gemini' && (
                          <label className="flex items-center gap-1.5 text-[11px] text-[var(--fg-secondary)]">
                            <span>Free Tier ($0)</span>
                            <Switch
                              checked={p.params.freeTier === true}
                              onChange={(next) =>
                                void updateProvider(p.id, {
                                  kind: p.kind,
                                  name: p.name,
                                  baseUrl: p.baseUrl,
                                  enabled: p.enabled,
                                  timeoutMs: p.timeoutMs,
                                  defaultModel: p.defaultModel,
                                  params: { ...p.params, freeTier: next }
                                })
                              }
                              label={`AI Studio Free Tier on ${p.name}`}
                            />
                          </label>
                        )}
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={Boolean(testingIds[p.id])}
                          onClick={() => void testProvider(p.id)}
                        >
                          <RefreshCw
                            className={clsx('h-3 w-3', testingIds[p.id] && 'animate-spin')}
                          />
                          Verify
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* 5. NETWORK */}
          {visibleCategories.includes('network') && (
            <section className="space-y-3">
              <header className="border-b border-[var(--border-subtle)] pb-2">
                <h2 className="text-[15px] font-semibold tracking-tight">Network</h2>
                <p className="text-[12px] text-[var(--fg-muted)]">
                  LAN endpoint permissions, SSRF protection and transient retry policies.
                </p>
              </header>

              <SettingRow
                title="Allow LAN Inference Endpoints"
                description="Permit connections to RFC1918 / ULA private network hosts (e.g. 192.168.x.x). Link-local metadata addresses (169.254.0.0/16) and HTTP redirects are always blocked."
              >
                <Switch
                  checked={settings.allowLanEndpoints}
                  onChange={(allowLanEndpoints) => void updateSettings({ allowLanEndpoints })}
                  label="Allow LAN endpoints"
                />
              </SettingRow>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                    Max Transient Retries (0–3)
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={3}
                    value={retries}
                    onChange={(e) => setRetries(e.target.value)}
                    className="font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                    Retry Backoff Delay (ms)
                  </label>
                  <Input
                    type="number"
                    min={100}
                    max={10000}
                    step={100}
                    value={retryDelay}
                    onChange={(e) => setRetryDelay(e.target.value)}
                    className="font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <Button size="sm" variant="secondary" onClick={() => void saveNetworkPolicy()}>
                  <Save className="h-3.5 w-3.5" />
                  Save Network Settings
                </Button>
              </div>
            </section>
          )}

          {/* 6. PRIVACY & APPLICATION MEMORY */}
          {visibleCategories.includes('privacy') && (
            <section className="space-y-3">
              <header className="border-b border-[var(--border-subtle)] pb-2">
                <h2 className="text-[15px] font-semibold tracking-tight">Privacy &amp; Memory</h2>
                <p className="text-[12px] text-[var(--fg-muted)]">
                  Hardware-level Local-only Mode and transparent user-controlled Application Memory.
                </p>
              </header>

              <SettingRow
                title="Strict Local-Only Mode"
                description="Rejects every outbound socket connection that resolves to a public internet IP address at both pre-flight DNS and socket connect time."
              >
                <Switch
                  checked={settings.localOnlyMode}
                  onChange={(localOnlyMode) => void updateSettings({ localOnlyMode })}
                  label="Enable Local-only Mode"
                />
              </SettingRow>

              <SettingRow
                title="Automatic Cross-Model Memory"
                description="Turn on or off automatic background memory. Models decide what is worth saving and automatically check memory whenever needed."
              >
                <Switch
                  checked={settings.memoryEnabled}
                  onChange={(memoryEnabled) => void updateSettings({ memoryEnabled })}
                  label="Enable Automatic Memory"
                />
              </SettingRow>

              {memoryItems.length > 0 && (
                <SettingRow
                  title="Saved Background Memory"
                  description={`${memoryItems.length} item(s) automatically learned by your models across conversations.`}
                >
                  <div className="flex items-center gap-2">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setShowSavedMemories((v) => !v)}
                    >
                      {showSavedMemories ? 'Hide items' : 'Peek saved'}
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void clearMemory()}
                    >
                      <Trash2 className="h-3 w-3 text-[var(--danger)]" />
                      Clear Memory
                    </Button>
                  </div>
                </SettingRow>
              )}

              {showSavedMemories && memoryItems.length > 0 && (
                <div className="divide-y divide-[var(--border-hairline)] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1">
                  {memoryItems.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-3 py-2 text-[11.5px]"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-[var(--fg-primary)]">{m.key}:</span>{' '}
                        <span className="text-[var(--fg-secondary)]">{m.content}</span>
                      </div>
                      <button
                        type="button"
                        title="Remove item"
                        onClick={() => void deleteMemory(m.id)}
                        className="shrink-0 text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                      >
                        <Trash2 className="h-3.25 w-3.25" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* 7. STORAGE */}
          {visibleCategories.includes('storage') && (
            <section className="space-y-3">
              <header className="border-b border-[var(--border-subtle)] pb-2">
                <h2 className="text-[15px] font-semibold tracking-tight">Storage</h2>
                <p className="text-[12px] text-[var(--fg-muted)]">
                  Local SQLite database paths, prompt collection export and conversation deletion.
                </p>
              </header>

              <SettingRow
                title="Local Database File"
                description={appInfo?.dbPath ?? 'SQLite WAL database'}
              >
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void ipcInvoke('app:openDataDir')}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Open Folder
                </Button>
              </SettingRow>

              <SettingRow
                title="Export Prompt Templates"
                description="Download all starter and custom prompt templates as a portable JSON bundle."
              >
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    const data = await exportPrompts()
                    const blob = new Blob([JSON.stringify(data, null, 2)], {
                      type: 'application/json'
                    })
                    const url = URL.createObjectURL(blob)
                    const a = document.createElement('a')
                    a.href = url
                    a.download = `lokos-prompts-${new Date().toISOString().slice(0, 10)}.json`
                    a.click()
                    URL.revokeObjectURL(url)
                  }}
                >
                  Export JSON
                </Button>
              </SettingRow>

              <SettingRow
                title={`Delete All Conversations (${conversations.length})`}
                description="Permanently remove every conversation and message attachment from SQLite."
              >
                {confirmPurgeChats ? (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="danger"
                      onClick={async () => {
                        for (const c of conversations) {
                          await deleteConversation(c.id)
                        }
                        setConfirmPurgeChats(false)
                        pushToast('info', 'Deleted all conversations')
                      }}
                    >
                      Confirm Purge
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setConfirmPurgeChats(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={conversations.length === 0}
                    onClick={() => setConfirmPurgeChats(true)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete All
                  </Button>
                )}
              </SettingRow>
            </section>
          )}

          {/* 8. ADVANCED */}
          {visibleCategories.includes('advanced') && (
            <section className="space-y-3">
              <header className="border-b border-[var(--border-subtle)] pb-2">
                <h2 className="text-[15px] font-semibold tracking-tight">Advanced &amp; Security</h2>
                <p className="text-[12px] text-[var(--fg-muted)]">
                  OS credential encryption status, sandbox invariants and redacted audit log.
                </p>
              </header>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 text-[12px]">
                <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                  <div className="text-[11px] text-[var(--fg-muted)]">OS Keystore</div>
                  <div className="mt-1 flex items-center gap-1.5 font-mono font-medium">
                    <span>{security?.backend ?? 'unknown'}</span>
                    <Badge tone={security?.encryptionAvailable ? 'ok' : 'danger'}>
                      {security?.encryptionAvailable ? 'Active' : 'Off'}
                    </Badge>
                  </div>
                </div>
                <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                  <div className="text-[11px] text-[var(--fg-muted)]">SQLite Schema</div>
                  <div className="mt-1 font-mono font-medium">
                    WAL · Migration v{appInfo?.schemaVersion ?? 3}
                  </div>
                </div>
                <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                  <div className="text-[11px] text-[var(--fg-muted)]">Renderer Isolation</div>
                  <div className="mt-1 font-mono font-medium text-[var(--ok)]">
                    Sandboxed + CSP
                  </div>
                </div>
              </div>

              <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                <div className="border-b border-[var(--border-hairline)] px-3.5 py-2 text-[11.5px] font-medium text-[var(--fg-secondary)]">
                  Redacted Activity Audit Log ({activity.length})
                </div>
                <div className="max-h-56 divide-y divide-[var(--border-hairline)] overflow-y-auto px-3.5 text-[11.5px]">
                  {activity.length === 0 ? (
                    <p className="py-4 text-[var(--fg-muted)]">No audit events recorded.</p>
                  ) : (
                    activity.slice(0, 25).map((a) => (
                      <div key={a.id} className="flex items-start justify-between gap-3 py-2">
                        <span
                          className={clsx(
                            'shrink-0 font-mono text-[11px]',
                            a.ok ? 'text-[var(--ok)]' : 'text-[var(--danger)]'
                          )}
                        >
                          {a.kind}
                        </span>
                        <span className="flex-1 text-[var(--fg-secondary)] break-words">
                          {a.message}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
