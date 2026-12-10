import { PROVIDER_CATALOG } from '@shared/provider-catalog'
import type { GenerationParams, ModelCapabilities } from '@shared/types'
import clsx from 'clsx'
import {
  Brain,
  CheckCircle2,
  Cloud,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  HardDrive,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { ipcInvoke } from '../lib/ipc-client'
import { useAppStore } from '../store/app-store'
import { interpolatePrompt } from '../views/PromptsView'
import { Badge, Button, IconButton, Input, Select, Textarea } from './ui'

const CAP_KEYS: (keyof ModelCapabilities)[] = [
  'streaming',
  'tools',
  'vision',
  'reasoning',
  'embedding'
]

export function RightContextPanel() {
  const open = useAppStore((s) => s.contextPanelOpen)
  const toggleContextPanel = useAppStore((s) => s.toggleContextPanel)
  const section = useAppStore((s) => s.section)

  if (!open) return null

  const titleMap: Record<string, string> = {
    chat: 'Conversation Context',
    compare: 'Arena & Router Context',
    models: 'Model Inspector',
    providers: 'Model Inspector',
    prompts: 'Template Context',
    agents: 'Agent Runtime',
    documents: 'Knowledge Context',
    analytics: 'Telemetry Scope',
    settings: 'System Boundary',
    dashboard: 'Workspace Context'
  }

  return (
    <aside className="flex w-76 shrink-0 flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-sidebar)] transition-all duration-150 select-none">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-3.5">
        <span className="text-[12px] font-semibold tracking-tight text-[var(--fg-primary)]">
          {titleMap[section] ?? 'Context'}
        </span>
        <IconButton
          size="sm"
          onClick={() => toggleContextPanel(false)}
          title="Close context panel (Ctrl+I)"
        >
          <X className="h-3.5 w-3.5" />
        </IconButton>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5 text-[12px] select-text">
        {section === 'chat' && <ChatContextContent />}
        {(section === 'models' || section === 'providers') && <ModelInspectorContextContent />}
        {section === 'compare' && <ArenaContextContent />}
        {section === 'agents' && <AgentContextContent />}
        {section !== 'chat' &&
          section !== 'models' &&
          section !== 'providers' &&
          section !== 'compare' &&
          section !== 'agents' && <SystemBoundaryContextContent />}
      </div>
    </aside>
  )
}

/* ========================= Chat Context Panel ========================= */

function ChatContextContent() {
  const activeConversation = useAppStore((s) => s.activeConversation)
  const chatTarget = useAppStore((s) => s.chatTarget)
  const providers = useAppStore((s) => s.providers)
  const registryModels = useAppStore((s) => s.registryModels)
  const prompts = useAppStore((s) => s.prompts)
  const memoryItems = useAppStore((s) => s.memoryItems)
  const settings = useAppStore((s) => s.settings)
  const updateConversation = useAppStore((s) => s.updateConversation)
  const startConversation = useAppStore((s) => s.startConversation)
  const setSection = useAppStore((s) => s.setSection)
  const pushToast = useAppStore((s) => s.pushToast)

  const [sysPrompt, setSysPrompt] = useState(activeConversation?.systemPrompt ?? '')
  const [temp, setTemp] = useState(
    activeConversation?.params.temperature !== undefined
      ? String(activeConversation.params.temperature)
      : ''
  )
  const [topP, setTopP] = useState(
    activeConversation?.params.topP !== undefined ? String(activeConversation.params.topP) : ''
  )
  const [maxTok, setMaxTok] = useState(
    activeConversation?.params.maxOutputTokens !== undefined
      ? String(activeConversation.params.maxOutputTokens)
      : ''
  )
  const [pickedTplId, setPickedTplId] = useState('')
  const [tplVars, setTplVars] = useState<Record<string, string>>({})

  useEffect(() => {
    setSysPrompt(activeConversation?.systemPrompt ?? '')
    setTemp(
      activeConversation?.params.temperature !== undefined
        ? String(activeConversation.params.temperature)
        : ''
    )
    setTopP(
      activeConversation?.params.topP !== undefined ? String(activeConversation.params.topP) : ''
    )
    setMaxTok(
      activeConversation?.params.maxOutputTokens !== undefined
        ? String(activeConversation.params.maxOutputTokens)
        : ''
    )
  }, [
    activeConversation?.id,
    activeConversation?.systemPrompt,
    activeConversation?.params
  ])

  const isAuto = chatTarget.configId === 'auto' || chatTarget.modelId === 'auto'
  const activeModel = useMemo(
    () =>
      isAuto
        ? null
        : registryModels.find(
            (m) => m.configId === chatTarget.configId && m.modelId === chatTarget.modelId
          ) ?? null,
    [isAuto, registryModels, chatTarget]
  )
  const activeProvider = useMemo(
    () => (isAuto ? null : providers.find((p) => p.id === chatTarget.configId) ?? null),
    [isAuto, providers, chatTarget.configId]
  )

  const pickedTpl = prompts.find((p) => p.id === pickedTplId) ?? null
  const enabledMemories = memoryItems.filter((m) => m.enabled)
  const allThreadAttachments = useMemo(
    () => (activeConversation?.messages ?? []).flatMap((m) => m.attachments),
    [activeConversation?.messages]
  )

  const saveSettings = async () => {
    const params: GenerationParams = {}
    if (temp.trim() !== '' && Number.isFinite(Number(temp))) {
      params.temperature = Math.min(2, Math.max(0, Number(temp)))
    }
    if (topP.trim() !== '' && Number.isFinite(Number(topP))) {
      params.topP = Math.min(1, Math.max(0, Number(topP)))
    }
    if (maxTok.trim() !== '' && Number.isFinite(Number(maxTok))) {
      params.maxOutputTokens = Math.max(1, Math.round(Number(maxTok)))
    }
    if (activeConversation) {
      await updateConversation(activeConversation.id, { systemPrompt: sysPrompt, params })
    } else {
      await startConversation({
        configId: chatTarget.configId || null,
        modelId: chatTarget.modelId || null,
        systemPrompt: sysPrompt,
        params
      })
    }
    pushToast('ok', 'Updated conversation context')
  }

  const exportThread = async (format: 'markdown' | 'json') => {
    if (!activeConversation) return
    const { filename, content } = await ipcInvoke('conversations:export', {
      id: activeConversation.id,
      format
    })
    const blob = new Blob([content], {
      type: format === 'json' ? 'application/json' : 'text/markdown'
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      {/* 1. Active Model Information */}
      <section className="space-y-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
            Target Model
          </span>
          {isAuto ? (
            <Badge tone="violet">
              <Sparkles className="h-2.5 w-2.5" /> Auto Router
            </Badge>
          ) : activeProvider ? (
            <Badge tone={activeProvider.locality === 'local' ? 'ok' : 'accent'}>
              {activeProvider.locality === 'local' ? (
                <HardDrive className="h-2.5 w-2.5" />
              ) : (
                <Cloud className="h-2.5 w-2.5" />
              )}
              {activeProvider.locality}
            </Badge>
          ) : null}
        </div>

        {isAuto ? (
          <div className="space-y-1 text-[11.5px] text-[var(--fg-secondary)]">
            <div className="font-medium text-[var(--fg-primary)]">
              Intelligent Routing ({settings.routerLocalityPreference})
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--fg-muted)]">
              Selects optimal model per turn by complexity, capabilities, latency &amp; cost.
            </p>
          </div>
        ) : activeModel || activeProvider ? (
          <div className="space-y-1.5">
            <div className="truncate font-mono text-[12px] font-semibold text-[var(--fg-primary)]">
              {chatTarget.modelId || 'Unspecified'}
            </div>
            <div className="text-[11px] text-[var(--fg-muted)]">
              {activeProvider?.name}
              {activeModel?.contextWindow
                ? ` · ${activeModel.contextWindow.toLocaleString()} ctx`
                : ''}
            </div>
            {activeModel && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {CAP_KEYS.filter((k) => activeModel.capabilities[k] === true).map((k) => (
                  <Badge key={k} tone="neutral">
                    {k}
                  </Badge>
                ))}
              </div>
            )}
            {activeModel?.pricing && (
              <div className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                ${activeModel.pricing.inputPerMTok ?? '?'} in / $
                {activeModel.pricing.outputPerMTok ?? '?'} out per 1M
              </div>
            )}
          </div>
        ) : (
          <p className="text-[11px] text-[var(--fg-muted)]">No active model selected.</p>
        )}
      </section>

      {/* 2. System Prompt & Template Loader */}
      <section className="space-y-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
            System Prompt
          </span>
          {settings.globalSystemPromptEnabled && <Badge tone="ok">Global on</Badge>}
        </div>

        <Select
          value={pickedTplId}
          onChange={(e) => {
            setPickedTplId(e.target.value)
            setTplVars({})
          }}
          className="h-7.5 text-[11.5px]"
        >
          <option value="">Insert from Prompt Library…</option>
          {prompts.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title} ({p.category})
            </option>
          ))}
        </Select>

        {pickedTpl && pickedTpl.variables.length > 0 && (
          <div className="space-y-1.5">
            {pickedTpl.variables.map((v) => (
              <Input
                key={v}
                value={tplVars[v] ?? ''}
                onChange={(e) => setTplVars((prev) => ({ ...prev, [v]: e.target.value }))}
                placeholder={`{{${v}}}…`}
                className="h-7 font-mono text-[11px]"
              />
            ))}
          </div>
        )}

        {pickedTpl && (
          <Button
            size="xs"
            variant="secondary"
            className="w-full"
            onClick={() => {
              setSysPrompt(interpolatePrompt(pickedTpl.content, tplVars))
              setPickedTplId('')
            }}
          >
            Apply Template
          </Button>
        )}

        <Textarea
          rows={4}
          value={sysPrompt}
          onChange={(e) => setSysPrompt(e.target.value)}
          placeholder="Custom system instructions for this thread…"
          className="text-[11.5px]"
        />
      </section>

      {/* 3. Generation Parameters */}
      <section className="space-y-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="flex items-center gap-1.5">
          <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
          <span className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
            Parameters
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[10.5px] text-[var(--fg-muted)]">Temperature</label>
            <Input
              type="number"
              min={0}
              max={2}
              step={0.1}
              value={temp}
              onChange={(e) => setTemp(e.target.value)}
              placeholder="Default"
              className="h-7.5 font-mono text-[11.5px]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[10.5px] text-[var(--fg-muted)]">Top P</label>
            <Input
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={topP}
              onChange={(e) => setTopP(e.target.value)}
              placeholder="Default"
              className="h-7.5 font-mono text-[11.5px]"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[10.5px] text-[var(--fg-muted)]">
            Max Output Tokens
          </label>
          <Input
            type="number"
            min={1}
            step={256}
            value={maxTok}
            onChange={(e) => setMaxTok(e.target.value)}
            placeholder="Provider default"
            className="h-7.5 font-mono text-[11.5px]"
          />
        </div>

        <Button size="sm" variant="primary" className="w-full" onClick={() => void saveSettings()}>
          Apply Context &amp; Parameters
        </Button>
      </section>

      {/* 4. Attached Files (quiet, only when files exist) */}
      {allThreadAttachments.length > 0 && (
        <section className="space-y-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          <div>
            <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
              Thread Files ({allThreadAttachments.length})
            </div>
            <ul className="mt-1.5 space-y-1">
              {allThreadAttachments.map((a) => (
                <li
                  key={a.id}
                  className="flex items-center gap-1.5 truncate font-mono text-[11px] text-[var(--fg-secondary)]"
                >
                  <FileCode2 className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                  <span className="truncate">{a.name}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {activeConversation && activeConversation.messages.length > 0 && (
        <div className="flex gap-1.5">
          <Button
            size="xs"
            variant="secondary"
            className="flex-1"
            onClick={() => void exportThread('markdown')}
          >
            <Download className="h-3 w-3" /> Markdown
          </Button>
          <Button
            size="xs"
            variant="secondary"
            className="flex-1"
            onClick={() => void exportThread('json')}
          >
            <Download className="h-3 w-3" /> JSON
          </Button>
        </div>
      )}
    </>
  )
}

/* ==================== Model Inspector Context Panel ==================== */

function ModelInspectorContextContent() {
  const inspectedKey = useAppStore((s) => s.inspectedModelKey)
  const registryModels = useAppStore((s) => s.registryModels)
  const prompts = useAppStore((s) => s.prompts)
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const setModelPreference = useAppStore((s) => s.setModelPreference)

  const model = useMemo(
    () =>
      inspectedKey
        ? registryModels.find((m) => `${m.configId}::${m.modelId}` === inspectedKey) ?? null
        : (registryModels[0] ?? null),
    [inspectedKey, registryModels]
  )

  if (!model) {
    return (
      <p className="text-[11.5px] text-[var(--fg-muted)]">
        Select a model row in Models &amp; Providers to inspect capabilities, overrides and prompt bindings.
      </p>
    )
  }

  const isGlobalDefault =
    settings.defaultConfigId === model.configId && settings.defaultModelId === model.modelId

  return (
    <div className="space-y-3.5">
      <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="font-mono text-[12.5px] font-semibold break-all text-[var(--fg-primary)]">
          {model.modelId}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <Badge tone={model.locality === 'local' ? 'ok' : 'accent'}>{model.locality}</Badge>
          {model.locality === 'cloud' && model.isFree && <Badge tone="ok">Free ($0)</Badge>}
          {model.hidden && <Badge tone="warn">Hidden</Badge>}
          <Badge tone="neutral">{PROVIDER_CATALOG[model.providerKind].label}</Badge>
          {model.contextWindow && (
            <Badge tone="neutral">{model.contextWindow.toLocaleString()} tok</Badge>
          )}
        </div>
        {model.description && (
          <p className="mt-2 text-[11px] leading-relaxed text-[var(--fg-secondary)]">
            {model.description}
          </p>
        )}
        <div className="mt-3 space-y-1.5">
          <Button
            size="xs"
            variant={isGlobalDefault ? 'primary' : 'secondary'}
            className="w-full"
            onClick={() =>
              void updateSettings({
                defaultConfigId: isGlobalDefault ? null : model.configId,
                defaultModelId: isGlobalDefault ? null : model.modelId
              })
            }
          >
            <CheckCircle2 className="h-3 w-3" />
            {isGlobalDefault ? 'Global Default Model' : 'Set as Global Default'}
          </Button>
          <Button
            size="xs"
            variant="secondary"
            className="w-full"
            onClick={() =>
              void setModelPreference(model.configId, model.modelId, {
                hidden: !model.hidden
              })
            }
          >
            {model.hidden ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            {model.hidden ? 'Unhide Model' : 'Hide Model from Selectors'}
          </Button>
        </div>
      </div>

      <div className="space-y-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
          Capability Overrides
        </div>
        <div className="flex flex-wrap gap-1.5">
          {CAP_KEYS.map((k) => {
            const val = model.capabilities[k]
            const overridden = model.capabilityOverrides[k] !== undefined
            return (
              <button
                key={k}
                type="button"
                onClick={() =>
                  void setModelPreference(model.configId, model.modelId, {
                    capabilityOverrides: { [k]: val === true ? false : true }
                  })
                }
                className={clsx(
                  'rounded-[5px] border px-2 py-0.5 text-[11px] font-medium cursor-pointer',
                  val === true
                    ? 'border-[var(--ok)]/35 bg-[var(--ok-soft)] text-[var(--ok)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--fg-muted)]'
                )}
              >
                {k}: {val === null ? '?' : val ? 'on' : 'off'}
                {overridden ? '*' : ''}
              </button>
            )
          })}
        </div>
      </div>

      <div className="space-y-1.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <label className="block text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
          Default System Prompt
        </label>
        <Select
          value={model.systemPromptId ?? ''}
          onChange={(e) =>
            void setModelPreference(model.configId, model.modelId, {
              systemPromptId: e.target.value || null
            })
          }
          className="h-7.5 text-[11.5px]"
        >
          <option value="">None</option>
          {prompts.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </Select>
      </div>
    </div>
  )
}

/* ====================== Arena & System Boundary ====================== */

function ArenaContextContent() {
  const selectedRun = useAppStore((s) => s.selectedComparisonRun)
  const settings = useAppStore((s) => s.settings)

  return (
    <div className="space-y-3">
      <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
          Router Policy
        </div>
        <div className="mt-1.5 space-y-1 text-[11.5px] text-[var(--fg-secondary)]">
          <div>
            Preference: <strong className="text-[var(--fg-primary)]">{settings.routerLocalityPreference}</strong>
          </div>
          <div>
            Fallback: <strong className="text-[var(--fg-primary)]">{settings.routerEnableFallback ? 'Enabled' : 'Disabled'}</strong>
          </div>
          <div>
            Max Cost:{' '}
            <strong className="font-mono text-[var(--fg-primary)]">
              {settings.routerMaxCostUsd !== null ? `$${settings.routerMaxCostUsd}` : 'Unbounded'}
            </strong>
          </div>
        </div>
      </div>

      {selectedRun && (
        <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
            Selected Comparison
          </div>
          <div className="mt-1.5 space-y-1.5 text-[11.5px]">
            {selectedRun.results.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-[11px]">{r.modelId}</span>
                <span className="shrink-0 font-mono text-[10.5px] text-[var(--fg-muted)]">
                  {r.latencyMs !== null ? `${r.latencyMs}ms` : r.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function SystemBoundaryContextContent() {
  const security = useAppStore((s) => s.security)
  const settings = useAppStore((s) => s.settings)
  const appInfo = useAppStore((s) => s.appInfo)

  return (
    <div className="space-y-3">
      <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
          <ShieldCheck className="h-3.5 w-3.5 text-[var(--ok)]" />
          Security Boundary
        </div>
        <div className="mt-2 space-y-1.5 text-[11.5px] text-[var(--fg-secondary)]">
          <div>
            Keystore:{' '}
            <span className="font-mono text-[var(--fg-primary)]">
              {security?.backend ?? 'unknown'}
            </span>
          </div>
          <div>
            Network:{' '}
            <span className="text-[var(--fg-primary)]">
              {settings.localOnlyMode ? 'Strict Local-only' : 'Local + Cloud'}
            </span>
          </div>
          <div>
            Schema:{' '}
            <span className="font-mono text-[var(--fg-primary)]">
              SQLite WAL v{appInfo?.schemaVersion ?? '?'}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

function AgentContextContent() {
  const agents = useAppStore((s) => s.agents)
  const selectedAgentId = useAppStore((s) => s.selectedAgentId)
  const activeAgentRun = useAppStore((s) => s.activeAgentRun)

  const agent = agents.find((a) => a.id === selectedAgentId) ?? agents[0] ?? null
  if (!agent) return <SystemBoundaryContextContent />

  const totalToolCalls = (activeAgentRun?.turns ?? []).reduce(
    (sum, t) => sum + t.toolTraces.length,
    0
  )

  return (
    <div className="space-y-3">
      <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
          Active Agent
        </div>
        <div className="mt-1 font-medium text-[var(--fg-primary)]">{agent.name}</div>
        <div className="mt-1.5 flex flex-wrap gap-1">
          <Badge tone="accent">{agent.enabledTools.length} tools</Badge>
          <Badge tone={agent.approvalMode === 'autonomous' ? 'warn' : 'ok'}>
            {agent.approvalMode}
          </Badge>
          {agent.screenWatchEnabled && <Badge tone="ok">Screen Watch</Badge>}
          {agent.voiceAutoSpeak && <Badge tone="violet">Auto-Speak</Badge>}
        </div>
      </div>

      <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
          Scoped Workspace Folders ({agent.workspaceFolders.length})
        </div>
        {agent.workspaceFolders.length === 0 ? (
          <p className="mt-1 text-[11px] text-[var(--fg-muted)]">
            No folders attached. Click &ldquo;Add Code Folder&rdquo; to grant code access.
          </p>
        ) : (
          <ul className="mt-1.5 space-y-1 font-mono text-[10.5px] text-[var(--fg-secondary)]">
            {agent.workspaceFolders.map((f) => (
              <li key={f} className="break-all">
                {f}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-[11px] text-[var(--fg-secondary)]">
        <div>
          Session Tool Executions:{' '}
          <strong className="font-mono text-[var(--fg-primary)]">{totalToolCalls}</strong>
        </div>
        <div className="mt-1">
          Max Steps / Turn:{' '}
          <strong className="font-mono text-[var(--fg-primary)]">{agent.maxSteps}</strong>
        </div>
        <div className="mt-1 text-[10.5px] text-[var(--fg-muted)]">
          Global Emergency Stop: <span className="font-mono">Ctrl+Shift+.</span>
        </div>
      </div>
    </div>
  )
}
