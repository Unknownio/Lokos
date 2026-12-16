import type { WorkspaceDocumentDetailDTO, WorkspaceDocumentItemDTO } from '@shared/types'
import clsx from 'clsx'
import {
  ArrowUpRight,
  Bot,
  Check,
  Columns2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileCode2,
  FileImage,
  FilePenLine,
  FileText,
  FolderOpen,
  MessageSquare,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MarkdownMessage } from '../components/MarkdownMessage'
import { Badge, Button, IconButton, Input, RelativeAge, Spinner } from '../components/ui'
import { ipcInvoke } from '../lib/ipc-client'
import { useAppStore } from '../store/app-store'

type DocFilterTab = 'all' | 'uploaded' | 'modified'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function languageFromFilename(name: string): string {
  const lower = name.toLowerCase()
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : ''
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'tsx',
    js: 'javascript',
    jsx: 'jsx',
    mjs: 'javascript',
    py: 'python',
    html: 'html',
    htm: 'html',
    css: 'css',
    json: 'json',
    md: 'markdown',
    markdown: 'markdown',
    sql: 'sql',
    sh: 'bash',
    ps1: 'powershell',
    yaml: 'yaml',
    yml: 'yaml',
    xml: 'xml',
    svg: 'xml',
    csv: 'csv',
    rs: 'rust',
    go: 'go',
    java: 'java',
    c: 'c',
    cpp: 'cpp',
    cs: 'csharp'
  }
  return map[ext] ?? ''
}

function fileToUploadPayload(file: File): Promise<{
  name: string
  mimeType: string
  kind: 'text' | 'image'
  sizeBytes: number
  data: string
}> {
  const isImage = file.type.startsWith('image/') && !file.name.toLowerCase().endsWith('.svg')
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`))
    if (isImage) {
      reader.onload = () => {
        const res = String(reader.result ?? '')
        const comma = res.indexOf(',')
        const base64 = comma >= 0 ? res.slice(comma + 1) : res
        resolve({
          name: file.name,
          mimeType: file.type || 'image/png',
          kind: 'image',
          sizeBytes: file.size,
          data: base64
        })
      }
      reader.readAsDataURL(file)
    } else {
      reader.onload = () => {
        resolve({
          name: file.name,
          mimeType: file.type || 'text/plain',
          kind: 'text',
          sizeBytes: file.size,
          data: String(reader.result ?? '')
        })
      }
      reader.readAsText(file)
    }
  })
}

export function DocumentsView() {
  const setSection = useAppStore((s) => s.setSection)
  const openConversation = useAppStore((s) => s.openConversation)
  const startConversation = useAppStore((s) => s.startConversation)
  const sendChatMessage = useAppStore((s) => s.sendChatMessage)
  const chatTarget = useAppStore((s) => s.chatTarget)
  const comparisonRuns = useAppStore((s) => s.comparisonRuns)
  const selectComparisonRun = useAppStore((s) => s.selectComparisonRun)
  const selectAgent = useAppStore((s) => s.selectAgent)
  const openAgentRun = useAppStore((s) => s.openAgentRun)
  const pushToast = useAppStore((s) => s.pushToast)

  const [items, setItems] = useState<WorkspaceDocumentItemDTO[]>([])
  const [loadingList, setLoadingList] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<WorkspaceDocumentDetailDTO | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  const [tab, setTab] = useState<DocFilterTab>('all')
  const [query, setQuery] = useState('')
  const [dragging, setDragging] = useState(false)

  const [editing, setEditing] = useState(false)
  const [editContent, setEditContent] = useState('')
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [renderMarkdownPreview, setRenderMarkdownPreview] = useState(true)

  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const loadList = useCallback(
    async (preferId?: string | null) => {
      setLoadingList(true)
      try {
        const list = await ipcInvoke('documents:list')
        setItems(list)
        setSelectedId((prev) => {
          const target = preferId !== undefined ? preferId : prev
          if (target && list.some((i) => i.id === target)) return target
          return list[0]?.id ?? null
        })
      } catch (e) {
        pushToast('error', (e as Error).message)
      } finally {
        setLoadingList(false)
      }
    },
    [pushToast]
  )

  useEffect(() => {
    void loadList()
  }, [loadList])

  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      setEditing(false)
      return
    }
    let cancelled = false
    setLoadingDetail(true)
    setEditing(false)
    void (async () => {
      try {
        const d = await ipcInvoke('documents:get', { id: selectedId })
        if (!cancelled) {
          setDetail(d)
          setEditContent(d.kind === 'text' && d.data ? d.data : '')
        }
      } catch (e) {
        if (!cancelled) {
          setDetail(null)
          pushToast('error', (e as Error).message)
        }
      } finally {
        if (!cancelled) setLoadingDetail(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [selectedId, pushToast])

  const counts = useMemo(() => {
    let uploaded = 0
    let modified = 0
    for (const i of items) {
      if (i.category === 'uploaded') uploaded++
      if (i.category === 'modified') modified++
    }
    return { all: items.length, uploaded, modified }
  }, [items])

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((i) => {
      if (tab === 'uploaded' && i.category !== 'uploaded') return false
      if (tab === 'modified' && i.category !== 'modified') return false
      if (!q) return true
      return (
        i.name.toLowerCase().includes(q) ||
        i.originTitle.toLowerCase().includes(q) ||
        (i.filePath ?? '').toLowerCase().includes(q) ||
        (i.modifiedByLabel ?? '').toLowerCase().includes(q)
      )
    })
  }, [items, tab, query])

  const handleUploadFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files)
    if (arr.length === 0) return
    let lastCreatedId: string | null = null
    let uploadedCount = 0
    for (const f of arr) {
      if (f.size > 10 * 1024 * 1024) {
        pushToast('error', `"${f.name}" exceeds the 10 MB document upload limit.`)
        continue
      }
      try {
        const payload = await fileToUploadPayload(f)
        const created = await ipcInvoke('documents:upload', payload)
        lastCreatedId = created.id
        uploadedCount++
      } catch (e) {
        pushToast('error', (e as Error).message)
      }
    }
    if (uploadedCount > 0) {
      pushToast('ok', `Uploaded ${uploadedCount} document${uploadedCount > 1 ? 's' : ''}`)
      await loadList(lastCreatedId)
    }
  }

  const handleSaveEdits = async () => {
    if (!detail) return
    setSaving(true)
    try {
      const updated = await ipcInvoke('documents:saveContent', {
        id: detail.id,
        content: editContent
      })
      setDetail(updated)
      setEditing(false)
      pushToast('ok', `Saved changes to "${updated.name}"`)
      await loadList(updated.id)
    } catch (e) {
      pushToast('error', (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteLibraryDoc = async (doc: WorkspaceDocumentDetailDTO) => {
    try {
      await ipcInvoke('documents:delete', { id: doc.id })
      pushToast('info', `Removed "${doc.name}" from Documents Library`)
      await loadList(null)
    } catch (e) {
      pushToast('error', (e as Error).message)
    }
  }

  const handleOpenExternal = async (revealInFolder = false) => {
    if (!detail) return
    try {
      const res = await ipcInvoke('documents:openOnComputer', {
        id: detail.id,
        revealInFolder
      })
      if (!res.ok) {
        pushToast('error', res.message)
      }
    } catch (e) {
      pushToast('error', (e as Error).message)
    }
  }

  const handleJumpToOrigin = async () => {
    if (!detail || !detail.linkedContainerId) return
    try {
      if (detail.sourceKind === 'chat') {
        await openConversation(detail.linkedContainerId)
        setSection('chat')
      } else if (detail.sourceKind === 'agent') {
        if (detail.linkedAgentId) {
          await selectAgent(detail.linkedAgentId)
        }
        await openAgentRun(detail.linkedContainerId)
        setSection('agents')
      } else if (detail.sourceKind === 'arena') {
        const matched =
          comparisonRuns.find((r) => r.id === detail.linkedContainerId) ??
          (await ipcInvoke('comparison:get', { id: detail.linkedContainerId }))
        selectComparisonRun(matched)
        setSection('compare')
      }
    } catch (e) {
      pushToast('error', (e as Error).message)
    }
  }

  const handleDiscussInNewChat = async () => {
    if (!detail || detail.data === null || detail.kind === 'binary') return
    if (!chatTarget.configId || !chatTarget.modelId) {
      pushToast('error', 'Select or connect an AI model first.')
      return
    }
    try {
      const conv = await startConversation({ title: `Review ${detail.name}` })
      setSection('chat')
      void sendChatMessage({
        conversationId: conv.id,
        configId: chatTarget.configId,
        modelId: chatTarget.modelId,
        content: `Please review the attached file \`${detail.name}\` and summarize its structure and key details.`,
        attachments: [
          {
            name: detail.name,
            mimeType: detail.mimeType,
            kind: detail.kind,
            sizeBytes: detail.sizeBytes,
            data: detail.data
          }
        ]
      })
    } catch (e) {
      pushToast('error', (e as Error).message)
    }
  }

  const handleDownload = () => {
    if (!detail || detail.data === null) return
    let blob: Blob
    if (detail.kind === 'image') {
      const bin = atob(detail.data)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      blob = new Blob([bytes], { type: detail.mimeType })
    } else {
      blob = new Blob([detail.data], { type: `${detail.mimeType};charset=utf-8` })
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = detail.name
    a.click()
    URL.revokeObjectURL(url)
  }

  const canEditInline = Boolean(
    detail &&
      detail.kind === 'text' &&
      detail.existsOnDisk &&
      !detail.truncated &&
      (detail.sourceKind === 'library' || detail.sourceKind === 'agent')
  )

  const isMarkdownDoc = Boolean(
    detail && /\.(md|markdown)$/i.test(detail.name) && detail.kind === 'text'
  )

  return (
    <div
      className="relative flex h-full min-h-0 flex-col bg-[var(--bg-canvas)]"
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (e.dataTransfer.files?.length) {
          void handleUploadFiles(e.dataTransfer.files)
        }
      }}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-50 flex flex-col items-center justify-center gap-2 rounded-[10px] border-2 border-dashed border-[var(--accent)] bg-[var(--bg-canvas)]/90 backdrop-blur-xs">
          <Upload className="h-7 w-7 text-[var(--accent)]" />
          <div className="text-[13.5px] font-semibold text-[var(--fg-primary)]">
            Drop files or images to add to Documents
          </div>
          <div className="text-[11.5px] text-[var(--fg-muted)]">
            Supports code, HTML, Markdown, JSON, CSV, text, and images up to 10 MB
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/gif,.txt,.md,.markdown,.json,.csv,.ts,.tsx,.js,.jsx,.py,.rs,.go,.java,.c,.cpp,.h,.cs,.html,.htm,.css,.sql,.yaml,.yml,.toml,.xml,.svg,.sh,.ps1,.log"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleUploadFiles(e.target.files)
          e.target.value = ''
        }}
      />

      {/* Top Header Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/55 px-5 py-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-[15px] font-semibold tracking-tight text-[var(--fg-primary)]">
              Documents &amp; Workspace Files
            </h1>
            <Badge tone="accent">{counts.all} total</Badge>
          </div>
          <p className="text-[11.5px] text-[var(--fg-muted)]">
            All files uploaded by you across Chats, Arena &amp; Library alongside files created or modified by Agents.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void loadList()}
            title="Refresh documents and disk states"
          >
            <RefreshCw className={clsx('h-3.25 w-3.25', loadingList && 'animate-spin')} />
            Refresh
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => fileInputRef.current?.click()}
          >
            <Plus className="h-3.5 w-3.5" />
            Upload Document
          </Button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Pane: Filter Tabs + Search + Document List */}
        <aside className="flex w-84 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/45">
          <div className="space-y-2 border-b border-[var(--border-hairline)] p-3">
            {/* Filter Segmented Tabs */}
            <div className="grid grid-cols-3 gap-1 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.75 text-[11px]">
              {(
                [
                  { id: 'all', label: `All (${counts.all})` },
                  { id: 'uploaded', label: `Uploaded (${counts.uploaded})` },
                  { id: 'modified', label: `Modified (${counts.modified})` }
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={clsx(
                    'rounded-[5px] px-2 py-1 font-medium transition-colors cursor-pointer truncate',
                    tab === t.id
                      ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                      : 'text-[var(--fg-muted)] hover:text-[var(--fg-secondary)]'
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.25 w-3.25 -translate-y-1/2 text-[var(--fg-muted)]" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search filename, folder, chat, agent…"
                className="h-7.5 pl-7.5 text-[11.5px]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {/* Scrollable List */}
          <div className="flex-1 overflow-y-auto p-2">
            {loadingList && items.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-[var(--fg-muted)]">
                <Spinner />
                <span>Scanning documents…</span>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="space-y-2.5 px-3 py-10 text-center">
                <FileText className="mx-auto h-6 w-6 text-[var(--fg-faint)]" />
                <div className="text-[12.5px] font-medium text-[var(--fg-secondary)]">
                  {items.length === 0
                    ? 'No uploaded or modified documents yet'
                    : 'No documents match your filter'}
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--fg-muted)]">
                  Upload files here, attach files in <strong>AI Chat</strong>, or have an{' '}
                  <strong>Agent</strong> create or edit files in a workspace folder—everything appears here automatically.
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                {filteredItems.map((item) => {
                  const active = item.id === selectedId
                  const Icon =
                    item.kind === 'image'
                      ? FileImage
                      : item.category === 'modified'
                        ? FilePenLine
                        : FileCode2
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={clsx(
                        'flex w-full flex-col gap-1 rounded-[7px] border px-2.5 py-2 text-left transition-colors cursor-pointer',
                        active
                          ? 'border-[var(--accent)]/45 bg-[var(--bg-active)]'
                          : 'border-transparent hover:bg-[var(--bg-hover)]'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.75">
                          <Icon
                            className={clsx(
                              'h-3.5 w-3.5 shrink-0',
                              item.category === 'modified'
                                ? 'text-[var(--violet)]'
                                : 'text-[var(--accent)]'
                            )}
                          />
                          <span className="truncate text-[12.5px] font-medium text-[var(--fg-primary)]">
                            {item.name}
                          </span>
                        </div>
                        <Badge tone={item.category === 'modified' ? 'violet' : 'ok'}>
                          {item.category === 'modified'
                            ? item.lastAction === 'patched'
                              ? 'Patched'
                              : 'Modified'
                            : 'Uploaded'}
                        </Badge>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--fg-muted)]">
                        <span className="inline-flex min-w-0 items-center gap-1 truncate">
                          {item.sourceKind === 'chat' && <MessageSquare className="h-2.75 w-2.75 shrink-0" />}
                          {item.sourceKind === 'agent' && <Bot className="h-2.75 w-2.75 shrink-0" />}
                          {item.sourceKind === 'arena' && <Columns2 className="h-2.75 w-2.75 shrink-0" />}
                          <span className="truncate">{item.originTitle}</span>
                        </span>
                        <span className="shrink-0 font-mono tabular-nums">
                          {formatBytes(item.sizeBytes)} · <RelativeAge timestamp={item.updatedAt} />
                        </span>
                      </div>

                      {!item.existsOnDisk && (
                        <span className="text-[10px] text-[var(--warn)]">
                          Missing on disk (moved or deleted)
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </aside>

        {/* Right Pane: Document Inspector, Actions & Live Content / Editor */}
        <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {loadingDetail ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-[12.5px] text-[var(--fg-muted)]">
              <Spinner />
              <span>Loading document…</span>
            </div>
          ) : !detail ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <Upload className="h-8 w-8 text-[var(--fg-faint)]" />
              <div className="text-[13.5px] font-medium text-[var(--fg-secondary)]">
                Select a document to inspect or drag &amp; drop files anywhere
              </div>
              <Button size="xs" variant="secondary" onClick={() => fileInputRef.current?.click()}>
                <Plus className="h-3.25 w-3.25" />
                Choose Files to Upload
              </Button>
            </div>
          ) : (
            <>
              {/* Inspector Action Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/40 px-5 py-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate font-mono text-[14px] font-semibold text-[var(--fg-primary)]">
                      {detail.name}
                    </h2>
                    <Badge tone={detail.category === 'modified' ? 'violet' : 'ok'}>
                      {detail.category === 'modified'
                        ? detail.editCount > 1
                          ? `${detail.lastAction === 'patched' ? 'Patched' : 'Modified'} · ${detail.editCount}×`
                          : detail.lastAction === 'patched'
                            ? 'Patched'
                            : 'Created / Modified'
                        : 'Uploaded'}
                    </Badge>
                    <span className="font-mono text-[11px] text-[var(--fg-muted)]">
                      {formatBytes(detail.sizeBytes)} · {detail.mimeType}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--fg-muted)]">
                    <span>
                      Origin: <strong className="font-medium text-[var(--fg-secondary)]">{detail.originTitle}</strong>
                    </span>
                    {detail.modifiedByLabel && (
                      <span>
                        By: <strong className="font-medium text-[var(--fg-secondary)]">{detail.modifiedByLabel}</strong>
                      </span>
                    )}
                    {detail.filePath && (
                      <span className="truncate font-mono text-[10.5px]" title={detail.filePath}>
                        {detail.filePath}
                      </span>
                    )}
                  </div>
                </div>

                {/* Toolbar Buttons */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {detail.linkedContainerId && (
                    <Button size="xs" variant="secondary" onClick={() => void handleJumpToOrigin()}>
                      <ArrowUpRight className="h-3.25 w-3.25" />
                      {detail.sourceKind === 'chat'
                        ? 'Open Chat'
                        : detail.sourceKind === 'agent'
                          ? 'Open Agent Session'
                          : 'Open Arena'}
                    </Button>
                  )}

                  {detail.existsOnDisk && (detail.filePath || detail.data !== null) && (
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleOpenExternal(false)}
                      title="Open file in your default desktop app or browser"
                    >
                      <ExternalLink className="h-3.25 w-3.25" />
                      Open File
                    </Button>
                  )}

                  {detail.filePath && detail.existsOnDisk && (
                    <IconButton
                      size="sm"
                      title="Show in Explorer / Finder"
                      onClick={() => void handleOpenExternal(true)}
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </IconButton>
                  )}

                  {detail.data !== null && detail.kind !== 'binary' && (
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => void handleDiscussInNewChat()}
                      title="Start a new AI Chat conversation with this document attached"
                    >
                      <MessageSquarePlus className="h-3.25 w-3.25" />
                      Ask AI
                    </Button>
                  )}

                  {isMarkdownDoc && !editing && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setRenderMarkdownPreview((v) => !v)}
                    >
                      {renderMarkdownPreview ? 'Raw Source' : 'Rendered'}
                    </Button>
                  )}

                  {canEditInline && !editing && (
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => {
                        setEditContent(detail.data ?? '')
                        setEditing(true)
                      }}
                    >
                      <Edit3 className="h-3.25 w-3.25" />
                      Edit
                    </Button>
                  )}

                  {editing && (
                    <>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          setEditing(false)
                          setEditContent(detail.data ?? '')
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={saving}
                        onClick={() => void handleSaveEdits()}
                      >
                        <Save className="h-3.25 w-3.25" />
                        {saving ? 'Saving…' : 'Save'}
                      </Button>
                    </>
                  )}

                  {detail.kind === 'text' && detail.data !== null && !editing && (
                    <IconButton
                      size="sm"
                      title="Copy file content"
                      onClick={() => {
                        void navigator.clipboard.writeText(detail.data ?? '')
                        setCopied(true)
                        setTimeout(() => setCopied(false), 1500)
                      }}
                    >
                      {copied ? (
                        <Check className="h-3.5 w-3.5 text-[var(--ok)]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </IconButton>
                  )}

                  {detail.data !== null && (
                    <IconButton
                      size="sm"
                      title="Download copy"
                      onClick={handleDownload}
                    >
                      <Download className="h-3.5 w-3.5" />
                    </IconButton>
                  )}

                  {detail.sourceKind === 'library' && (
                    <IconButton
                      size="sm"
                      title="Delete from Documents Library"
                      onClick={() => void handleDeleteLibraryDoc(detail)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                    </IconButton>
                  )}
                </div>
              </div>

              {/* Content Body */}
              <div className="flex-1 overflow-y-auto p-5">
                {!detail.existsOnDisk ? (
                  <div className="rounded-[8px] border border-[var(--warn)]/40 bg-[var(--warn-soft)] p-4 text-[12.5px] text-[var(--warn)]">
                    This workspace file was moved or deleted from disk ({detail.filePath}).
                  </div>
                ) : editing ? (
                  <textarea
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    spellCheck={false}
                    className="lokos-code h-full min-h-[420px] w-full resize-none rounded-[8px] border border-[var(--border-focus)] bg-[var(--bg-code)] p-4 font-mono leading-[1.6] text-[var(--fg-primary)] focus:outline-none"
                  />
                ) : detail.kind === 'image' && detail.data ? (
                  <div className="flex flex-col items-center justify-center rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <img
                      src={`data:${detail.mimeType};base64,${detail.data}`}
                      alt={detail.name}
                      className="max-h-[70vh] max-w-full rounded-[6px] object-contain"
                    />
                  </div>
                ) : detail.kind === 'text' && detail.data !== null ? (
                  <div className="mx-auto max-w-4xl">
                    {detail.truncated && (
                      <div className="mb-3 rounded-[7px] border border-[var(--warn)]/35 bg-[var(--warn-soft)] px-3 py-1.5 text-[11.5px] text-[var(--warn)]">
                        Showing first 512 KB preview of large file. Click <strong>Open File</strong> to view the full file externally.
                      </div>
                    )}
                    {isMarkdownDoc && renderMarkdownPreview ? (
                      <div className="rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
                        <MarkdownMessage content={detail.data} />
                      </div>
                    ) : (
                      <MarkdownMessage
                        content={`\`\`\`${languageFromFilename(detail.name)}\n${detail.data.replace(/\`\`\`/g, '\\`\\`\\`')}\n\`\`\``}
                      />
                    )}
                  </div>
                ) : (
                  <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 text-[12.5px] text-[var(--fg-muted)]">
                    Binary file ({formatBytes(detail.sizeBytes)}). Click <strong>Open File</strong> above to open it on your computer.
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
