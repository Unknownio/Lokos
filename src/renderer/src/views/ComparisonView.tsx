import type {
  ComparisonResultDTO,
  ComparisonTargetInput,
  MessageAttachmentInput,
  RouterLocalityPreference,
  RoutingDecisionDTO,
  RoutingRuleInput,
  TaskCategory
} from '@shared/types'
import clsx from 'clsx'
import {
  ArrowRight,
  Award,
  Check,
  Cloud,
  Columns2,
  Compass,
  Copy,
  FileCode2,
  HardDrive,
  Loader2,
  MessageSquarePlus,
  Paperclip,
  Play,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
  Zap
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { MarkdownMessage } from '../components/MarkdownMessage'
import { Badge, Button, Card, Input, Switch, formatRelativeTime } from '../components/ui'
import { useAppStore } from '../store/app-store'

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

async function readAttachment(file: File): Promise<MessageAttachmentInput> {
  if (file.size > 10 * 1024 * 1024) {
    throw new Error(`“${file.name}” exceeds the 10 MB attachment limit.`)
  }
  if (IMAGE_MIMES.has(file.type)) {
    const dataBase64 = await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => {
        const s = String(r.result ?? '')
        const i = s.indexOf(',')
        resolve(i >= 0 ? s.slice(i + 1) : s)
      }
      r.onerror = () => reject(new Error(`Could not read ${file.name}`))
      r.readAsDataURL(file)
    })
    return { name: file.name, mimeType: file.type, kind: 'image', sizeBytes: file.size, data: dataBase64 }
  }
  const text = await file.text()
  if (text.includes('\u0000')) throw new Error(`“${file.name}” appears to be a binary file.`)
  return { name: file.name, mimeType: file.type || 'text/plain', kind: 'text', sizeBytes: file.size, data: text }
}

export function ComparisonView() {
  const [tab, setTab] = useState<'arena' | 'router'>('arena')

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Sub-navigation tabs */}
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)] px-5 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab('arena')}
            className={clsx(
              'inline-flex items-center gap-2 rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer',
              tab === 'arena'
                ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
            )}
          >
            <Columns2 className="h-3.5 w-3.5 text-[var(--accent)]" />
            Model Arena
          </button>
          <button
            type="button"
            onClick={() => setTab('router')}
            className={clsx(
              'inline-flex items-center gap-2 rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer',
              tab === 'router'
                ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
            )}
          >
            <Compass className="h-3.5 w-3.5 text-[var(--violet)]" />
            Intelligent Router &amp; Rules
          </button>
        </div>

        <div className="hidden items-center gap-1.5 text-[11px] text-[var(--fg-muted)] md:flex">
          <ShieldCheck className="h-3.5 w-3.5 text-[var(--ok)]" />
          <span>Local runs never silently switch to cloud providers</span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === 'arena' ? <ArenaTab /> : <RouterStudioTab />}
      </div>
    </div>
  )
}

/* ==================== Tab 1: Multi-Model Comparison Arena ==================== */

function ArenaTab() {
  const providers = useAppStore((s) => s.providers)
  const registryModels = useAppStore((s) => s.registryModels)
  const comparisonRuns = useAppStore((s) => s.comparisonRuns)
  const selectedRun = useAppStore((s) => s.selectedComparisonRun)
  const activeComparison = useAppStore((s) => s.activeComparison)
  const selectComparisonRun = useAppStore((s) => s.selectComparisonRun)
  const runComparison = useAppStore((s) => s.runComparison)
  const cancelComparisonTarget = useAppStore((s) => s.cancelComparisonTarget)
  const selectPreferredComparison = useAppStore((s) => s.selectPreferredComparison)
  const continueComparisonInChat = useAppStore((s) => s.continueComparisonInChat)
  const deleteComparisonRun = useAppStore((s) => s.deleteComparisonRun)
  const setSection = useAppStore((s) => s.setSection)
  const pushToast = useAppStore((s) => s.pushToast)

  const eligibleModels = useMemo(() => {
    const out: {
      key: string
      configId: string
      providerName: string
      locality: 'local' | 'cloud'
      modelId: string
      favorite: boolean
    }[] = []
    const seen = new Set<string>()
    for (const m of registryModels) {
      if (m.hidden || !m.providerEnabled || m.type === 'embedding' || m.type === 'image') continue
      const key = `${m.configId}::${m.modelId}`
      seen.add(key)
      out.push({
        key,
        configId: m.configId,
        providerName: m.providerName,
        locality: m.locality,
        modelId: m.modelId,
        favorite: m.favorite
      })
    }
    for (const p of providers) {
      if (p.enabled && p.defaultModel) {
        const key = `${p.id}::${p.defaultModel}`
        if (!seen.has(key)) {
          out.push({
            key,
            configId: p.id,
            providerName: p.name,
            locality: p.locality,
            modelId: p.defaultModel,
            favorite: false
          })
        }
      }
    }
    return out
  }, [registryModels, providers])

  const [selectedKeys, setSelectedKeys] = useState<string[]>(() =>
    eligibleModels.slice(0, 3).map((m) => m.key)
  )
  const [prompt, setPrompt] = useState('')
  const [systemPrompt, setSystemPrompt] = useState('')
  const [showSystemPrompt, setShowSystemPrompt] = useState(false)
  const [attachments, setAttachments] = useState<MessageAttachmentInput[]>([])
  const [composingNew, setComposingNew] = useState(() => comparisonRuns.length === 0)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const toggleTarget = (key: string) => {
    setSelectedKeys((prev) => {
      if (prev.includes(key)) return prev.filter((k) => k !== key)
      if (prev.length >= 6) {
        pushToast('info', 'Compare up to 6 models simultaneously.')
        return prev
      }
      return [...prev, key]
    })
  }

  const handleStartComparison = async () => {
    if (!prompt.trim() && attachments.length === 0) return
    if (selectedKeys.length < 2) {
      pushToast('error', 'Select at least 2 models to compare.')
      return
    }
    const targets: ComparisonTargetInput[] = selectedKeys.map((k) => {
      const i = k.indexOf('::')
      return { configId: k.slice(0, i), modelId: k.slice(i + 2) }
    })
    setComposingNew(false)
    await runComparison({
      prompt,
      systemPrompt: systemPrompt.trim() || undefined,
      attachments,
      targets
    })
  }

  const fastestCompletedId = useMemo(() => {
    if (!selectedRun || activeComparison) return null
    const completed = selectedRun.results.filter(
      (r) => r.status === 'complete' && r.latencyMs !== null
    )
    if (completed.length < 2) return null
    return completed.reduce((best, cur) =>
      (cur.latencyMs ?? Infinity) < (best.latencyMs ?? Infinity) ? cur : best
    ).id
  }, [selectedRun, activeComparison])

  return (
    <div className="flex h-full min-h-0">
      {/* Left column: History of Comparison Runs */}
      <div className="flex w-68 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]/40">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-3">
          <span className="text-xs font-semibold">Comparison Runs</span>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              setComposingNew(true)
              selectComparisonRun(null)
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            New Run
          </Button>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {comparisonRuns.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-[var(--fg-muted)]">
              No comparison runs yet. Pick 2–6 models on the right and send one prompt simultaneously.
            </p>
          ) : (
            comparisonRuns.map((run) => {
              const active = !composingNew && !activeComparison && selectedRun?.id === run.id
              return (
                <div
                  key={run.id}
                  className={clsx(
                    'group flex items-start justify-between gap-1.5 rounded-lg border px-2.5 py-2 transition-colors',
                    active
                      ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)]/45'
                      : 'border-transparent hover:bg-[var(--bg-hover)]'
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setComposingNew(false)
                      selectComparisonRun(run)
                    }}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="truncate text-xs font-medium text-[var(--fg-primary)]">
                      {run.prompt.slice(0, 64) || 'Attachment Comparison'}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-[var(--fg-muted)]">
                      <span>{run.results.length} models</span>
                      <span>·</span>
                      <span>{formatRelativeTime(run.createdAt)}</span>
                      {run.preferredResultId && (
                        <Award className="h-3 w-3 text-[var(--warn)]" />
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteComparisonRun(run.id)}
                    className="hidden rounded p-1 text-[var(--fg-muted)] hover:text-[var(--danger)] group-hover:inline-flex cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              )
            })
          )}
        </div>
      </div>

      {/* Right Workspace: Composer + Side-by-Side Panels */}
      <div className="min-w-0 flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-6xl space-y-5">
          {/* Setup / Composer Card */}
          {(composingNew || (!selectedRun && !activeComparison)) && (
            <Card className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold">Simultaneous Multi-Model Prompt</h2>
                  <p className="text-xs text-[var(--fg-muted)]">
                    Select 2 to 6 models across local and cloud providers. Every model streams independently — if one fails or is cancelled, all others continue uninterrupted.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowSystemPrompt((v) => !v)}
                >
                  {showSystemPrompt ? 'Hide System Prompt' : '+ System Prompt'}
                </Button>
              </div>

              {eligibleModels.length < 2 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-5 text-center text-xs text-[var(--fg-muted)]">
                  <p className="font-medium text-[var(--fg-primary)]">
                    At least 2 models are needed for side-by-side comparison
                  </p>
                  <p className="mt-1">
                    Configure providers and refresh available models (or pull a second model in Ollama).
                  </p>
                  <Button
                    size="sm"
                    variant="primary"
                    className="mt-3"
                    onClick={() => setSection('providers')}
                  >
                    Configure Providers
                  </Button>
                </div>
              ) : (
                <>
                  {/* Model check pills */}
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="font-medium text-[var(--fg-secondary)]">
                        Target Models ({selectedKeys.length}/6 selected)
                      </span>
                      {selectedKeys.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedKeys([])}
                          className="text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                        >
                          Clear selection
                        </button>
                      )}
                    </div>
                    <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
                      {eligibleModels.map((m) => {
                        const checked = selectedKeys.includes(m.key)
                        return (
                          <button
                            key={m.key}
                            type="button"
                            onClick={() => toggleTarget(m.key)}
                            className={clsx(
                              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors cursor-pointer',
                              checked
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg-primary)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]'
                            )}
                          >
                            {m.locality === 'local' ? (
                              <HardDrive className="h-3 w-3 text-[var(--ok)]" />
                            ) : (
                              <Cloud className="h-3 w-3 text-[var(--accent)]" />
                            )}
                            <span className="font-mono text-[11.5px] font-medium">{m.modelId}</span>
                            <span className="text-[10.5px] text-[var(--fg-muted)]">
                              ({m.providerName})
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {showSystemPrompt && (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]">
                        Shared System Prompt (optional)
                      </label>
                      <textarea
                        rows={2}
                        value={systemPrompt}
                        onChange={(e) => setSystemPrompt(e.target.value)}
                        placeholder="Optional instructions sent identically to every selected model…"
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 text-xs text-[var(--fg-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                  )}

                  {attachments.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {attachments.map((a, idx) => (
                        <span
                          key={`${a.name}-${idx}`}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs"
                        >
                          <FileCode2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                          <span>{a.name}</span>
                          <button
                            type="button"
                            onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div>
                    <textarea
                      rows={4}
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      placeholder="Enter the prompt to evaluate across all selected models simultaneously…"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 text-[13.5px] leading-relaxed text-[var(--fg-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <input
                          ref={fileRef}
                          type="file"
                          multiple
                          className="hidden"
                          onChange={async (e) => {
                            const files = Array.from(e.target.files ?? [])
                            for (const f of files) {
                              try {
                                const att = await readAttachment(f)
                                setAttachments((prev) => [...prev, att])
                              } catch (err) {
                                pushToast('error', (err as Error).message)
                              }
                            }
                            e.target.value = ''
                          }}
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => fileRef.current?.click()}
                        >
                          <Paperclip className="h-3.5 w-3.5" />
                          Attach File / Image
                        </Button>
                      </div>

                      <Button
                        variant="primary"
                        disabled={
                          selectedKeys.length < 2 ||
                          (!prompt.trim() && attachments.length === 0) ||
                          Boolean(activeComparison)
                        }
                        onClick={() => void handleStartComparison()}
                      >
                        <Play className="h-3.5 w-3.5" />
                        Compare {selectedKeys.length} Models Simultaneously
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </Card>
          )}

          {/* Live Concurrent Streaming View */}
          {activeComparison && (
            <div className="space-y-4">
              <Card className="p-4">
                <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                  Prompt in Flight
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm">{activeComparison.prompt}</p>
              </Card>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {Object.values(activeComparison.panels).map((panel) => (
                  <Card key={panel.targetRequestId} className="flex flex-col justify-between p-4">
                    <div>
                      <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate font-mono text-xs font-semibold">
                              {panel.modelId}
                            </span>
                            <Badge tone={panel.locality === 'local' ? 'ok' : 'accent'}>
                              {panel.locality}
                            </Badge>
                          </div>
                          <div className="text-[11px] text-[var(--fg-muted)]">
                            {panel.providerName}
                          </div>
                        </div>

                        {panel.status === 'streaming' ? (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => void cancelComparisonTarget(panel.targetRequestId)}
                          >
                            <Square className="h-3 w-3" />
                            Stop
                          </Button>
                        ) : (
                          <Badge
                            tone={
                              panel.status === 'complete'
                                ? 'ok'
                                : panel.status === 'cancelled'
                                  ? 'warn'
                                  : 'danger'
                            }
                          >
                            {panel.status}
                          </Badge>
                        )}
                      </div>

                      <div className="mt-3 max-h-96 overflow-y-auto">
                        {panel.errorMessage ? (
                          <div className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] p-2.5 text-xs text-[var(--danger)]">
                            {panel.errorMessage}
                          </div>
                        ) : panel.text ? (
                          <MarkdownMessage content={panel.text} />
                        ) : (
                          <div className="flex items-center gap-2 text-xs text-[var(--fg-muted)]">
                            {panel.status === 'streaming' && (
                              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
                            )}
                            <span>
                              {panel.status === 'streaming'
                                ? (panel.stageLabel ?? 'Streaming response…')
                                : 'Cancelled before first token.'}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {panel.completedResult && (
                      <MetricsFooter res={panel.completedResult} isFastest={false} />
                    )}
                  </Card>
                ))}
              </div>
            </div>
          )}

          {/* Completed Selected Comparison Run View */}
          {!composingNew && !activeComparison && selectedRun && (
            <div className="space-y-4">
              <Card className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                    Compared Prompt · {formatRelativeTime(selectedRun.createdAt)}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{selectedRun.prompt}</p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setPrompt(selectedRun.prompt)
                    setSystemPrompt(selectedRun.systemPrompt)
                    setComposingNew(true)
                  }}
                >
                  Re-run / Modify Prompt
                </Button>
              </Card>

              {/* Summary Comparison Table */}
              <Card className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-[var(--bg-elevated)] text-[11px] text-[var(--fg-muted)]">
                    <tr>
                      <th className="px-3.5 py-2 font-medium">Model &amp; Provider</th>
                      <th className="px-3.5 py-2 font-medium">Status</th>
                      <th className="px-3.5 py-2 font-medium">TTFT</th>
                      <th className="px-3.5 py-2 font-medium">Total Time</th>
                      <th className="px-3.5 py-2 font-medium">Tokens (In → Out)</th>
                      <th className="px-3.5 py-2 font-medium">Est. Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {selectedRun.results.map((r) => {
                      const isPref = selectedRun.preferredResultId === r.id
                      const isFastest = fastestCompletedId === r.id
                      return (
                        <tr key={r.id}>
                          <td className="px-3.5 py-2">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-medium">{r.modelId}</span>
                              <Badge tone={r.locality === 'local' ? 'ok' : 'accent'}>
                                {r.locality}
                              </Badge>
                              {isPref && (
                                <Badge tone="warn">
                                  <Award className="h-3 w-3" /> Preferred
                                </Badge>
                              )}
                              {isFastest && (
                                <Badge tone="ok">
                                  <Zap className="h-3 w-3" /> Fastest
                                </Badge>
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--fg-muted)]">
                              {r.providerName}
                            </div>
                          </td>
                          <td className="px-3.5 py-2">
                            <Badge
                              tone={
                                r.status === 'complete'
                                  ? 'ok'
                                  : r.status === 'cancelled'
                                    ? 'warn'
                                    : 'danger'
                              }
                            >
                              {r.status}
                            </Badge>
                          </td>
                          <td className="px-3.5 py-2 font-mono text-[var(--fg-secondary)]">
                            {r.firstTokenMs !== null ? `${r.firstTokenMs} ms` : '—'}
                          </td>
                          <td className="px-3.5 py-2 font-mono text-[var(--fg-secondary)]">
                            {r.latencyMs !== null ? `${r.latencyMs} ms` : '—'}
                          </td>
                          <td className="px-3.5 py-2 font-mono text-[var(--fg-secondary)]">
                            {r.inputTokens !== null || r.outputTokens !== null
                              ? `${r.inputTokens ?? '?'} → ${r.outputTokens ?? '?'}`
                              : '—'}
                          </td>
                          <td className="px-3.5 py-2 font-mono text-[var(--fg-secondary)]">
                            {r.locality === 'local'
                              ? '$0 (local)'
                              : r.estimatedCostUsd !== null
                                ? `~$${r.estimatedCostUsd.toFixed(6)}`
                                : 'unreported'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </Card>

              {/* Side-by-side response cards */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {selectedRun.results.map((res) => (
                  <ComparisonResultCard
                    key={res.id}
                    res={res}
                    isPreferred={selectedRun.preferredResultId === res.id}
                    isFastest={fastestCompletedId === res.id}
                    onTogglePreferred={() =>
                      void selectPreferredComparison(
                        selectedRun.id,
                        selectedRun.preferredResultId === res.id ? null : res.id
                      )
                    }
                    onContinue={() => void continueComparisonInChat(selectedRun.id, res.id)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function MetricsFooter({
  res,
  isFastest
}: {
  res: ComparisonResultDTO
  isFastest: boolean
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5 font-mono text-[11px] text-[var(--fg-muted)]">
      <span className="inline-flex items-center gap-1">
        {isFastest && <Zap className="h-3 w-3 text-[var(--ok)]" />}
        {res.latencyMs !== null ? `${res.latencyMs} ms` : '—'}
        {res.firstTokenMs !== null ? ` (TTFT ${res.firstTokenMs} ms)` : ''}
      </span>
      <span>
        {res.inputTokens ?? '?'}→{res.outputTokens ?? '?'} tok ·{' '}
        {res.locality === 'local'
          ? '$0'
          : res.estimatedCostUsd !== null
            ? `~$${res.estimatedCostUsd.toFixed(5)}`
            : 'cost n/a'}
      </span>
    </div>
  )
}

function ComparisonResultCard({
  res,
  isPreferred,
  isFastest,
  onTogglePreferred,
  onContinue
}: {
  res: ComparisonResultDTO
  isPreferred: boolean
  isFastest: boolean
  onTogglePreferred: () => void
  onContinue: () => void
}) {
  const [copied, setCopied] = useState(false)
  return (
    <Card
      className={clsx(
        'flex flex-col justify-between p-4',
        isPreferred && 'border-[var(--warn)]/60 ring-1 ring-[var(--warn)]/30'
      )}
    >
      <div>
        <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate font-mono text-xs font-semibold">{res.modelId}</span>
              <Badge tone={res.locality === 'local' ? 'ok' : 'accent'}>{res.locality}</Badge>
            </div>
            <div className="text-[11px] text-[var(--fg-muted)]">{res.providerName}</div>
          </div>

          <button
            type="button"
            onClick={onTogglePreferred}
            className={clsx(
              'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium cursor-pointer',
              isPreferred
                ? 'border-[var(--warn)]/50 bg-[var(--warn-soft)] text-[var(--warn)]'
                : 'border-[var(--border-subtle)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
            )}
          >
            <Award className="h-3 w-3" />
            {isPreferred ? 'Preferred' : 'Prefer'}
          </button>
        </div>

        <div className="mt-3 max-h-[420px] overflow-y-auto pr-1">
          {res.errorMessage ? (
            <div className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)]">
              {res.errorMessage}
            </div>
          ) : res.content ? (
            <MarkdownMessage content={res.content} />
          ) : (
            <p className="text-xs text-[var(--fg-muted)] italic">No output generated.</p>
          )}
        </div>
      </div>

      <div>
        <MetricsFooter res={res} isFastest={isFastest} />
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              void navigator.clipboard.writeText(res.content)
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }}
          >
            {copied ? <Check className="h-3 w-3 text-[var(--ok)]" /> : <Copy className="h-3 w-3" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>

          {res.status === 'complete' && (
            <Button size="sm" variant="secondary" onClick={onContinue}>
              <MessageSquarePlus className="h-3.5 w-3.5" />
              Continue in Chat
              <ArrowRight className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>
    </Card>
  )
}

/* ==================== Tab 2: Intelligent Model Router Studio ==================== */

function RouterStudioTab() {
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const providers = useAppStore((s) => s.providers)
  const registryModels = useAppStore((s) => s.registryModels)
  const routingRules = useAppStore((s) => s.routingRules)
  const createRoutingRule = useAppStore((s) => s.createRoutingRule)
  const updateRoutingRule = useAppStore((s) => s.updateRoutingRule)
  const deleteRoutingRule = useAppStore((s) => s.deleteRoutingRule)
  const previewRouting = useAppStore((s) => s.previewRouting)
  const pushToast = useAppStore((s) => s.pushToast)

  const [maxCost, setMaxCost] = useState(
    settings.routerMaxCostUsd !== null ? String(settings.routerMaxCostUsd) : ''
  )
  const [maxLatency, setMaxLatency] = useState(
    settings.routerMaxLatencyMs !== null ? String(settings.routerMaxLatencyMs) : ''
  )
  const [maxRetries, setMaxRetries] = useState(String(settings.routerMaxRetries))

  // New rule draft
  const [ruleDraft, setRuleDraft] = useState<RoutingRuleInput>({
    name: '',
    enabled: true,
    priority: 50,
    taskCategory: 'coding',
    keywordPattern: null,
    minContextTokens: null,
    requireVision: false,
    targetLocality: null,
    targetConfigId: providers[0]?.id ?? null,
    targetModelId: null
  })

  // Dry-run Routing Simulator
  const [simPrompt, setSimPrompt] = useState(
    'Refactor this TypeScript authentication middleware and add unit tests for token expiry.'
  )
  const [simImage, setSimImage] = useState(false)
  const [simDecision, setSimDecision] = useState<RoutingDecisionDTO | null>(null)
  const [simError, setSimError] = useState<string | null>(null)

  const savePolicyCeilings = async () => {
    await updateSettings({
      routerMaxCostUsd:
        maxCost.trim() !== '' && Number.isFinite(Number(maxCost))
          ? Math.max(0, Number(maxCost))
          : null,
      routerMaxLatencyMs:
        maxLatency.trim() !== '' && Number.isFinite(Number(maxLatency))
          ? Math.max(500, Math.round(Number(maxLatency)))
          : null,
      routerMaxRetries: Math.min(3, Math.max(0, Math.round(Number(maxRetries) || 0)))
    })
    pushToast('ok', 'Saved router limits & retry policy')
  }

  const handleAddRule = async () => {
    try {
      await createRoutingRule(ruleDraft)
      setRuleDraft((d) => ({ ...d, name: '', keywordPattern: null }))
    } catch (e) {
      pushToast('error', (e as Error).message)
    }
  }

  const runDryRun = async () => {
    setSimError(null)
    try {
      const decision = await previewRouting({
        prompt: simPrompt,
        attachments: simImage
          ? [{ name: 'diagram.png', mimeType: 'image/png', kind: 'image', sizeBytes: 128, data: 'AA==' }]
          : []
      })
      setSimDecision(decision)
    } catch (e) {
      setSimDecision(null)
      setSimError((e as Error).message)
    }
  }

  const modelsForRuleProvider = useMemo(
    () =>
      registryModels.filter(
        (m) => !m.hidden && m.configId === ruleDraft.targetConfigId && m.type !== 'embedding'
      ),
    [registryModels, ruleDraft.targetConfigId]
  )

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Global Routing Policy & Safety Ceilings */}
        <Card className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
            <div>
              <h2 className="text-sm font-semibold">Intelligent Routing Policy &amp; Ceilings</h2>
              <p className="text-xs text-[var(--fg-muted)]">
                Used whenever you select <strong>✦ Auto (Intelligent Router)</strong> in AI Chat. Local-first privacy guarantee: a routed local task never silently switches to a cloud provider on failure.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[var(--fg-secondary)]">Provider Fallback</span>
              <Switch
                checked={settings.routerEnableFallback}
                label="Enable provider fallback"
                onChange={(routerEnableFallback) =>
                  void updateSettings({ routerEnableFallback })
                }
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]">
                Local vs. Cloud Preference
              </label>
              <select
                value={settings.routerLocalityPreference}
                onChange={(e) =>
                  void updateSettings({
                    routerLocalityPreference: e.target.value as RouterLocalityPreference
                  })
                }
                className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs text-[var(--fg-primary)]"
              >
                <option value="balanced">Balanced (capability + speed + cost)</option>
                <option value="free-only">Free &amp; Local ($0) Only</option>
                <option value="prefer-local">Prefer Local Hardware</option>
                <option value="local-only">Strict Local-Only</option>
                <option value="prefer-cloud">Prefer Cloud Frontier APIs</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]">
                Max Cost Limit / Turn (USD)
              </label>
              <Input
                type="number"
                min={0}
                step={0.001}
                value={maxCost}
                onChange={(e) => setMaxCost(e.target.value)}
                placeholder="No ceiling (e.g. 0.02)"
                className="font-mono text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]">
                Execution Time Limit (ms)
              </label>
              <Input
                type="number"
                min={500}
                step={1000}
                value={maxLatency}
                onChange={(e) => setMaxLatency(e.target.value)}
                placeholder="Provider default (e.g. 30000)"
                className="font-mono text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]">
                Transient Retries (0–3)
              </label>
              <div className="flex gap-2">
                <Input
                  type="number"
                  min={0}
                  max={3}
                  value={maxRetries}
                  onChange={(e) => setMaxRetries(e.target.value)}
                  className="font-mono text-xs"
                />
                <Button size="sm" variant="secondary" onClick={() => void savePolicyCeilings()}>
                  <Save className="h-3.5 w-3.5" />
                  Save
                </Button>
              </div>
            </div>
          </div>
        </Card>

        {/* Interactive Routing Simulator & Explanation Inspector */}
        <Card className="space-y-4 p-5">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
            <div>
              <h2 className="text-sm font-semibold">Routing Explanation &amp; Dry-Run Simulator</h2>
              <p className="text-xs text-[var(--fg-muted)]">
                Test any prompt to inspect task classification, rule matching, candidate scoring, fallback order and rejection reasons without consuming API tokens.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs text-[var(--fg-secondary)]">
                <Switch
                  checked={simImage}
                  onChange={setSimImage}
                  label="Simulate attached image"
                />
                <span>With image</span>
              </label>
              <Button size="sm" variant="primary" onClick={() => void runDryRun()}>
                <Sparkles className="h-3.5 w-3.5" />
                Explain Route
              </Button>
            </div>
          </div>

          <textarea
            rows={2}
            value={simPrompt}
            onChange={(e) => setSimPrompt(e.target.value)}
            placeholder="Type a sample prompt (e.g. 'Confidential payroll summary...', 'Write a Rust parser...', 'What is 2+2?')…"
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 text-xs text-[var(--fg-primary)] focus:border-[var(--accent)] focus:outline-none"
          />

          {simError && (
            <div className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)]">
              {simError}
            </div>
          )}

          {simDecision && <RoutingDecisionInspector decision={simDecision} />}
        </Card>

        {/* User-Defined Routing Rules */}
        <Card className="space-y-4 p-5">
          <div className="border-b border-[var(--border-subtle)] pb-3">
            <h2 className="text-sm font-semibold">User-Defined Routing Rules</h2>
            <p className="text-xs text-[var(--fg-muted)]">
              Evaluated in priority order (lowest number wins) before heuristic scoring. Pin specific categories or keyword patterns to local privacy boundaries or preferred models.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 sm:grid-cols-6">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">Rule Name</label>
              <Input
                value={ruleDraft.name}
                onChange={(e) => setRuleDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="e.g. Coding → Claude / Qwen"
                className="h-8 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                Match Task
              </label>
              <select
                value={ruleDraft.taskCategory ?? ''}
                onChange={(e) =>
                  setRuleDraft((d) => ({
                    ...d,
                    taskCategory: (e.target.value || null) as TaskCategory | null
                  }))
                }
                className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 text-xs"
              >
                <option value="">Any task</option>
                <option value="simple">simple</option>
                <option value="coding">coding</option>
                <option value="reasoning">reasoning</option>
                <option value="document">document</option>
                <option value="vision">vision</option>
                <option value="private">private</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                Keyword Regex (opt)
              </label>
              <Input
                value={ruleDraft.keywordPattern ?? ''}
                onChange={(e) =>
                  setRuleDraft((d) => ({ ...d, keywordPattern: e.target.value || null }))
                }
                placeholder="e.g. \bsql|postgres\b"
                className="h-8 font-mono text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                Force Locality
              </label>
              <select
                value={ruleDraft.targetLocality ?? ''}
                onChange={(e) =>
                  setRuleDraft((d) => ({
                    ...d,
                    targetLocality: (e.target.value || null) as 'local' | 'cloud' | null
                  }))
                }
                className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 text-xs"
              >
                <option value="">Any</option>
                <option value="local">Local Only</option>
                <option value="cloud">Cloud Only</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">Priority</label>
              <Input
                type="number"
                min={1}
                max={10000}
                value={ruleDraft.priority}
                onChange={(e) =>
                  setRuleDraft((d) => ({ ...d, priority: Number(e.target.value) || 100 }))
                }
                className="h-8 font-mono text-xs"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                Target Provider (optional)
              </label>
              <select
                value={ruleDraft.targetConfigId ?? ''}
                onChange={(e) =>
                  setRuleDraft((d) => ({
                    ...d,
                    targetConfigId: e.target.value || null,
                    targetModelId: null
                  }))
                }
                className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 text-xs"
              >
                <option value="">Any eligible provider</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.locality})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                Target Model (optional)
              </label>
              <select
                value={ruleDraft.targetModelId ?? ''}
                onChange={(e) =>
                  setRuleDraft((d) => ({ ...d, targetModelId: e.target.value || null }))
                }
                disabled={!ruleDraft.targetConfigId}
                className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 font-mono text-xs"
              >
                <option value="">Best model on provider</option>
                {modelsForRuleProvider.map((m) => (
                  <option key={m.modelId} value={m.modelId}>
                    {m.modelId}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end">
              <Button
                size="sm"
                variant="primary"
                className="h-8 w-full"
                disabled={!ruleDraft.name.trim()}
                onClick={() => void handleAddRule()}
              >
                <Plus className="h-3.5 w-3.5" />
                Add Rule
              </Button>
            </div>
          </div>

          {routingRules.length === 0 ? (
            <p className="py-3 text-center text-xs text-[var(--fg-muted)]">
              No custom rules defined yet. Built-in task &amp; capability routing is active.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {routingRules.map((r) => {
                const targetProvider = providers.find((p) => p.id === r.targetConfigId)
                return (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <Badge tone="neutral">#{r.priority}</Badge>
                        <span className="font-semibold">{r.name}</span>
                        {r.taskCategory && <Badge tone="accent">task: {r.taskCategory}</Badge>}
                        {r.keywordPattern && (
                          <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10.5px]">
                            /{r.keywordPattern}/i
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--fg-muted)]">
                        Action →{' '}
                        {r.targetLocality ? `Force ${r.targetLocality.toUpperCase()} ` : ''}
                        {targetProvider ? `${targetProvider.name}` : ''}
                        {r.targetModelId ? ` · ${r.targetModelId}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <Switch
                        checked={r.enabled}
                        label={`Toggle rule ${r.name}`}
                        onChange={(enabled) =>
                          void updateRoutingRule(r.id, {
                            name: r.name,
                            enabled,
                            priority: r.priority,
                            taskCategory: r.taskCategory,
                            keywordPattern: r.keywordPattern,
                            minContextTokens: r.minContextTokens,
                            requireVision: r.requireVision,
                            targetLocality: r.targetLocality,
                            targetConfigId: r.targetConfigId,
                            targetModelId: r.targetModelId
                          })
                        }
                      />
                      <button
                        type="button"
                        onClick={() => void deleteRoutingRule(r.id)}
                        className="text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}

export function RoutingDecisionInspector({ decision }: { decision: RoutingDecisionDTO }) {
  return (
    <div className="space-y-3 rounded-xl border border-[var(--accent)]/35 bg-[var(--bg-elevated)] p-3.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="accent">Task: {decision.taskCategory}</Badge>
        <Badge tone="neutral">Complexity: {decision.complexity}</Badge>
        <Badge tone="neutral">~{decision.estimatedInputTokens} input tok</Badge>
        {decision.enforcedLocalOnly && (
          <Badge tone="ok">
            <ShieldCheck className="h-3 w-3" /> Local boundary locked
          </Badge>
        )}
        {decision.matchedRuleName && (
          <Badge tone="warn">Rule: {decision.matchedRuleName}</Badge>
        )}
      </div>

      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-[var(--fg-primary)]">Selected:</span>
            <span className="font-mono font-semibold text-[var(--accent)]">
              {decision.selected.modelId}
            </span>
            <span className="text-[var(--fg-secondary)]">({decision.selected.providerName})</span>
            <Badge tone={decision.selected.locality === 'local' ? 'ok' : 'accent'}>
              {decision.selected.locality}
            </Badge>
          </div>
          <span className="font-mono text-[11px] text-[var(--fg-muted)]">
            score {decision.selected.score}
            {decision.selected.estimatedCostUsd !== null
              ? ` · est ~$${decision.selected.estimatedCostUsd.toFixed(5)}`
              : ''}
          </span>
        </div>
        {decision.selected.reasons.length > 0 && (
          <p className="mt-1 text-[11px] text-[var(--fg-secondary)]">
            Why: {decision.selected.reasons.join(' · ')}
          </p>
        )}
      </div>

      {decision.fallbacks.length > 0 && (
        <div className="text-[11px] text-[var(--fg-secondary)]">
          <strong className="text-[var(--fg-primary)]">Fallback chain:</strong>{' '}
          {decision.fallbacks
            .map((f) => `${f.providerName}/${f.modelId} (${f.locality}, score ${f.score})`)
            .join(' → ')}
        </div>
      )}

      {decision.attempts && decision.attempts.length > 1 && (
        <div className="rounded-md border border-[var(--warn)]/35 bg-[var(--warn-soft)] p-2 text-[11px]">
          <strong>Execution attempts:</strong>{' '}
          {decision.attempts
            .map(
              (a) =>
                `${a.providerName}/${a.modelId} #${a.attemptNumber}: ${a.ok ? 'OK' : a.errorMessage}`
            )
            .join(' → ')}
        </div>
      )}

      {decision.rejected.length > 0 && (
        <details className="text-[11px] text-[var(--fg-muted)]">
          <summary className="cursor-pointer font-medium hover:text-[var(--fg-secondary)]">
            Excluded candidates ({decision.rejected.length})
          </summary>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4">
            {decision.rejected.map((r) => (
              <li key={`${r.configId}::${r.modelId}`}>
                <span className="font-mono text-[var(--fg-secondary)]">{r.modelId}</span> (
                {r.providerName}): {r.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
