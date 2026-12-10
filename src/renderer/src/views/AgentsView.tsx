import type {
  AgentApprovalMode,
  AgentDTO,
  AgentInput,
  AgentToolCategory,
  AgentToolDescriptor,
  AgentToolId,
  AgentToolTraceDTO,
  ScreenCaptureSourceDTO,
  ScreenFrameDTO,
  WorkspaceFileIndexStatusDTO
} from '@shared/types'
import clsx from 'clsx'
import {
  AlertTriangle,
  ArrowUp,
  Bot,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  FileCode2,
  FolderOpen,
  FolderPlus,
  Hand,
  Loader2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MonitorOff,
  Plus,
  Radio,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
  X
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MarkdownMessage } from '../components/MarkdownMessage'
import { ModelSelector } from '../components/ModelSelector'
import { Modal } from '../components/Overlays'
import {
  Badge,
  Button,
  IconButton,
  Input,
  Kbd,
  Select,
  Switch,
  Textarea
} from '../components/ui'
import { ipcInvoke, ipcOn } from '../lib/ipc-client'
import {
  listSystemVoices,
  previewVoice,
  speakText,
  startVoiceCapture,
  stopSpeaking,
  type ActiveVoiceSession
} from '../lib/voice'
import { useAppStore } from '../store/app-store'

const CATEGORY_LABELS: Record<AgentToolCategory, string> = {
  workspace: 'Workspace Folder & Coding Tools',
  'screen-computer': 'Screen Watch & Computer Interaction',
  utility: 'Math, Data & Web Utilities'
}

const STARTER_AGENT_PROMPTS: Record<string, { label: string; prompt: string }[]> = {
  'builtin-agent-coder': [
    {
      label: 'Map architecture & key files',
      prompt: 'List the files in my attached workspace folder and summarize the project architecture and entry points.'
    },
    {
      label: 'Find & audit error handling',
      prompt: 'Search the attached codebase for error handling or TODO comments and point out any potential bugs.'
    },
    {
      label: 'Run project tests / check',
      prompt: 'Inspect package.json (or project config) in the attached folder and run the typecheck or unit test command.'
    }
  ],
  'builtin-agent-computer': [
    {
      label: 'Watch screen & explain what you see',
      prompt: 'Capture my current screen and tell me concisely what is open and anything notable you see.'
    },
    {
      label: 'Open Calculator or Notepad',
      prompt: 'Open Calculator on my computer and tell me once it is open.'
    },
    {
      label: 'List open desktop windows',
      prompt: 'List the currently open application windows on my computer.'
    }
  ]
}

function folderBasename(p: string): string {
  const norm = p.replace(/[\\/]+$/, '')
  const parts = norm.split(/[\\/]/)
  return parts[parts.length - 1] || p
}

export function AgentsView() {
  const providers = useAppStore((s) => s.providers)
  const registryModels = useAppStore((s) => s.registryModels)
  const settings = useAppStore((s) => s.settings)
  const ttsVoices = useAppStore((s) => s.ttsVoices)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const agentTools = useAppStore((s) => s.agentTools)
  const agents = useAppStore((s) => s.agents)
  const selectedAgentId = useAppStore((s) => s.selectedAgentId)
  const agentRuns = useAppStore((s) => s.agentRuns)
  const activeAgentRun = useAppStore((s) => s.activeAgentRun)
  const activeAgentStream = useAppStore((s) => s.activeAgentStream)
  const pendingApproval = useAppStore((s) => s.pendingAgentApproval)
  const pendingCloudEscalation = useAppStore((s) => s.pendingCloudEscalation)
  const compactingAgentRunId = useAppStore((s) => s.compactingAgentRunId)

  const selectAgent = useAppStore((s) => s.selectAgent)
  const createAgent = useAppStore((s) => s.createAgent)
  const updateAgent = useAppStore((s) => s.updateAgent)
  const deleteAgent = useAppStore((s) => s.deleteAgent)
  const attachFolderToAgent = useAppStore((s) => s.attachFolderToAgent)
  const removeFolderFromAgent = useAppStore((s) => s.removeFolderFromAgent)
  const startAgentRun = useAppStore((s) => s.startAgentRun)
  const openAgentRun = useAppStore((s) => s.openAgentRun)
  const deleteAgentRun = useAppStore((s) => s.deleteAgentRun)
  const compactAgentRun = useAppStore((s) => s.compactAgentRun)
  const clearAgentRunCompaction = useAppStore((s) => s.clearAgentRunCompaction)
  const dismissCloudEscalation = useAppStore((s) => s.dismissCloudEscalation)
  const executeAgentTurn = useAppStore((s) => s.executeAgentTurn)
  const cancelAgentTurn = useAppStore((s) => s.cancelAgentTurn)
  const resolveAgentApproval = useAppStore((s) => s.resolveAgentApproval)
  const setSection = useAppStore((s) => s.setSection)
  const pushToast = useAppStore((s) => s.pushToast)

  const activeAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) ?? agents[0] ?? null,
    [agents, selectedAgentId]
  )

  const [promptText, setPromptText] = useState('')
  const [editorModal, setEditorModal] = useState<
    null | { mode: 'create' } | { mode: 'edit'; agent: AgentDTO }
  >(null)
  const [screenPickerOpen, setScreenPickerOpen] = useState(false)
  const [screenSources, setScreenSources] = useState<ScreenCaptureSourceDTO[]>([])
  const [loadingSources, setLoadingSources] = useState(false)
  const [livePreviewFrame, setLivePreviewFrame] = useState<ScreenFrameDTO | null>(null)
  const [zoomedImageBase64, setZoomedImageBase64] = useState<string | null>(null)

  // $0 Workspace File Map, Compaction & Cloud Escalation UI state
  const [fileMaps, setFileMaps] = useState<WorkspaceFileIndexStatusDTO[]>([])
  const [fileMapBuilding, setFileMapBuilding] = useState(false)
  const [fileMapProgressText, setFileMapProgressText] = useState<string | null>(null)
  const [fileMapModalOpen, setFileMapModalOpen] = useState(false)
  const [fileMapFilter, setFileMapFilter] = useState('')
  const [compactedSummaryOpen, setCompactedSummaryOpen] = useState(false)
  const [selectedCloudCandidateKey, setSelectedCloudCandidateKey] = useState<string>('')
  const [escalationDiagOpen, setEscalationDiagOpen] = useState(false)

  // Voice Input & Output state
  const [recording, setRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [audioLevel, setAudioLevel] = useState(0)
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null)
  const [speakingTurnBuffering, setSpeakingTurnBuffering] = useState(false)
  const [liveHandsFree, setLiveHandsFree] = useState(false)
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [previewingVoice, setPreviewingVoice] = useState(false)

  const selectedVoiceId = settings.ttsVoiceId || 'neural:en-US-AvaMultilingualNeural'
  const speechRate = settings.ttsRate ?? 1.0

  const neuralVoices = useMemo(
    () => ttsVoices.filter((v) => v.engine === 'neural'),
    [ttsVoices]
  )
  const studioVoices = useMemo(
    () => ttsVoices.filter((v) => v.engine === 'openai'),
    [ttsVoices]
  )
  const activeVoiceShortName = useMemo(() => {
    const matched = ttsVoices.find((v) => v.id === selectedVoiceId)
    if (matched) return matched.label.split('—')[0]?.trim() ?? 'Voice'
    if (selectedVoiceId.startsWith('system:')) return 'System'
    return 'Ava'
  }, [ttsVoices, selectedVoiceId])

  const voiceSessionRef = useRef<ActiveVoiceSession | null>(null)
  const liveHandsFreeRef = useRef(false)
  const threadEndRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    liveHandsFreeRef.current = liveHandsFree
  }, [liveHandsFree])

  // Load available OS speech synthesis voices
  useEffect(() => {
    const syncVoices = () => {
      const list = listSystemVoices()
      setVoices(list)
    }
    syncVoices()
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = syncVoices
    }
    return () => {
      stopSpeaking()
      voiceSessionRef.current?.cancel()
    }
  }, [])

  // Auto-resize composer textarea
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(180, Math.max(42, el.scrollHeight))}px`
  }, [promptText])

  // Auto-scroll on new turns or streaming deltas
  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [
    activeAgentRun?.turns.length,
    activeAgentStream?.text,
    activeAgentStream?.traces.length,
    pendingApproval?.approvalId,
    pendingCloudEscalation?.runId
  ])

  // Sync default selected cloud escalation candidate whenever a new escalation prompt arrives
  useEffect(() => {
    const first = pendingCloudEscalation?.cloudCandidates[0]
    if (first) {
      setSelectedCloudCandidateKey(`${first.configId}::${first.modelId}`)
    } else {
      setSelectedCloudCandidateKey('')
    }
    setEscalationDiagOpen(false)
  }, [pendingCloudEscalation])

  // Load $0 Workspace File Map status whenever active agent or folders change (and after turns finish)
  const refreshFileMaps = useCallback(async () => {
    if (!activeAgent || activeAgent.workspaceFolders.length === 0) {
      setFileMaps([])
      return
    }
    try {
      const maps = await ipcInvoke('agents:fileMap:get', { agentId: activeAgent.id })
      setFileMaps(maps)
    } catch {
      // ignore
    }
  }, [activeAgent?.id, activeAgent?.workspaceFolders.join('|')])

  useEffect(() => {
    void refreshFileMaps()
  }, [refreshFileMaps, activeAgentRun?.turns.length])

  useEffect(() => {
    const off = ipcOn('agents:fileMapProgress', (p) => {
      setFileMapProgressText(`${p.completed}/${p.total} files · ${p.modelLabel}`)
    })
    return () => off()
  }, [])

  const handleBuildFileMap = async (force = false) => {
    if (!activeAgent || fileMapBuilding) return
    setFileMapBuilding(true)
    setFileMapProgressText('Scanning workspace…')
    try {
      const reqId = `fmap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      const updated = await ipcInvoke('agents:fileMap:build', {
        requestId: reqId,
        agentId: activeAgent.id,
        force
      })
      setFileMaps(updated)
      const totalMapped = updated.reduce((s, m) => s + m.entries.length, 0)
      pushToast('ok', `Mapped ${totalMapped} workspace files at $0 to save agent tokens`)
    } catch (e) {
      pushToast('error', (e as Error).message)
    } finally {
      setFileMapBuilding(false)
      setFileMapProgressText(null)
    }
  }

  const handleAcceptCloudEscalation = async () => {
    if (!pendingCloudEscalation || !activeAgent) return
    const chosen =
      pendingCloudEscalation.cloudCandidates.find(
        (c) => `${c.configId}::${c.modelId}` === selectedCloudCandidateKey
      ) ?? pendingCloudEscalation.cloudCandidates[0]
    if (!chosen) return

    const promptToRetry = pendingCloudEscalation.originalPrompt
    const failureContext = pendingCloudEscalation.failureDetails
    const includeScreen = Boolean(activeAgent.screenWatchEnabled || liveHandsFreeRef.current)

    await executeAgentTurn({
      prompt: promptToRetry,
      includeScreenFrame: includeScreen,
      screenSourceId: activeAgent.screenSourceId,
      overrideConfigId: chosen.configId,
      overrideModelId: chosen.modelId,
      escalationContext: failureContext
    })
  }

  // Live Screen Watch HUD periodic preview refresh when Screen Watch is enabled
  useEffect(() => {
    const watching = Boolean(activeAgent?.screenWatchEnabled || liveHandsFree)
    if (!watching) {
      setLivePreviewFrame(null)
      return
    }
    let cancelled = false
    const grab = async () => {
      try {
        const frame = await ipcInvoke('screen:capture', {
          sourceId: activeAgent?.screenSourceId ?? null
        })
        if (!cancelled) setLivePreviewFrame(frame)
      } catch {
        // ignore transient capture errors
      }
    }
    void grab()
    const timer = setInterval(() => void grab(), 4500)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [activeAgent?.id, activeAgent?.screenWatchEnabled, activeAgent?.screenSourceId, liveHandsFree])

  const patchActiveAgent = useCallback(
    async (patch: Partial<AgentInput>) => {
      if (!activeAgent) return
      await updateAgent(activeAgent.id, {
        name: patch.name ?? activeAgent.name,
        description: patch.description ?? activeAgent.description,
        rolePrompt: patch.rolePrompt ?? activeAgent.rolePrompt,
        configId: patch.configId !== undefined ? patch.configId : activeAgent.configId,
        modelId: patch.modelId !== undefined ? patch.modelId : activeAgent.modelId,
        workspaceFolders: patch.workspaceFolders ?? activeAgent.workspaceFolders,
        enabledTools: patch.enabledTools ?? activeAgent.enabledTools,
        approvalMode: patch.approvalMode ?? activeAgent.approvalMode,
        maxSteps: patch.maxSteps ?? activeAgent.maxSteps,
        voiceAutoSpeak:
          patch.voiceAutoSpeak !== undefined ? patch.voiceAutoSpeak : activeAgent.voiceAutoSpeak,
        screenWatchEnabled:
          patch.screenWatchEnabled !== undefined
            ? patch.screenWatchEnabled
            : activeAgent.screenWatchEnabled,
        screenSourceId:
          patch.screenSourceId !== undefined ? patch.screenSourceId : activeAgent.screenSourceId,
        useFreeFileMap:
          patch.useFreeFileMap !== undefined ? patch.useFreeFileMap : activeAgent.useFreeFileMap,
        promptCloudEscalation:
          patch.promptCloudEscalation !== undefined
            ? patch.promptCloudEscalation
            : activeAgent.promptCloudEscalation
      })
    },
    [activeAgent, updateAgent]
  )

  const dispatchPrompt = useCallback(
    async (textToRun: string, fromLiveLoop = false) => {
      const clean = textToRun.trim()
      if (!clean || !activeAgent) return
      setPromptText('')

      const includeScreen = Boolean(activeAgent.screenWatchEnabled || liveHandsFreeRef.current)
      const replyText = await executeAgentTurn({
        prompt: clean,
        includeScreenFrame: includeScreen,
        screenSourceId: activeAgent.screenSourceId
      })

      const shouldSpeak = Boolean(activeAgent.voiceAutoSpeak || liveHandsFreeRef.current)
      if (replyText && shouldSpeak) {
        setSpeakingTurnId('live')
        setSpeakingTurnBuffering(true)
        speakText(replyText, {
          voiceId: selectedVoiceId,
          rate: speechRate,
          onStart: () => setSpeakingTurnBuffering(false),
          onEnd: () => {
            setSpeakingTurnId(null)
            setSpeakingTurnBuffering(false)
            if (fromLiveLoop && liveHandsFreeRef.current) {
              void beginListening(true)
            }
          }
        })
      } else if (fromLiveLoop && liveHandsFreeRef.current) {
        void beginListening(true)
      }
    },
    [activeAgent, executeAgentTurn, selectedVoiceId, speechRate]
  )

  const beginListening = useCallback(
    async (autoSendOnSilence: boolean) => {
      if (recording || transcribing) return
      try {
        const preferredCfg =
          activeAgent?.configId && activeAgent.configId !== 'auto'
            ? activeAgent.configId
            : settings.defaultConfigId

        let sessionRefLocal: ActiveVoiceSession | null = null
        const finishAndProcess = async () => {
          const s = sessionRefLocal ?? voiceSessionRef.current
          if (!s) return
          voiceSessionRef.current = null
          setRecording(false)
          setAudioLevel(0)
          setTranscribing(true)
          try {
            const spoken = await s.stopAndTranscribe()
            if (spoken) {
              if (autoSendOnSilence) {
                await dispatchPrompt(spoken, true)
              } else {
                setPromptText((prev) => (prev ? `${prev} ${spoken}` : spoken))
              }
            } else if (autoSendOnSilence && liveHandsFreeRef.current) {
              // Silence without speech -> keep listening if still in live hands-free mode
              setTimeout(() => {
                if (liveHandsFreeRef.current) void beginListening(true)
              }, 350)
            }
          } catch (e) {
            pushToast('error', (e as Error).message)
            setLiveHandsFree(false)
          } finally {
            setTranscribing(false)
          }
        }

        const session = await startVoiceCapture({
          preferredConfigId: preferredCfg,
          autoStopOnSilence: autoSendOnSilence,
          onInterimText: (interim) => {
            if (!autoSendOnSilence) setPromptText(interim)
          },
          onAudioLevel: setAudioLevel,
          onSilenceAutoStop: () => {
            void finishAndProcess()
          }
        })
        sessionRefLocal = session
        voiceSessionRef.current = session
        setRecording(true)
      } catch (e) {
        pushToast('error', `Microphone error: ${(e as Error).message}`)
        setLiveHandsFree(false)
      }
    },
    [activeAgent?.configId, settings.defaultConfigId, recording, transcribing, dispatchPrompt, pushToast]
  )

  const stopListeningManual = async (sendImmediately = false) => {
    const s = voiceSessionRef.current
    if (!s) return
    voiceSessionRef.current = null
    setRecording(false)
    setAudioLevel(0)
    setTranscribing(true)
    try {
      const spoken = await s.stopAndTranscribe()
      if (spoken) {
        if (sendImmediately) {
          await dispatchPrompt(spoken, liveHandsFreeRef.current)
        } else {
          setPromptText((prev) =>
            prev && !spoken.startsWith(prev) ? `${spoken}` : spoken
          )
        }
      }
    } catch (e) {
      pushToast('error', (e as Error).message)
    } finally {
      setTranscribing(false)
    }
  }

  const toggleLiveCoPilot = async () => {
    if (liveHandsFree) {
      setLiveHandsFree(false)
      liveHandsFreeRef.current = false
      voiceSessionRef.current?.cancel()
      voiceSessionRef.current = null
      setRecording(false)
      stopSpeaking()
      setSpeakingTurnId(null)
      setSpeakingTurnBuffering(false)
      return
    }
    if (providers.filter((p) => p.enabled).length === 0) {
      pushToast('error', 'Connect a local or cloud AI provider first.')
      return
    }
    // Ensure screen watch & computer tools are ready if user wants full multimodal co-pilot
    if (activeAgent && !activeAgent.screenWatchEnabled) {
      await patchActiveAgent({ screenWatchEnabled: true, voiceAutoSpeak: true })
    }
    setLiveHandsFree(true)
    liveHandsFreeRef.current = true
    pushToast(
      'info',
      'Live Voice + Screen Co-Pilot active — speak naturally; pause to send.'
    )
    void beginListening(true)
  }

  const openScreenSourcePicker = async () => {
    setScreenPickerOpen(true)
    setLoadingSources(true)
    try {
      const list = await ipcInvoke('screen:sources')
      setScreenSources(list)
    } catch (e) {
      pushToast('error', (e as Error).message)
    } finally {
      setLoadingSources(false)
    }
  }

  const captureSingleFrameToAgent = async () => {
    if (!activeAgent) return
    if (!activeAgent.screenWatchEnabled) {
      await patchActiveAgent({ screenWatchEnabled: true })
    }
    try {
      const frame = await ipcInvoke('screen:capture', {
        sourceId: activeAgent.screenSourceId
      })
      setLivePreviewFrame(frame)
      pushToast('ok', `Watching "${frame.sourceName}" (${frame.width}×${frame.height})`)
    } catch (e) {
      pushToast('error', (e as Error).message)
    }
  }

  const currentModelValue = useMemo(
    () => ({
      configId: activeAgent?.configId || 'auto',
      modelId: activeAgent?.modelId || 'auto'
    }),
    [activeAgent?.configId, activeAgent?.modelId]
  )

  const turns = activeAgentRun?.turns ?? []
  const isCompactingThisRun = Boolean(
    activeAgentRun && compactingAgentRunId === activeAgentRun.id
  )
  const fileMapTotals = useMemo(() => {
    const indexed = fileMaps.reduce((s, m) => s + m.indexedCount, 0)
    const eligible = fileMaps.reduce((s, m) => s + m.totalEligibleCount, 0)
    const entries = fileMaps.reduce((s, m) => s + m.entries.length, 0)
    return { indexed, eligible, entries }
  }, [fileMaps])
  const starterPrompts =
    (activeAgent && STARTER_AGENT_PROMPTS[activeAgent.id]) ??
    STARTER_AGENT_PROMPTS['builtin-agent-coder']!

  return (
    <div className="flex h-full min-h-0">
      {/* ====================================================================
          LEFT RAIL: AGENTS ROSTER & SESSION HISTORY
          ==================================================================== */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/65 select-none">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-2.5">
          <span className="text-[11.5px] font-semibold tracking-tight text-[var(--fg-primary)]">
            Agents
          </span>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => setEditorModal({ mode: 'create' })}
          >
            <Plus className="h-3 w-3" />
            New Agent
          </Button>
        </div>

        {/* Agent Profiles */}
        <div className="space-y-1 border-b border-[var(--border-hairline)] p-2">
          {agents.map((ag) => {
            const selected = ag.id === activeAgent?.id
            return (
              <div
                key={ag.id}
                onClick={() => void selectAgent(ag.id)}
                className={clsx(
                  'group flex items-start justify-between gap-1.5 rounded-[7px] px-2.5 py-2 transition-colors cursor-pointer',
                  selected
                    ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                    : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <Bot
                      className={clsx(
                        'h-3.5 w-3.5 shrink-0',
                        selected ? 'text-[var(--accent)]' : 'text-[var(--fg-muted)]'
                      )}
                    />
                    <span className="truncate text-[12px] font-medium">{ag.name}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1 pl-5 text-[10px] text-[var(--fg-muted)]">
                    <span>{ag.enabledTools.length} tools</span>
                    {ag.workspaceFolders.length > 0 && (
                      <span>· {ag.workspaceFolders.length} folder(s)</span>
                    )}
                    {ag.screenWatchEnabled && (
                      <span className="text-[var(--ok)]">· screen</span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  title="Configure agent tools & permissions"
                  onClick={(e) => {
                    e.stopPropagation()
                    setEditorModal({ mode: 'edit', agent: ag })
                  }}
                  className="rounded p-1 text-[var(--fg-muted)] opacity-0 transition-opacity hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] group-hover:opacity-100 cursor-pointer"
                >
                  <Settings2 className="h-3.25 w-3.25" />
                </button>
              </div>
            )
          })}
        </div>

        {/* Agent Sessions */}
        <div className="flex items-center justify-between px-3 pt-2.5 pb-1">
          <span className="text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
            Sessions
          </span>
          {activeAgent && (
            <button
              type="button"
              onClick={() => void startAgentRun(activeAgent.id)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
            >
              <Plus className="h-3 w-3" /> New
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
          {agentRuns.length === 0 ? (
            <p className="px-2 py-3 text-[11px] text-[var(--fg-muted)]">
              No sessions yet. Send or speak a task to start.
            </p>
          ) : (
            agentRuns.map((r) => {
              const active = activeAgentRun?.id === r.id
              return (
                <div
                  key={r.id}
                  onClick={() => void openAgentRun(r.id)}
                  className={clsx(
                    'group flex items-center justify-between gap-1.5 rounded-[6px] px-2.5 py-1.5 text-[11.5px] transition-colors cursor-pointer',
                    active
                      ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
                      : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
                  )}
                >
                  <span className="truncate">{r.title}</span>
                  <button
                    type="button"
                    title="Delete session"
                    onClick={(e) => {
                      e.stopPropagation()
                      void deleteAgentRun(r.id)
                    }}
                    className="hidden rounded p-0.5 text-[var(--fg-muted)] hover:text-[var(--danger)] group-hover:inline-flex cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              )
            })
          )}
        </div>
      </aside>

      {/* ====================================================================
          MAIN AGENT WORKSPACE
          ==================================================================== */}
      <div className="flex min-w-0 flex-1 flex-col">
        {activeAgent && (
          <>
            {/* Top Agent Controls: Consistent left-aligned rows regardless of selected model */}
            <header className="space-y-2 border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/40 px-4 py-2.5">
              {/* Row 1: Agent Name + Model Selector */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="truncate text-[13.5px] font-semibold text-[var(--fg-primary)]">
                    {activeAgent.name}
                  </span>
                  <ModelSelector
                    value={currentModelValue}
                    onChange={(next) =>
                      void patchActiveAgent({
                        configId: next.configId,
                        modelId: next.modelId
                      })
                    }
                    providers={providers}
                    registryModels={registryModels}
                    autoSubLabel={settings.routerLocalityPreference}
                    onOpenModelsWorkspace={() => setSection('models')}
                    compact
                    align="left"
                  />
                </div>

                {activeAgent.approvalMode === 'autonomous' && (
                  <span
                    title="Global emergency stop works even when another app window is focused"
                    className="hidden items-center gap-1 text-[10.5px] text-[var(--warn)] sm:inline-flex"
                  >
                    <ShieldAlert className="h-3 w-3" />
                    Emergency Stop: <Kbd>Ctrl+Shift+.</Kbd>
                  </span>
                )}
              </div>

              {/* Row 2: Multimodal & Safety Controls (compact single-line pills) */}
              <div className="flex flex-wrap items-center gap-1.5">
                {/* Live Hands-Free Co-Pilot Toggle */}
                <button
                  type="button"
                  onClick={() => void toggleLiveCoPilot()}
                  title="Hands-free loop: listens via mic + watches screen + executes actions + speaks back"
                  className={clsx(
                    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] border px-2.5 text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer',
                    liveHandsFree
                      ? 'border-[var(--ok)]/60 bg-[var(--ok-soft)] text-[var(--ok)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]'
                  )}
                >
                  <Radio className={clsx('h-3.25 w-3.25', liveHandsFree && 'animate-pulse')} />
                  <span>{liveHandsFree ? 'Live Co-Pilot ON' : 'Live Voice + Screen'}</span>
                </button>

                {/* Screen Watch Toggle + Source Picker */}
                <div className="inline-flex shrink-0 items-center rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                  <button
                    type="button"
                    onClick={() =>
                      void patchActiveAgent({
                        screenWatchEnabled: !activeAgent.screenWatchEnabled
                      })
                    }
                    title="Send live screen/window frame with agent turns"
                    className={clsx(
                      'inline-flex h-7 items-center gap-1.5 rounded-l-[7px] px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer',
                      activeAgent.screenWatchEnabled
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]'
                    )}
                  >
                    {activeAgent.screenWatchEnabled ? (
                      <Monitor className="h-3.25 w-3.25" />
                    ) : (
                      <MonitorOff className="h-3.25 w-3.25" />
                    )}
                    <span>Screen Watch</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void openScreenSourcePicker()}
                    title="Choose display or window to watch"
                    className="inline-flex h-7 items-center border-l border-[var(--border-hairline)] px-1.5 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    <ChevronDown className="h-3 w-3" />
                  </button>
                </div>

                {/* Voice Auto-Speak Toggle + Voice Settings */}
                <div className="relative inline-flex shrink-0 items-center rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                  <button
                    type="button"
                    onClick={() => {
                      if (activeAgent.voiceAutoSpeak) stopSpeaking()
                      void patchActiveAgent({ voiceAutoSpeak: !activeAgent.voiceAutoSpeak })
                    }}
                    title="Automatically speak agent responses aloud"
                    className={clsx(
                      'inline-flex h-7 items-center gap-1.5 rounded-l-[7px] px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer',
                      activeAgent.voiceAutoSpeak
                        ? 'bg-[var(--violet-soft)] text-[var(--violet)]'
                        : 'text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]'
                    )}
                  >
                    {activeAgent.voiceAutoSpeak ? (
                      <Volume2 className="h-3.25 w-3.25" />
                    ) : (
                      <VolumeX className="h-3.25 w-3.25" />
                    )}
                    <span>Speak · {activeVoiceShortName}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVoiceMenuOpen((v) => !v)}
                    title="Choose human voice & speed"
                    className="inline-flex h-7 items-center border-l border-[var(--border-hairline)] px-1.5 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    <ChevronDown className="h-3 w-3" />
                  </button>

                  {voiceMenuOpen && (
                    <div className="animate-popover absolute left-0 top-full z-40 mt-1.5 w-80 space-y-2.5 rounded-[9px] border border-[var(--border-strong)] bg-[var(--bg-popover)] p-3 text-[11.5px] shadow-[var(--shadow-popover)]">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[var(--fg-primary)]">
                          Human Voice &amp; Speed
                        </span>
                        <button
                          type="button"
                          onClick={() => setVoiceMenuOpen(false)}
                          className="text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div>
                        <div className="mb-1 flex items-center justify-between">
                          <label className="text-[10.5px] text-[var(--fg-muted)]">
                            Voice ({neuralVoices.length + studioVoices.length} human + {voices.length} OS)
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              if (previewingVoice) {
                                stopSpeaking()
                                setPreviewingVoice(false)
                              } else {
                                const matched = ttsVoices.find((v) => v.id === selectedVoiceId)
                                setPreviewingVoice(true)
                                previewVoice({
                                  voiceId: selectedVoiceId,
                                  voiceLabel: matched?.label ?? activeVoiceShortName,
                                  rate: speechRate,
                                  onEnd: () => setPreviewingVoice(false)
                                })
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
                          >
                            {previewingVoice ? (
                              <>
                                <Square className="h-2.5 w-2.5" /> Stop
                              </>
                            ) : (
                              <>
                                <Volume2 className="h-2.75 w-2.75" /> Preview
                              </>
                            )}
                          </button>
                        </div>
                        <Select
                          value={selectedVoiceId}
                          onChange={(e) => {
                            stopSpeaking()
                            setPreviewingVoice(false)
                            void updateSettings({ ttsVoiceId: e.target.value })
                          }}
                          className="h-7.5 text-[11px]"
                        >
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
                          <optgroup label="System OS Voices (Offline)">
                            <option value="system:default">System Default Voice</option>
                            {voices.map((v) => (
                              <option key={v.voiceURI} value={`system:${v.voiceURI}`}>
                                {v.name} ({v.lang})
                              </option>
                            ))}
                          </optgroup>
                        </Select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[10.5px] text-[var(--fg-muted)]">
                          Speech Speed ({speechRate.toFixed(2)}×)
                        </label>
                        <input
                          type="range"
                          min={0.8}
                          max={1.45}
                          step={0.05}
                          value={speechRate}
                          onChange={(e) =>
                            void updateSettings({ ttsRate: Number(e.target.value) })
                          }
                          className="w-full accent-[var(--accent)]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Safety Approval Policy Selector (compact inline width) */}
                <Select
                  aria-label="Tool approval mode"
                  value={activeAgent.approvalMode}
                  onChange={(e) =>
                    void patchActiveAgent({
                      approvalMode: e.target.value as AgentApprovalMode
                    })
                  }
                  className="h-7 w-auto shrink-0 bg-[var(--bg-elevated)] px-2 text-[11.5px]"
                >
                  <option value="confirm-sensitive">Shield: Ask on Sensitive</option>
                  <option value="confirm-all">Shield: Ask Every Tool</option>
                  <option value="autonomous">Autonomous (Hands-Free)</option>
                </Select>

                <IconButton
                  size="sm"
                  title="Configure agent tools & system prompt"
                  onClick={() => setEditorModal({ mode: 'edit', agent: activeAgent })}
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </IconButton>

                {activeAgentRun && turns.length >= 3 && (
                  <button
                    type="button"
                    disabled={isCompactingThisRun || Boolean(activeAgentStream)}
                    onClick={() => void compactAgentRun(activeAgentRun.id)}
                    title="Compact earlier agent session turns & tool traces via $0 free/local model first"
                    className={clsx(
                      'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] border px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-45',
                      activeAgentRun.compactedSummary
                        ? 'border-[var(--ok)]/40 bg-[var(--ok-soft)] text-[var(--ok)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]'
                    )}
                  >
                    {isCompactingThisRun ? (
                      <Loader2 className="h-3.25 w-3.25 animate-spin" />
                    ) : (
                      <Minimize2 className="h-3.25 w-3.25" />
                    )}
                    <span>
                      {isCompactingThisRun
                        ? 'Compacting…'
                        : activeAgentRun.compactedSummary
                          ? 'Session Compacted'
                          : 'Compact Context'}
                    </span>
                  </button>
                )}
              </div>

              {/* Row 3: Attached Code Folders + Live Screen Watch Preview */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => void attachFolderToAgent(activeAgent.id)}
                  >
                    <FolderPlus className="h-3.25 w-3.25 text-[var(--accent)]" />
                    Add Code Folder
                  </Button>

                  {activeAgent.workspaceFolders.length === 0 ? (
                    <span className="text-[11px] text-[var(--fg-muted)]">
                      No project folder attached — add a folder so the agent can search, read, and edit your code.
                    </span>
                  ) : (
                    <>
                      {activeAgent.workspaceFolders.map((folder) => (
                        <span
                          key={folder}
                          title={folder}
                          className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--fg-primary)]"
                        >
                          <FolderOpen className="h-3 w-3 text-[var(--accent)]" />
                          <span>{folderBasename(folder)}</span>
                          <button
                            type="button"
                            title="Detach folder from agent"
                            onClick={() => void removeFolderFromAgent(activeAgent.id, folder)}
                            className="text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}

                      {/* $0 Free/Local Model Workspace File Mapper Control */}
                      <div className="inline-flex items-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                        <button
                          type="button"
                          disabled={fileMapBuilding}
                          onClick={() =>
                            fileMapTotals.entries > 0
                              ? setFileMapModalOpen(true)
                              : void handleBuildFileMap(false)
                          }
                          title="Use a $0 free/local model to mark what every file does so coding models skip redundant file reads"
                          className={clsx(
                            'inline-flex h-6 items-center gap-1.5 rounded-l-[6px] px-2 text-[11px] font-medium transition-colors cursor-pointer',
                            fileMapTotals.entries > 0 && activeAgent.useFreeFileMap
                              ? 'text-[var(--ok)] hover:bg-[var(--bg-hover)]'
                              : 'text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]'
                          )}
                        >
                          {fileMapBuilding ? (
                            <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
                          ) : (
                            <FileCode2 className="h-3 w-3 text-[var(--ok)]" />
                          )}
                          <span>
                            {fileMapBuilding
                              ? (fileMapProgressText ?? 'Mapping ($0)…')
                              : fileMapTotals.entries > 0
                                ? `File Map: ${fileMapTotals.indexed}/${fileMapTotals.eligible} ($0)`
                                : 'Map Files ($0 Free)'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={fileMapBuilding}
                          onClick={() => void handleBuildFileMap(false)}
                          title="Refresh $0 workspace file map for new or modified files"
                          className="inline-flex h-6 items-center border-l border-[var(--border-hairline)] px-1.5 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer disabled:opacity-40"
                        >
                          <RefreshCw className={clsx('h-2.75 w-2.75', fileMapBuilding && 'animate-spin')} />
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {livePreviewFrame && (activeAgent.screenWatchEnabled || liveHandsFree) && (
                  <button
                    type="button"
                    onClick={() => setZoomedImageBase64(livePreviewFrame.dataBase64)}
                    title="Click to inspect live Screen Watch frame"
                    className="inline-flex items-center gap-2 rounded-[6px] border border-[var(--ok)]/35 bg-[var(--ok-soft)] px-2 py-0.5 text-[11px] text-[var(--ok)] cursor-pointer"
                  >
                    <img
                      src={`data:image/jpeg;base64,${livePreviewFrame.dataBase64}`}
                      alt="Live screen watch"
                      className="h-4.5 w-8 rounded-[3px] object-cover"
                    />
                    <span className="max-w-36 truncate font-medium">
                      Watching: {livePreviewFrame.sourceName}
                    </span>
                  </button>
                )}
              </div>
            </header>

            {/* ====================================================================
                CENTER STREAM: TURNS, TOOL EXECUTION TRACES & APPROVAL GATES
                ==================================================================== */}
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
              {turns.length === 0 && !activeAgentStream ? (
                <div className="mx-auto flex h-full max-w-2xl flex-col justify-center space-y-5">
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--accent)]">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{activeAgent.name}</span>
                    </div>
                    <h2 className="text-[20px] font-semibold tracking-tight text-[var(--fg-primary)]">
                      Code folders, live screen watch, voice &amp; desktop actions
                    </h2>
                    <p className="text-[12.5px] leading-relaxed text-[var(--fg-muted)]">
                      {activeAgent.description}
                    </p>
                  </div>

                  {/* Quick Capability Onboarding Cards */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <button
                      type="button"
                      onClick={() => void attachFolderToAgent(activeAgent.id)}
                      className="flex flex-col justify-between rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-left transition-colors hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      <FolderPlus className="h-4 w-4 text-[var(--accent)]" />
                      <div className="mt-2">
                        <div className="text-[12px] font-medium text-[var(--fg-primary)]">
                          1. Attach Code Folder
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                          {activeAgent.workspaceFolders.length > 0
                            ? `${activeAgent.workspaceFolders.length} folder(s) ready`
                            : 'Grant scoped access to your repository'}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => void captureSingleFrameToAgent()}
                      className="flex flex-col justify-between rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-left transition-colors hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      <Monitor className="h-4 w-4 text-[var(--ok)]" />
                      <div className="mt-2">
                        <div className="text-[12px] font-medium text-[var(--fg-primary)]">
                          2. Enable Screen Watch
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                          Let vision models see your display or app window
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => void toggleLiveCoPilot()}
                      className="flex flex-col justify-between rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-left transition-colors hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      <Mic className="h-4 w-4 text-[var(--violet)]" />
                      <div className="mt-2">
                        <div className="text-[12px] font-medium text-[var(--fg-primary)]">
                          3. Speak &amp; Control PC
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--fg-muted)]">
                          Start hands-free voice + screen + app control
                        </p>
                      </div>
                    </button>
                  </div>

                  {/* Starter Prompts */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {starterPrompts.map((sp) => (
                      <button
                        key={sp.label}
                        type="button"
                        onClick={() => {
                          setPromptText(sp.prompt)
                          textareaRef.current?.focus()
                        }}
                        className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 p-2.5 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        <div className="text-[11.5px] font-medium text-[var(--fg-primary)]">
                          {sp.label}
                        </div>
                        <div className="mt-1 line-clamp-2 text-[11px] text-[var(--fg-muted)]">
                          {sp.prompt}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mx-auto max-w-3xl space-y-5">
                  {turns.map((turn) => (
                    <div key={turn.id} className="space-y-2">
                      {turn.role === 'user' ? (
                        <div className="rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="text-[13px] whitespace-pre-wrap text-[var(--fg-primary)]">
                              {turn.content}
                            </div>
                            {turn.screenshotData && (
                              <button
                                type="button"
                                onClick={() => setZoomedImageBase64(turn.screenshotData)}
                                title="View captured Screen Watch frame"
                                className="shrink-0 overflow-hidden rounded-[6px] border border-[var(--border-strong)] cursor-pointer"
                              >
                                <img
                                  src={`data:image/jpeg;base64,${turn.screenshotData}`}
                                  alt="Captured screen"
                                  className="h-12 w-20 object-cover"
                                />
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2.5 pl-1">
                          <div className="flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
                            <div className="flex items-center gap-1.5">
                              <Bot className="h-3.5 w-3.5 text-[var(--accent)]" />
                              <span className="font-medium text-[var(--fg-secondary)]">
                                {activeAgent.name}
                              </span>
                              {turn.modelId && (
                                <span className="font-mono">
                                  · {turn.providerName} / {turn.modelId}
                                </span>
                              )}
                              {turn.latencyMs !== null && (
                                <span className="font-mono">· {turn.latencyMs}ms</span>
                              )}
                            </div>

                            {turn.content && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (speakingTurnId === turn.id) {
                                    stopSpeaking()
                                    setSpeakingTurnId(null)
                                    setSpeakingTurnBuffering(false)
                                  } else {
                                    setSpeakingTurnId(turn.id)
                                    setSpeakingTurnBuffering(true)
                                    speakText(turn.content, {
                                      voiceId: selectedVoiceId,
                                      rate: speechRate,
                                      onStart: () => setSpeakingTurnBuffering(false),
                                      onEnd: () => {
                                        setSpeakingTurnId(null)
                                        setSpeakingTurnBuffering(false)
                                      }
                                    })
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                              >
                                {speakingTurnId === turn.id ? (
                                  speakingTurnBuffering ? (
                                    <>
                                      <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" /> Buffering…
                                    </>
                                  ) : (
                                    <>
                                      <VolumeX className="h-3 w-3 text-[var(--violet)]" /> Stop
                                    </>
                                  )
                                ) : (
                                  <>
                                    <Volume2 className="h-3 w-3" /> Speak
                                  </>
                                )}
                              </button>
                            )}
                          </div>

                          {/* Tool Execution Traces */}
                          {turn.toolTraces.length > 0 && (
                            <div className="space-y-1.5">
                              {turn.toolTraces.map((tr) => (
                                <ToolTraceCard
                                  key={tr.id}
                                  trace={tr}
                                  onZoomScreenshot={setZoomedImageBase64}
                                />
                              ))}
                            </div>
                          )}

                          {turn.errorMessage ? (
                            <div className="rounded-[8px] border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
                              {turn.errorMessage}
                            </div>
                          ) : (
                            turn.content && <MarkdownMessage content={turn.content} />
                          )}
                        </div>
                      )}

                      {/* Inline Session Compaction Cutoff Divider */}
                      {activeAgentRun?.compactedSummary &&
                        activeAgentRun.compactedUpToSeq === turn.seq && (
                          <div className="rounded-[8px] border border-[var(--ok)]/30 bg-[var(--ok-soft)]/55 px-3.5 py-2 text-[11.5px]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 text-[var(--ok)]">
                                <Sparkles className="h-3.25 w-3.25 shrink-0" />
                                <span className="font-medium">
                                  Session context compacted up to Turn #{turn.seq} to save tokens
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setCompactedSummaryOpen((v) => !v)}
                                  className="text-[11px] font-medium text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
                                >
                                  {compactedSummaryOpen ? 'Hide summary' : 'Inspect summary'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void clearAgentRunCompaction(activeAgentRun.id)}
                                  className="text-[11px] text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                                >
                                  Restore full
                                </button>
                              </div>
                            </div>
                            {compactedSummaryOpen && (
                              <div className="mt-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 text-[11.5px] whitespace-pre-wrap text-[var(--fg-secondary)]">
                                {activeAgentRun.compactedSummary}
                              </div>
                            )}
                          </div>
                        )}
                    </div>
                  ))}

                  {/* User-Prompted Cloud Model Escalation Card (shown when local/free model hits persistent errors) */}
                  {pendingCloudEscalation &&
                    pendingCloudEscalation.runId === activeAgentRun?.id &&
                    !activeAgentStream && (
                      <div className="rounded-[10px] border border-[var(--accent)]/45 bg-[var(--bg-surface)] p-4 shadow-sm">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--fg-primary)]">
                              <Cloud className="h-4 w-4 text-[var(--accent)]" />
                              <span>Try Solving with a Cloud Model?</span>
                              <Badge tone="accent">User Confirmation</Badge>
                            </div>
                            <p className="text-[12px] leading-relaxed text-[var(--fg-secondary)]">
                              {pendingCloudEscalation.reason}
                            </p>
                            <p className="text-[11px] text-[var(--fg-muted)]">
                              Lokos never switches to paid cloud models without asking. Approving sends the compacted context
                              {fileMapTotals.entries > 0
                                ? ` + your $0 File Map (${fileMapTotals.entries} files)`
                                : ''}{' '}
                              and failure diagnostics to the selected cloud model for this turn.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={dismissCloudEscalation}
                            title="Dismiss cloud suggestion"
                            className="rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="mt-3">
                          <button
                            type="button"
                            onClick={() => setEscalationDiagOpen((v) => !v)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                          >
                            {escalationDiagOpen ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                            <span>Inspect prior attempt diagnostics</span>
                          </button>
                          {escalationDiagOpen && (
                            <pre className="mt-1.5 max-h-36 overflow-auto rounded-[6px] bg-[var(--bg-code)] p-2.5 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--fg-secondary)]">
                              {pendingCloudEscalation.failureDetails}
                            </pre>
                          )}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
                          <Select
                            aria-label="Select cloud model to try"
                            value={selectedCloudCandidateKey}
                            onChange={(e) => setSelectedCloudCandidateKey(e.target.value)}
                            className="h-8 w-auto max-w-md bg-[var(--bg-elevated)] font-mono text-[11.5px]"
                          >
                            {pendingCloudEscalation.cloudCandidates.map((c) => (
                              <option
                                key={`${c.configId}::${c.modelId}`}
                                value={`${c.configId}::${c.modelId}`}
                              >
                                {c.providerName} · {c.modelId} {c.isFree ? '($0 Free Cloud)' : '(Cloud)'}
                              </option>
                            ))}
                          </Select>

                          <div className="flex items-center gap-2">
                            <Button size="xs" variant="secondary" onClick={dismissCloudEscalation}>
                              Keep Local / Free
                            </Button>
                            <Button
                              size="xs"
                              variant="primary"
                              onClick={() => void handleAcceptCloudEscalation()}
                            >
                              <Cloud className="h-3.25 w-3.25" />
                              Try Solving with Cloud Model
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}

                  {/* Live Streaming Turn */}
                  {activeAgentStream && (
                    <div className="space-y-3">
                      <div className="rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="text-[13px] whitespace-pre-wrap text-[var(--fg-primary)]">
                            {activeAgentStream.prompt}
                          </div>
                          {activeAgentStream.capturedFrame && (
                            <img
                              src={`data:image/jpeg;base64,${activeAgentStream.capturedFrame.dataBase64}`}
                              alt="Live screen"
                              className="h-12 w-20 shrink-0 rounded-[6px] border border-[var(--border-strong)] object-cover"
                            />
                          )}
                        </div>
                      </div>

                      <div className="space-y-2.5 pl-1">
                        <div className="flex items-center gap-2 text-[11.5px] text-[var(--fg-secondary)]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                          <span>{activeAgent.name} working…</span>
                          <span className="text-[10.5px] text-[var(--fg-muted)]">
                            (Emergency Stop: Ctrl+Shift+.)
                          </span>
                        </div>

                        {activeAgentStream.traces.length > 0 && (
                          <div className="space-y-1.5">
                            {activeAgentStream.traces.map((tr) => (
                              <ToolTraceCard
                                key={tr.id}
                                trace={tr}
                                onZoomScreenshot={setZoomedImageBase64}
                              />
                            ))}
                          </div>
                        )}

                        {/* Interactive Confirmation Gate Card */}
                        {pendingApproval && (
                          <div className="rounded-[9px] border border-[var(--warn)]/55 bg-[var(--warn-soft)] p-3.5 text-[12px]">
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5 font-semibold text-[var(--fg-primary)]">
                                  <Hand className="h-3.75 w-3.75 text-[var(--warn)]" />
                                  <span>Confirmation Required — {pendingApproval.toolLabel}</span>
                                </div>
                                <div className="text-[12px] text-[var(--fg-secondary)]">
                                  {pendingApproval.summary}
                                </div>
                              </div>
                              <Badge tone="warn">Step {pendingApproval.step}</Badge>
                            </div>

                            <pre className="mt-2 max-h-36 overflow-auto rounded-[6px] bg-[var(--bg-code)] p-2 font-mono text-[11px] text-[var(--fg-secondary)]">
                              {JSON.stringify(pendingApproval.args, null, 2)}
                            </pre>

                            <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                              <Button
                                size="xs"
                                variant="danger"
                                onClick={() => void resolveAgentApproval('deny')}
                              >
                                Deny
                              </Button>
                              <Button
                                size="xs"
                                variant="secondary"
                                onClick={() => void resolveAgentApproval('approve-session')}
                              >
                                Allow “{pendingApproval.toolLabel}” for Session
                              </Button>
                              <Button
                                size="xs"
                                variant="primary"
                                onClick={() => void resolveAgentApproval('approve-once')}
                              >
                                <Check className="h-3 w-3" />
                                Approve Once
                              </Button>
                            </div>
                          </div>
                        )}

                        {activeAgentStream.text && (
                          <MarkdownMessage
                            content={activeAgentStream.text.replace(
                              /<(?:lokos_)?tool_call>[\s\S]*$/i,
                              ''
                            )}
                          />
                        )}
                      </div>
                    </div>
                  )}

                  <div ref={threadEndRef} />
                </div>
              )}
            </div>

            {/* ====================================================================
                BOTTOM MULTIMODAL COMPOSER (VOICE + SCREEN + PROMPT)
                ==================================================================== */}
            <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-5 py-3">
              <div className="mx-auto max-w-3xl">
                {(recording || transcribing) && (
                  <div className="mb-2 flex items-center justify-between rounded-[7px] border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-1.5 text-[11.5px]">
                    <div className="flex items-center gap-2.5">
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--danger)] opacity-75" />
                        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[var(--danger)]" />
                      </span>
                      <span className="font-medium text-[var(--fg-primary)]">
                        {transcribing
                          ? 'Transcribing speech…'
                          : liveHandsFree
                            ? 'Listening (Live Hands-Free — pause speaking to send)…'
                            : 'Listening via microphone…'}
                      </span>
                      {recording && (
                        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--bg-active)]">
                          <div
                            className="h-full bg-[var(--accent)] transition-all duration-75"
                            style={{ width: `${Math.round(audioLevel * 100)}%` }}
                          />
                        </div>
                      )}
                    </div>

                    {recording && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="xs"
                          variant="primary"
                          onClick={() => void stopListeningManual(true)}
                        >
                          Send Speech Now
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => {
                            voiceSessionRef.current?.cancel()
                            voiceSessionRef.current = null
                            setRecording(false)
                            setLiveHandsFree(false)
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-colors focus-within:border-[var(--border-focus)]">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={promptText}
                    onChange={(e) => setPromptText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        void dispatchPrompt(promptText, false)
                      }
                    }}
                    placeholder={
                      liveHandsFree
                        ? 'Live Voice + Screen Co-Pilot is listening — or type a command…'
                        : `Ask ${activeAgent.name} to edit code, watch your screen, or open/control apps…`
                    }
                    className="block max-h-44 w-full resize-none bg-transparent px-3.5 pt-3 pb-1.5 text-[13.5px] leading-[1.55] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] focus:outline-none"
                  />

                  <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-1">
                    <div className="flex items-center gap-1">
                      <IconButton
                        size="sm"
                        title="Attach a project folder to this agent"
                        onClick={() => void attachFolderToAgent(activeAgent.id)}
                      >
                        <FolderPlus className="h-3.75 w-3.75" />
                      </IconButton>

                      <IconButton
                        size="sm"
                        active={recording}
                        title={recording ? 'Stop voice recording' : 'Speak via microphone'}
                        onClick={() => {
                          if (recording) void stopListeningManual(false)
                          else void beginListening(false)
                        }}
                      >
                        {recording ? (
                          <MicOff className="h-3.75 w-3.75 text-[var(--danger)]" />
                        ) : (
                          <Mic className="h-3.75 w-3.75" />
                        )}
                      </IconButton>

                      <IconButton
                        size="sm"
                        active={activeAgent.screenWatchEnabled}
                        title="Capture & watch screen frame"
                        onClick={() => void captureSingleFrameToAgent()}
                      >
                        <Camera className="h-3.75 w-3.75" />
                      </IconButton>

                      <span className="ml-1 hidden text-[11px] text-[var(--fg-muted)] sm:inline">
                        {activeAgent.enabledTools.length} active tools · max {activeAgent.maxSteps}{' '}
                        steps
                      </span>
                    </div>

                    <div>
                      {activeAgentStream ? (
                        <Button
                          size="xs"
                          variant="danger"
                          onClick={() => void cancelAgentTurn()}
                        >
                          <Square className="h-3 w-3" />
                          Stop Agent
                        </Button>
                      ) : (
                        <Button
                          size="xs"
                          variant="primary"
                          disabled={!promptText.trim()}
                          onClick={() => void dispatchPrompt(promptText, false)}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                          Run
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* ====================================================================
          MODAL: CREATE / EDIT AGENT & TOOL PERMISSIONS
          ==================================================================== */}
      {editorModal && (
        <AgentEditorModal
          mode={editorModal.mode}
          agent={editorModal.mode === 'edit' ? editorModal.agent : undefined}
          toolCatalog={agentTools}
          onClose={() => setEditorModal(null)}
          onSave={async (input) => {
            if (editorModal.mode === 'create') {
              await createAgent(input)
            } else {
              await updateAgent(editorModal.agent.id, input)
            }
            setEditorModal(null)
          }}
          onDelete={
            editorModal.mode === 'edit'
              ? async () => {
                  await deleteAgent(editorModal.agent.id)
                  setEditorModal(null)
                }
              : undefined
          }
        />
      )}

      {/* ====================================================================
          MODAL: SCREEN / WINDOW WATCH SOURCE PICKER
          ==================================================================== */}
      {screenPickerOpen && activeAgent && (
        <Modal
          open
          onClose={() => setScreenPickerOpen(false)}
          width="xl"
          title="Choose Display or Window to Watch"
          subtitle="Lokos captures frames locally in the main process and sends them only to the model you selected."
        >
          {loadingSources ? (
            <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-[var(--fg-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading displays and open windows…
            </div>
          ) : (
            <div className="grid max-h-96 grid-cols-1 gap-2.5 overflow-y-auto sm:grid-cols-2 md:grid-cols-3">
              {screenSources.map((src) => {
                const selected = activeAgent.screenSourceId === src.id
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={async () => {
                      await patchActiveAgent({
                        screenWatchEnabled: true,
                        screenSourceId: src.id
                      })
                      setScreenPickerOpen(false)
                    }}
                    className={clsx(
                      'flex flex-col overflow-hidden rounded-[8px] border p-2 text-left transition-colors cursor-pointer',
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                    )}
                  >
                    <img
                      src={`data:image/jpeg;base64,${src.thumbnailBase64}`}
                      alt={src.name}
                      className="h-28 w-full rounded-[5px] bg-black object-contain"
                    />
                    <div className="mt-2 flex items-center justify-between gap-1.5">
                      <span className="truncate text-[11.5px] font-medium text-[var(--fg-primary)]">
                        {src.name}
                      </span>
                      <Badge tone={src.kind === 'screen' ? 'ok' : 'neutral'}>{src.kind}</Badge>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </Modal>
      )}

      {/* ====================================================================
          MODAL: $0 FREE/LOCAL WORKSPACE FILE MAP INSPECTOR
          ==================================================================== */}
      {fileMapModalOpen && activeAgent && (
        <Modal
          open
          onClose={() => setFileMapModalOpen(false)}
          width="xl"
          title={`Workspace File Map — ${activeAgent.name}`}
          subtitle="Pre-indexed using $0 free/local models (or static header scan) so coding models immediately know what every file does without wasting tokens."
          footer={
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[11.5px] text-[var(--fg-secondary)]">
                <Switch
                  checked={activeAgent.useFreeFileMap}
                  onChange={(next) => void patchActiveAgent({ useFreeFileMap: next })}
                  label="Inject $0 File Map into agent instructions"
                />
                <span>Inject $0 File Map into agent prompt</span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={fileMapBuilding}
                  onClick={() => void handleBuildFileMap(true)}
                >
                  <RefreshCw className={clsx('h-3.5 w-3.5', fileMapBuilding && 'animate-spin')} />
                  {fileMapBuilding ? 'Mapping…' : 'Re-index All ($0)'}
                </Button>
                <Button size="sm" variant="primary" onClick={() => setFileMapModalOpen(false)}>
                  Done
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-3 text-[12px]">
            <Input
              value={fileMapFilter}
              onChange={(e) => setFileMapFilter(e.target.value)}
              placeholder="Filter mapped files by path or purpose…"
            />

            <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1">
              {fileMaps.map((fm) => {
                const q = fileMapFilter.trim().toLowerCase()
                const filtered = q
                  ? fm.entries.filter(
                      (e) =>
                        e.relPath.toLowerCase().includes(q) ||
                        e.purpose.toLowerCase().includes(q)
                    )
                  : fm.entries
                return (
                  <div
                    key={fm.folderPath}
                    className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-mono text-[11.5px] font-semibold text-[var(--fg-primary)]">
                        <FolderOpen className="h-3.5 w-3.5 text-[var(--accent)]" />
                        <span>{fm.folderName}</span>
                        <span className="text-[10.5px] font-normal text-[var(--fg-muted)]">
                          ({fm.indexedCount}/{fm.totalEligibleCount} fresh)
                        </span>
                      </div>
                      {fm.entries[0]?.indexedByModel && (
                        <Badge tone="ok">{fm.entries[0].indexedByModel}</Badge>
                      )}
                    </div>

                    {filtered.length === 0 ? (
                      <p className="py-3 text-[11.5px] text-[var(--fg-muted)]">
                        {fm.entries.length === 0
                          ? 'No files mapped yet — click "Re-index All ($0)" to map this folder.'
                          : 'No files match your filter.'}
                      </p>
                    ) : (
                      <div className="divide-y divide-[var(--border-hairline)]">
                        {filtered.map((entry) => (
                          <div
                            key={`${fm.folderPath}:${entry.relPath}`}
                            className="flex flex-col gap-0.5 py-1.5 sm:flex-row sm:items-baseline sm:gap-3"
                          >
                            <span className="shrink-0 font-mono text-[11px] font-medium text-[var(--accent)]">
                              {entry.relPath}
                            </span>
                            <span className="text-[11.5px] text-[var(--fg-secondary)]">
                              {entry.purpose}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </Modal>
      )}

      {/* ====================================================================
          MODAL: ZOOMED SCREENSHOT INSPECTOR
          ==================================================================== */}
      {zoomedImageBase64 && (
        <Modal
          open
          onClose={() => setZoomedImageBase64(null)}
          width="xl"
          title="Captured Screen Watch Frame"
        >
          <img
            src={`data:image/jpeg;base64,${zoomedImageBase64}`}
            alt="Full screen capture"
            className="max-h-[72vh] w-full rounded-[7px] bg-black object-contain"
          />
        </Modal>
      )}
    </div>
  )
}

/* =================== Expandable Tool Execution Trace Card =================== */

function ToolTraceCard({
  trace,
  onZoomScreenshot
}: {
  trace: AgentToolTraceDTO
  onZoomScreenshot: (b64: string) => void
}) {
  const [expanded, setExpanded] = useState(false)

  const tone =
    trace.status === 'ok'
      ? 'ok'
      : trace.status === 'error' || trace.status === 'denied'
        ? 'danger'
        : trace.status === 'awaiting-approval'
          ? 'warn'
          : 'accent'

  return (
    <div className="overflow-hidden rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 text-[11.5px]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-1.75 text-left hover:bg-[var(--bg-hover)] cursor-pointer"
      >
        <div className="flex min-w-0 items-center gap-2">
          {expanded ? (
            <ChevronDown className="h-3.25 w-3.25 shrink-0 text-[var(--fg-muted)]" />
          ) : (
            <ChevronRight className="h-3.25 w-3.25 shrink-0 text-[var(--fg-muted)]" />
          )}
          <Wrench className="h-3.25 w-3.25 shrink-0 text-[var(--accent)]" />
          <span className="font-mono text-[11.5px] font-medium text-[var(--fg-primary)]">
            {trace.toolId}
          </span>
          <span className="truncate font-mono text-[10.5px] text-[var(--fg-muted)]">
            {Object.entries(trace.args)
              .map(([k, v]) => `${k}=${typeof v === 'string' ? v.slice(0, 36) : JSON.stringify(v)}`)
              .join(', ')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {trace.durationMs !== null && (
            <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
              {trace.durationMs}ms
            </span>
          )}
          <Badge tone={tone}>{trace.status}</Badge>
        </div>
      </button>

      {expanded && (
        <div className="space-y-2 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/50 p-2.5">
          <div>
            <div className="mb-1 text-[10px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
              Arguments
            </div>
            <pre className="max-h-32 overflow-auto rounded-[5px] bg-[var(--bg-code)] p-2 font-mono text-[10.5px] text-[var(--fg-secondary)]">
              {JSON.stringify(trace.args, null, 2)}
            </pre>
          </div>
          {trace.output && (
            <div>
              <div className="mb-1 text-[10px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                Result
              </div>
              <pre className="max-h-52 overflow-auto rounded-[5px] bg-[var(--bg-code)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--fg-secondary)]">
                {trace.output}
              </pre>
            </div>
          )}
          {trace.capturedScreenshotBase64 && (
            <button
              type="button"
              onClick={() => onZoomScreenshot(trace.capturedScreenshotBase64!)}
              className="inline-flex items-center gap-2 rounded-[6px] border border-[var(--border-subtle)] p-1.5 text-[11px] text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <img
                src={`data:image/jpeg;base64,${trace.capturedScreenshotBase64}`}
                alt="Tool screen capture"
                className="h-10 w-16 rounded object-cover"
              />
              <span>Inspect captured screen frame</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/* =================== Agent Configuration & Permissions Modal =================== */

function AgentEditorModal({
  mode,
  agent,
  toolCatalog,
  onClose,
  onSave,
  onDelete
}: {
  mode: 'create' | 'edit'
  agent?: AgentDTO
  toolCatalog: AgentToolDescriptor[]
  onClose: () => void
  onSave: (input: AgentInput) => Promise<void>
  onDelete?: () => Promise<void>
}) {
  const [draft, setDraft] = useState<AgentInput>(() =>
    agent
      ? {
          name: agent.name,
          description: agent.description,
          rolePrompt: agent.rolePrompt,
          configId: agent.configId,
          modelId: agent.modelId,
          workspaceFolders: [...agent.workspaceFolders],
          enabledTools: [...agent.enabledTools],
          approvalMode: agent.approvalMode,
          maxSteps: agent.maxSteps,
          voiceAutoSpeak: agent.voiceAutoSpeak,
          screenWatchEnabled: agent.screenWatchEnabled,
          screenSourceId: agent.screenSourceId,
          useFreeFileMap: agent.useFreeFileMap,
          promptCloudEscalation: agent.promptCloudEscalation
        }
      : {
          name: 'Custom Coding & Desktop Agent',
          description: 'Custom AI agent with scoped folders, voice, screen watch, and tools.',
          rolePrompt:
            'You are a helpful AI engineering and computer assistant. Verify facts and inspect files before modifying them.',
          configId: 'auto',
          modelId: 'auto',
          workspaceFolders: [],
          enabledTools: [
            'list_workspace_files',
            'search_workspace_code',
            'read_workspace_file',
            'write_workspace_file',
            'capture_screen',
            'open_application_or_url',
            'calculator'
          ],
          approvalMode: 'confirm-sensitive',
          maxSteps: 10,
          voiceAutoSpeak: false,
          screenWatchEnabled: false,
          screenSourceId: null,
          useFreeFileMap: true,
          promptCloudEscalation: true
        }
  )
  const [confirmDel, setConfirmDel] = useState(false)

  const toggleTool = (id: AgentToolId) => {
    setDraft((d) => ({
      ...d,
      enabledTools: d.enabledTools.includes(id)
        ? d.enabledTools.filter((t) => t !== id)
        : [...d.enabledTools, id]
    }))
  }

  const pickFolder = async () => {
    const picked = await ipcInvoke('agents:pickFolder')
    if (!picked) return
    setDraft((d) => ({
      ...d,
      workspaceFolders: Array.from(new Set([...d.workspaceFolders, picked]))
    }))
  }

  const categories: AgentToolCategory[] = ['workspace', 'screen-computer', 'utility']

  return (
    <Modal
      open
      onClose={onClose}
      width="xl"
      title={mode === 'create' ? 'Create AI Agent' : `Configure ${agent?.name ?? 'Agent'}`}
      subtitle="Define role instructions, attached code folders, tool permissions, and execution limits."
      footer={
        <div className="flex w-full items-center justify-between">
          <div>
            {mode === 'edit' && onDelete && (
              confirmDel ? (
                <div className="flex items-center gap-1.5">
                  <Button size="xs" variant="danger" onClick={() => void onDelete()}>
                    Confirm Delete
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => setConfirmDel(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button size="sm" variant="danger" onClick={() => setConfirmDel(true)}>
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Agent
                </Button>
              )
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!draft.name.trim()}
              onClick={() => void onSave(draft)}
            >
              {mode === 'create' ? 'Create Agent' : 'Save Agent'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1 text-[12px]">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
              Agent Name
            </label>
            <Input
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
              Approval Gate Policy
            </label>
            <Select
              value={draft.approvalMode}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  approvalMode: e.target.value as AgentApprovalMode
                }))
              }
            >
              <option value="confirm-sensitive">Ask before sensitive actions (Default)</option>
              <option value="confirm-all">Ask before every tool execution</option>
              <option value="autonomous">Autonomous (Hands-Free)</option>
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
              Max Tool Steps / Turn (1–25)
            </label>
            <Input
              type="number"
              min={1}
              max={25}
              value={draft.maxSteps}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  maxSteps: Math.min(25, Math.max(1, Number(e.target.value) || 8))
                }))
              }
              className="font-mono"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
            Short Description
          </label>
          <Input
            value={draft.description}
            onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
          />
        </div>

        <div>
          <label className="mb-1 block text-[11.5px] font-medium text-[var(--fg-secondary)]">
            Role &amp; System Instructions
          </label>
          <Textarea
            rows={3}
            value={draft.rolePrompt}
            onChange={(e) => setDraft((d) => ({ ...d, rolePrompt: e.target.value }))}
          />
        </div>

        {/* Workspace Folders */}
        <div className="space-y-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="font-medium text-[var(--fg-primary)]">
                Permitted Workspace Code Folders
              </div>
              <p className="text-[11px] text-[var(--fg-muted)]">
                File read/write/command tools are strictly sandboxed to these directories.
              </p>
            </div>
            <Button size="xs" variant="secondary" onClick={() => void pickFolder()}>
              <FolderPlus className="h-3.25 w-3.25" />
              Add Folder
            </Button>
          </div>

          {draft.workspaceFolders.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {draft.workspaceFolders.map((f) => (
                <span
                  key={f}
                  className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[11px]"
                >
                  <FolderOpen className="h-3 w-3 text-[var(--accent)]" />
                  <span>{f}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        workspaceFolders: d.workspaceFolders.filter((x) => x !== f)
                      }))
                    }
                    className="text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Token Optimization & Tiered Cloud Escalation Policy */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="flex items-start justify-between gap-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3">
            <div className="space-y-0.5">
              <div className="font-medium text-[var(--fg-primary)]">
                $0 Free/Local Workspace File Map
              </div>
              <p className="text-[11px] text-[var(--fg-muted)]">
                Use $0 free or local models to mark what every file does so solving models skip redundant file reads.
              </p>
            </div>
            <Switch
              checked={draft.useFreeFileMap ?? true}
              onChange={(next) => setDraft((d) => ({ ...d, useFreeFileMap: next }))}
              label="Use $0 free/local workspace file map"
            />
          </div>

          <div className="flex items-start justify-between gap-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3">
            <div className="space-y-0.5">
              <div className="font-medium text-[var(--fg-primary)]">
                Prompt for Cloud Model on Problems
              </div>
              <p className="text-[11px] text-[var(--fg-muted)]">
                If a local or free model hits repeated errors, ask before retrying on an enabled cloud model.
              </p>
            </div>
            <Switch
              checked={draft.promptCloudEscalation ?? true}
              onChange={(next) => setDraft((d) => ({ ...d, promptCloudEscalation: next }))}
              label="Prompt for cloud model escalation"
            />
          </div>
        </div>

        {/* Tool Permissions Matrix */}
        <div className="space-y-3">
          {categories.map((cat) => {
            const items = toolCatalog.filter((t) => t.category === cat)
            return (
              <div
                key={cat}
                className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
              >
                <div className="mb-2 text-[11.5px] font-semibold text-[var(--fg-primary)]">
                  {CATEGORY_LABELS[cat]}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {items.map((tool) => {
                    const checked = draft.enabledTools.includes(tool.id)
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => toggleTool(tool.id)}
                        className={clsx(
                          'flex items-start gap-2.5 rounded-[7px] border p-2 text-left transition-colors cursor-pointer',
                          checked
                            ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)]/50'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)]/35 hover:border-[var(--border-strong)]'
                        )}
                      >
                        <span
                          className={clsx(
                            'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border',
                            checked
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                              : 'border-[var(--border-strong)] bg-[var(--bg-input)]'
                          )}
                        >
                          {checked && <Check className="h-2.75 w-2.75" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11.5px] font-medium text-[var(--fg-primary)]">
                              {tool.label}
                            </span>
                            {tool.sensitive ? (
                              <Badge tone="warn">Confirm</Badge>
                            ) : (
                              <Badge tone="ok">Read-only</Badge>
                            )}
                          </div>
                          <p className="mt-0.5 text-[10.5px] leading-snug text-[var(--fg-muted)]">
                            {tool.description}
                          </p>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </Modal>
  )
}
