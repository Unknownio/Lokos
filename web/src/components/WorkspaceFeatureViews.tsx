'use client'

import clsx from 'clsx'
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Bot,
  Check,
  Columns2,
  Cpu,
  Download,
  Edit3,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  Laptop,
  Loader2,
  MessageSquare,
  Pin,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Square,
  Star,
  Trash2,
  Trophy
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { StreamProxyEvent } from '@/lib/chat-proxy'
import type {
  AgentProfileItem,
  CloudSettings,
  ComparisonRunItem,
  ComparisonTargetResult,
  ConversationItem,
  DashboardDateRange,
  DocumentItem,
  FolderItem,
  MessageItem
} from '@/lib/client-vault'
import type {
  CloudModelDTO,
  ProviderDTO,
  WebModelPolicyDTO
} from '@/lib/provider-types'
import {
  computeWorkspaceAnalytics,
  formatCompactTokens,
  formatEstimatedUsd,
  formatRelativeTime
} from '@/lib/workspace-analytics'
import {
  DateRangeSegmentedControl,
  InteractiveUsageCharts
} from './InteractiveUsageCharts'
import { MarkdownRenderer } from './MarkdownRenderer'
import { modelKey } from './ModelSelectorPopover'
import { ProviderLogo } from './ProviderLogo'

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

/* ============================================================================
   1. CONVERSATIONS LIBRARY VIEW (All Conversations / Pinned / Projects / Archived)
   ============================================================================ */

export function ConversationsLibraryView({
  mode,
  conversations,
  folders,
  messages,
  providers,
  onNewChat,
  onSelectConversation,
  onPinConversation,
  onArchiveConversation,
  onRenameConversation,
  onMoveConversationToFolder,
  onDeleteConversation,
  onCreateFolder,
  onDeleteFolder
}: {
  mode: 'all' | 'pinned' | 'projects'
  conversations: ConversationItem[]
  folders: FolderItem[]
  messages: MessageItem[]
  providers: ProviderDTO[]
  onNewChat: () => void
  onSelectConversation: (id: string) => void
  onPinConversation: (id: string, pinned: boolean) => void
  onArchiveConversation: (id: string, archived: boolean) => void
  onRenameConversation: (id: string, title: string) => void
  onMoveConversationToFolder: (id: string, folderId: string | null) => void
  onDeleteConversation: (id: string) => void
  onCreateFolder: (name: string) => void
  onDeleteFolder: (id: string) => void
}) {
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all')
  const [newFolderDraft, setNewFolderDraft] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const previewMap = useMemo(() => {
    const map = new Map<string, { text: string; count: number }>()
    for (const m of messages) {
      const cur = map.get(m.conversationId) ?? { text: '', count: 0 }
      cur.count += 1
      cur.text = m.content
        .replace(/<(think|thought)>[\s\S]*?<\/\1>/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
      map.set(m.conversationId, cur)
    }
    return map
  }, [messages])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return conversations
      .filter((c) => {
        if (showArchived) {
          if (!c.archived) return false
        } else if (c.archived) {
          return false
        }
        if (mode === 'pinned' && !c.pinned) return false
        if (mode === 'projects' && selectedFolderId !== 'all') {
          if (selectedFolderId === 'unassigned') {
            if (c.folderId) return false
          } else if (c.folderId !== selectedFolderId) {
            return false
          }
        }
        if (!q) return true
        const prev = previewMap.get(c.id)?.text ?? ''
        return (
          c.title.toLowerCase().includes(q) ||
          prev.toLowerCase().includes(q) ||
          (c.modelId ?? '').toLowerCase().includes(q)
        )
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }, [conversations, mode, previewMap, search, selectedFolderId, showArchived])

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-7">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-semibold text-[var(--fg-primary)]">
              {mode === 'pinned'
                ? 'Pinned Conversations'
                : mode === 'projects'
                  ? 'Projects & Workspaces'
                  : 'All Conversations'}
            </h2>
            <p className="text-[12.5px] text-[var(--fg-muted)]">
              {mode === 'projects'
                ? 'Organize threads into dedicated project folders.'
                : 'Search, pin, organize, archive, or resume any encrypted conversation.'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className={clsx(
                'inline-flex h-8 items-center gap-1.5 border px-3 text-[12px] cursor-pointer',
                showArchived
                  ? 'border-[var(--accent)]/45 bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)]'
              )}
              style={{ borderRadius: 'var(--radius-sm)' }}
            >
              <Archive className="h-3.5 w-3.5" />
              <span>{showArchived ? 'Viewing Archived' : 'Archived'}</span>
            </button>
            <button
              type="button"
              onClick={onNewChat}
              className="inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3.25 text-[12px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] cursor-pointer"
              style={{ borderRadius: 'var(--radius-sm)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              New Chat
            </button>
          </div>
        </div>

        {/* Project Folders Strip when in Projects mode */}
        {mode === 'projects' && (
          <div
            className="space-y-3 border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-4"
            style={{ borderRadius: 'var(--radius-lg)' }}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!newFolderDraft.trim()) return
                onCreateFolder(newFolderDraft.trim())
                setNewFolderDraft('')
              }}
              className="flex items-center gap-2"
            >
              <input
                value={newFolderDraft}
                onChange={(e) => setNewFolderDraft(e.target.value)}
                placeholder="New project workspace name (e.g. Backend Refactor)…"
                className="h-8 flex-1 border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-[12.5px] outline-none focus:border-[var(--accent)]"
                style={{ borderRadius: 'var(--radius-sm)' }}
              />
              <button
                type="submit"
                className="inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3 text-[12px] font-medium text-[var(--accent-fg)] cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <FolderPlus className="h-3.5 w-3.5" />
                Create Project
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedFolderId('all')}
                className={clsx(
                  'rounded border px-2.5 py-1 text-[11.5px] cursor-pointer',
                  selectedFolderId === 'all'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--fg-secondary)]'
                )}
              >
                All Projects ({conversations.filter((c) => !c.archived).length})
              </button>
              {folders.map((f) => {
                const count = conversations.filter(
                  (c) => !c.archived && c.folderId === f.id
                ).length
                return (
                  <div
                    key={f.id}
                    className={clsx(
                      'inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11.5px]',
                      selectedFolderId === f.id
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--fg-secondary)]'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedFolderId(f.id)}
                      className="inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Folder className="h-3 w-3" />
                      <span>{f.name}</span>
                      <span className="opacity-70">({count})</span>
                    </button>
                    <button
                      type="button"
                      title="Delete project"
                      onClick={() => {
                        if (selectedFolderId === f.id) setSelectedFolderId('all')
                        onDeleteFolder(f.id)
                      }}
                      className="ml-1 text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Search Input */}
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[var(--fg-muted)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by conversation title, message content, or model…"
            className="h-9 w-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] pr-3 pl-9 text-[13px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none focus:border-[var(--accent)]"
            style={{ borderRadius: 'var(--radius-md)' }}
          />
        </div>

        {/* List */}
        {filtered.length === 0 ? (
          <div
            className="border border-dashed border-[var(--border-subtle)] py-14 text-center text-[13px] text-[var(--fg-muted)]"
            style={{ borderRadius: 'var(--radius-lg)' }}
          >
            <MessageSquare className="mx-auto mb-2 h-6 w-6 opacity-45" />
            {showArchived
              ? 'No archived conversations.'
              : mode === 'pinned'
                ? 'No pinned conversations yet. Pin important threads for quick access.'
                : 'No matching conversations found.'}
          </div>
        ) : (
          <div
            className="divide-y divide-[var(--border-hairline)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50"
            style={{ borderRadius: 'var(--radius-lg)' }}
          >
            {filtered.map((c) => {
              const info = previewMap.get(c.id)
              const prov = providers.find((p) => p.id === c.providerId)
              const folder = folders.find((f) => f.id === c.folderId)
              return (
                <div
                  key={c.id}
                  className="flex flex-col justify-between gap-3 px-4 py-3.5 hover:bg-[var(--bg-hover)]/60 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    {renamingId === c.id ? (
                      <div className="flex max-w-md items-center gap-1.5">
                        <input
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && renameDraft.trim()) {
                              onRenameConversation(c.id, renameDraft.trim())
                              setRenamingId(null)
                            } else if (e.key === 'Escape') {
                              setRenamingId(null)
                            }
                          }}
                          autoFocus
                          className="h-7 flex-1 rounded border border-[var(--accent)] bg-[var(--bg-canvas)] px-2 text-[12.5px] outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (renameDraft.trim()) onRenameConversation(c.id, renameDraft.trim())
                            setRenamingId(null)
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
                        className="w-full text-left cursor-pointer"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {c.pinned && <Pin className="h-3.25 w-3.25 text-[var(--accent)]" />}
                          <span className="truncate text-[13.5px] font-semibold text-[var(--fg-primary)]">
                            {c.title}
                          </span>
                          {folder && (
                            <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.25 text-[10.5px] text-[var(--accent)]">
                              {folder.name}
                            </span>
                          )}
                          <span className="text-[11px] text-[var(--fg-muted)]">
                            · {formatRelativeTime(c.updatedAt)} · {info?.count ?? 0} msgs
                          </span>
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-[12px] text-[var(--fg-muted)]">
                          {info?.text || 'No messages yet'}
                        </p>
                      </button>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {c.modelId && (
                      <span className="inline-flex items-center gap-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-0.75 font-mono text-[10.5px] text-[var(--fg-secondary)]">
                        <ProviderLogo
                          kind={prov?.kind ?? 'openai-compatible'}
                          className="h-3 w-3"
                        />
                        <span className="max-w-[140px] truncate">{c.modelId}</span>
                      </span>
                    )}

                    {folders.length > 0 && (
                      <select
                        value={c.folderId ?? ''}
                        onChange={(e) =>
                          onMoveConversationToFolder(c.id, e.target.value || null)
                        }
                        aria-label="Assign project folder"
                        className="h-7 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 text-[11px] text-[var(--fg-secondary)] outline-none"
                        style={{ borderRadius: 'var(--radius-sm)' }}
                      >
                        <option value="">No project</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    )}

                    {confirmDeleteId === c.id ? (
                      <div className="inline-flex items-center gap-1.5 rounded border border-[var(--danger)]/45 bg-[var(--danger-soft)] px-2 py-0.75 text-[11px]">
                        <span className="text-[var(--danger)]">Confirm?</span>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteConversation(c.id)
                            setConfirmDeleteId(null)
                          }}
                          className="font-semibold text-[var(--danger)] hover:underline cursor-pointer"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="text-[var(--fg-muted)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          title="Rename"
                          onClick={() => {
                            setRenameDraft(c.title)
                            setRenamingId(c.id)
                          }}
                          className="rounded p-1.25 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] cursor-pointer"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title={c.pinned ? 'Unpin' : 'Pin'}
                          onClick={() => onPinConversation(c.id, !c.pinned)}
                          className={clsx(
                            'rounded p-1.25 hover:bg-[var(--bg-elevated)] cursor-pointer',
                            c.pinned ? 'text-[var(--accent)]' : 'text-[var(--fg-muted)]'
                          )}
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title={c.archived ? 'Restore' : 'Archive'}
                          onClick={() => onArchiveConversation(c.id, !c.archived)}
                          className="rounded p-1.25 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] cursor-pointer"
                        >
                          {c.archived ? (
                            <ArchiveRestore className="h-3.5 w-3.5" />
                          ) : (
                            <Archive className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          title="Delete"
                          onClick={() => setConfirmDeleteId(c.id)}
                          className="rounded p-1.25 text-[var(--fg-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

/* ============================================================================
   2. MODEL COMPARISON ARENA (Simultaneous Multi-Model Streaming)
   ============================================================================ */

export function ModelComparisonView({
  models,
  settings,
  comparisons,
  preselectedModelKeys,
  onSaveComparison,
  onDeleteComparison,
  onContinueInChat,
  onOpenProvidersSettings
}: {
  models: CloudModelDTO[]
  settings: CloudSettings
  comparisons: ComparisonRunItem[]
  preselectedModelKeys?: string[]
  onSaveComparison: (run: ComparisonRunItem) => Promise<void>
  onDeleteComparison: (id: string) => Promise<void>
  onContinueInChat: (prompt: string, result: ComparisonTargetResult) => Promise<void>
  onOpenProvidersSettings: () => void
}) {
  const [selectedKeys, setSelectedKeys] = useState<string[]>(() => {
    if (preselectedModelKeys && preselectedModelKeys.length >= 2) {
      return preselectedModelKeys.slice(0, 4)
    }
    return models.slice(0, 2).map(modelKey)
  })
  const [prompt, setPrompt] = useState('')
  const [sysPrompt, setSysPrompt] = useState('')
  const [running, setRunning] = useState(false)
  const [activeRun, setActiveRun] = useState<ComparisonRunItem | null>(
    () => comparisons[0] ?? null
  )
  const abortControllersRef = useRef<AbortController[]>([])

  // Ensure default selection populates once models finish loading
  const effectiveSelectedKeys = useMemo(() => {
    const valid = selectedKeys.filter((k) => models.some((m) => modelKey(m) === k))
    if (valid.length > 0) return valid
    return models.slice(0, Math.min(2, models.length)).map(modelKey)
  }, [models, selectedKeys])

  const setSlotModel = (slotIdx: number, nextKey: string) => {
    const base = [...effectiveSelectedKeys]
    base[slotIdx] = nextKey
    setSelectedKeys(Array.from(new Set(base)))
  }

  const addSlot = () => {
    if (effectiveSelectedKeys.length >= 4) return
    const nextCandidate = models.find((m) => !effectiveSelectedKeys.includes(modelKey(m)))
    if (nextCandidate) {
      setSelectedKeys([...effectiveSelectedKeys, modelKey(nextCandidate)])
    }
  }

  const removeSlot = (slotIdx: number) => {
    if (effectiveSelectedKeys.length <= 2) return
    setSelectedKeys(effectiveSelectedKeys.filter((_, i) => i !== slotIdx))
  }

  const runComparison = async () => {
    const q = prompt.trim()
    if (!q || running || effectiveSelectedKeys.length < 1) return

    const targets = effectiveSelectedKeys
      .map((k) => models.find((m) => modelKey(m) === k))
      .filter((m): m is CloudModelDTO => Boolean(m))
    if (targets.length === 0) return

    setRunning(true)
    const runId = makeId('cmp')
    const now = Date.now()
    const initialResults: ComparisonTargetResult[] = targets.map((t) => ({
      providerId: t.providerId,
      providerName: t.providerName,
      providerKind: t.providerKind,
      locality: t.locality,
      modelId: t.modelId,
      displayName: t.displayName,
      content: '',
      status: 'streaming',
      latencyMs: null,
      firstTokenMs: null,
      inputTokens: null,
      outputTokens: null,
      estimatedCostUsd: t.locality === 'local' ? 0 : null
    }))

    let snapshot: ComparisonRunItem = {
      id: runId,
      prompt: q,
      systemPrompt: sysPrompt.trim() || undefined,
      results: initialResults,
      preferredModelKey: null,
      createdAt: now,
      updatedAt: now
    }
    setActiveRun(snapshot)

    const controllers = targets.map(() => new AbortController())
    abortControllersRef.current = controllers

    const updateTarget = (idx: number, patch: Partial<ComparisonTargetResult>) => {
      snapshot = {
        ...snapshot,
        updatedAt: Date.now(),
        results: snapshot.results.map((r, i) => (i === idx ? { ...r, ...patch } : r))
      }
      setActiveRun(snapshot)
    }

    await Promise.all(
      targets.map(async (target, idx) => {
        const t0 = performance.now()
        let full = ''
        let ttft: number | null = null
        let doneEv: StreamProxyEvent | null = null
        try {
          const wireMsgs = [
            ...(sysPrompt.trim()
              ? [{ role: 'system' as const, content: sysPrompt.trim() }]
              : []),
            { role: 'user' as const, content: q }
          ]
          const res = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              providerId: target.providerId,
              modelId: target.modelId,
              messages: wireMsgs,
              temperature: settings.temperature,
              maxOutputTokens: settings.maxOutputTokens,
              enableMcpSearch: false
            }),
            signal: controllers[idx]!.signal
          })
          if (!res.ok || !res.body) {
            const err = (await res.json().catch(() => ({}))) as {
              error?: { message?: string }
            }
            throw new Error(err.error?.message || `HTTP ${res.status}`)
          }
          const reader = res.body.getReader()
          const dec = new TextDecoder()
          let buf = ''
          while (true) {
            const { value, done } = await reader.read()
            if (done) break
            buf += dec.decode(value, { stream: true })
            let nl: number
            while ((nl = buf.indexOf('\n')) !== -1) {
              const line = buf.slice(0, nl).trim()
              buf = buf.slice(nl + 1)
              if (!line.startsWith('data:')) continue
              const ev = JSON.parse(line.slice(5)) as StreamProxyEvent
              if (ev.type === 'delta' && ev.text) {
                if (ttft === null) ttft = Math.round(performance.now() - t0)
                full += ev.text
                updateTarget(idx, { content: full, firstTokenMs: ttft })
              } else if (ev.type === 'done') {
                doneEv = ev
              } else if (ev.type === 'error') {
                throw new Error(ev.message || 'Generation error')
              }
            }
          }

          updateTarget(idx, {
            content: full || '(empty response)',
            status: 'complete',
            latencyMs: doneEv?.latencyMs ?? Math.round(performance.now() - t0),
            firstTokenMs: doneEv?.firstTokenMs ?? ttft,
            inputTokens: doneEv?.usage?.inputTokens ?? null,
            outputTokens: doneEv?.usage?.outputTokens ?? null,
            estimatedCostUsd:
              target.locality === 'local'
                ? 0
                : (doneEv?.usage?.estimatedCostUsd ?? (target.isFree ? 0 : null))
          })
        } catch (err) {
          if ((err as Error).name === 'AbortError') {
            updateTarget(idx, {
              content: full || '(stopped)',
              status: 'complete',
              latencyMs: Math.round(performance.now() - t0),
              firstTokenMs: ttft
            })
          } else {
            updateTarget(idx, {
              status: 'error',
              errorMessage: (err as Error).message
            })
          }
        }
      })
    )

    setRunning(false)
    abortControllersRef.current = []
    await onSaveComparison(snapshot)
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-7">
      <div className="mx-auto max-w-7xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-semibold text-[var(--fg-primary)]">
              Multi-Model Comparison
            </h2>
            <p className="text-[12.5px] text-[var(--fg-muted)]">
              Stream responses from up to 4 cloud or local AI models simultaneously and compare
              quality, speed, and token efficiency.
            </p>
          </div>
          {comparisons.length > 0 && (
            <select
              value={activeRun?.id ?? ''}
              onChange={(e) => {
                const hit = comparisons.find((c) => c.id === e.target.value)
                if (hit) {
                  setActiveRun(hit)
                  setPrompt(hit.prompt)
                }
              }}
              aria-label="Past comparisons"
              className="h-8 max-w-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--fg-secondary)] outline-none"
              style={{ borderRadius: 'var(--radius-sm)' }}
            >
              <option value="">Recent Comparisons ({comparisons.length})</option>
              {comparisons.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.prompt.slice(0, 48)} ({formatRelativeTime(c.createdAt)})
                </option>
              ))}
            </select>
          )}
        </div>

        {models.length === 0 ? (
          <div
            className="border border-dashed border-[var(--border-subtle)] py-14 text-center"
            style={{ borderRadius: 'var(--radius-lg)' }}
          >
            <Columns2 className="mx-auto mb-2 h-6 w-6 text-[var(--fg-muted)] opacity-50" />
            <div className="text-[13.5px] font-medium">Connect an AI provider to compare models</div>
            <button
              type="button"
              onClick={onOpenProvidersSettings}
              className="mt-3 inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3.5 text-[12px] font-medium text-[var(--accent-fg)] cursor-pointer"
              style={{ borderRadius: 'var(--radius-sm)' }}
            >
              Configure Providers
            </button>
          </div>
        ) : (
          <>
            {/* Model Slot Selectors + Prompt Composer */}
            <div
              className="space-y-3 border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4"
              style={{ borderRadius: 'var(--radius-lg)' }}
            >
              <div className="flex flex-wrap items-center gap-2">
                {effectiveSelectedKeys.map((k, idx) => (
                  <div
                    key={`${idx}_${k}`}
                    className="flex items-center gap-1 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1"
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  >
                    <span className="font-mono text-[10.5px] text-[var(--accent)]">
                      #{idx + 1}
                    </span>
                    <select
                      value={k}
                      onChange={(e) => setSlotModel(idx, e.target.value)}
                      className="max-w-[210px] bg-transparent text-[12px] text-[var(--fg-primary)] outline-none"
                    >
                      {models.map((m) => {
                        const mk = modelKey(m)
                        return (
                          <option key={mk} value={mk}>
                            {m.displayName} ({m.providerName})
                          </option>
                        )
                      })}
                    </select>
                    {effectiveSelectedKeys.length > 2 && (
                      <button
                        type="button"
                        onClick={() => removeSlot(idx)}
                        className="ml-1 text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}

                {effectiveSelectedKeys.length < 4 && models.length > effectiveSelectedKeys.length && (
                  <button
                    type="button"
                    onClick={addSlot}
                    className="inline-flex h-7.5 items-center gap-1 border border-dashed border-[var(--border-subtle)] px-2.5 text-[11.5px] text-[var(--fg-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  >
                    <Plus className="h-3.25 w-3.25" />
                    Add Model
                  </button>
                )}
              </div>

              <input
                value={sysPrompt}
                onChange={(e) => setSysPrompt(e.target.value)}
                placeholder="Optional shared system prompt (e.g. Answer concisely with TypeScript examples)…"
                className="h-8 w-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-[12px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none focus:border-[var(--accent)]"
                style={{ borderRadius: 'var(--radius-sm)' }}
              />

              <div className="flex flex-col gap-2 sm:flex-row">
                <textarea
                  rows={2}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault()
                      void runComparison()
                    }
                  }}
                  placeholder="Enter a prompt to evaluate across all selected models simultaneously (⌘ + Enter to run)…"
                  className="flex-1 resize-none border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-[13px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none focus:border-[var(--accent)]"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                />
                {running ? (
                  <button
                    type="button"
                    onClick={() => abortControllersRef.current.forEach((c) => c.abort())}
                    className="inline-flex h-auto items-center justify-center gap-1.5 bg-[var(--danger)] px-4 py-2 text-[12.5px] font-medium text-white cursor-pointer"
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  >
                    <Square className="h-3.5 w-3.5" />
                    Stop All
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!prompt.trim()}
                    onClick={() => void runComparison()}
                    className="inline-flex h-auto items-center justify-center gap-1.5 bg-[var(--accent)] px-5 py-2 text-[12.5px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45 cursor-pointer"
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  >
                    <Play className="h-3.5 w-3.5" />
                    Compare
                  </button>
                )}
              </div>
            </div>

            {/* Side-by-Side Comparison Results */}
            {activeRun && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-[12px] text-[var(--fg-muted)]">
                  <span className="truncate">
                    Prompt: <strong className="text-[var(--fg-primary)]">{activeRun.prompt}</strong>
                  </span>
                  {!running && comparisons.some((c) => c.id === activeRun.id) && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onDeleteComparison(activeRun.id)
                        setActiveRun(comparisons.find((c) => c.id !== activeRun.id) ?? null)
                      }}
                      className="inline-flex items-center gap-1 text-[11.5px] text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                    >
                      <Trash2 className="h-3.25 w-3.25" />
                      Delete run
                    </button>
                  )}
                </div>

                <div
                  className={clsx(
                    'grid grid-cols-1 gap-3.5',
                    activeRun.results.length === 2
                      ? 'lg:grid-cols-2'
                      : activeRun.results.length === 3
                        ? 'lg:grid-cols-3'
                        : 'lg:grid-cols-2 xl:grid-cols-4'
                  )}
                >
                  {activeRun.results.map((res) => {
                    const rk = `${res.providerId}::${res.modelId}`
                    const isWinner = activeRun.preferredModelKey === rk
                    const tokPerSec =
                      res.latencyMs && res.latencyMs > 0 && res.outputTokens
                        ? ((res.outputTokens / (res.latencyMs / 1000)) || 0).toFixed(1)
                        : null

                    return (
                      <div
                        key={rk}
                        className={clsx(
                          'flex flex-col justify-between border bg-[var(--bg-surface)]/55 p-4',
                          isWinner
                            ? 'border-amber-400/60 ring-1 ring-amber-400/30'
                            : 'border-[var(--border-subtle)]'
                        )}
                        style={{ borderRadius: 'var(--radius-lg)' }}
                      >
                        <div>
                          {/* Header */}
                          <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
                            <div className="flex min-w-0 items-center gap-2">
                              <ProviderLogo
                                kind={res.providerKind}
                                className="h-4 w-4 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="truncate text-[13px] font-semibold text-[var(--fg-primary)]">
                                  {res.displayName}
                                </div>
                                <div className="truncate text-[11px] text-[var(--fg-muted)]">
                                  {res.providerName} ·{' '}
                                  {res.locality === 'local' ? 'Local ($0)' : 'Cloud'}
                                </div>
                              </div>
                            </div>

                            {res.status === 'streaming' ? (
                              <Loader2 className="h-3.75 w-3.75 shrink-0 animate-spin text-[var(--accent)]" />
                            ) : (
                              <button
                                type="button"
                                title="Mark as preferred response"
                                onClick={async () => {
                                  const next: ComparisonRunItem = {
                                    ...activeRun,
                                    preferredModelKey: isWinner ? null : rk,
                                    updatedAt: Date.now()
                                  }
                                  setActiveRun(next)
                                  await onSaveComparison(next)
                                }}
                                className={clsx(
                                  'rounded p-1 cursor-pointer',
                                  isWinner
                                    ? 'text-amber-400'
                                    : 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                                )}
                              >
                                <Trophy className="h-3.75 w-3.75" />
                              </button>
                            )}
                          </div>

                          {/* Telemetry Pills */}
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-[var(--fg-muted)]">
                            {res.latencyMs !== null && <span>{res.latencyMs}ms</span>}
                            {settings.nerdMode && res.firstTokenMs !== null && (
                              <span>· TTFT {res.firstTokenMs}ms</span>
                            )}
                            {tokPerSec && <span>· {tokPerSec} tok/s</span>}
                            {(res.inputTokens !== null || res.outputTokens !== null) && (
                              <span>
                                · {res.inputTokens ?? 0}→{res.outputTokens ?? 0}t
                              </span>
                            )}
                            {res.estimatedCostUsd !== null && (
                              <span>· {formatEstimatedUsd(res.estimatedCostUsd)}</span>
                            )}
                          </div>

                          {/* Content */}
                          <div className="mt-3 max-h-[420px] overflow-y-auto pr-1 text-[13px]">
                            {res.status === 'error' ? (
                              <p className="text-[12px] text-[var(--danger)]">
                                {res.errorMessage || 'Failed to generate response.'}
                              </p>
                            ) : res.content ? (
                              <MarkdownRenderer
                                content={res.content}
                                streaming={res.status === 'streaming'}
                                renderMarkdown={settings.renderMarkdown}
                                renderLatex={settings.renderLatex}
                                wrapCodeLines={settings.wrapCodeLines}
                              />
                            ) : (
                              <div className="space-y-2 py-2">
                                <div className="h-2.5 w-36 animate-pulse rounded bg-[var(--bg-elevated)]" />
                                <div className="h-2.5 w-52 animate-pulse rounded bg-[var(--bg-elevated)]" />
                              </div>
                            )}
                          </div>
                        </div>

                        {res.status === 'complete' && res.content && (
                          <div className="mt-3 border-t border-[var(--border-hairline)] pt-2.5">
                            <button
                              type="button"
                              onClick={() => void onContinueInChat(activeRun.prompt, res)}
                              className="inline-flex w-full items-center justify-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-1.5 text-[11.5px] font-medium text-[var(--fg-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] cursor-pointer"
                              style={{ borderRadius: 'var(--radius-sm)' }}
                            >
                              <span>Continue in Chat</span>
                              <ArrowRight className="h-3.25 w-3.25" />
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/* ============================================================================
   3. AI AGENTS WORKSPACE (Custom Assistants with Role, Model, Tools & Docs)
   ============================================================================ */

export function AgentsWorkspaceView({
  agents,
  models,
  documents,
  onSaveAgent,
  onDeleteAgent,
  onStartAgentChat
}: {
  agents: AgentProfileItem[]
  models: CloudModelDTO[]
  documents: DocumentItem[]
  onSaveAgent: (agent: AgentProfileItem, isNew: boolean) => Promise<void>
  onDeleteAgent: (id: string) => Promise<void>
  onStartAgentChat: (agent: AgentProfileItem) => void
}) {
  const [editing, setEditing] = useState<AgentProfileItem | null>(null)
  const [isNewFlag, setIsNewFlag] = useState(false)

  const openCreate = (template?: Partial<AgentProfileItem>) => {
    const now = Date.now()
    const defaultModel = models[0]
    setIsNewFlag(true)
    setEditing({
      id: makeId('agt'),
      name: template?.name ?? '',
      role: template?.role ?? '',
      instructions: template?.instructions ?? '',
      providerId: defaultModel?.providerId ?? null,
      modelId: defaultModel?.modelId ?? null,
      temperature: template?.temperature ?? 0.4,
      webSearchEnabled: template?.webSearchEnabled ?? false,
      documentIds: template?.documentIds ?? [],
      createdAt: now,
      updatedAt: now
    })
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-7">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-semibold text-[var(--fg-primary)]">AI Agents</h2>
            <p className="text-[12.5px] text-[var(--fg-muted)]">
              Build specialized AI assistants with custom instructions, preferred models, live MCP
              web search, and attached reference documents.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openCreate()}
            className="inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3.5 text-[12px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] cursor-pointer"
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            Create Agent
          </button>
        </div>

        {/* Agent Builder Form */}
        {editing && (
          <div
            className="space-y-3.5 border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5"
            style={{ borderRadius: 'var(--radius-lg)' }}
          >
            <div className="text-[14px] font-semibold text-[var(--fg-primary)]">
              {isNewFlag ? 'New AI Agent' : `Edit ${editing.name}`}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                  Agent Name
                </label>
                <input
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  placeholder="e.g. Systems Architect"
                  className="h-8.5 w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-[12.5px] outline-none focus:border-[var(--accent)]"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                  Role / Specialty
                </label>
                <input
                  value={editing.role}
                  onChange={(e) => setEditing({ ...editing, role: e.target.value })}
                  placeholder="e.g. Distributed systems & Postgres reviewer"
                  className="h-8.5 w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-[12.5px] outline-none focus:border-[var(--accent)]"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                System Instructions
              </label>
              <textarea
                rows={4}
                value={editing.instructions}
                onChange={(e) => setEditing({ ...editing, instructions: e.target.value })}
                placeholder="Define how this agent reasons, formats output, and handles constraints…"
                className="w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-[12.5px] outline-none focus:border-[var(--accent)]"
                style={{ borderRadius: 'var(--radius-sm)' }}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                  Preferred Model
                </label>
                <select
                  value={
                    editing.providerId && editing.modelId
                      ? `${editing.providerId}::${editing.modelId}`
                      : ''
                  }
                  onChange={(e) => {
                    if (!e.target.value) {
                      setEditing({ ...editing, providerId: null, modelId: null })
                      return
                    }
                    const [pid, ...rest] = e.target.value.split('::')
                    setEditing({
                      ...editing,
                      providerId: pid ?? null,
                      modelId: rest.join('::')
                    })
                  }}
                  className="h-8.5 w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-[12px] outline-none"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                >
                  <option value="">Workspace active model</option>
                  {models.map((m) => (
                    <option key={modelKey(m)} value={modelKey(m)}>
                      {m.displayName} ({m.providerName})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11.5px] text-[var(--fg-secondary)]">
                  Temperature ({editing.temperature.toFixed(1)})
                </label>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.1}
                  value={editing.temperature}
                  onChange={(e) =>
                    setEditing({ ...editing, temperature: Number(e.target.value) })
                  }
                  className="mt-2 w-full accent-[var(--accent)]"
                />
              </div>

              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-2 text-[12px] text-[var(--fg-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.webSearchEnabled}
                    onChange={(e) =>
                      setEditing({ ...editing, webSearchEnabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <span>Enable live MCP web search</span>
                </label>
              </div>
            </div>

            {documents.length > 0 && (
              <div>
                <div className="mb-1 text-[11.5px] text-[var(--fg-secondary)]">
                  Reference Documents ({editing.documentIds.length} attached)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {documents.map((doc) => {
                    const checked = editing.documentIds.includes(doc.id)
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() =>
                          setEditing({
                            ...editing,
                            documentIds: checked
                              ? editing.documentIds.filter((x) => x !== doc.id)
                              : [...editing.documentIds, doc.id]
                          })
                        }
                        className={clsx(
                          'inline-flex items-center gap-1 rounded border px-2 py-1 text-[11.5px] cursor-pointer',
                          checked
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--fg-muted)]'
                        )}
                      >
                        <FileText className="h-3 w-3" />
                        <span>{doc.name}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="h-8 border border-[var(--border-subtle)] px-3 text-[12px] cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!editing.name.trim() || !editing.instructions.trim()}
                onClick={async () => {
                  await onSaveAgent(
                    {
                      ...editing,
                      name: editing.name.trim(),
                      role: editing.role.trim() || 'Custom AI Agent',
                      instructions: editing.instructions.trim(),
                      updatedAt: Date.now()
                    },
                    isNewFlag
                  )
                  setEditing(null)
                }}
                className="h-8 bg-[var(--accent)] px-4 text-[12px] font-medium text-[var(--accent-fg)] disabled:opacity-45 cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                Save Agent
              </button>
            </div>
          </div>
        )}

        {/* Existing Agents or Quick Templates */}
        {agents.length === 0 && !editing ? (
          <div className="space-y-4">
            <div
              className="border border-dashed border-[var(--border-subtle)] py-10 text-center"
              style={{ borderRadius: 'var(--radius-lg)' }}
            >
              <Bot className="mx-auto mb-2 h-6 w-6 text-[var(--fg-muted)] opacity-55" />
              <div className="text-[13.5px] font-medium">No custom agents created yet</div>
              <p className="mt-0.5 text-[12px] text-[var(--fg-muted)]">
                Create one from scratch or start from a battle-tested engineering blueprint below.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {[
                {
                  name: 'Staff Code Reviewer',
                  role: 'Security, types & edge-case auditor',
                  instructions:
                    'You are a Staff Software Engineer conducting a rigorous code review. Identify concrete bugs, race conditions, security flaws, and missing edge cases first, then provide clean drop-in fixes.'
                },
                {
                  name: 'Research Synthesizer',
                  role: 'Live web research & structured briefs',
                  instructions:
                    'Synthesize complex technical topics into crisp executive summaries, trade-off tables, and verifiable citations. Separate facts from assumptions.',
                  webSearchEnabled: true
                },
                {
                  name: 'SQL & Schema Architect',
                  role: 'Postgres indexing & query tuning',
                  instructions:
                    'Design normalized, high-throughput PostgreSQL schemas and Drizzle/SQL migrations. Always analyze index selectivity, lock contention, and query plans.'
                }
              ].map((tpl) => (
                <button
                  key={tpl.name}
                  type="button"
                  onClick={() => openCreate(tpl)}
                  className="flex flex-col justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-4 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                  style={{ borderRadius: 'var(--radius-lg)' }}
                >
                  <div>
                    <div className="text-[13px] font-semibold text-[var(--fg-primary)]">
                      {tpl.name}
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">{tpl.role}</div>
                  </div>
                  <span className="mt-3 text-[11.5px] font-medium text-[var(--accent)]">
                    Use Blueprint →
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {agents.map((a) => (
              <div
                key={a.id}
                className="flex flex-col justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4"
                style={{ borderRadius: 'var(--radius-lg)' }}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
                        <Bot className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="text-[13.5px] font-semibold text-[var(--fg-primary)]">
                          {a.name}
                        </div>
                        <div className="text-[11.5px] text-[var(--fg-muted)]">{a.role}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setIsNewFlag(false)
                          setEditing(a)
                        }}
                        className="rounded p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteAgent(a.id)}
                        className="rounded p-1 text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <p className="mt-2.5 line-clamp-2 text-[12px] text-[var(--fg-secondary)]">
                    {a.instructions}
                  </p>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--fg-muted)]">
                    {a.modelId && (
                      <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono">
                        {a.modelId}
                      </span>
                    )}
                    {a.webSearchEnabled && (
                      <span className="inline-flex items-center gap-1 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--accent)]">
                        <Globe className="h-2.75 w-2.75" /> Web Search
                      </span>
                    )}
                    {a.documentIds.length > 0 && (
                      <span className="rounded border border-[var(--border-hairline)] px-1.5 py-0.5">
                        {a.documentIds.length} docs
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onStartAgentChat(a)}
                  className="mt-3.5 inline-flex h-8 w-full items-center justify-center gap-1.5 bg-[var(--accent)] text-[12px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] cursor-pointer"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  Start Chat with {a.name}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/* ============================================================================
   4. MODEL LIBRARY VIEW (Full Searchable & Filterable Catalog)
   ============================================================================ */

export function ModelLibraryView({
  models,
  favoriteKeys,
  messages,
  isAdmin = false,
  webModelPolicy = null,
  onToggleFavorite,
  onStartChatWithModel,
  onCompareWithModel,
  onOpenProvidersSettings
}: {
  models: CloudModelDTO[]
  favoriteKeys: string[]
  messages: MessageItem[]
  isAdmin?: boolean
  webModelPolicy?: WebModelPolicyDTO | null
  onToggleFavorite: (key: string) => void
  onStartChatWithModel: (providerId: string, modelId: string) => void
  onCompareWithModel: (key: string) => void
  onOpenProvidersSettings: () => void
}) {
  const [search, setSearch] = useState('')
  const [providerFilter, setProviderFilter] = useState('all')
  const [localityFilter, setLocalityFilter] = useState<'all' | 'cloud' | 'local'>('all')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [freeOnly, setFreeOnly] = useState(false)

  const lastUsedMap = useMemo(() => {
    const map = new Map<string, number>()
    for (const m of messages) {
      if (m.role === 'assistant' && m.providerId && m.modelId) {
        const k = modelKey({ providerId: m.providerId, modelId: m.modelId })
        if (m.createdAt > (map.get(k) ?? 0)) map.set(k, m.createdAt)
      }
    }
    return map
  }, [messages])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const favSet = new Set(favoriteKeys)
    return models
      .filter((m) => {
        const k = modelKey(m)
        if (favoritesOnly && !favSet.has(k)) return false
        if (freeOnly && !m.isFree && m.locality !== 'local') return false
        if (providerFilter !== 'all' && m.providerKind !== providerFilter) return false
        if (localityFilter !== 'all' && m.locality !== localityFilter) return false
        if (!q) return true
        return (
          m.displayName.toLowerCase().includes(q) ||
          m.modelId.toLowerCase().includes(q) ||
          m.providerName.toLowerCase().includes(q) ||
          (m.capabilities ?? []).some((c) => c.includes(q))
        )
      })
      .sort((a, b) => {
        const fa = favSet.has(modelKey(a)) ? 1 : 0
        const fb = favSet.has(modelKey(b)) ? 1 : 0
        if (fa !== fb) return fb - fa
        return a.displayName.localeCompare(b.displayName)
      })
  }, [favoriteKeys, favoritesOnly, freeOnly, localityFilter, models, providerFilter, search])

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-7">
      <div className="mx-auto max-w-7xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-semibold text-[var(--fg-primary)]">
              Model Library ({models.length})
            </h2>
            <p className="text-[12.5px] text-[var(--fg-muted)]">
              Browse every cloud and local AI model synced from your connected providers.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenProvidersSettings}
            className="inline-flex h-8 items-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium hover:bg-[var(--bg-elevated)] cursor-pointer"
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <Cpu className="h-3.5 w-3.5 text-[var(--accent)]" />
            {isAdmin ? 'Providers & Web Policy' : 'Configure Providers'}
          </button>
        </div>

        {/* Web Lightweight Policy & Desktop App Coding Models Notice */}
        <div
          className="flex flex-col justify-between gap-3 border border-[var(--border-subtle)] bg-[var(--bg-surface)]/65 px-4 py-3 sm:flex-row sm:items-center"
          style={{ borderRadius: 'var(--radius-lg)' }}
        >
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
              <Laptop className="h-3.75 w-3.75" />
            </div>
            <div className="text-[12px]">
              <div className="font-medium text-[var(--fg-primary)]">
                {webModelPolicy?.mode === 'all'
                  ? 'Showing all non-coding models · Dedicated coding models are Desktop App exclusive'
                  : webModelPolicy?.mode === 'specific'
                    ? 'Showing administrator-selected Web models · Full catalog & coding models in Desktop App'
                    : 'Lightweight Web Catalog · Smaller models load by default'}
              </div>
              <p className="mt-0.5 text-[11.5px] text-[var(--fg-muted)]">
                To keep Lokos Web fast and responsive, heavy models are avoided by default and
                coding models are exclusively available in the{' '}
                <strong className="text-[var(--fg-secondary)]">Lokos Desktop App</strong>.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
            {isAdmin && (
              <button
                type="button"
                onClick={onOpenProvidersSettings}
                className="inline-flex h-7.5 items-center gap-1.25 border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 text-[11.5px] font-medium text-[var(--accent)] cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <ShieldCheck className="h-3.25 w-3.25" />
                <span>Admin Policy</span>
              </button>
            )}
            <a
              href="https://github.com/Unknownio/Lokos/releases"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7.5 items-center gap-1.25 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11.5px] font-medium text-[var(--fg-primary)] hover:border-[var(--border-strong)]"
              style={{ borderRadius: 'var(--radius-sm)' }}
            >
              <Download className="h-3 w-3 text-[var(--accent)]" />
              <span>Desktop App</span>
            </a>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute top-2.25 left-3 h-3.75 w-3.75 text-[var(--fg-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search model name, ID, provider, or capability…"
              className="h-8.5 w-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] pr-3 pl-9 text-[12.5px] outline-none focus:border-[var(--accent)]"
              style={{ borderRadius: 'var(--radius-sm)' }}
            />
          </div>

          <select
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value)}
            className="h-8.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] outline-none"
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
            value={localityFilter}
            onChange={(e) => setLocalityFilter(e.target.value as 'all' | 'cloud' | 'local')}
            className="h-8.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] outline-none"
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <option value="all">Cloud &amp; Local</option>
            <option value="cloud">Cloud Only</option>
            <option value="local">Local Only</option>
          </select>

          <button
            type="button"
            onClick={() => setFavoritesOnly((v) => !v)}
            className={clsx(
              'inline-flex h-8.5 items-center gap-1.5 border px-3 text-[12px] cursor-pointer',
              favoritesOnly
                ? 'border-amber-400/50 bg-amber-400/10 text-amber-300'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)]'
            )}
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <Star className="h-3.5 w-3.5" />
            Favorites
          </button>

          <button
            type="button"
            onClick={() => setFreeOnly((v) => !v)}
            className={clsx(
              'inline-flex h-8.5 items-center gap-1.5 border px-3 text-[12px] cursor-pointer',
              freeOnly
                ? 'border-emerald-400/50 bg-emerald-400/10 text-emerald-300'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)]'
            )}
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            $0 / Local
          </button>
        </div>

        {filtered.length === 0 ? (
          <div
            className="border border-dashed border-[var(--border-subtle)] py-14 text-center text-[13px] text-[var(--fg-muted)]"
            style={{ borderRadius: 'var(--radius-lg)' }}
          >
            No models match your filters.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((m) => {
              const k = modelKey(m)
              const isFav = favoriteKeys.includes(k)
              const lastUsed = lastUsedMap.get(k)
              return (
                <div
                  key={k}
                  className="flex flex-col justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4 transition-colors hover:border-[var(--border-strong)]"
                  style={{ borderRadius: 'var(--radius-lg)' }}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <ProviderLogo kind={m.providerKind} className="h-4.5 w-4.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="truncate text-[13.5px] font-semibold text-[var(--fg-primary)]">
                            {m.displayName}
                          </div>
                          <div className="truncate font-mono text-[11px] text-[var(--fg-muted)]">
                            {m.providerName} · {m.modelId}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(k)}
                        className={clsx(
                          'rounded p-1 cursor-pointer',
                          isFav ? 'text-amber-400' : 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                        )}
                      >
                        <Star className={clsx('h-4 w-4', isFav && 'fill-amber-400')} />
                      </button>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <span
                        className={clsx(
                          'rounded px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase',
                          m.locality === 'local'
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        )}
                      >
                        {m.locality}
                      </span>
                      {m.contextWindow ? (
                        <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-secondary)]">
                          {m.contextWindow >= 1_000_000
                            ? `${(m.contextWindow / 1_000_000).toFixed(1)}M context`
                            : `${Math.round(m.contextWindow / 1000)}K context`}
                        </span>
                      ) : null}
                      {m.locality === 'local' ? (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
                          $0 Local Runtime
                        </span>
                      ) : m.inputPerMTokUsd !== null && m.outputPerMTokUsd !== null ? (
                        <span className="rounded border border-[var(--border-hairline)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                          ${m.inputPerMTokUsd}/${m.outputPerMTokUsd} per 1M
                        </span>
                      ) : null}
                      {(m.capabilities ?? [])
                        .filter((c) => c !== 'chat')
                        .map((cap) => (
                          <span
                            key={cap}
                            className="rounded border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] capitalize text-[var(--fg-muted)]"
                          >
                            {cap}
                          </span>
                        ))}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2.5 text-[11px]">
                    <span className="text-[var(--fg-muted)]">
                      {lastUsed ? `Last used ${formatRelativeTime(lastUsed)}` : 'Available'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onCompareWithModel(k)}
                        className="rounded border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
                      >
                        Compare
                      </button>
                      <button
                        type="button"
                        onClick={() => onStartChatWithModel(m.providerId, m.modelId)}
                        className="rounded bg-[var(--accent)] px-2.5 py-1 font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] cursor-pointer"
                      >
                        Chat
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

/* ============================================================================
   5. FULL USAGE ANALYTICS WORKSPACE (Charts + Telemetry Table + CSV/JSON Export)
   ============================================================================ */

export function AnalyticsWorkspaceView({
  conversations,
  messages,
  providers,
  nerdMode,
  initialDateRange = '30d'
}: {
  conversations: ConversationItem[]
  messages: MessageItem[]
  providers: ProviderDTO[]
  nerdMode: boolean
  initialDateRange?: DashboardDateRange
}) {
  const [dateRange, setDateRange] = useState<DashboardDateRange>(initialDateRange)
  const [copiedExport, setCopiedExport] = useState(false)

  const analytics = useMemo(
    () =>
      computeWorkspaceAnalytics({
        conversations,
        messages,
        providers,
        dateRange
      }),
    [conversations, dateRange, messages, providers]
  )

  const exportCsv = () => {
    const header = [
      'Model',
      'Provider',
      'Locality',
      'Responses',
      'InputTokens',
      'OutputTokens',
      'TotalTokens',
      'EstimatedCostUSD',
      'AvgLatencyMs',
      'AvgFirstTokenMs',
      'AvgTokensPerSec'
    ]
    const rows = analytics.modelBreakdown.map((m) => [
      `"${m.modelId.replace(/"/g, '""')}"`,
      `"${m.providerName.replace(/"/g, '""')}"`,
      m.locality,
      m.requests,
      m.inputTokens,
      m.outputTokens,
      m.totalTokens,
      m.estimatedCostUsd.toFixed(6),
      m.avgLatencyMs ?? '',
      m.avgFirstTokenMs ?? '',
      m.avgTokensPerSec ?? ''
    ])
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `lokos-analytics-${dateRange}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const copyJsonSummary = async () => {
    await navigator.clipboard.writeText(JSON.stringify(analytics, null, 2))
    setCopiedExport(true)
    setTimeout(() => setCopiedExport(false), 1800)
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-7">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-semibold text-[var(--fg-primary)]">
              Usage &amp; Performance Analytics
            </h2>
            <p className="text-[12.5px] text-[var(--fg-muted)]">
              Real recorded token consumption, latency distributions, and estimated API costs
              (distinct from provider invoices; local models are always $0.00).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <DateRangeSegmentedControl value={dateRange} onChange={setDateRange} />
            <button
              type="button"
              onClick={exportCsv}
              disabled={analytics.modelBreakdown.length === 0}
              className="inline-flex h-8 items-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] hover:bg-[var(--bg-elevated)] disabled:opacity-40 cursor-pointer"
              style={{ borderRadius: 'var(--radius-sm)' }}
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => void copyJsonSummary()}
              className="inline-flex h-8 items-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] hover:bg-[var(--bg-elevated)] cursor-pointer"
              style={{ borderRadius: 'var(--radius-sm)' }}
            >
              {copiedExport ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : null}
              <span>{copiedExport ? 'Copied JSON' : 'Copy JSON'}</span>
            </button>
          </div>
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div
            className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-3.5"
            style={{ borderRadius: 'var(--radius-md)' }}
          >
            <div className="text-[11.5px] text-[var(--fg-muted)]">Total Tokens</div>
            <div className="mt-1 font-mono text-[20px] font-semibold">
              {formatCompactTokens(analytics.totalTokens)}
            </div>
            <div className="font-mono text-[10.5px] text-[var(--fg-muted)]">
              {formatCompactTokens(analytics.inputTokens)} in ·{' '}
              {formatCompactTokens(analytics.outputTokens)} out
            </div>
          </div>

          <div
            className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-3.5"
            style={{ borderRadius: 'var(--radius-md)' }}
          >
            <div className="text-[11.5px] text-[var(--fg-muted)]">Estimated Cloud Cost</div>
            <div className="mt-1 font-mono text-[20px] font-semibold">
              {formatEstimatedUsd(analytics.totalEstimatedCostUsd)}
            </div>
            <div className="text-[10.5px] text-[var(--fg-muted)]">Local models billed at $0.00</div>
          </div>

          <div
            className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-3.5"
            style={{ borderRadius: 'var(--radius-md)' }}
          >
            <div className="text-[11.5px] text-[var(--fg-muted)]">Avg Generation Time</div>
            <div className="mt-1 font-mono text-[20px] font-semibold">
              {analytics.avgLatencyMs !== null ? `${analytics.avgLatencyMs} ms` : '—'}
            </div>
            <div className="font-mono text-[10.5px] text-[var(--fg-muted)]">
              {analytics.avgFirstTokenMs !== null
                ? `Avg TTFT ${analytics.avgFirstTokenMs} ms`
                : 'Measured per reply'}
            </div>
          </div>

          <div
            className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-3.5"
            style={{ borderRadius: 'var(--radius-md)' }}
          >
            <div className="text-[11.5px] text-[var(--fg-muted)]">Throughput</div>
            <div className="mt-1 font-mono text-[20px] font-semibold">
              {analytics.avgTokensPerSec !== null ? `${analytics.avgTokensPerSec} tok/s` : '—'}
            </div>
            <div className="text-[10.5px] text-[var(--fg-muted)]">
              Across {analytics.assistantResponses} responses
            </div>
          </div>
        </div>

        {/* All Interactive Charts */}
        <InteractiveUsageCharts analytics={analytics} nerdMode={nerdMode} />

        {/* Per-Model Telemetry Breakdown Table */}
        <div
          className="overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50"
          style={{ borderRadius: 'var(--radius-lg)' }}
        >
          <div className="border-b border-[var(--border-hairline)] px-4 py-3 text-[13px] font-semibold">
            Model Performance Breakdown
          </div>
          {analytics.modelBreakdown.length === 0 ? (
            <div className="py-10 text-center text-[12.5px] text-[var(--fg-muted)]">
              No model telemetry recorded in this date window.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12px]">
                <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 text-[11px] text-[var(--fg-muted)]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Model</th>
                    <th className="px-3 py-2.5 font-medium">Provider</th>
                    <th className="px-3 py-2.5 font-medium text-right">Replies</th>
                    <th className="px-3 py-2.5 font-medium text-right">Input → Output</th>
                    <th className="px-3 py-2.5 font-medium text-right">Avg Latency</th>
                    {nerdMode && <th className="px-3 py-2.5 font-medium text-right">TTFT / Speed</th>}
                    <th className="px-4 py-2.5 font-medium text-right">Est. Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {analytics.modelBreakdown.map((m) => (
                    <tr key={m.key} className="hover:bg-[var(--bg-hover)]/50">
                      <td className="px-4 py-2.5 font-mono font-medium text-[var(--fg-primary)]">
                        {m.modelId}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--fg-secondary)]">
                        <span className="inline-flex items-center gap-1.5">
                          <ProviderLogo kind={m.providerKind} className="h-3.5 w-3.5" />
                          <span>{m.providerName}</span>
                          {m.locality === 'local' && (
                            <span className="rounded bg-emerald-500/15 px-1.25 py-0.25 font-mono text-[9.5px] text-emerald-400">
                              LOCAL
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono">{m.requests}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-[var(--fg-secondary)]">
                        {formatCompactTokens(m.inputTokens)} → {formatCompactTokens(m.outputTokens)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono">
                        {m.avgLatencyMs !== null ? `${m.avgLatencyMs} ms` : '—'}
                      </td>
                      {nerdMode && (
                        <td className="px-3 py-2.5 text-right font-mono text-[var(--fg-muted)]">
                          {m.avgFirstTokenMs !== null ? `${m.avgFirstTokenMs}ms` : '—'} ·{' '}
                          {m.avgTokensPerSec !== null ? `${m.avgTokensPerSec} t/s` : '—'}
                        </td>
                      )}
                      <td className="px-4 py-2.5 text-right font-mono font-medium">
                        {m.locality === 'local'
                          ? '$0.00'
                          : formatEstimatedUsd(m.estimatedCostUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
