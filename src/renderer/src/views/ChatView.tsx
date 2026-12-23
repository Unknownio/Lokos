import { formatUsd } from '@shared/model-pricing'
import type {
  MessageAttachmentInput,
  MessageDTO,
  WorkspaceFileIndexStatusDTO
} from '@shared/types'
import clsx from 'clsx'
import {
  AlertTriangle,
  ArrowUp,
  BookOpen,
  Bot,
  Check,
  Cloud,
  Copy,
  Edit3,
  FileCode2,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  Mic,
  MicOff,
  Minimize2,
  Paperclip,
  PlugZap,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Star,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MarkdownMessage } from '../components/MarkdownMessage'
import { WorkspaceFileMapModal } from '../components/WorkspaceFileMapModal'
import {
  Badge,
  Button,
  IconButton,
  ProviderGlyph,
  RelativeAge,
  Spinner,
  formatRelativeTime
} from '../components/ui'
import { ipcInvoke, ipcOn } from '../lib/ipc-client'
import {
  beginStreamingSpeech,
  getActiveStreamingSpeech,
  speakText,
  startVoiceCapture,
  stopSpeaking,
  useTtsPlayback,
  type ActiveVoiceSession
} from '../lib/voice'
import { useAppStore } from '../store/app-store'
import { RoutingDecisionInspector } from './ComparisonView'

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

async function readPickedFile(file: File): Promise<MessageAttachmentInput> {
  if (file.size > 10 * 1024 * 1024) {
    throw new Error(`“${file.name}” exceeds the 10 MB attachment limit.`)
  }
  if (IMAGE_MIMES.has(file.type)) {
    const dataBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const res = String(reader.result ?? '')
        const comma = res.indexOf(',')
        resolve(comma >= 0 ? res.slice(comma + 1) : res)
      }
      reader.onerror = () => reject(new Error(`Could not read image ${file.name}`))
      reader.readAsDataURL(file)
    })
    return {
      name: file.name,
      mimeType: file.type,
      kind: 'image',
      sizeBytes: file.size,
      data: dataBase64
    }
  }

  const text = await file.text()
  if (text.includes('\u0000')) {
    throw new Error(
      `“${file.name}” appears to be a binary file. Attach images or text/code files (PDF/DOCX extraction arrives in Phase 5 Documents).`
    )
  }
  return {
    name: file.name,
    mimeType: file.type || 'text/plain',
    kind: 'text',
    sizeBytes: file.size,
    data: text
  }
}

const STARTER_PROMPTS = [
  {
    title: 'Design modular architecture',
    prompt: 'Design a clean, strongly typed event-driven state machine in TypeScript with edge-case tests.'
  },
  {
    title: 'Audit security boundary',
    prompt: 'List the highest-priority SSRF and IPC security invariants to verify in an Electron desktop app.'
  },
  {
    title: 'Analyze trade-offs',
    prompt: 'Compare local quantized GGUF inference vs. frontier cloud APIs across latency, privacy, and reasoning.'
  }
]

export function ChatView() {
  const providers = useAppStore((s) => s.providers)
  const registryModels = useAppStore((s) => s.registryModels)
  const prompts = useAppStore((s) => s.prompts)
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const activeConversation = useAppStore((s) => s.activeConversation)
  const activeStreams = useAppStore((s) => s.activeStreams)
  const queuedChatMessages = useAppStore((s) => s.queuedChatMessages)
  const chatTarget = useAppStore((s) => s.chatTarget)
  const setChatTarget = useAppStore((s) => s.setChatTarget)
  const startConversation = useAppStore((s) => s.startConversation)
  const updateConversation = useAppStore((s) => s.updateConversation)
  const sendChatMessage = useAppStore((s) => s.sendChatMessage)
  const editChatMessage = useAppStore((s) => s.editChatMessage)
  const regenerateChatTurn = useAppStore((s) => s.regenerateChatTurn)
  const cancelChatStream = useAppStore((s) => s.cancelChatStream)
  const enqueueChatMessage = useAppStore((s) => s.enqueueChatMessage)
  const removeQueuedChatMessage = useAppStore((s) => s.removeQueuedChatMessage)
  const clearQueuedChatMessages = useAppStore((s) => s.clearQueuedChatMessages)
  const sendQueuedChatMessageNow = useAppStore((s) => s.sendQueuedChatMessageNow)
  const compactConversation = useAppStore((s) => s.compactConversation)
  const clearConversationCompaction = useAppStore((s) => s.clearConversationCompaction)
  const compactingConversationId = useAppStore((s) => s.compactingConversationId)
  const attachFolderToChat = useAppStore((s) => s.attachFolderToChat)
  const removeFolderFromChat = useAppStore((s) => s.removeFolderFromChat)
  const openFolderInCodingAgent = useAppStore((s) => s.openFolderInCodingAgent)
  const setSection = useAppStore((s) => s.setSection)
  const toggleContextPanel = useAppStore((s) => s.toggleContextPanel)
  const mcpServers = useAppStore((s) => s.mcpServers)
  const setMcpModalOpen = useAppStore((s) => s.setMcpModalOpen)
  const pushToast = useAppStore((s) => s.pushToast)

  const connectedMcpToolCount = useMemo(
    () =>
      mcpServers.reduce(
        (acc, srv) =>
          acc +
          (srv.enabled && srv.status === 'connected'
            ? srv.tools.length + (srv.resources.length > 0 ? 1 : 0)
            : 0),
        0
      ),
    [mcpServers]
  )

  const [composerText, setComposerText] = useState('')
  const [draftSystemPrompt, setDraftSystemPrompt] = useState('')
  const [selectedPromptId, setSelectedPromptId] = useState<string>('')
  const [promptMenuOpen, setPromptMenuOpen] = useState(false)
  const [folderMenuOpen, setFolderMenuOpen] = useState(false)
  const [voiceRecording, setVoiceRecording] = useState(false)
  const [voiceTranscribing, setVoiceTranscribing] = useState(false)
  const [attachments, setAttachments] = useState<MessageAttachmentInput[]>([])
  const [draggingFiles, setDraggingFiles] = useState(false)

  // Inline user turn editing
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editingMsgText, setEditingMsgText] = useState('')
  const [compactedExpanded, setCompactedExpanded] = useState(false)

  const voiceRef = useRef<ActiveVoiceSession | null>(null)

  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const threadEndRef = useRef<HTMLDivElement | null>(null)

  const enabledProviders = useMemo(() => providers.filter((p) => p.enabled), [providers])
  const currentStream = activeConversation
    ? activeStreams[activeConversation.id] ?? null
    : null
  const queuedForChat = activeConversation
    ? queuedChatMessages[activeConversation.id] ?? []
    : []

  const isAuto = chatTarget.configId === 'auto' || chatTarget.modelId === 'auto'
  const selectedProvider = useMemo(
    () => (isAuto ? null : providers.find((p) => p.id === chatTarget.configId) ?? null),
    [isAuto, providers, chatTarget.configId]
  )
  const selectedRegistryModel = useMemo(
    () =>
      isAuto
        ? null
        : registryModels.find(
            (m) => m.configId === chatTarget.configId && m.modelId === chatTarget.modelId
          ) ?? null,
    [isAuto, registryModels, chatTarget]
  )

  const favoriteOrRecentModels = useMemo(() => {
    const eligible = registryModels.filter(
      (m) => !m.hidden && m.providerEnabled && m.type !== 'embedding' && m.type !== 'image'
    )
    const favs = eligible.filter((m) => m.favorite)
    return (favs.length > 0 ? favs : eligible).slice(0, 5)
  }, [registryModels])

  // Auto-resize composer textarea cleanly
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(220, Math.max(44, el.scrollHeight))}px`
  }, [composerText])

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activeConversation?.messages.length, currentStream?.text])

  const handleFilesAdded = async (files: FileList | File[]) => {
    const added: MessageAttachmentInput[] = []
    for (const f of Array.from(files)) {
      try {
        added.push(await readPickedFile(f))
      } catch (e) {
        pushToast('error', (e as Error).message)
      }
    }
    if (added.length > 0) setAttachments((prev) => [...prev, ...added].slice(0, 16))
  }

  const handleAttachFolderSnapshot = async () => {
    setFolderMenuOpen(false)
    try {
      const snap = await ipcInvoke('agents:snapshotFolder', {})
      if (!snap) return
      const bytes = new TextEncoder().encode(snap.summaryMarkdown).length
      setAttachments((prev) =>
        [
          ...prev,
          {
            name: `${snap.folderName}-workspace.md`,
            mimeType: 'text/markdown',
            kind: 'text' as const,
            sizeBytes: bytes,
            data: snap.summaryMarkdown
          }
        ].slice(0, 16)
      )
      pushToast('ok', `Attached folder overview for “${snap.folderName}” (${snap.fileCount} files)`)
    } catch (e) {
      pushToast('error', (e as Error).message)
    }
  }

  // Per-Chat Isolated Working Folders & $0 File Map state
  const chatFolders = activeConversation?.workspaceFolders ?? []
  const [chatFileMaps, setChatFileMaps] = useState<WorkspaceFileIndexStatusDTO[]>([])
  const [chatFileMapBuilding, setChatFileMapBuilding] = useState(false)
  const [chatFileMapProgress, setChatFileMapProgress] = useState<string | null>(null)
  const [chatFileMapOpen, setChatFileMapOpen] = useState(false)

  const refreshChatFileMaps = useCallback(async () => {
    if (!activeConversation?.id || chatFolders.length === 0) {
      setChatFileMaps([])
      return
    }
    try {
      const maps = await ipcInvoke('agents:fileMap:get', {
        scopeType: 'conversation',
        scopeId: activeConversation.id
      })
      setChatFileMaps(maps)
    } catch {
      // ignore
    }
  }, [activeConversation?.id, chatFolders.join('|')])

  useEffect(() => {
    void refreshChatFileMaps()
  }, [refreshChatFileMaps])

  useEffect(() => {
    const off = ipcOn('agents:fileMapProgress', (p) => {
      if (p.requestId.startsWith('chatfmap_')) {
        setChatFileMapProgress(`${p.completed}/${p.total} files · ${p.modelLabel}`)
      }
    })
    return () => off()
  }, [])

  const handleBuildChatFileMap = async (force = false, explicitConvId?: string) => {
    const cid = explicitConvId ?? activeConversation?.id
    if (!cid || chatFileMapBuilding) return
    setChatFileMapBuilding(true)
    setChatFileMapProgress('Indexing folder at $0…')
    try {
      const reqId = `chatfmap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      const updated = await ipcInvoke('agents:fileMap:build', {
        requestId: reqId,
        scopeType: 'conversation',
        scopeId: cid,
        force
      })
      setChatFileMaps(updated)
    } catch (e) {
      pushToast('error', (e as Error).message)
    } finally {
      setChatFileMapBuilding(false)
      setChatFileMapProgress(null)
    }
  }

  const handleClearChatFileMap = async (folderPath?: string) => {
    if (!activeConversation?.id || chatFileMapBuilding) return
    try {
      const updated = await ipcInvoke('agents:fileMap:clear', {
        scopeType: 'conversation',
        scopeId: activeConversation.id,
        folderPath
      })
      setChatFileMaps(updated)
      pushToast('info', 'Cleared isolated file map for this chat')
    } catch (e) {
      pushToast('error', (e as Error).message)
    }
  }

  const handleAttachWorkingFolderToChat = async () => {
    setFolderMenuOpen(false)
    const picked = await attachFolderToChat()
    if (!picked) return
    const cid = useAppStore.getState().activeConversation?.id
    if (cid) {
      void handleBuildChatFileMap(false, cid)
    }
  }

  const chatMapTotals = useMemo(() => {
    const indexed = chatFileMaps.reduce((s, m) => s + m.indexedCount, 0)
    const eligible = chatFileMaps.reduce((s, m) => s + m.totalEligibleCount, 0)
    const entries = chatFileMaps.reduce((s, m) => s + m.entries.length, 0)
    return { indexed, eligible, entries }
  }, [chatFileMaps])

  const toggleChatVoice = async () => {
    if (voiceRecording && voiceRef.current) {
      const sess = voiceRef.current
      voiceRef.current = null
      setVoiceRecording(false)
      setVoiceTranscribing(true)
      try {
        const spoken = await sess.stopAndTranscribe()
        if (spoken) {
          setComposerText((prev) => (prev ? `${prev} ${spoken}` : spoken))
        }
      } catch (e) {
        pushToast('error', (e as Error).message)
      } finally {
        setVoiceTranscribing(false)
      }
      return
    }
    try {
      const sttPref = settings.sttProviderId || 'auto'
      const preferred =
        sttPref !== 'auto' && sttPref !== 'webspeech'
          ? sttPref
          : chatTarget.configId && chatTarget.configId !== 'auto'
            ? chatTarget.configId
            : settings.defaultConfigId
      const sess = await startVoiceCapture({
        preferredConfigId: preferred,
        webspeechOnly: sttPref === 'webspeech',
        onInterimText: (txt) => setComposerText(txt)
      })
      voiceRef.current = sess
      setVoiceRecording(true)
    } catch (e) {
      pushToast('error', `Microphone error: ${(e as Error).message}`)
    }
  }

  const handleSelectPromptTemplate = async (promptId: string) => {
    setSelectedPromptId(promptId)
    setPromptMenuOpen(false)
    const tpl = prompts.find((p) => p.id === promptId)
    const content = tpl?.content ?? ''
    if (activeConversation) {
      await updateConversation(activeConversation.id, { systemPrompt: content })
      pushToast('ok', tpl ? `Applied system prompt “${tpl.title}”` : 'Cleared system prompt')
    } else {
      setDraftSystemPrompt(content)
    }
  }

  const handleSend = async () => {
    if (!composerText.trim() && attachments.length === 0) return
    if (currentStream && activeConversation) {
      enqueueChatMessage(activeConversation.id, {
        content: composerText,
        attachments
      })
      setComposerText('')
      setAttachments([])
      return
    }
    if (!chatTarget.configId || !chatTarget.modelId.trim()) {
      pushToast('error', 'Select or connect a model first.')
      return
    }
    let conv = activeConversation
    if (!conv) {
      conv = await startConversation({
        configId: chatTarget.configId,
        modelId: chatTarget.modelId.trim(),
        systemPrompt: draftSystemPrompt
      })
      setDraftSystemPrompt('')
      setSelectedPromptId('')
    }
    const text = composerText
    const atts = attachments
    setComposerText('')
    setAttachments([])
    await sendChatMessage({
      conversationId: conv.id,
      configId: chatTarget.configId,
      modelId: chatTarget.modelId.trim(),
      content: text,
      attachments: atts
    })
  }

  const hasImageAttachment = attachments.some((a) => a.kind === 'image')
  const visionUnsupported =
    !isAuto && hasImageAttachment && selectedRegistryModel?.capabilities.vision === false

  const isEmptyThread = !activeConversation || activeConversation.messages.length === 0
  const isCompactingThisChat = Boolean(
    activeConversation && compactingConversationId === activeConversation.id
  )
  const wireTokenStats = useMemo(() => {
    if (!activeConversation) return { rawTokens: 0, activeWireTokens: 0 }
    const cutoff =
      activeConversation.compactedSummary && activeConversation.compactedUpToSeq !== null
        ? activeConversation.compactedUpToSeq
        : 0
    let rawChars = 0
    let uncompactedChars = 0
    for (const m of activeConversation.messages) {
      const c = m.content.length + m.attachments.reduce((s, a) => s + (a.kind === 'text' ? a.data.length : 1000), 0)
      rawChars += c
      if (m.seq > cutoff) uncompactedChars += c
    }
    const rawTokens = Math.ceil(rawChars / 4)
    const activeWireTokens =
      cutoff > 0
        ? Math.ceil(((activeConversation.compactedSummary?.length ?? 0) + uncompactedChars) / 4)
        : rawTokens
    return { rawTokens, activeWireTokens }
  }, [activeConversation])
  const activeSystemPromptLabel = useMemo(() => {
    const raw = activeConversation ? activeConversation.systemPrompt : draftSystemPrompt
    if (!raw.trim()) return null
    const matched = prompts.find((p) => p.content.trim() === raw.trim())
    return matched ? matched.title : 'Custom instructions'
  }, [activeConversation, draftSystemPrompt, prompts])

  const composerElement = (
    <div className="w-full space-y-2">
      {visionUnsupported && (
        <div className="flex items-center gap-2 rounded-[7px] border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3 py-1.5 text-[12px] text-[var(--danger)]">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>
            <strong>{chatTarget.modelId}</strong> does not support image inputs. Switch to a vision model or Auto Router.
          </span>
        </div>
      )}

      {/* Pending attachments bar */}
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {attachments.map((att, idx) => (
            <div
              key={`${att.name}-${idx}`}
              className="flex items-center gap-2 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px]"
            >
              {att.kind === 'image' ? (
                <img
                  src={`data:${att.mimeType};base64,${att.data}`}
                  alt={att.name}
                  className="h-6 w-6 rounded-[4px] object-cover"
                />
              ) : (
                <FileCode2 className="h-3.5 w-3.5 text-[var(--accent)]" />
              )}
              <span className="max-w-44 truncate font-mono text-[11px] text-[var(--fg-primary)]">
                {att.name}
              </span>
              <span className="text-[10.5px] text-[var(--fg-muted)]">
                {(att.sizeBytes / 1024).toFixed(1)}KB
              </span>
              <button
                type="button"
                onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                className="text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Per-Chat Scoped Working Folders & Isolated $0 File Map Bar */}
      {chatFolders.length > 0 && (
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
          {chatFolders.map((folder) => {
            const base = folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder
            return (
              <span
                key={folder}
                title={`Attached to this chat only: ${folder}`}
                className="inline-flex h-6.5 items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono text-[var(--fg-primary)]"
              >
                <FolderOpen className="h-3 w-3 text-[var(--accent)]" />
                <span>{base}</span>
                <button
                  type="button"
                  title="Remove folder from this chat"
                  onClick={() => void removeFolderFromChat(folder)}
                  className="text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )
          })}

          <div className="inline-flex h-6.5 items-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
            <button
              type="button"
              onClick={() => setChatFileMapOpen(true)}
              className="inline-flex h-full items-center gap-1.5 rounded-l-[6px] px-2.5 font-medium text-[var(--ok)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              {chatFileMapBuilding ? (
                <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
              ) : (
                <FileCode2 className="h-3 w-3 text-[var(--ok)]" />
              )}
              <span>
                {chatFileMapBuilding
                  ? (chatFileMapProgress ?? 'Mapping ($0)…')
                  : chatMapTotals.entries > 0
                    ? `Chat File Map · ${chatMapTotals.indexed}/${chatMapTotals.eligible}`
                    : 'Chat File Map ($0)'}
              </span>
            </button>
            <button
              type="button"
              disabled={chatFileMapBuilding}
              onClick={() => void handleBuildChatFileMap(false)}
              title="Sync modified files into this chat's isolated $0 file map"
              className="inline-flex h-full items-center border-l border-[var(--border-hairline)] px-1.5 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={clsx('h-2.75 w-2.75', chatFileMapBuilding && 'animate-spin')} />
            </button>
          </div>
        </div>
      )}

      {/* Queued Messages Strip (auto-dispatches FIFO when active stream completes) */}
      {activeConversation && queuedForChat.length > 0 && (
        <div className="rounded-[9px] border border-[var(--accent)]/35 bg-[var(--accent-soft)]/50 px-3 py-2 text-[11.5px]">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--fg-primary)]">
              Queued Messages ({queuedForChat.length}) — sends automatically when current reply finishes
            </span>
            {queuedForChat.length > 1 && (
              <button
                type="button"
                onClick={() => clearQueuedChatMessages(activeConversation.id)}
                className="text-[10.5px] font-medium text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
              >
                Clear queue
              </button>
            )}
          </div>
          <div className="space-y-1">
            {queuedForChat.map((q, idx) => (
              <div
                key={q.id}
                className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.25"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                    #{idx + 1}
                  </span>
                  <span className="truncate text-[12px] text-[var(--fg-primary)]">
                    {q.content.trim() || `(${q.attachments.length} attachment${q.attachments.length === 1 ? '' : 's'})`}
                  </span>
                  {q.attachments.length > 0 && q.content.trim() && (
                    <Badge tone="neutral">+{q.attachments.length} file</Badge>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void sendQueuedChatMessageNow(activeConversation.id, q.id)}
                    title="Interrupt current stream and send this message immediately"
                    className="rounded px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
                  >
                    Send Now
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const removed = removeQueuedChatMessage(activeConversation.id, q.id)
                      if (removed) {
                        setComposerText(removed.content)
                        setAttachments(removed.attachments)
                        textareaRef.current?.focus()
                      }
                    }}
                    title="Move back into composer to edit"
                    className="rounded px-1.5 py-0.5 text-[11px] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => removeQueuedChatMessage(activeConversation.id, q.id)}
                    title="Remove from queue"
                    className="rounded p-0.5 text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    <X className="h-3.25 w-3.25" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* IDE-Grade Message Composer Surface */}
      <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-colors focus-within:border-[var(--border-focus)]">
        <textarea
          ref={textareaRef}
          rows={1}
          value={composerText}
          onChange={(e) => setComposerText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void handleSend()
            }
          }}
          placeholder={
            enabledProviders.length === 0
              ? 'Connect a local or cloud AI provider to start…'
              : currentStream
                ? 'AI is responding — type & press Enter to queue your next message…'
                : isAuto
                  ? 'Ask anything — Auto Router will select the best model…'
                  : `Message ${chatTarget.modelId || selectedProvider?.name || 'model'}…`
          }
          className="block max-h-56 w-full resize-none bg-transparent px-3.5 pt-3 pb-1.5 text-[13.5px] leading-[1.55] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] focus:outline-none"
        />

        {/* Bottom Composer Control Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 pb-2 pt-1">
          <div className="flex flex-wrap items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,image/gif,.txt,.md,.markdown,.json,.csv,.ts,.tsx,.js,.jsx,.py,.rs,.go,.java,.c,.cpp,.h,.cs,.html,.css,.sql,.yaml,.yml,.toml,.xml,.sh,.ps1,.log"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void handleFilesAdded(e.target.files)
                e.target.value = ''
              }}
            />
            <IconButton
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              title="Attach files or images"
              aria-label="Attach files"
            >
              <Paperclip className="h-3.75 w-3.75" />
            </IconButton>

            {/* Attach Code Folder / Open in Coding Agent */}
            <div className="relative">
              <IconButton
                size="sm"
                active={folderMenuOpen}
                onClick={() => setFolderMenuOpen((v) => !v)}
                title="Add code folder to help with your project"
                aria-label="Add code folder"
              >
                <FolderPlus className="h-3.75 w-3.75" />
              </IconButton>

              {folderMenuOpen && (
                <div className="animate-popover absolute bottom-full left-0 z-40 mb-1.5 w-76 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-popover)] p-1.5 shadow-[var(--shadow-popover)]">
                  <button
                    type="button"
                    onClick={() => void handleAttachWorkingFolderToChat()}
                    className="flex w-full items-start gap-2.5 rounded-[6px] px-2.5 py-2 text-left hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <FileCode2 className="mt-0.5 h-3.75 w-3.75 shrink-0 text-[var(--ok)]" />
                    <div>
                      <div className="text-[12px] font-medium text-[var(--fg-primary)]">
                        Attach Working Folder to This Chat
                      </div>
                      <div className="text-[10.5px] text-[var(--fg-muted)]">
                        Scopes folder &amp; isolated $0 File Map to this chat only (not global)
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFolderMenuOpen(false)
                      void openFolderInCodingAgent()
                    }}
                    className="flex w-full items-start gap-2.5 rounded-[6px] px-2.5 py-2 text-left hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <Bot className="mt-0.5 h-3.75 w-3.75 shrink-0 text-[var(--accent)]" />
                    <div>
                      <div className="text-[12px] font-medium text-[var(--fg-primary)]">
                        Start New Coding Agent Session
                      </div>
                      <div className="text-[10.5px] text-[var(--fg-muted)]">
                        Opens an isolated Agent session with file read/edit &amp; terminal tools
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAttachFolderSnapshot()}
                    className="flex w-full items-start gap-2.5 rounded-[6px] px-2.5 py-2 text-left hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <FolderPlus className="mt-0.5 h-3.75 w-3.75 shrink-0 text-[var(--fg-secondary)]" />
                    <div>
                      <div className="text-[12px] font-medium text-[var(--fg-primary)]">
                        Attach One-Time Folder Snapshot
                      </div>
                      <div className="text-[10.5px] text-[var(--fg-muted)]">
                        Add directory tree &amp; project manifests as a markdown attachment
                      </div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {/* Voice Input Microphone */}
            <IconButton
              size="sm"
              active={voiceRecording}
              disabled={voiceTranscribing}
              onClick={() => void toggleChatVoice()}
              title={
                voiceTranscribing
                  ? 'Transcribing speech…'
                  : voiceRecording
                    ? 'Stop voice recording'
                    : 'Speak with microphone'
              }
              aria-label="Voice input"
            >
              {voiceRecording ? (
                <MicOff className="h-3.75 w-3.75 text-[var(--danger)]" />
              ) : (
                <Mic className="h-3.75 w-3.75" />
              )}
            </IconButton>

            {/* System Prompt Quick Selector */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setPromptMenuOpen((v) => !v)}
                title="Select system prompt template"
                className={clsx(
                  'inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-[11.5px] transition-colors cursor-pointer',
                  activeSystemPromptLabel
                    ? 'border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-transparent text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-secondary)]'
                )}
              >
                <BookOpen className="h-3.25 w-3.25" />
                <span className="max-w-36 truncate">
                  {activeSystemPromptLabel ?? 'System prompt'}
                </span>
              </button>

              {promptMenuOpen && (
                <div className="animate-popover absolute bottom-full left-0 z-40 mb-1.5 w-64 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-popover)] p-1 shadow-[var(--shadow-popover)]">
                  <button
                    type="button"
                    onClick={() => void handleSelectPromptTemplate('')}
                    className="flex w-full items-center justify-between rounded-[5px] px-2.5 py-1.5 text-left text-[11.5px] text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    <span>No conversation prompt</span>
                    {!activeSystemPromptLabel && <Check className="h-3 w-3" />}
                  </button>
                  <div className="my-1 border-t border-[var(--border-hairline)]" />
                  <div className="max-h-52 overflow-y-auto">
                    {prompts.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => void handleSelectPromptTemplate(p.id)}
                        className="flex w-full flex-col rounded-[5px] px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)] cursor-pointer"
                      >
                        <span className="truncate text-[12px] font-medium text-[var(--fg-primary)]">
                          {p.title}
                        </span>
                        <span className="truncate text-[10.5px] text-[var(--fg-muted)]">
                          {p.category}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="mt-1 border-t border-[var(--border-hairline)] pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setPromptMenuOpen(false)
                        toggleContextPanel(true)
                      }}
                      className="w-full rounded-[5px] px-2.5 py-1 text-left text-[11px] text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      Edit custom prompt in Context Panel →
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* MCP Servers & Search Bridge Button */}
            <button
              type="button"
              onClick={() => setMcpModalOpen(true)}
              title="Manage connected MCP servers (Parallel Search MCP, local folders, mcp.json)"
              className={clsx(
                'inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-[11.5px] transition-colors cursor-pointer',
                connectedMcpToolCount > 0
                  ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-transparent text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-secondary)]'
              )}
            >
              <PlugZap className="h-3.25 w-3.25" />
              <span>{connectedMcpToolCount > 0 ? `MCP · ${connectedMcpToolCount}` : 'MCP'}</span>
            </button>

            {/* Live Read-Aloud While Generating Toggle */}
            <button
              type="button"
              onClick={() => {
                const next = !settings.chatAutoSpeak
                void updateSettings({ chatAutoSpeak: next })
                if (!next) {
                  stopSpeaking()
                } else if (currentStream && !getActiveStreamingSpeech(currentStream.requestId)) {
                  const ctl = beginStreamingSpeech({
                    key: currentStream.requestId,
                    sourceId: currentStream.assistantMessageId ?? currentStream.requestId,
                    voiceId: settings.ttsVoiceId || 'auto',
                    rate: settings.ttsRate ?? 1.0,
                    onError: (msg) => pushToast('error', msg)
                  })
                  if (currentStream.text) ctl.update(currentStream.text)
                }
              }}
              title={
                settings.chatAutoSpeak
                  ? 'Live Read-Aloud ON: speaks replies sentence-by-sentence while generating'
                  : 'Turn on Live Read-Aloud to speak replies while the AI is generating text'
              }
              className={clsx(
                'inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-[11.5px] transition-colors cursor-pointer',
                settings.chatAutoSpeak
                  ? 'border-[var(--violet)]/40 bg-[var(--violet-soft)] text-[var(--violet)]'
                  : 'border-transparent text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-secondary)]'
              )}
            >
              {settings.chatAutoSpeak ? (
                <Volume2 className="h-3.25 w-3.25" />
              ) : (
                <VolumeX className="h-3.25 w-3.25" />
              )}
              <span>Speak Live</span>
            </button>

            {/* Compact Context Button for Long Conversations */}
            {activeConversation && activeConversation.messages.length >= 3 && (
              <button
                type="button"
                disabled={isCompactingThisChat || Boolean(currentStream)}
                onClick={() => void compactConversation(activeConversation.id)}
                title="Summarize earlier turns via $0 free/local model first to shrink active context tokens"
                className={clsx(
                  'inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-[11.5px] transition-colors cursor-pointer disabled:opacity-45',
                  activeConversation.compactedSummary
                    ? 'border-[var(--ok)]/35 bg-[var(--ok-soft)] text-[var(--ok)]'
                    : 'border-transparent text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-secondary)]'
                )}
              >
                {isCompactingThisChat ? (
                  <Spinner className="h-3 w-3" />
                ) : (
                  <Minimize2 className="h-3.25 w-3.25" />
                )}
                <span>
                  {isCompactingThisChat
                    ? 'Compacting…'
                    : activeConversation.compactedSummary
                      ? `Compacted (~${(wireTokenStats.activeWireTokens / 1000).toFixed(1)}k tok)`
                      : `Compact (~${(wireTokenStats.activeWireTokens / 1000).toFixed(1)}k tok)`}
                </span>
              </button>
            )}
          </div>

          {/* Right side of Composer Strip: Locality disclosure + Send / Stop */}
          <div className="flex items-center gap-2">
            {selectedProvider && !isAuto && (
              <span className="hidden items-center gap-1 text-[11px] text-[var(--fg-muted)] sm:inline-flex">
                {selectedProvider.locality === 'local' ? (
                  <HardDrive className="h-3 w-3 text-[var(--ok)]" />
                ) : (
                  <Cloud className="h-3 w-3 text-[var(--accent)]" />
                )}
                <span>{selectedProvider.name}</span>
              </span>
            )}

            {currentStream && activeConversation ? (
              <div className="flex items-center gap-1.5">
                {(composerText.trim().length > 0 || attachments.length > 0) && (
                  <Button
                    size="xs"
                    variant="primary"
                    disabled={visionUnsupported}
                    onClick={() => void handleSend()}
                    title="Queue message to send automatically after current response (Enter)"
                  >
                    <Plus className="h-3 w-3" />
                    Queue
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="danger"
                  onClick={() => void cancelChatStream(activeConversation.id)}
                >
                  <Square className="h-3 w-3" />
                  Stop
                </Button>
              </div>
            ) : (
              <button
                type="button"
                disabled={
                  (!composerText.trim() && attachments.length === 0) ||
                  !chatTarget.configId ||
                  !chatTarget.modelId.trim() ||
                  visionUnsupported
                }
                onClick={() => void handleSend()}
                aria-label="Send message"
                title="Send message (Enter)"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] bg-[var(--accent)] text-white transition-colors hover:bg-[var(--accent-hover)] disabled:pointer-events-none disabled:opacity-35 cursor-pointer"
              >
                <ArrowUp className="h-3.75 w-3.75" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )

  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      onDragOver={(e) => {
        e.preventDefault()
        setDraggingFiles(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingFiles(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDraggingFiles(false)
        if (e.dataTransfer.files?.length) void handleFilesAdded(e.dataTransfer.files)
      }}
    >
      {draggingFiles && (
        <div className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center rounded-[10px] border border-dashed border-[var(--accent)] bg-[var(--bg-canvas)]/90">
          <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--fg-primary)]">
            <Paperclip className="h-4 w-4 text-[var(--accent)]" />
            <span>Drop images or text/code files to attach</span>
          </div>
        </div>
      )}

      {isEmptyThread ? (
        /* ==================================================================
           CALM, DISTRACTION-FREE EMPTY WORKSPACE STATE
           ================================================================== */
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-10">
          <div className="w-full max-w-[720px] space-y-6">
            <div className="space-y-1.5">
              <h1 className="text-[20px] font-semibold tracking-tight text-[var(--fg-primary)]">
                What are we building or analyzing?
              </h1>
              <p className="text-[13px] text-[var(--fg-muted)]">
                {enabledProviders.length === 0
                  ? 'Connect Ollama, LM Studio, or a cloud API key to start generating.'
                  : 'Switch between local hardware and frontier cloud models seamlessly within a single thread.'}
              </p>
            </div>

            {composerElement}

            {enabledProviders.length === 0 ? (
              <div className="flex items-center justify-between rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-[12.5px]">
                <span className="text-[var(--fg-secondary)]">
                  No AI providers configured yet. Add Ollama, LM Studio, OpenAI, Gemini, Anthropic, or OpenRouter.
                </span>
                <Button size="sm" variant="primary" onClick={() => setSection('models')}>
                  <Plus className="h-3.5 w-3.5" />
                  Add Provider
                </Button>
              </div>
            ) : (
              <>
                {/* Favorite / Recently Indexed Models Quick Strip */}
                {favoriteOrRecentModels.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[11px] text-[var(--fg-muted)]">Quick target:</span>
                    <button
                      type="button"
                      onClick={() => setChatTarget({ configId: 'auto', modelId: 'auto' })}
                      className={clsx(
                        'inline-flex items-center gap-1.25 rounded-[6px] border px-2 py-1 text-[11.5px] transition-colors cursor-pointer',
                        isAuto
                          ? 'border-[var(--violet)]/40 bg-[var(--violet-soft)] text-[var(--fg-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]'
                      )}
                    >
                      <Sparkles className="h-3 w-3 text-[var(--violet)]" />
                      <span>Auto Router</span>
                    </button>
                    {favoriteOrRecentModels.map((m) => {
                      const active =
                        !isAuto &&
                        chatTarget.configId === m.configId &&
                        chatTarget.modelId === m.modelId
                      return (
                        <button
                          key={`${m.configId}::${m.modelId}`}
                          type="button"
                          onClick={() =>
                            setChatTarget({ configId: m.configId, modelId: m.modelId })
                          }
                          className={clsx(
                            'inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer',
                            active
                              ? 'border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--fg-primary)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)]'
                          )}
                        >
                          {m.favorite && (
                            <Star className="h-2.75 w-2.75 fill-[var(--warn)] text-[var(--warn)]" />
                          )}
                          <span className="max-w-36 truncate">{m.modelId}</span>
                          <span
                            className={clsx(
                              'font-sans text-[10px] uppercase',
                              m.locality === 'local'
                                ? 'text-[var(--ok)]'
                                : 'text-[var(--accent)]'
                            )}
                          >
                            {m.locality}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}

                {/* Subtle Suggested Prompts */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {STARTER_PROMPTS.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => {
                        setComposerText(item.prompt)
                        textareaRef.current?.focus()
                      }}
                      className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]/65 p-3 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] cursor-pointer"
                    >
                      <div className="text-[12px] font-medium text-[var(--fg-primary)]">
                        {item.title}
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
                        {item.prompt}
                      </p>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* ==================================================================
           DOCUMENT-LIKE CENTERED CONVERSATION COLUMN
           ================================================================== */
        <>
          <div className="flex-1 overflow-y-auto px-5 pt-6 pb-4">
            <div className="mx-auto max-w-[760px] space-y-6">
              {activeConversation.messages.map((msg) => {
                if (
                  msg.role === 'assistant' &&
                  msg.status === 'streaming' &&
                  currentStream?.assistantMessageId === msg.id
                ) {
                  return null
                }
                const isCompactionCutoff =
                  Boolean(activeConversation.compactedSummary) &&
                  activeConversation.compactedUpToSeq === msg.seq
                return (
                  <div key={msg.id} className="space-y-4">
                    <DocumentTurn
                      msg={msg}
                      isEditing={editingMsgId === msg.id}
                      editDraft={editingMsgText}
                      setEditDraft={setEditingMsgText}
                      onStartEdit={() => {
                        setEditingMsgId(msg.id)
                        setEditingMsgText(msg.content)
                      }}
                      onCancelEdit={() => setEditingMsgId(null)}
                      onSubmitEdit={async () => {
                        if (!chatTarget.configId || !chatTarget.modelId) return
                        setEditingMsgId(null)
                        await editChatMessage({
                          conversationId: activeConversation.id,
                          messageId: msg.id,
                          configId: chatTarget.configId,
                          modelId: chatTarget.modelId,
                          content: editingMsgText,
                          attachments: msg.attachments.map((a) => ({
                            name: a.name,
                            mimeType: a.mimeType,
                            kind: a.kind,
                            sizeBytes: a.sizeBytes,
                            data: a.data
                          }))
                        })
                      }}
                      onRegenerate={() => {
                        if (!chatTarget.configId || !chatTarget.modelId) return
                        void regenerateChatTurn({
                          conversationId: activeConversation.id,
                          assistantMessageId: msg.id,
                          configId: chatTarget.configId,
                          modelId: chatTarget.modelId
                        })
                      }}
                      streamActive={Boolean(currentStream)}
                    />

                    {isCompactionCutoff && activeConversation.compactedSummary && (
                      <div className="rounded-[8px] border border-[var(--ok)]/30 bg-[var(--ok-soft)]/55 px-3.5 py-2 text-[11.5px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-[var(--ok)]">
                            <Sparkles className="h-3.25 w-3.25 shrink-0" />
                            <span className="font-medium">
                              Context compacted up to here (~{wireTokenStats.rawTokens.toLocaleString()} → ~{wireTokenStats.activeWireTokens.toLocaleString()} wire tokens)
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setCompactedExpanded((v) => !v)}
                              className="text-[11px] font-medium text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
                            >
                              {compactedExpanded ? 'Hide summary' : 'Inspect summary'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void clearConversationCompaction(activeConversation.id)}
                              className="text-[11px] text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                            >
                              Restore full
                            </button>
                          </div>
                        </div>
                        {compactedExpanded && (
                          <div className="mt-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 text-[11.5px] whitespace-pre-wrap text-[var(--fg-secondary)]">
                            {activeConversation.compactedSummary}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}

              {/* Live Streaming Turn */}
              {currentStream && (
                <article className="space-y-2 pt-1">
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <div className="flex items-center gap-2">
                      <ProviderGlyph
                        kind={
                          isAuto
                            ? 'auto'
                            : (selectedProvider?.kind ?? 'openai-compatible')
                        }
                        size="xs"
                      />
                      <span className="font-mono text-[12px] font-medium text-[var(--fg-primary)]">
                        {isAuto ? 'Auto Router' : currentStream.modelId}
                      </span>
                      {selectedProvider && (
                        <Badge tone={selectedProvider.locality === 'local' ? 'ok' : 'accent'}>
                          {selectedProvider.locality}
                        </Badge>
                      )}
                      <Spinner className="ml-0.5" />
                    </div>
                    <div className="flex items-center gap-1">
                      <IconButton
                        size="sm"
                        title={
                          getActiveStreamingSpeech(currentStream.requestId)
                            ? 'Stop live reading'
                            : 'Read aloud while generating'
                        }
                        onClick={() => {
                          const existing = getActiveStreamingSpeech(currentStream.requestId)
                          if (existing) {
                            existing.cancel()
                          } else {
                            const ctl = beginStreamingSpeech({
                              key: currentStream.requestId,
                              sourceId: currentStream.assistantMessageId ?? currentStream.requestId,
                              voiceId: settings.ttsVoiceId || 'auto',
                              rate: settings.ttsRate ?? 1.0,
                              onError: (msg) => pushToast('error', msg)
                            })
                            if (currentStream.text) ctl.update(currentStream.text)
                          }
                        }}
                      >
                        {getActiveStreamingSpeech(currentStream.requestId) ? (
                          <VolumeX className="h-3.25 w-3.25 text-[var(--violet)]" />
                        ) : (
                          <Volume2 className="h-3.25 w-3.25" />
                        )}
                      </IconButton>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => void cancelChatStream(activeConversation.id)}
                      >
                        <Square className="h-3 w-3 text-[var(--danger)]" />
                        Stop
                      </Button>
                    </div>
                  </div>

                  <div className="pl-6">
                    {currentStream.text ? (
                      <MarkdownMessage
                        content={currentStream.text}
                        streaming
                        ttsSourceId={currentStream.assistantMessageId ?? currentStream.requestId}
                      />
                    ) : (
                      <span className="text-[12.5px] text-[var(--fg-muted)]">
                        Generating response…
                      </span>
                    )}
                  </div>
                </article>
              )}

              <div ref={threadEndRef} />
            </div>
          </div>

          {/* Grounded Centered Composer */}
          <div className="shrink-0 bg-gradient-to-t from-[var(--bg-canvas)] via-[var(--bg-canvas)] to-transparent px-5 pt-2 pb-4">
            <div className="mx-auto max-w-[760px]">{composerElement}</div>
          </div>
        </>
      )}

      {chatFileMapOpen && activeConversation && (
        <WorkspaceFileMapModal
          open={chatFileMapOpen}
          onClose={() => setChatFileMapOpen(false)}
          scopeType="conversation"
          scopeTitle={activeConversation.title}
          fileMaps={chatFileMaps}
          building={chatFileMapBuilding}
          progressText={chatFileMapProgress}
          onRebuild={(force) => void handleBuildChatFileMap(force)}
          onClear={(folderPath) => void handleClearChatFileMap(folderPath)}
        />
      )}
    </div>
  )
}

/* ======================== Document-Like Turn Row ======================== */

function DocumentTurn({
  msg,
  isEditing,
  editDraft,
  setEditDraft,
  onStartEdit,
  onCancelEdit,
  onSubmitEdit,
  onRegenerate,
  streamActive
}: {
  msg: MessageDTO
  isEditing: boolean
  editDraft: string
  setEditDraft: (v: string) => void
  onStartEdit: () => void
  onCancelEdit: () => void
  onSubmitEdit: () => Promise<void>
  onRegenerate: () => void
  streamActive: boolean
}) {
  const [copied, setCopied] = useState(false)
  const [showRoute, setShowRoute] = useState(false)

  const copy = () => {
    void navigator.clipboard.writeText(msg.content)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  /* User Message — Restrained surface block, no oversized speech bubble */
  if (msg.role === 'user') {
    return (
      <article className="group relative rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3">
        {msg.attachments.length > 0 && (
          <div className="mb-2.5 flex flex-wrap gap-2">
            {msg.attachments.map((att) =>
              att.kind === 'image' ? (
                <img
                  key={att.id}
                  src={`data:${att.mimeType};base64,${att.data}`}
                  alt={att.name}
                  className="max-h-44 max-w-xs rounded-[6px] border border-[var(--border-subtle)] object-contain"
                />
              ) : (
                <span
                  key={att.id}
                  className="inline-flex items-center gap-1.5 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.75 font-mono text-[11px] text-[var(--fg-secondary)]"
                >
                  <FileCode2 className="h-3.25 w-3.25 text-[var(--accent)]" />
                  {att.name}
                </span>
              )
            )}
          </div>
        )}

        {isEditing ? (
          <div className="space-y-2">
            <textarea
              rows={3}
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              className="w-full rounded-[6px] border border-[var(--border-focus)] bg-[var(--bg-input)] p-2.5 text-[13px] leading-relaxed text-[var(--fg-primary)] focus:outline-none"
              autoFocus
            />
            <div className="flex justify-end gap-1.5">
              <Button size="xs" variant="ghost" onClick={onCancelEdit}>
                Cancel
              </Button>
              <Button size="xs" variant="primary" onClick={() => void onSubmitEdit()}>
                Update &amp; Run
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-start justify-between gap-3">
            <p className="lokos-prose whitespace-pre-wrap leading-[1.62] text-[var(--fg-primary)]">
              {msg.content}
            </p>

            {/* Hover-only contextual controls */}
            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-120 group-hover:opacity-100">
              <IconButton size="sm" onClick={copy} title="Copy prompt">
                {copied ? (
                  <Check className="h-3.25 w-3.25 text-[var(--ok)]" />
                ) : (
                  <Copy className="h-3.25 w-3.25" />
                )}
              </IconButton>
              {!streamActive && (
                <IconButton size="sm" onClick={onStartEdit} title="Edit prompt & regenerate">
                  <Edit3 className="h-3.25 w-3.25" />
                </IconButton>
              )}
            </div>
          </div>
        )}
      </article>
    )
  }

  /* Assistant Message — Clean document prose with top & bottom telemetry + actions */
  const renderTelemetryAndActions = (placement: 'top' | 'bottom') => (
    <div
      className={clsx(
        'flex flex-wrap items-center gap-2 transition-opacity duration-120',
        placement === 'top'
          ? 'opacity-80 group-hover:opacity-100'
          : 'justify-between border-t border-[var(--border-hairline)] pt-1.5 opacity-80 group-hover:opacity-100'
      )}
    >
      <span className="font-mono text-[10.5px] text-[var(--fg-muted)] tabular-nums">
        {msg.latencyMs !== null ? `${msg.latencyMs}ms · ` : ''}
        {msg.outputTokens !== null ? `${msg.inputTokens ?? '?'}→${msg.outputTokens}t · ` : ''}
        {msg.estimatedCostUsd !== null ? `~${formatUsd(msg.estimatedCostUsd)} · ` : ''}
        <RelativeAge timestamp={msg.createdAt} />
      </span>

      <div className="flex items-center gap-0.5">
        {msg.content && <SpeakMessageButton messageId={msg.id} content={msg.content} />}
        <IconButton size="sm" onClick={copy} title="Copy response">
          {copied ? (
            <Check className="h-3.25 w-3.25 text-[var(--ok)]" />
          ) : (
            <Copy className="h-3.25 w-3.25" />
          )}
        </IconButton>
        {!streamActive && (
          <IconButton size="sm" onClick={onRegenerate} title="Regenerate with active model">
            <RefreshCw className="h-3.25 w-3.25" />
          </IconButton>
        )}
      </div>
    </div>
  )

  return (
    <article className="group space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <div className="flex flex-wrap items-center gap-2">
          <ProviderGlyph kind={msg.providerKind ?? 'openai-compatible'} size="xs" />
          <span className="font-mono font-medium text-[var(--fg-primary)]">
            {msg.modelId ?? 'model'}
          </span>
          <span className="text-[var(--fg-muted)]">{msg.providerName}</span>
          {msg.locality && (
            <Badge tone={msg.locality === 'local' ? 'ok' : 'accent'}>{msg.locality}</Badge>
          )}
          {msg.routingDecision && (
            <button
              type="button"
              onClick={() => setShowRoute((v) => !v)}
              className="cursor-pointer"
              title="Inspect routing decision"
            >
              <Badge tone="violet">
                ✦ Routed · {msg.routingDecision.taskCategory} {showRoute ? '▾' : '▸'}
              </Badge>
            </button>
          )}
          {msg.status === 'cancelled' && <Badge tone="warn">Stopped</Badge>}
          {msg.status === 'error' && <Badge tone="danger">Failed</Badge>}
        </div>

        {renderTelemetryAndActions('top')}
      </div>

      {showRoute && msg.routingDecision && (
        <div className="pl-6">
          <RoutingDecisionInspector decision={msg.routingDecision} />
        </div>
      )}

      <div className="space-y-2 pl-6">
        {msg.content ? (
          <MarkdownMessage content={msg.content} ttsSourceId={msg.id} />
        ) : !msg.errorMessage ? (
          <p className="text-[12.5px] text-[var(--fg-muted)] italic">No output generated.</p>
        ) : null}

        {msg.errorMessage && (
          <div className="mt-1 flex items-center justify-between gap-3 rounded-[7px] border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
            <span>{msg.errorMessage}</span>
            {!streamActive && (
              <Button size="xs" variant="secondary" onClick={onRegenerate}>
                <RotateCcw className="h-3 w-3" />
                Retry
              </Button>
            )}
          </div>
        )}

        {renderTelemetryAndActions('bottom')}
      </div>
    </article>
  )
}

function SpeakMessageButton({ messageId, content }: { messageId: string; content: string }) {
  const tts = useTtsPlayback()
  const ttsVoiceId = useAppStore((s) => s.settings.ttsVoiceId)
  const ttsRate = useAppStore((s) => s.settings.ttsRate)
  const isThisSource = tts.sourceId === messageId
  const speakState = isThisSource ? tts.status : 'idle'
  return (
    <IconButton
      size="sm"
      title={
        speakState === 'playing'
          ? 'Stop speaking'
          : speakState === 'buffering'
            ? 'Buffering speech… (click to cancel)'
            : 'Read response aloud'
      }
      onClick={() => {
        if (speakState !== 'idle') {
          stopSpeaking()
        } else {
          speakText(content, {
            sourceId: messageId,
            voiceId: ttsVoiceId,
            rate: ttsRate
          })
        }
      }}
    >
      {speakState === 'playing' ? (
        <VolumeX className="h-3.25 w-3.25 text-[var(--violet)]" />
      ) : speakState === 'buffering' ? (
        <Loader2 className="h-3.25 w-3.25 animate-spin text-[var(--accent)]" />
      ) : (
        <Volume2 className="h-3.25 w-3.25" />
      )}
    </IconButton>
  )
}
