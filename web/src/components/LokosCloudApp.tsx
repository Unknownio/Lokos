'use client'

import clsx from 'clsx'
import {
  Brain,
  Check,
  Copy,
  Download,
  Edit3,
  FileCode2,
  FileText,
  Gauge,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  Mail,
  Menu,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UploadCloud,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  b64encode,
  deriveE2eKey,
  verifyKeyCheck
} from '@/lib/client-crypto'
import {
  buildClientMemoryPromptBlock,
  clearLocalWorkspaceData,
  DEFAULT_CLOUD_SETTINGS,
  loadInstantLocalPrefs,
  loadPersistedSessionCryptoKey,
  persistSessionCryptoKey,
  saveInstantLocalPrefs,
  WorkspaceDataStore,
  type ActivityEventItem,
  type ActivityEventKind,
  type AgentProfileItem,
  type AttachmentItem,
  type CloudSettings,
  type ComparisonRunItem,
  type ConversationItem,
  type DocumentItem,
  type FolderItem,
  type MemoryItem,
  type MessageItem,
  type PromptPresetItem,
  type UiLanguage,
  type WorkspaceDataStoreInstance
} from '@/lib/client-vault'
import type { StreamProxyEvent } from '@/lib/chat-proxy'
import {
  DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
  DEFAULT_OPENAI_COMPATIBLE_NAME,
  type CloudModelDTO,
  type CloudProviderKind,
  type ProviderDTO,
  type WebModelPolicyDTO
} from '@/lib/provider-types'
import {
  buildRealActivityTimeline,
  resolveProviderFamilyCards,
  type ProviderCheckRecord
} from '@/lib/workspace-analytics'
import { ChatComposer } from './ChatComposer'
import { DashboardWorkspace } from './DashboardWorkspace'
import { MarkdownRenderer } from './MarkdownRenderer'
import { modelKey } from './ModelSelectorPopover'
import { NerdMetadataBar } from './NerdMetadataBar'
import { LokosLogo, ProviderLogo } from './ProviderLogo'
import {
  SettingsWorkspace,
  type ClientLogEntry,
  type DeviceSessionInfo,
  type SettingsTabId
} from './SettingsWorkspace'
import {
  AgentsWorkspaceView,
  AnalyticsWorkspaceView,
  ConversationsLibraryView,
  ModelComparisonView,
  ModelLibraryView
} from './WorkspaceFeatureViews'
import { WorkspaceSidebar, type ActiveWorkspaceView } from './WorkspaceSidebar'
import { GlobalSearchPalette, WorkspaceTopBar } from './WorkspaceTopBar'

export interface SessionUserInfo {
  id: string
  username: string
  email?: string | null
  avatarDataUrl?: string | null
  isAdmin?: boolean
  createdAt?: number
  kdfSalt: string
  kdfIterations: number
  keyCheck: string | null
}

const I18N: Record<
  UiLanguage,
  {
    newChat: string
    searchPlaceholder: string
    pinned: string
    projects: string
    recent: string
    documents: string
    memory: string
    settings: string
    composerPlaceholder: string
    welcomeTitle: string
    welcomeSub: string
  }
> = {
  en: {
    newChat: 'New Chat',
    searchPlaceholder: 'Search conversations…',
    pinned: 'Pinned',
    projects: 'Projects',
    recent: 'Recent',
    documents: 'Documents',
    memory: 'Memory',
    settings: 'Settings',
    composerPlaceholder: 'Ask anything, paste code, or drop files…',
    welcomeTitle: 'How can I help you build today?',
    welcomeSub: 'End-to-end encrypted workspace · Markdown, LaTeX & live MCP search ready.'
  },
  sq: {
    newChat: 'Bisedë e re',
    searchPlaceholder: 'Kërko bisedat…',
    pinned: 'Të fiksuara',
    projects: 'Projektet',
    recent: 'Të fundit',
    documents: 'Dokumentet',
    memory: 'Kujtesa',
    settings: 'Cilësimet',
    composerPlaceholder: 'Pyet çfarë të duash, ngjit kod ose lësho skedarë…',
    welcomeTitle: 'Si mund të të ndihmoj sot?',
    welcomeSub: 'Hapësirë pune e enkriptuar skaj-më-skaj · Markdown, LaTeX dhe kërkimi në web gati.'
  },
  es: {
    newChat: 'Nuevo chat',
    searchPlaceholder: 'Buscar conversaciones…',
    pinned: 'Fijados',
    projects: 'Proyectos',
    recent: 'Recientes',
    documents: 'Documentos',
    memory: 'Memoria',
    settings: 'Ajustes',
    composerPlaceholder: 'Pregunta lo que quieras, pega código o suelta archivos…',
    welcomeTitle: '¿En qué trabajamos hoy?',
    welcomeSub: 'Espacio cifrado de extremo a extremo.'
  },
  de: {
    newChat: 'Neuer Chat',
    searchPlaceholder: 'Unterhaltungen suchen…',
    pinned: 'Angepinnt',
    projects: 'Projekte',
    recent: 'Verlauf',
    documents: 'Dokumente',
    memory: 'Gedächtnis',
    settings: 'Einstellungen',
    composerPlaceholder: 'Frage stellen, Code einfügen oder Dateien ablegen…',
    welcomeTitle: 'Woran arbeiten wir heute?',
    welcomeSub: 'Ende-zu-Ende-verschlüsselter KI-Arbeitsbereich.'
  },
  fr: {
    newChat: 'Nouveau chat',
    searchPlaceholder: 'Rechercher…',
    pinned: 'Épinglés',
    projects: 'Projets',
    recent: 'Récents',
    documents: 'Documents',
    memory: 'Mémoire',
    settings: 'Paramètres',
    composerPlaceholder: 'Posez une question, collez du code ou déposez un fichier…',
    welcomeTitle: 'Que construisons-nous aujourd’hui ?',
    welcomeSub: 'Espace IA chiffré de bout en bout.'
  },
  ja: {
    newChat: '新しいチャット',
    searchPlaceholder: '会話を検索…',
    pinned: 'ピン留め',
    projects: 'プロジェクト',
    recent: '最近の履歴',
    documents: 'ドキュメント',
    memory: 'メモリ',
    settings: '設定',
    composerPlaceholder: '質問を入力、コードを貼り付け、またはファイルをドロップ…',
    welcomeTitle: '今日は何を構築しますか？',
    welcomeSub: 'エンドツーエンド暗号化されたAIワークスペース'
  }
}

const CHAT_WIDTH_PX: Record<CloudSettings['chatWidth'], string> = {
  narrow: '680px',
  standard: '780px',
  wide: '960px',
  full: '100%'
}

const DESKTOP_RELEASES_URL = 'https://github.com/Unknownio/Lokos/releases'

function hasBuildProjectIntent(text: string): boolean {
  const q = text.trim()
  if (q.length < 6) return false
  return /\b(?:build|create|make|scaffold|generate|develop|code|write|design|krijo|ndërto|nderto|bëj|bej)\b[\s\S]{0,90}\b(?:app|application|website|web\s*app|site|page|project|game|tool|script|bot|extension|dashboard|api|server|cli|component|file|files|program|software|aplikacion|faqe|projekt|lojë|loje|skedar)\b/i.test(
    q
  )
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`
}

function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Browser'
  const ua = navigator.userAgent
  if (/iPhone|iPad/i.test(ua)) return 'iPhone / iOS Safari'
  if (/Android/i.test(ua)) return 'Android Browser'
  if (/Windows/i.test(ua)) return 'Windows Desktop'
  if (/Mac/i.test(ua)) return 'macOS Browser'
  return 'Web Browser'
}

export function LokosCloudApp({
  initialUser = null
}: {
  initialUser?: SessionUserInfo | null
}) {
  const router = useRouter()
  const [booting, setBooting] = useState(true)
  const [sessionUser, setSessionUser] = useState<SessionUserInfo | null>(initialUser)
  const [store, setStore] = useState<WorkspaceDataStoreInstance | null>(null)
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('account')
  const [initialAddingProviderKind, setInitialAddingProviderKind] =
    useState<CloudProviderKind | null>(null)

  // Device sync password confirmation (only needed if browser IndexedDB key cache was cleared while cookie remained)
  const [pwInput, setPwInput] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)

  // Workspace navigation & layout state
  const [settings, setSettings] = useState<CloudSettings>(() => ({
    ...DEFAULT_CLOUD_SETTINGS,
    ...loadInstantLocalPrefs()
  }))
  const [view, setView] = useState<ActiveWorkspaceView>('dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false)
  const [preselectedCompareKeys, setPreselectedCompareKeys] = useState<string[]>([])
  const [toast, setToast] = useState<string | null>(null)
  const [draggingFiles, setDraggingFiles] = useState(false)

  // Account workspace collections
  const [conversations, setConversations] = useState<ConversationItem[]>([])
  const [folders, setFolders] = useState<FolderItem[]>([])
  const [customPrompts, setCustomPrompts] = useState<PromptPresetItem[]>([])
  const [messages, setMessages] = useState<MessageItem[]>([])
  const [documents, setDocuments] = useState<DocumentItem[]>([])
  const [memories, setMemories] = useState<MemoryItem[]>([])
  const [agents, setAgents] = useState<AgentProfileItem[]>([])
  const [comparisons, setComparisons] = useState<ComparisonRunItem[]>([])
  const [activities, setActivities] = useState<ActivityEventItem[]>([])
  const [quota, setQuota] = useState({ usedBytes: 0, quotaBytes: 50 * 1024 * 1024 })
  const [syncing, setSyncing] = useState(false)
  const [logs, setLogs] = useState<ClientLogEntry[]>([])

  // Providers & models
  const [providers, setProviders] = useState<ProviderDTO[]>([])
  const [models, setModels] = useState<CloudModelDTO[]>([])
  const [webModelPolicy, setWebModelPolicy] = useState<WebModelPolicyDTO | null>(null)
  const [providerChecks, setProviderChecks] = useState<Record<string, ProviderCheckRecord>>({})
  const [selectedProviderId, setSelectedProviderId] = useState('')
  const [selectedModelId, setSelectedModelId] = useState('')
  const [loadingModels, setLoadingModels] = useState(false)
  const [devices, setDevices] = useState<DeviceSessionInfo[]>([])

  // Active conversation & composer
  const [activeConvId, setActiveConvId] = useState<string | null>(null)
  const [draftSystemPrompt, setDraftSystemPrompt] = useState('')
  const [webSearchActive, setWebSearchActive] = useState(false)
  const [composer, setComposer] = useState('')
  const [attachments, setAttachments] = useState<AttachmentItem[]>([])
  const [streamingText, setStreamingText] = useState<string | null>(null)
  const [livePerfText, setLivePerfText] = useState<string | null>(null)
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null)
  const [touchNerdMsgId, setTouchNerdMsgId] = useState<string | null>(null)
  const [dismissedDesktopCtaConvId, setDismissedDesktopCtaConvId] = useState<string | null>(null)

  // Inline user message edit state
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editingMsgDraft, setEditingMsgDraft] = useState('')

  // Docs & Memory editors
  const [editingDoc, setEditingDoc] = useState<DocumentItem | null>(null)
  const [docName, setDocName] = useState('')
  const [docBody, setDocBody] = useState('')
  const [docNotes, setDocNotes] = useState('')
  const [newMemKey, setNewMemKey] = useState('')
  const [newMemContent, setNewMemContent] = useState('')

  // Voice recording
  const [recording, setRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const mediaRecRef = useRef<MediaRecorder | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const sidebarSearchRef = useRef<HTMLInputElement | null>(null)

  const labels = I18N[settings.language] ?? I18N.en

  const pushLog = useCallback(
    (level: ClientLogEntry['level'], event: string, detail: string) => {
      setLogs((prev) => {
        if (!settings.clientLogging) return prev
        return [{ id: uid('log'), ts: Date.now(), level, event, detail }, ...prev.slice(0, 99)]
      })
    },
    [settings.clientLogging]
  )

  const notify = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3800)
  }, [])

  // Apply design tokens (theme, accent, font size, density, corners, animations) to <html>
  useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    const sysDark = window.matchMedia('(prefers-color-scheme: dark)').matches
    const effectiveTheme =
      settings.theme === 'system' ? (sysDark ? 'dark' : 'light') : settings.theme
    root.dataset.theme = effectiveTheme
    root.classList.toggle('dark', effectiveTheme === 'dark')
    root.dataset.accent = settings.accentColor
    root.dataset.fontsize = settings.fontSize
    root.dataset.density = settings.density
    root.dataset.corners = settings.roundedCorners
    root.dataset.animations = settings.animationsEnabled ? 'on' : 'off'
    root.style.setProperty('--chat-max-w', CHAT_WIDTH_PX[settings.chatWidth])
    saveInstantLocalPrefs(settings)
  }, [settings])

  // Sync sidebar open state with sidebarBehavior preference
  useEffect(() => {
    if (settings.sidebarBehavior === 'collapsed') setSidebarOpen(false)
    else if (settings.sidebarBehavior === 'expanded') setSidebarOpen(true)
    else if (typeof window !== 'undefined') setSidebarOpen(window.innerWidth >= 1024)
  }, [settings.sidebarBehavior])


  const handleExpiredSession = useCallback(async () => {
    await clearLocalWorkspaceData()
    setStore(null)
    setSessionUser(null)
    router.replace('/signin?reason=expired')
  }, [router])

  const refreshFromStore = useCallback((v: WorkspaceDataStoreInstance) => {
    setConversations(v.list<ConversationItem>('conversation'))
    setFolders(v.list<FolderItem>('folder'))
    setCustomPrompts(v.list<PromptPresetItem>('prompt'))
    setMessages(v.list<MessageItem>('message'))
    setDocuments(v.list<DocumentItem>('document'))
    setMemories(v.list<MemoryItem>('memory'))
    setAgents(v.list<AgentProfileItem>('agent'))
    setComparisons(v.list<ComparisonRunItem>('comparison'))
    setActivities(v.list<ActivityEventItem>('activity'))
    const st = v.getSettings()
    setSettings(st)
  }, [])

  const recordActivity = useCallback(
    async (kind: ActivityEventKind, title: string, detail?: string) => {
      if (!store) return
      const item: ActivityEventItem = {
        id: uid('act'),
        kind,
        title,
        detail,
        createdAt: Date.now()
      }
      await store.put('activity', item)
      const all = store.list<ActivityEventItem>('activity')
      if (all.length > 120) {
        for (const stale of all.slice(120)) {
          await store.remove(stale.id, 'activity')
        }
      }
      setActivities(store.list<ActivityEventItem>('activity'))
    },
    [store]
  )

  const loadProvidersAndModels = useCallback(
    async (
      freeOnlyPref: boolean,
      preferredProvId?: string | null,
      preferredModelId?: string | null
    ) => {
      const res = await fetch('/api/providers', { cache: 'no-store' })
      if (res.status === 401) {
        await handleExpiredSession()
        return
      }
      if (!res.ok) return
      let { providers: list } = (await res.json()) as { providers: ProviderDTO[] }

      // Fetch active Web Model Governance Policy & admin status
      fetch('/api/model-policy', { cache: 'no-store' })
        .then(async (pr) => {
          if (!pr.ok) return
          const pd = (await pr.json()) as {
            policy?: WebModelPolicyDTO
            isAdmin?: boolean
          }
          if (pd.policy) setWebModelPolicy(pd.policy)
          if (typeof pd.isAdmin === 'boolean') {
            setSessionUser((cur) => (cur ? { ...cur, isAdmin: pd.isAdmin } : cur))
          }
        })
        .catch(() => undefined)

      // One-time auto-connect for existing accounts created before default OpenAI-compatible seeding
      if (
        list.length === 0 &&
        typeof window !== 'undefined' &&
        !window.localStorage.getItem('lokos.defaultOpenAiCompatibleSeeded')
      ) {
        window.localStorage.setItem('lokos.defaultOpenAiCompatibleSeeded', '1')
        const seedRes = await fetch('/api/providers', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            kind: 'openai-compatible',
            name: DEFAULT_OPENAI_COMPATIBLE_NAME,
            baseUrl: DEFAULT_OPENAI_COMPATIBLE_BASE_URL
          })
        }).catch(() => null)
        if (seedRes?.ok) {
          const seeded = (await seedRes.json()) as { provider?: ProviderDTO }
          if (seeded.provider) list = [seeded.provider]
        }
      }

      setProviders(list)

      const enabled = list.filter((p) => p.enabled)
      if (enabled.length === 0) {
        setModels([])
        return
      }
      setLoadingModels(true)
      try {
        const allModels: CloudModelDTO[] = []
        const checksPatch: Record<string, ProviderCheckRecord> = {}
        await Promise.all(
          enabled.map(async (p) => {
            const q = p.kind === 'openrouter' && freeOnlyPref ? '?freeOnly=1' : ''
            const t0 = performance.now()
            try {
              const mr = await fetch(`/api/providers/${p.id}/models${q}`, { cache: 'no-store' })
              const elapsed = Math.round(performance.now() - t0)
              if (mr.ok) {
                const d = (await mr.json()) as {
                  models: CloudModelDTO[]
                  latencyMs?: number
                }
                allModels.push(...d.models)
                checksPatch[p.id] = {
                  status: 'ok',
                  checkedAt: Date.now(),
                  latencyMs: d.latencyMs ?? elapsed,
                  modelCount: d.models.length
                }
              } else {
                const errData = (await mr.json().catch(() => ({}))) as {
                  error?: { message?: string }
                }
                checksPatch[p.id] = {
                  status: 'error',
                  checkedAt: Date.now(),
                  latencyMs: elapsed,
                  modelCount: 0,
                  detail: errData.error?.message || `HTTP ${mr.status}`
                }
              }
            } catch (err) {
              checksPatch[p.id] = {
                status: 'error',
                checkedAt: Date.now(),
                modelCount: 0,
                detail: (err as Error).message || 'Network error'
              }
            }
          })
        )
        setProviderChecks((prev) => ({ ...prev, ...checksPatch }))
        setModels(allModels)
        if (allModels.length > 0) {
          const match =
            allModels.find(
              (m) => m.providerId === preferredProvId && m.modelId === preferredModelId
            ) ?? allModels[0]!
          setSelectedProviderId((curProv) => {
            const fallback = allModels.find((m) => m.providerId === curProv) ?? match
            setSelectedModelId((curMod) => {
              const stillValid = allModels.some(
                (m) => m.providerId === curProv && m.modelId === curMod
              )
              return stillValid ? curMod : fallback.modelId
            })
            return fallback.providerId
          })
        } else {
          setSelectedProviderId('')
          setSelectedModelId('')
        }
      } finally {
        setLoadingModels(false)
      }
    },
    [handleExpiredSession]
  )

  const bootWithCryptoKey = useCallback(
    async (user: SessionUserInfo, key: CryptoKey) => {
      const v = new WorkspaceDataStore(user.id, key)
      await v.hydrateFromIndexedDb()
      refreshFromStore(v)
      setStore(v)

      const st = v.getSettings()
      setDraftSystemPrompt(st.defaultSystemPrompt || '')
      if (st.defaultLanding === 'documents') {
        setView('documents')
      } else if (st.defaultLanding === 'last-chat') {
        const first = v.list<ConversationItem>('conversation').find((c) => !c.archived)
        setActiveConvId(first?.id ?? null)
        setView('chat')
      } else if (st.defaultLanding === 'new-chat') {
        setActiveConvId(null)
        setView('chat')
      } else {
        setActiveConvId(null)
        setView('dashboard')
      }

      setSyncing(true)
      try {
        const q = await v.sync()
        setQuota(q)
        refreshFromStore(v)
        const syncedSt = v.getSettings()
        if (syncedSt.defaultLanding === 'last-chat') {
          const first = v.list<ConversationItem>('conversation')[0]
          setActiveConvId((cur) => cur ?? first?.id ?? null)
        }
      } catch (err) {
        if ((err as Error).message.includes('401')) {
          await handleExpiredSession()
          return
        }
      } finally {
        setSyncing(false)
      }
      void loadProvidersAndModels(st.openRouterFreeOnly, st.defaultProviderId, st.defaultModelId)
      pushLog('info', 'session.ready', `Workspace ready for @${user.username}`)
    },
    [handleExpiredSession, loadProvidersAndModels, pushLog, refreshFromStore]
  )

  const unlockWithPassword = useCallback(
    async (user: SessionUserInfo, password: string) => {
      const key = await deriveE2eKey(password, user.kdfSalt, user.kdfIterations)
      if (user.keyCheck && !(await verifyKeyCheck(key, user.keyCheck))) {
        throw new Error('Incorrect password for this account.')
      }
      await persistSessionCryptoKey(user.id, key)
      await bootWithCryptoKey(user, key)
    },
    [bootWithCryptoKey]
  )

  // Register Service Worker & seamlessly restore authenticated session
  useEffect(() => {
    let cancelled = false
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined)
    }

    const restore = async () => {
      try {
        let activeUser = initialUser
        if (!activeUser) {
          const res = await fetch('/api/auth/me', { cache: 'no-store' })
          if (!res.ok) {
            if (!cancelled) router.replace('/signin')
            return
          }
          const data = (await res.json()) as { user: SessionUserInfo }
          activeUser = data.user
        }
        if (cancelled) return
        setSessionUser(activeUser)

        const cachedKey = await loadPersistedSessionCryptoKey(activeUser.id)
        if (cachedKey) {
          const valid =
            !activeUser.keyCheck || (await verifyKeyCheck(cachedKey, activeUser.keyCheck))
          if (valid && !cancelled) {
            await bootWithCryptoKey(activeUser, cachedKey)
          }
        }
      } finally {
        if (!cancelled) setBooting(false)
      }
    }

    void restore()
    return () => {
      cancelled = true
    }
  }, [bootWithCryptoKey, initialUser, router])

  const updateSettings = useCallback(
    async (patch: Partial<CloudSettings>) => {
      setSettings((prev) => {
        const next: CloudSettings = { ...prev, ...patch, id: 'settings_singleton' }
        saveInstantLocalPrefs(next)
        if (store) void store.put('settings', next)
        return next
      })
    },
    [store]
  )

  // Global keyboard shortcuts: ⌘N New Chat, ⌘K Search, ⌘B Sidebar, ⌘/ Nerd Mode, ⌘, Settings, Esc Stop
  useEffect(() => {
    if (!store) return
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape' && abortRef.current) {
        abortRef.current.abort()
        return
      }
      if (!mod) return
      const k = e.key.toLowerCase()
      if (k === 'n') {
        e.preventDefault()
        setActiveConvId(null)
        setView('chat')
      } else if (k === 'k') {
        e.preventDefault()
        setGlobalSearchOpen((v) => !v)
      } else if (k === 'b') {
        e.preventDefault()
        const nextOpen = !sidebarOpen
        setSidebarOpen(nextOpen)
        void updateSettings({ sidebarBehavior: nextOpen ? 'expanded' : 'collapsed' })
      } else if (k === 'e' && e.shiftKey) {
        e.preventDefault()
        setSettingsTab('account')
        setView('settings')
      } else if (k === '/') {
        e.preventDefault()
        void updateSettings({ nerdMode: !settings.nerdMode })
        notify(`Nerd Mode ${!settings.nerdMode ? 'ON (engineering telemetry visible)' : 'OFF'}`)
      } else if (k === ',') {
        e.preventDefault()
        setView((v) => (v === 'settings' ? 'dashboard' : 'settings'))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store, sidebarOpen, settings.nerdMode, updateSettings, notify])

  const handleConfirmDevicePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!sessionUser) return
    setAuthError(null)
    setAuthBusy(true)
    try {
      await unlockWithPassword(sessionUser, pwInput)
      setPwInput('')
    } catch (err) {
      setAuthError((err as Error).message)
    } finally {
      setAuthBusy(false)
    }
  }

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined)
    await clearLocalWorkspaceData()
    setStore(null)
    setSessionUser(null)
    setConversations([])
    setMessages([])
    setDocuments([])
    setMemories([])
    setAgents([])
    setComparisons([])
    setActivities([])
    router.replace('/signin')
    router.refresh()
  }

  const providerOverviewCards = useMemo(
    () => resolveProviderFamilyCards(providers, models, providerChecks),
    [providers, models, providerChecks]
  )

  const recentActivityTimeline = useMemo(
    () =>
      buildRealActivityTimeline({
        activities,
        conversations,
        documents,
        limit: 15
      }),
    [activities, conversations, documents]
  )

  const testProviderConnection = useCallback(
    async (p: ProviderDTO) => {
      const q = p.kind === 'openrouter' && settings.openRouterFreeOnly ? '?freeOnly=1' : ''
      const t0 = performance.now()
      try {
        const r = await fetch(`/api/providers/${p.id}/models${q}`, { cache: 'no-store' })
        const elapsed = Math.round(performance.now() - t0)
        const d = (await r.json()) as {
          count?: number
          latencyMs?: number
          error?: { message?: string }
        }
        if (r.ok) {
          setProviderChecks((prev) => ({
            ...prev,
            [p.id]: {
              status: 'ok',
              checkedAt: Date.now(),
              latencyMs: d.latencyMs ?? elapsed,
              modelCount: d.count ?? 0
            }
          }))
          await loadProvidersAndModels(
            settings.openRouterFreeOnly,
            settings.defaultProviderId,
            settings.defaultModelId
          )
          void recordActivity(
            'provider.tested',
            `Connection verified: ${p.name}`,
            `${d.count ?? 0} models in ${d.latencyMs ?? elapsed}ms`
          )
          return {
            ok: true,
            detail: `Connected · ${d.count ?? 0} models synced in ${d.latencyMs ?? elapsed}ms`
          }
        }
        const errMsg = d.error?.message || 'Connection failed'
        setProviderChecks((prev) => ({
          ...prev,
          [p.id]: {
            status: 'error',
            checkedAt: Date.now(),
            latencyMs: elapsed,
            modelCount: 0,
            detail: errMsg
          }
        }))
        return { ok: false, detail: errMsg }
      } catch (err) {
        const errMsg = (err as Error).message || 'Connection failed'
        setProviderChecks((prev) => ({
          ...prev,
          [p.id]: {
            status: 'error',
            checkedAt: Date.now(),
            modelCount: 0,
            detail: errMsg
          }
        }))
        return { ok: false, detail: errMsg }
      }
    },
    [
      loadProvidersAndModels,
      recordActivity,
      settings.defaultModelId,
      settings.defaultProviderId,
      settings.openRouterFreeOnly
    ]
  )

  /* ==================== Chat & Streaming Engine ==================== */

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? null,
    [conversations, activeConvId]
  )

  const activeMessages = useMemo(
    () =>
      messages
        .filter((m) => m.conversationId === activeConvId)
        .sort((a, b) => a.seq - b.seq),
    [messages, activeConvId]
  )

  const effectiveSystemPrompt = activeConversation
    ? (activeConversation.systemPrompt ?? settings.defaultSystemPrompt)
    : draftSystemPrompt

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activeMessages.length, streamingText])

  // Remove duplicate effect block that previously ran /api/auth/me before bootWithCryptoKey
  // Fetch active device sessions when opening Settings
  useEffect(() => {
    if (view !== 'settings' || !store) return
    fetch('/api/auth/devices', { cache: 'no-store' })
      .then(async (r) => {
        if (r.ok) {
          const d = (await r.json()) as { devices: DeviceSessionInfo[] }
          setDevices(d.devices)
        }
      })
      .catch(() => undefined)
  }, [view, store])

  const speakMessage = (id: string, text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    if (speakingMsgId === id) {
      setSpeakingMsgId(null)
      return
    }
    const clean = text
      .replace(/<(think|thought)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi, '')
      .replace(/```[\s\S]*?```/g, ' code block ')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/<https?:\/\/[^>\s]+>/gi, ' ')
      .replace(/\bhttps?:\/\/[^\s)\]>,"']+/gi, ' ')
      .replace(
        /(?:[0-9#*]\uFE0F?\u20E3|[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\p{Regional_Indicator}\u200D\uFE0E\uFE0F\u20E3\u{E0020}-\u{E007F}]+)/gu,
        ' '
      )
      .replace(/\(\s*\)/g, ' ')
      .replace(/[#*_`>~]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!clean) return
    const utt = new SpeechSynthesisUtterance(clean)
    utt.rate = settings.ttsRate || 1.0
    utt.onend = () => setSpeakingMsgId(null)
    utt.onerror = () => setSpeakingMsgId(null)
    setSpeakingMsgId(id)
    window.speechSynthesis.speak(utt)
  }

  const handlePickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const added: AttachmentItem[] = []
    for (const f of Array.from(files).slice(0, 6)) {
      if (f.size > 5 * 1024 * 1024) {
        notify(`"${f.name}" exceeds 5 MB limit.`)
        continue
      }
      if (f.type.startsWith('image/')) {
        const b64 = b64encode(await f.arrayBuffer())
        added.push({ name: f.name, mimeType: f.type, kind: 'image', data: b64 })
      } else {
        const text = await f.text()
        added.push({ name: f.name, mimeType: f.type || 'text/plain', kind: 'text', data: text })
      }
    }
    setAttachments((cur) => [...cur, ...added])
  }

  const sendTurn = async (opts?: {
    regenerateFromAssistantId?: string
    editUserMsgId?: string
    editedText?: string
  }) => {
    if (!store || streamingText !== null) return
    if (!selectedProviderId || !selectedModelId) {
      setSettingsTab('providers')
      setView('settings')
      notify('Configure an AI provider in Settings → Models & Providers first.')
      return
    }

    const ephemeralOnly = !settings.autoSaveConversations
    let convId = activeConvId
    let history = activeMessages

    if (opts?.regenerateFromAssistantId) {
      const idx = history.findIndex((m) => m.id === opts.regenerateFromAssistantId)
      if (idx <= 0) return
      for (const rem of history.slice(idx)) {
        await store.remove(rem.id, 'message', { ephemeralOnly: rem.ephemeral })
      }
      history = history.slice(0, idx)
    } else if (opts?.editUserMsgId && opts.editedText !== undefined) {
      const idx = history.findIndex((m) => m.id === opts.editUserMsgId)
      if (idx < 0) return
      const targetUser = history[idx]!
      for (const rem of history.slice(idx + 1)) {
        await store.remove(rem.id, 'message', { ephemeralOnly: rem.ephemeral })
      }
      const updatedUser: MessageItem = {
        ...targetUser,
        content: opts.editedText.trim()
      }
      await store.put('message', updatedUser, { ephemeralOnly })
      history = [...history.slice(0, idx), updatedUser]
    } else {
      const text = composer.trim()
      if (!text && attachments.length === 0) return
      const now = Date.now()
      if (!convId) {
        convId = uid('conv')
        const conv: ConversationItem = {
          id: convId,
          title: (text || attachments[0]?.name || 'New Chat').replace(/\s+/g, ' ').slice(0, 64),
          systemPrompt: draftSystemPrompt,
          providerId: selectedProviderId,
          modelId: selectedModelId,
          ephemeral: ephemeralOnly,
          createdAt: now,
          updatedAt: now
        }
        await store.put('conversation', conv, { ephemeralOnly })
        setActiveConvId(convId)
        history = []
        if (!ephemeralOnly) {
          void recordActivity(
            'conversation.created',
            `Conversation created: ${conv.title}`,
            selectedModelId || undefined
          )
        }
      } else if (activeConversation) {
        await store.put(
          'conversation',
          {
            ...activeConversation,
            providerId: selectedProviderId,
            modelId: selectedModelId,
            updatedAt: now
          },
          { ephemeralOnly }
        )
      }

      const userMsg: MessageItem = {
        id: uid('msg'),
        conversationId: convId,
        seq: (history[history.length - 1]?.seq ?? 0) + 1,
        role: 'user',
        content: text,
        attachments: attachments.length > 0 ? attachments : undefined,
        ephemeral: ephemeralOnly,
        createdAt: now
      }
      await store.put('message', userMsg, { ephemeralOnly })
      history = [...history, userMsg]
      setComposer('')
      setAttachments([])
    }

    refreshFromStore(store)
    const lastUser = [...history].reverse().find((m) => m.role === 'user')
    if (!lastUser || !convId) return

    // Record recently used model
    const mk = modelKey({ providerId: selectedProviderId, modelId: selectedModelId })
    const nextRecents = [mk, ...settings.recentModels.filter((x) => x !== mk)].slice(0, 6)
    void updateSettings({ recentModels: nextRecents })

    const isBarePing =
      /^ping[!.?\s]*$/i.test(lastUser.content.trim()) && !lastUser.attachments?.length
    const memBlock =
      !isBarePing && settings.memoryEnabled
        ? buildClientMemoryPromptBlock(memories, lastUser.content)
        : ''
    const sysInstruction = isBarePing
      ? 'The user sent a "ping" connectivity test. Reply immediately and concisely with "Pong!" and nothing else.'
      : [
          'Respond directly, accurately, and naturally to the user\'s current message.',
          effectiveSystemPrompt.trim(),
          memBlock
        ]
          .filter(Boolean)
          .join('\n\n')

    const wireMessages = isBarePing
      ? [
          { role: 'system' as const, content: sysInstruction },
          { role: 'user' as const, content: lastUser.content }
        ]
      : [
          { role: 'system' as const, content: sysInstruction },
          ...history.slice(-28).map((m) => ({
            role: m.role,
            content: m.content,
            attachments: m.attachments
          }))
        ]

    const reqId = uid('req')
    const ctl = new AbortController()
    abortRef.current = ctl
    setStreamingText('')
    const t0 = performance.now()
    pushLog('info', 'chat.request', `${selectedModelId} (${reqId})`)

    let full = ''
    let firstChunkMs: number | null = null
    let doneMeta: StreamProxyEvent | null = null
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          providerId: selectedProviderId,
          modelId: selectedModelId,
          messages: wireMessages,
          temperature: settings.temperature,
          maxOutputTokens: settings.maxOutputTokens,
          enableMcpSearch: settings.mcpSearchEnabled,
          forceMcpSearch: webSearchActive,
          mcpUrl: settings.mcpSearchUrl
        }),
        signal: ctl.signal
      })
      if (res.status === 401) {
        await handleExpiredSession()
        return
      }
      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
        throw new Error(err.error?.message || `HTTP ${res.status}`)
      }

      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      let tokenApprox = 0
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
            if (firstChunkMs === null) firstChunkMs = Math.round(performance.now() - t0)
            full += ev.text
            tokenApprox += Math.max(1, Math.ceil(ev.text.length / 4))
            if (settings.streamResponses) {
              setStreamingText(full)
            }
            if (settings.perfMonitoring) {
              const elapsedSec = Math.max(0.1, (performance.now() - t0) / 1000)
              setLivePerfText(
                `${Math.round(elapsedSec * 1000)}ms · ${(tokenApprox / elapsedSec).toFixed(1)} tok/s`
              )
            }
          } else if (ev.type === 'done') {
            doneMeta = ev
          } else if (ev.type === 'error') {
            throw new Error(ev.message || 'Upstream generation error')
          }
        }
      }

      const provObj = providers.find((p) => p.id === selectedProviderId)
      const modelMeta = models.find(
        (m) => m.providerId === selectedProviderId && m.modelId === selectedModelId
      )

      // Always collect and store full technical telemetry regardless of Nerd Mode visibility!
      const assistantMsg: MessageItem = {
        id: uid('msg'),
        conversationId: convId,
        seq: (history[history.length - 1]?.seq ?? 0) + 1,
        role: 'assistant',
        content: full || '(empty response)',
        providerId: selectedProviderId,
        providerName: provObj?.name ?? null,
        providerKind: provObj?.kind ?? null,
        modelId: selectedModelId,
        inputTokens: doneMeta?.usage?.inputTokens ?? null,
        outputTokens: doneMeta?.usage?.outputTokens ?? null,
        estimatedCostUsd: doneMeta?.usage?.estimatedCostUsd ?? null,
        latencyMs: doneMeta?.latencyMs ?? Math.round(performance.now() - t0),
        firstTokenMs: doneMeta?.firstTokenMs ?? firstChunkMs,
        contextWindow: modelMeta?.contextWindow ?? null,
        temperature: settings.temperature,
        streamed: settings.streamResponses,
        usedMcpSearch: doneMeta?.usedMcpSearch ?? false,
        requestId: reqId,
        feedback: null,
        ephemeral: ephemeralOnly,
        createdAt: Date.now()
      }

      await store.put('message', assistantMsg, { ephemeralOnly })
      refreshFromStore(store)
      if (!ephemeralOnly) {
        void recordActivity(
          'api.usage',
          `API response recorded (${selectedModelId})`,
          `${assistantMsg.inputTokens ?? 0}→${assistantMsg.outputTokens ?? 0} tokens · ${assistantMsg.latencyMs}ms`
        )
      }
      pushLog(
        'info',
        'chat.complete',
        `${selectedModelId} · ${assistantMsg.latencyMs}ms · ${assistantMsg.inputTokens ?? 0}→${assistantMsg.outputTokens ?? 0}t`
      )

      if (settings.autoSpeak && full) {
        speakMessage(assistantMsg.id, full)
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        // Preserve everything generated up to the exact moment the user pressed Stop!
        if (full.trim().length > 0) {
          const hasUnclosedThink =
            /<(think|thought)(?:\s[^>]*)?>/i.test(full) && !/<\/(think|thought)>/i.test(full)
          const partialContent = hasUnclosedThink ? `${full}</think>` : full
          const provObj = providers.find((p) => p.id === selectedProviderId)
          const modelMeta = models.find(
            (m) => m.providerId === selectedProviderId && m.modelId === selectedModelId
          )
          const approxIn = Math.max(1, Math.ceil(lastUser.content.length / 4))
          const approxOut = Math.max(1, Math.ceil(partialContent.length / 4))
          const partialMsg: MessageItem = {
            id: uid('msg'),
            conversationId: convId,
            seq: (history[history.length - 1]?.seq ?? 0) + 1,
            role: 'assistant',
            content: partialContent,
            providerId: selectedProviderId,
            providerName: provObj?.name ?? null,
            providerKind: provObj?.kind ?? null,
            modelId: selectedModelId,
            inputTokens: approxIn,
            outputTokens: approxOut,
            estimatedCostUsd: modelMeta?.isFree ? 0 : null,
            latencyMs: Math.round(performance.now() - t0),
            firstTokenMs: firstChunkMs,
            contextWindow: modelMeta?.contextWindow ?? null,
            temperature: settings.temperature,
            streamed: settings.streamResponses,
            stopped: true,
            requestId: reqId,
            feedback: null,
            ephemeral: ephemeralOnly,
            createdAt: Date.now()
          }
          await store.put('message', partialMsg, { ephemeralOnly })
          refreshFromStore(store)
        }
        pushLog('warn', 'chat.stopped', `Stopped generation (${reqId}) — preserved partial output`)
      } else {
        pushLog('error', 'chat.error', (err as Error).message)
        notify((err as Error).message)
      }
    } finally {
      setStreamingText(null)
      setLivePerfText(null)
      abortRef.current = null
    }
  }

  const toggleVoiceMic = async () => {
    if (recording) {
      mediaRecRef.current?.stop()
      setRecording(false)
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const chunks: BlobPart[] = []
      const rec = new MediaRecorder(stream)
      mediaRecRef.current = rec
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data)
      }
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' })
        if (blob.size < 200) return
        setTranscribing(true)
        try {
          const b64 = b64encode(await blob.arrayBuffer())
          const res = await fetch('/api/voice/transcribe', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ audioBase64: b64, mimeType: blob.type || 'audio/webm' })
          })
          const d = (await res.json()) as { text?: string; error?: { message?: string } }
          if (!res.ok) throw new Error(d.error?.message || 'Transcription failed.')
          if (d.text) setComposer((cur) => (cur ? `${cur} ${d.text}` : d.text!))
        } catch (err) {
          notify((err as Error).message)
        } finally {
          setTranscribing(false)
        }
      }
      rec.start()
      setRecording(true)
    } catch {
      notify('Microphone permission denied or unavailable.')
    }
  }

  /* ==================== 1. Boot & Device Sync Confirmation ==================== */

  if (booting) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[var(--bg-canvas)] text-[13px] text-[var(--fg-muted)]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
        Loading your workspace…
      </div>
    )
  }

  if (!sessionUser) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[var(--bg-canvas)] text-[13px] text-[var(--fg-muted)]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
        Redirecting to sign in…
      </div>
    )
  }

  if (!store) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[var(--bg-canvas)] p-4">
        <form
          onSubmit={(e) => void handleConfirmDevicePassword(e)}
          className="w-full max-w-sm space-y-4 border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-6"
          style={{ borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-popover)' }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[var(--accent)]" />
              <h1 className="text-[15px] font-semibold text-[var(--fg-primary)]">
                Verify Account Password
              </h1>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="text-[12px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              Sign out
            </button>
          </div>
          <p className="text-[12.5px] leading-relaxed text-[var(--fg-secondary)]">
            Signed in as{' '}
            <strong className="text-[var(--fg-primary)]">@{sessionUser.username}</strong>. Confirm
            your password once to restore encrypted conversations on this browser.
          </p>
          <input
            type="password"
            value={pwInput}
            onChange={(e) => setPwInput(e.target.value)}
            placeholder="Account password"
            autoFocus
            className="h-9.5 w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-[13px] text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
            style={{ borderRadius: 'var(--radius-sm)' }}
          />
          {authError && <p className="text-[12px] text-[var(--danger)]">{authError}</p>}
          <button
            type="submit"
            disabled={authBusy || !pwInput}
            className="flex h-9.5 w-full items-center justify-center gap-2 bg-[var(--accent)] text-[13px] font-medium text-[var(--accent-fg)] disabled:opacity-40 cursor-pointer"
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            {authBusy && <Loader2 className="h-4 w-4 animate-spin" />}
            Continue as @{sessionUser.username}
          </button>
        </form>
      </div>
    )
  }

  /* ==================== 2. Main Desktop & Mobile Workspace ==================== */

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDraggingFiles(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingFiles(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDraggingFiles(false)
        if (e.dataTransfer.files?.length) {
          setView('chat')
          void handlePickFiles(e.dataTransfer.files)
        }
      }}
      className="relative flex h-full w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--fg-primary)]"
    >
      {/* Full-Window Drag-and-Drop Overlay */}
      {draggingFiles && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px]">
          <div
            className="flex flex-col items-center gap-2 border border-[var(--accent)] bg-[var(--bg-popover)] px-8 py-6"
            style={{ borderRadius: 'var(--radius-xl)', boxShadow: 'var(--shadow-popover)' }}
          >
            <UploadCloud className="h-8 w-8 text-[var(--accent)]" />
            <span className="text-[14px] font-medium">Drop files or images to attach</span>
          </div>
        </div>
      )}

      {/* Global Raycast-Style Search & Command Palette (⌘K) */}
      <GlobalSearchPalette
        open={globalSearchOpen}
        conversations={conversations}
        folders={folders}
        models={models}
        agents={agents}
        documents={documents}
        onClose={() => setGlobalSearchOpen(false)}
        onNavigateView={(next) => {
          if (next === 'settings') {
            setInitialAddingProviderKind(null)
            setSettingsTab('general')
          }
          setView(next)
        }}
        onNewChat={() => {
          setActiveConvId(null)
          setView('chat')
        }}
        onSelectConversation={(id) => {
          setActiveConvId(id)
          setView('chat')
        }}
        onStartChatWithModel={(providerId, modelId) => {
          setSelectedProviderId(providerId)
          setSelectedModelId(modelId)
          setActiveConvId(null)
          setView('chat')
        }}
        onStartChatWithAgent={(agent) => {
          if (agent.providerId && agent.modelId) {
            setSelectedProviderId(agent.providerId)
            setSelectedModelId(agent.modelId)
          }
          setDraftSystemPrompt(agent.instructions)
          setWebSearchActive(agent.webSearchEnabled)
          const agentDocs = documents.filter((d) => agent.documentIds.includes(d.id))
          if (agentDocs.length > 0) {
            setAttachments(
              agentDocs.map((d) => ({
                name: d.name,
                mimeType: d.mimeType,
                kind: 'text',
                data: d.content
              }))
            )
          }
          setActiveConvId(null)
          setView('chat')
          notify(`Agent "${agent.name}" loaded into chat`)
        }}
        onOpenDocument={(doc) => {
          setEditingDoc(doc)
          setDocName(doc.name)
          setDocBody(doc.content)
          setDocNotes(doc.notes)
          setView('documents')
        }}
        onOpenProvidersSettings={() => {
          setInitialAddingProviderKind(null)
          setSettingsTab('providers')
          setView('settings')
        }}
      />

      {/* Left Collapsible & Resizable Sidebar */}
      <WorkspaceSidebar
        open={sidebarOpen}
        mobileOpen={mobileSidebarOpen}
        width={settings.sidebarWidth}
        activeView={view}
        conversations={conversations}
        folders={folders}
        agentsCount={agents.length}
        documentsCount={documents.length}
        modelsCount={models.length}
        activeConvId={activeConvId}
        username={sessionUser.username}
        userEmail={sessionUser.email}
        avatarDataUrl={sessionUser.avatarDataUrl}
        usedBytes={quota.usedBytes}
        quotaBytes={quota.quotaBytes}
        nerdMode={settings.nerdMode}
        labels={labels}
        searchInputRef={sidebarSearchRef}
        onToggleCollapse={() => {
          const next = !sidebarOpen
          setSidebarOpen(next)
          void updateSettings({ sidebarBehavior: next ? 'expanded' : 'collapsed' })
        }}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onResizeWidth={(sidebarWidth) => void updateSettings({ sidebarWidth })}
        onNewChat={() => {
          setActiveConvId(null)
          setView('chat')
        }}
        onSelectConversation={(id) => {
          setActiveConvId(id)
          setView('chat')
        }}
        onPinConversation={async (id, pinned) => {
          const hit = conversations.find((c) => c.id === id)
          if (!hit) return
          await store.put('conversation', { ...hit, pinned, updatedAt: Date.now() })
          refreshFromStore(store)
        }}
        onArchiveConversation={async (id, archived) => {
          const hit = conversations.find((c) => c.id === id)
          if (!hit) return
          await store.put('conversation', { ...hit, archived, updatedAt: Date.now() })
          if (archived && activeConvId === id) setActiveConvId(null)
          refreshFromStore(store)
          notify(archived ? 'Conversation archived' : 'Conversation restored')
        }}
        onMoveConversationToFolder={async (id, folderId) => {
          const hit = conversations.find((c) => c.id === id)
          if (!hit) return
          await store.put('conversation', { ...hit, folderId, updatedAt: Date.now() })
          refreshFromStore(store)
        }}
        onRenameConversation={async (id, title) => {
          const hit = conversations.find((c) => c.id === id)
          if (!hit) return
          await store.put('conversation', { ...hit, title, updatedAt: Date.now() })
          refreshFromStore(store)
        }}
        onDeleteConversation={async (id) => {
          const hit = conversations.find((c) => c.id === id)
          for (const m of messages.filter((x) => x.conversationId === id)) {
            await store.remove(m.id, 'message', { ephemeralOnly: m.ephemeral })
          }
          await store.remove(id, 'conversation', { ephemeralOnly: hit?.ephemeral })
          if (activeConvId === id) setActiveConvId(null)
          refreshFromStore(store)
        }}
        onCreateFolder={async (name) => {
          const now = Date.now()
          await store.put('folder', { id: uid('fld'), name, createdAt: now, updatedAt: now })
          refreshFromStore(store)
        }}
        onDeleteFolder={async (folderId) => {
          for (const c of conversations.filter((x) => x.folderId === folderId)) {
            await store.put('conversation', { ...c, folderId: null })
          }
          await store.remove(folderId, 'folder')
          refreshFromStore(store)
        }}
        onSelectView={(next) => {
          if (next === 'settings') {
            setInitialAddingProviderKind(null)
            setSettingsTab('general')
          }
          setView(next)
        }}
        onOpenAccountSettings={() => {
          setInitialAddingProviderKind(null)
          setSettingsTab('account')
          setView('settings')
        }}
        onOpenProvidersSettings={() => {
          setInitialAddingProviderKind(null)
          setSettingsTab('providers')
          setView('settings')
        }}
        onLogout={() => void handleLogout()}
      />

      {/* Right Main Workspace Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Minimal Persistent Top Command Bar */}
        <WorkspaceTopBar
          activeView={view}
          subTitle={
            view === 'chat' ? (activeConversation?.title ?? labels.newChat) : null
          }
          ephemeralBadge={!settings.autoSaveConversations && view === 'chat'}
          livePerfText={livePerfText}
          nerdMode={settings.nerdMode}
          syncing={syncing || loadingModels}
          theme={settings.theme}
          username={sessionUser.username}
          userEmail={sessionUser.email}
          avatarDataUrl={sessionUser.avatarDataUrl}
          providerCards={providerOverviewCards}
          recentActivity={recentActivityTimeline}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          onNavigateView={(next) => {
            if (next === 'settings') {
              setInitialAddingProviderKind(null)
              setSettingsTab('general')
            }
            setView(next)
          }}
          onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
          onNewChat={() => {
            setActiveConvId(null)
            setView('chat')
          }}
          onNewComparison={() => setView('compare')}
          onNewAgent={() => setView('agents')}
          onUploadDocument={() => setView('documents')}
          onNewProject={() => setView('projects')}
          onAddProvider={() => {
            setInitialAddingProviderKind(null)
            setSettingsTab('providers')
            setView('settings')
          }}
          onToggleTheme={() => {
            const currentlyDark =
              settings.theme === 'dark' ||
              (settings.theme === 'system' &&
                typeof document !== 'undefined' &&
                document.documentElement.dataset.theme !== 'light')
            void updateSettings({ theme: currentlyDark ? 'light' : 'dark' })
          }}
          onToggleNerdMode={() => {
            const next = !settings.nerdMode
            void updateSettings({ nerdMode: next })
            notify(`Nerd Mode ${next ? 'ON' : 'OFF'}`)
          }}
          onSyncWorkspace={async () => {
            setSyncing(true)
            try {
              const q = await store.sync()
              setQuota(q)
              refreshFromStore(store)
              notify('Workspace synced')
            } catch (err) {
              notify((err as Error).message)
            } finally {
              setSyncing(false)
            }
          }}
          onOpenAccountSettings={() => {
            setInitialAddingProviderKind(null)
            setSettingsTab('account')
            setView('settings')
          }}
          onOpenProvidersSettings={() => {
            setInitialAddingProviderKind(null)
            setSettingsTab('providers')
            setView('settings')
          }}
          onLogout={() => void handleLogout()}
        />

        {view === 'settings' ? (
          <SettingsWorkspace
            account={{
              id: sessionUser.id,
              username: sessionUser.username,
              email: sessionUser.email,
              avatarDataUrl: sessionUser.avatarDataUrl,
              isAdmin: Boolean(sessionUser.isAdmin),
              createdAt: sessionUser.createdAt
            }}
            initialTab={settingsTab}
            initialAddingProviderKind={initialAddingProviderKind}
            conversationCount={conversations.length}
            settings={settings}
            providers={providers}
            models={models}
            webModelPolicy={webModelPolicy}
            messages={messages}
            logs={logs}
            devices={devices}
            usedBytes={quota.usedBytes}
            quotaBytes={quota.quotaBytes}
            onBackToChat={() => setView('dashboard')}
            onWebModelPolicyUpdated={(nextPolicy) => {
              setWebModelPolicy(nextPolicy)
              void loadProvidersAndModels(
                settings.openRouterFreeOnly,
                settings.defaultProviderId,
                settings.defaultModelId
              )
              notify('Web Model Policy updated')
            }}
            onUpdateSettings={(patch) => {
              void updateSettings(patch)
              if (patch.openRouterFreeOnly !== undefined) {
                void loadProvidersAndModels(
                  patch.openRouterFreeOnly,
                  settings.defaultProviderId,
                  settings.defaultModelId
                )
              }
            }}
            onUpdateAccountProfile={async (patch) => {
              const res = await fetch('/api/account/profile', {
                method: 'PATCH',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(patch)
              })
              const d = (await res.json()) as {
                user?: SessionUserInfo
                error?: { message?: string }
              }
              if (!res.ok || !d.user) {
                notify(d.error?.message || 'Failed to update account profile.')
                throw new Error(d.error?.message || 'Failed')
              }
              setSessionUser(d.user)
              notify('Account profile updated')
            }}
            onDeleteAccount={async (password, confirmUsername) => {
              const res = await fetch('/api/account', {
                method: 'DELETE',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ password, confirmUsername })
              })
              const d = (await res.json()) as { error?: { message?: string } }
              if (!res.ok) {
                notify(d.error?.message || 'Account deletion failed.')
                throw new Error(d.error?.message || 'Failed')
              }
              await clearLocalWorkspaceData()
              setStore(null)
              setSessionUser(null)
              router.replace('/?preview=1')
              router.refresh()
            }}
            onLogout={() => void handleLogout()}
            onAddProvider={async (input: {
              kind: CloudProviderKind
              name: string
              baseUrl?: string
              apiKey?: string | null
            }) => {
              const res = await fetch('/api/providers', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(input)
              })
              const d = (await res.json()) as { error?: { message?: string } }
              if (!res.ok) {
                notify(d.error?.message || 'Failed to add provider.')
                throw new Error(d.error?.message || 'Failed')
              }
              setInitialAddingProviderKind(null)
              notify(`Connected ${input.name}`)
              void recordActivity('provider.connected', `Model provider connected: ${input.name}`, input.kind)
              await loadProvidersAndModels(settings.openRouterFreeOnly)
            }}
            onUpdateProvider={async (id, patch) => {
              const res = await fetch(`/api/providers/${id}`, {
                method: 'PATCH',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(patch)
              })
              if (!res.ok) {
                const d = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
                notify(d.error?.message || 'Update failed')
                return
              }
              const hit = providers.find((p) => p.id === id)
              notify('Updated provider')
              void recordActivity(
                'provider.updated',
                `Model configuration updated: ${hit?.name ?? 'Provider'}`
              )
              await loadProvidersAndModels(settings.openRouterFreeOnly)
            }}
            onDeleteProvider={async (id) => {
              await fetch(`/api/providers/${id}`, { method: 'DELETE' })
              await loadProvidersAndModels(settings.openRouterFreeOnly)
            }}
            onTestProvider={testProviderConnection}
            onTestMcp={async (url) => {
              const r = await fetch('/api/mcp/test', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ url })
              })
              const d = (await r.json()) as {
                tools?: { name: string }[]
                error?: { message?: string }
              }
              if (!r.ok) {
                notify(d.error?.message || 'MCP handshake failed')
                return []
              }
              const list = (d.tools ?? []).map((t) => t.name)
              notify(`MCP connected (${list.length} tools)`)
              return list
            }}
            onClearLogs={() => setLogs([])}
            onRevokeDevice={async (id) => {
              await fetch(`/api/auth/devices/${id}`, { method: 'DELETE' })
              setDevices((cur) => cur.filter((x) => x.id !== id))
            }}
            onChangeRecoveryPassword={async (cur, next) => {
              try {
                await store.changeRecoveryPassword(cur, next)
                notify('Password updated and history re-encrypted')
              } catch (err) {
                notify((err as Error).message)
              }
            }}
          />
        ) : (
          <>
            {/* ==================== PREMIUM AI WORKSPACE DASHBOARD ==================== */}
            {view === 'dashboard' && (
              <DashboardWorkspace
                username={sessionUser.username}
                settings={settings}
                conversations={conversations}
                messages={messages}
                documents={documents}
                activities={activities}
                providers={providers}
                models={models}
                providerChecks={providerChecks}
                selectedProviderId={selectedProviderId}
                selectedModelId={selectedModelId}
                onUpdateSettings={(patch) => void updateSettings(patch)}
                onNavigateView={(next) => {
                  if (next === 'settings') {
                    setInitialAddingProviderKind(null)
                    setSettingsTab('general')
                  }
                  setView(next)
                }}
                onNewChat={() => {
                  setActiveConvId(null)
                  setView('chat')
                }}
                onStartChatWithModel={(providerId, modelId) => {
                  setSelectedProviderId(providerId)
                  setSelectedModelId(modelId)
                  setActiveConvId(null)
                  setView('chat')
                }}
                onSelectConversation={(id) => {
                  setActiveConvId(id)
                  setView('chat')
                }}
                onRenameConversation={async (id, title) => {
                  const hit = conversations.find((c) => c.id === id)
                  if (!hit) return
                  await store.put('conversation', { ...hit, title, updatedAt: Date.now() })
                  refreshFromStore(store)
                }}
                onPinConversation={async (id, pinned) => {
                  const hit = conversations.find((c) => c.id === id)
                  if (!hit) return
                  await store.put('conversation', { ...hit, pinned, updatedAt: Date.now() })
                  refreshFromStore(store)
                }}
                onArchiveConversation={async (id, archived) => {
                  const hit = conversations.find((c) => c.id === id)
                  if (!hit) return
                  await store.put('conversation', { ...hit, archived, updatedAt: Date.now() })
                  refreshFromStore(store)
                  notify(archived ? 'Conversation archived' : 'Conversation restored')
                }}
                onDeleteConversation={async (id) => {
                  const hit = conversations.find((c) => c.id === id)
                  for (const m of messages.filter((x) => x.conversationId === id)) {
                    await store.remove(m.id, 'message', { ephemeralOnly: m.ephemeral })
                  }
                  await store.remove(id, 'conversation', { ephemeralOnly: hit?.ephemeral })
                  if (activeConvId === id) setActiveConvId(null)
                  refreshFromStore(store)
                  notify('Conversation deleted')
                }}
                onConfigureProviderKind={(kind) => {
                  setInitialAddingProviderKind(kind ?? null)
                  setSettingsTab('providers')
                  setView('settings')
                }}
                onTestProvider={testProviderConnection}
                onToggleFavoriteModel={(k) => {
                  const exists = settings.favoriteModels.includes(k)
                  const next = exists
                    ? settings.favoriteModels.filter((x) => x !== k)
                    : [...settings.favoriteModels, k]
                  void updateSettings({ favoriteModels: next })
                }}
              />
            )}

            {/* ==================== CONVERSATIONS / PINNED / PROJECTS ==================== */}
            {(view === 'conversations' || view === 'pinned' || view === 'projects') && (
              <ConversationsLibraryView
                mode={
                  view === 'pinned' ? 'pinned' : view === 'projects' ? 'projects' : 'all'
                }
                conversations={conversations}
                folders={folders}
                messages={messages}
                providers={providers}
                onNewChat={() => {
                  setActiveConvId(null)
                  setView('chat')
                }}
                onSelectConversation={(id) => {
                  setActiveConvId(id)
                  setView('chat')
                }}
                onPinConversation={async (id, pinned) => {
                  const hit = conversations.find((c) => c.id === id)
                  if (!hit) return
                  await store.put('conversation', { ...hit, pinned, updatedAt: Date.now() })
                  refreshFromStore(store)
                }}
                onArchiveConversation={async (id, archived) => {
                  const hit = conversations.find((c) => c.id === id)
                  if (!hit) return
                  await store.put('conversation', { ...hit, archived, updatedAt: Date.now() })
                  refreshFromStore(store)
                  notify(archived ? 'Conversation archived' : 'Conversation restored')
                }}
                onRenameConversation={async (id, title) => {
                  const hit = conversations.find((c) => c.id === id)
                  if (!hit) return
                  await store.put('conversation', { ...hit, title, updatedAt: Date.now() })
                  refreshFromStore(store)
                }}
                onMoveConversationToFolder={async (id, folderId) => {
                  const hit = conversations.find((c) => c.id === id)
                  if (!hit) return
                  await store.put('conversation', { ...hit, folderId, updatedAt: Date.now() })
                  refreshFromStore(store)
                }}
                onDeleteConversation={async (id) => {
                  const hit = conversations.find((c) => c.id === id)
                  for (const m of messages.filter((x) => x.conversationId === id)) {
                    await store.remove(m.id, 'message', { ephemeralOnly: m.ephemeral })
                  }
                  await store.remove(id, 'conversation', { ephemeralOnly: hit?.ephemeral })
                  if (activeConvId === id) setActiveConvId(null)
                  refreshFromStore(store)
                }}
                onCreateFolder={async (name) => {
                  const now = Date.now()
                  await store.put('folder', {
                    id: uid('fld'),
                    name,
                    createdAt: now,
                    updatedAt: now
                  })
                  refreshFromStore(store)
                }}
                onDeleteFolder={async (folderId) => {
                  for (const c of conversations.filter((x) => x.folderId === folderId)) {
                    await store.put('conversation', { ...c, folderId: null })
                  }
                  await store.remove(folderId, 'folder')
                  refreshFromStore(store)
                }}
              />
            )}

            {/* ==================== MODEL COMPARISON ARENA ==================== */}
            {view === 'compare' && (
              <ModelComparisonView
                models={models}
                settings={settings}
                comparisons={comparisons}
                preselectedModelKeys={preselectedCompareKeys}
                onSaveComparison={async (run) => {
                  const existed = comparisons.some((c) => c.id === run.id)
                  await store.put('comparison', run)
                  refreshFromStore(store)
                  if (!existed) {
                    void recordActivity(
                      'comparison.completed',
                      `Model comparison completed (${run.results.length} models)`,
                      run.prompt.slice(0, 60)
                    )
                  }
                }}
                onDeleteComparison={async (id) => {
                  await store.remove(id, 'comparison')
                  refreshFromStore(store)
                }}
                onContinueInChat={async (promptText, result) => {
                  const now = Date.now()
                  const convId = uid('conv')
                  const conv: ConversationItem = {
                    id: convId,
                    title: promptText.replace(/\s+/g, ' ').slice(0, 64),
                    providerId: result.providerId,
                    modelId: result.modelId,
                    createdAt: now,
                    updatedAt: now
                  }
                  const uMsg: MessageItem = {
                    id: uid('msg'),
                    conversationId: convId,
                    seq: 1,
                    role: 'user',
                    content: promptText,
                    createdAt: now
                  }
                  const aMsg: MessageItem = {
                    id: uid('msg'),
                    conversationId: convId,
                    seq: 2,
                    role: 'assistant',
                    content: result.content,
                    providerId: result.providerId,
                    providerName: result.providerName,
                    providerKind: result.providerKind,
                    modelId: result.modelId,
                    inputTokens: result.inputTokens,
                    outputTokens: result.outputTokens,
                    estimatedCostUsd: result.estimatedCostUsd,
                    latencyMs: result.latencyMs,
                    firstTokenMs: result.firstTokenMs,
                    createdAt: now + 1
                  }
                  await store.put('conversation', conv)
                  await store.put('message', uMsg)
                  await store.put('message', aMsg)
                  refreshFromStore(store)
                  setSelectedProviderId(result.providerId)
                  setSelectedModelId(result.modelId)
                  setActiveConvId(convId)
                  setView('chat')
                }}
                onOpenProvidersSettings={() => {
                  setInitialAddingProviderKind(null)
                  setSettingsTab('providers')
                  setView('settings')
                }}
              />
            )}

            {/* ==================== AI AGENTS WORKSPACE ==================== */}
            {view === 'agents' && (
              <AgentsWorkspaceView
                agents={agents}
                models={models}
                documents={documents}
                onSaveAgent={async (agent, isNew) => {
                  await store.put('agent', agent)
                  refreshFromStore(store)
                  notify(isNew ? `Created agent "${agent.name}"` : `Updated "${agent.name}"`)
                  if (isNew) {
                    void recordActivity(
                      'agent.created',
                      `AI agent created: ${agent.name}`,
                      agent.role
                    )
                  }
                }}
                onDeleteAgent={async (id) => {
                  await store.remove(id, 'agent')
                  refreshFromStore(store)
                }}
                onStartAgentChat={(agent) => {
                  if (agent.providerId && agent.modelId) {
                    setSelectedProviderId(agent.providerId)
                    setSelectedModelId(agent.modelId)
                  }
                  setDraftSystemPrompt(agent.instructions)
                  setWebSearchActive(agent.webSearchEnabled)
                  const agentDocs = documents.filter((d) => agent.documentIds.includes(d.id))
                  if (agentDocs.length > 0) {
                    setAttachments(
                      agentDocs.map((d) => ({
                        name: d.name,
                        mimeType: d.mimeType,
                        kind: 'text',
                        data: d.content
                      }))
                    )
                  }
                  setActiveConvId(null)
                  setView('chat')
                  notify(`Ready to chat with ${agent.name}`)
                }}
              />
            )}

            {/* ==================== MODEL LIBRARY ==================== */}
            {view === 'models' && (
              <ModelLibraryView
                models={models}
                favoriteKeys={settings.favoriteModels}
                messages={messages}
                isAdmin={Boolean(sessionUser.isAdmin)}
                webModelPolicy={webModelPolicy}
                onToggleFavorite={(k) => {
                  const exists = settings.favoriteModels.includes(k)
                  const next = exists
                    ? settings.favoriteModels.filter((x) => x !== k)
                    : [...settings.favoriteModels, k]
                  void updateSettings({ favoriteModels: next })
                }}
                onStartChatWithModel={(providerId, modelId) => {
                  setSelectedProviderId(providerId)
                  setSelectedModelId(modelId)
                  setActiveConvId(null)
                  setView('chat')
                }}
                onCompareWithModel={(k) => {
                  const second = models.find((m) => modelKey(m) !== k)
                  setPreselectedCompareKeys(
                    second ? [k, modelKey(second)] : [k]
                  )
                  setView('compare')
                }}
                onOpenProvidersSettings={() => {
                  setInitialAddingProviderKind(null)
                  setSettingsTab('providers')
                  setView('settings')
                }}
              />
            )}

            {/* ==================== FULL USAGE ANALYTICS ==================== */}
            {view === 'analytics' && (
              <AnalyticsWorkspaceView
                conversations={conversations}
                messages={messages}
                providers={providers}
                nerdMode={settings.nerdMode}
                initialDateRange={settings.dashboardPrefs?.dateRange ?? '30d'}
              />
            )}

            {/* ==================== MAIN CHAT INTERFACE ==================== */}
            {view === 'chat' && (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex-1 overflow-y-auto px-3 py-6 sm:px-6">
                  <div
                    className="mx-auto flex w-full flex-col"
                    style={{
                      maxWidth: 'var(--chat-max-w, 780px)',
                      gap: 'var(--msg-gap)'
                    }}
                  >
                    {/* Empty Thread Onboarding with Personalized Username Greeting */}
                    {activeMessages.length === 0 && streamingText === null && (
                      <div className="flex flex-col items-center justify-center py-16 text-center">
                        <LokosLogo className="h-10 w-10" />
                        <div className="mt-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 px-3 py-0.75 text-[11.5px] text-[var(--fg-secondary)]">
                          Signed in as <span className="font-medium text-[var(--fg-primary)]">@{sessionUser.username}</span>
                        </div>
                        <h2 className="mt-3 text-[20px] font-semibold tracking-tight text-[var(--fg-primary)]">
                          {labels.welcomeTitle.replace(/\?$/, `, @${sessionUser.username}?`)}
                        </h2>
                        <p className="mt-1.5 max-w-md text-[13px] text-[var(--fg-muted)]">
                          {labels.welcomeSub}
                        </p>

                        {providers.length === 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSettingsTab('providers')
                              setView('settings')
                            }}
                            className="mt-5 inline-flex h-8.5 items-center gap-2 bg-[var(--accent)] px-4 text-[12.5px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] cursor-pointer"
                            style={{ borderRadius: 'var(--radius-sm)' }}
                          >
                            <Settings className="h-3.5 w-3.5" />
                            Connect AI Provider
                          </button>
                        ) : (
                          <div className="mt-6 grid w-full max-w-lg grid-cols-1 gap-2 sm:grid-cols-2">
                            {[
                              'Design a clean TypeScript rate-limiter with sliding window',
                              'Compare Postgres indexing strategies with a markdown table',
                              'Derive the Euler-Lagrange equation in LaTeX step by step',
                              'Summarize key architectural risks in a distributed queue'
                            ].map((starter) => (
                              <button
                                key={starter}
                                type="button"
                                onClick={() => setComposer(starter)}
                                className="border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 px-3.5 py-2.5 text-left text-[12px] leading-snug text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] hover:text-[var(--fg-primary)] cursor-pointer"
                                style={{ borderRadius: 'var(--radius-md)' }}
                              >
                                {starter}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Conversation Messages */}
                    {activeMessages.map((m) => {
                      const isUser = m.role === 'user'

                      if (isUser) {
                        const isEditing = editingMsgId === m.id
                        return (
                          <div key={m.id} className="animate-msg group/user-msg flex flex-col items-end">
                            <div
                              className="max-w-[88%] border border-[var(--border-hairline)] bg-[var(--bg-user-msg)] px-4 py-2.75 sm:max-w-[80%]"
                              style={{ borderRadius: 'var(--radius-lg)' }}
                            >
                              {isEditing ? (
                                <div className="min-w-[240px] space-y-2 sm:min-w-[360px]">
                                  <textarea
                                    rows={3}
                                    value={editingMsgDraft}
                                    onChange={(e) => setEditingMsgDraft(e.target.value)}
                                    autoFocus
                                    className="w-full resize-none border border-[var(--accent)] bg-[var(--bg-canvas)] p-2 text-[13.5px] text-[var(--fg-primary)] outline-none"
                                    style={{ borderRadius: 'var(--radius-sm)' }}
                                  />
                                  <div className="flex justify-end gap-1.5 text-[12px]">
                                    <button
                                      type="button"
                                      onClick={() => setEditingMsgId(null)}
                                      className="rounded px-2.5 py-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const txt = editingMsgDraft.trim()
                                        setEditingMsgId(null)
                                        if (txt) {
                                          void sendTurn({
                                            editUserMsgId: m.id,
                                            editedText: txt
                                          })
                                        }
                                      }}
                                      className="rounded bg-[var(--accent)] px-3 py-1 font-medium text-[var(--accent-fg)] cursor-pointer"
                                    >
                                      Save &amp; Submit
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  {m.attachments && m.attachments.length > 0 && (
                                    <div className="mb-2 flex flex-wrap gap-2">
                                      {m.attachments.map((a, idx) =>
                                        a.kind === 'image' ? (
                                          // eslint-disable-next-line @next/next/no-img-element
                                          <img
                                            key={idx}
                                            src={`data:${a.mimeType};base64,${a.data}`}
                                            alt={a.name}
                                            className="max-h-48 rounded border border-[var(--border-subtle)] object-contain"
                                          />
                                        ) : (
                                          <div
                                            key={idx}
                                            className="inline-flex items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] text-[var(--fg-secondary)]"
                                          >
                                            <FileCode2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                                            <span className="max-w-[180px] truncate">{a.name}</span>
                                          </div>
                                        )
                                      )}
                                    </div>
                                  )}
                                  <div
                                    className="whitespace-pre-wrap break-words text-[var(--fg-primary)]"
                                    style={{ fontSize: 'var(--chat-font-size)', lineHeight: 1.6 }}
                                  >
                                    {m.content}
                                  </div>
                                </>
                              )}
                            </div>

                            {/* User Message Hover Actions: Edit & Copy */}
                            {!isEditing && (
                              <div className="mt-1 flex items-center gap-1 opacity-0 transition-opacity group-hover/user-msg:opacity-100">
                                <button
                                  type="button"
                                  title="Edit message"
                                  onClick={() => {
                                    setEditingMsgId(m.id)
                                    setEditingMsgDraft(m.content)
                                  }}
                                  className="rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                                >
                                  <Edit3 className="h-3.25 w-3.25" />
                                </button>
                                <button
                                  type="button"
                                  title="Copy message"
                                  onClick={() => {
                                    void navigator.clipboard.writeText(m.content)
                                    setCopiedMsgId(m.id)
                                    setTimeout(() => setCopiedMsgId(null), 1500)
                                  }}
                                  className="rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                                >
                                  {copiedMsgId === m.id ? (
                                    <Check className="h-3.25 w-3.25 text-[var(--ok)]" />
                                  ) : (
                                    <Copy className="h-3.25 w-3.25" />
                                  )}
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      }

                      // AI Assistant Response
                      const touchActive = touchNerdMsgId === m.id
                      return (
                        <article
                          key={m.id}
                          onClick={() => {
                            if (settings.nerdMode && typeof window !== 'undefined' && 'ontouchstart' in window) {
                              setTouchNerdMsgId((cur) => (cur === m.id ? null : m.id))
                            }
                          }}
                          className="animate-msg group/ai-msg flex items-start gap-3"
                        >
                          <div className="mt-0.5 flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)]">
                            {m.providerKind ? (
                              <ProviderLogo kind={m.providerKind} className="h-3.5 w-3.5" />
                            ) : (
                              <LokosLogo className="h-4 w-4" />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <MarkdownRenderer
                              content={m.content}
                              renderMarkdown={settings.renderMarkdown}
                              renderLatex={settings.renderLatex}
                              wrapCodeLines={settings.wrapCodeLines}
                            />

                            {/* Subtle Action Toolbar: Copy, Regenerate, Speak, Feedback */}
                            <div className="mt-2 flex items-center gap-1 text-[var(--fg-muted)] opacity-85 transition-opacity group-hover/ai-msg:opacity-100">
                              <button
                                type="button"
                                title="Copy response"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  void navigator.clipboard.writeText(m.content)
                                  setCopiedMsgId(m.id)
                                  setTimeout(() => setCopiedMsgId(null), 1500)
                                }}
                                className="rounded p-1 hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                              >
                                {copiedMsgId === m.id ? (
                                  <Check className="h-3.5 w-3.5 text-[var(--ok)]" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>

                              <button
                                type="button"
                                title="Regenerate response"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  void sendTurn({ regenerateFromAssistantId: m.id })
                                }}
                                className="rounded p-1 hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>

                              <button
                                type="button"
                                title="Read aloud"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  speakMessage(m.id, m.content)
                                }}
                                className="rounded p-1 hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                              >
                                {speakingMsgId === m.id ? (
                                  <VolumeX className="h-3.5 w-3.5 text-[var(--accent)]" />
                                ) : (
                                  <Volume2 className="h-3.5 w-3.5" />
                                )}
                              </button>

                              <button
                                type="button"
                                title="Good response"
                                onClick={async (e) => {
                                  e.stopPropagation()
                                  const nextFb = m.feedback === 'up' ? null : 'up'
                                  await store.put(
                                    'message',
                                    { ...m, feedback: nextFb },
                                    { ephemeralOnly: m.ephemeral }
                                  )
                                  refreshFromStore(store)
                                }}
                                className={clsx(
                                  'rounded p-1 hover:bg-[var(--bg-hover)] cursor-pointer',
                                  m.feedback === 'up'
                                    ? 'text-[var(--ok)]'
                                    : 'hover:text-[var(--fg-primary)]'
                                )}
                              >
                                <ThumbsUp className="h-3.5 w-3.5" />
                              </button>

                              <button
                                type="button"
                                title="Poor response"
                                onClick={async (e) => {
                                  e.stopPropagation()
                                  const nextFb = m.feedback === 'down' ? null : 'down'
                                  await store.put(
                                    'message',
                                    { ...m, feedback: nextFb },
                                    { ephemeralOnly: m.ephemeral }
                                  )
                                  refreshFromStore(store)
                                }}
                                className={clsx(
                                  'rounded p-1 hover:bg-[var(--bg-hover)] cursor-pointer',
                                  m.feedback === 'down'
                                    ? 'text-[var(--danger)]'
                                    : 'hover:text-[var(--fg-primary)]'
                                )}
                              >
                                <ThumbsDown className="h-3.5 w-3.5" />
                              </button>

                              {m.stopped && (
                                <span className="ml-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.25 text-[10px] text-[var(--fg-muted)]">
                                  Stopped
                                </span>
                              )}
                            </div>

                            {/* ALWAYS-MOUNTED Nerd Mode Technical Metadata Component */}
                            <NerdMetadataBar
                              message={m}
                              nerdMode={settings.nerdMode}
                              debugMode={settings.debugMode}
                              touchActive={touchActive}
                            />
                          </div>
                        </article>
                      )
                    })}

                    {/* Active Streaming / Loading Skeleton State */}
                    {streamingText !== null && (
                      <article className="animate-msg flex items-start gap-3">
                        <div className="mt-0.5 flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                          <LokosLogo className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          {streamingText ? (
                            <MarkdownRenderer
                              content={streamingText}
                              streaming
                              renderMarkdown={settings.renderMarkdown}
                              renderLatex={settings.renderLatex}
                              wrapCodeLines={settings.wrapCodeLines}
                            />
                          ) : (
                            <div className="space-y-2 py-1">
                              <div className="h-3 w-48 animate-pulse rounded bg-[var(--bg-elevated)]" />
                              <div className="h-3 w-72 animate-pulse rounded bg-[var(--bg-surface)]" />
                            </div>
                          )}
                        </div>
                      </article>
                    )}

                    {/* Build / Create Project -> Download Lokos Desktop Callout */}
                    {activeConvId &&
                      dismissedDesktopCtaConvId !== activeConvId &&
                      activeMessages.some(
                        (m) => m.role === 'user' && hasBuildProjectIntent(m.content)
                      ) && (
                        <div
                          className="animate-msg flex flex-col justify-between gap-3 border border-[var(--accent)]/35 bg-[var(--bg-surface)]/85 p-3.5 sm:flex-row sm:items-center"
                          style={{ borderRadius: 'var(--radius-lg)' }}
                        >
                          <div className="flex items-start gap-2.75">
                            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
                              <Laptop className="h-4 w-4" />
                            </div>
                            <div>
                              <div className="text-[12.5px] font-semibold text-[var(--fg-primary)]">
                                Building a project? Lokos Desktop is essential for full features
                              </div>
                              <p className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--fg-secondary)]">
                                Download the desktop app to attach project folders, create &amp; edit
                                files directly on disk, run terminal commands, and use full Agent
                                &amp; MCP tools on any provider.
                              </p>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 self-end sm:self-center">
                            <a
                              href={DESKTOP_RELEASES_URL}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3 text-[12px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                              style={{ borderRadius: 'var(--radius-sm)' }}
                            >
                              <Download className="h-3.25 w-3.25" />
                              <span>Download App</span>
                            </a>
                            <button
                              type="button"
                              aria-label="Dismiss banner"
                              onClick={() => setDismissedDesktopCtaConvId(activeConvId)}
                              className="rounded p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )}

                    <div ref={bottomRef} />
                  </div>
                </div>

                {/* Premium Bottom Chat Input */}
                <ChatComposer
                  value={composer}
                  attachments={attachments}
                  streaming={streamingText !== null}
                  recording={recording}
                  transcribing={transcribing}
                  enterToSend={settings.enterToSend}
                  webSearchActive={webSearchActive}
                  activeSystemPrompt={effectiveSystemPrompt}
                  customPrompts={customPrompts}
                  models={models}
                  selectedProviderId={selectedProviderId}
                  selectedModelId={selectedModelId}
                  favoriteModelKeys={settings.favoriteModels}
                  recentModelKeys={settings.recentModels}
                  placeholder={labels.composerPlaceholder}
                  onChange={setComposer}
                  onSend={() => void sendTurn()}
                  onStop={() => abortRef.current?.abort()}
                  onPickFiles={(files) => void handlePickFiles(files)}
                  onRemoveAttachment={(idx) =>
                    setAttachments((cur) => cur.filter((_, i) => i !== idx))
                  }
                  onToggleVoice={() => void toggleVoiceMic()}
                  onToggleWebSearch={() => setWebSearchActive((v) => !v)}
                  onSelectModel={(pid, mid) => {
                    setSelectedProviderId(pid)
                    setSelectedModelId(mid)
                  }}
                  onToggleFavoriteModel={(k) => {
                    const exists = settings.favoriteModels.includes(k)
                    const next = exists
                      ? settings.favoriteModels.filter((x) => x !== k)
                      : [...settings.favoriteModels, k]
                    void updateSettings({ favoriteModels: next })
                  }}
                  onChangeSystemPrompt={async (prompt) => {
                    if (activeConversation) {
                      await store.put('conversation', {
                        ...activeConversation,
                        systemPrompt: prompt,
                        updatedAt: Date.now()
                      })
                      refreshFromStore(store)
                    } else {
                      setDraftSystemPrompt(prompt)
                    }
                  }}
                  onSaveCustomPrompt={async (title, content) => {
                    const now = Date.now()
                    await store.put('prompt', {
                      id: uid('prm'),
                      title,
                      content,
                      createdAt: now,
                      updatedAt: now
                    })
                    refreshFromStore(store)
                    notify(`Saved prompt "${title}"`)
                  }}
                  onDeleteCustomPrompt={async (id) => {
                    await store.remove(id, 'prompt')
                    refreshFromStore(store)
                  }}
                  onOpenProvidersSettings={() => {
                    setSettingsTab('providers')
                    setView('settings')
                  }}
                />
              </div>
            )}

            {/* ==================== DOCUMENTS WORKSPACE ==================== */}
            {view === 'documents' && (
              <div className="mx-auto w-full max-w-3xl flex-1 space-y-4 overflow-y-auto p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-semibold">Encrypted Documents</h2>
                    <p className="text-[12px] text-[var(--fg-muted)]">
                      Store reference files, specs, and notes — attachable to any chat in one click.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium hover:bg-[var(--bg-elevated)]"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      Upload File
                      <input
                        type="file"
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files?.[0]
                          if (!f) return
                          const text = await f.text()
                          const now = Date.now()
                          await store.put('document', {
                            id: uid('doc'),
                            name: f.name,
                            mimeType: f.type || 'text/plain',
                            content: text.slice(0, 600_000),
                            notes: '',
                            createdAt: now,
                            updatedAt: now
                          })
                          refreshFromStore(store)
                          notify(`Uploaded ${f.name}`)
                          void recordActivity(
                            'document.uploaded',
                            `Document uploaded: ${f.name}`,
                            `${text.length.toLocaleString()} chars`
                          )
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const now = Date.now()
                        setEditingDoc({
                          id: uid('doc'),
                          name: 'untitled.md',
                          mimeType: 'text/markdown',
                          content: '',
                          notes: '',
                          createdAt: now,
                          updatedAt: now
                        })
                        setDocName('untitled.md')
                        setDocBody('')
                        setDocNotes('')
                      }}
                      className="inline-flex h-8 items-center gap-1.5 bg-[var(--accent)] px-3 text-[12px] font-medium text-[var(--accent-fg)] cursor-pointer"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      <Plus className="h-3.5 w-3.5" /> New Document
                    </button>
                  </div>
                </div>

                {editingDoc && (
                  <div
                    className="space-y-3 border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4"
                    style={{ borderRadius: 'var(--radius-lg)' }}
                  >
                    <input
                      value={docName}
                      onChange={(e) => setDocName(e.target.value)}
                      placeholder="Filename (e.g. architecture.md)"
                      className="h-8.5 w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-[13px] outline-none focus:border-[var(--accent)]"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    />
                    <textarea
                      rows={9}
                      value={docBody}
                      onChange={(e) => setDocBody(e.target.value)}
                      placeholder="Write markdown, notes, or code…"
                      className="w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-[12.5px] outline-none focus:border-[var(--accent)]"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingDoc(null)}
                        className="h-8 border border-[var(--border-subtle)] px-3 text-[12px] cursor-pointer"
                        style={{ borderRadius: 'var(--radius-sm)' }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const isNewDoc = !documents.some((x) => x.id === editingDoc.id)
                          const savedName = docName.trim() || 'untitled.md'
                          await store.put('document', {
                            ...editingDoc,
                            name: savedName,
                            content: docBody,
                            notes: docNotes,
                            updatedAt: Date.now()
                          })
                          setEditingDoc(null)
                          refreshFromStore(store)
                          notify('Document saved')
                          if (isNewDoc) {
                            void recordActivity(
                              'document.uploaded',
                              `Document created: ${savedName}`,
                              `${docBody.length.toLocaleString()} chars`
                            )
                          }
                        }}
                        className="h-8 bg-[var(--accent)] px-3.5 text-[12px] font-medium text-[var(--accent-fg)] cursor-pointer"
                        style={{ borderRadius: 'var(--radius-sm)' }}
                      >
                        Save
                      </button>
                    </div>
                  </div>
                )}

                {documents.length === 0 ? (
                  <div
                    className="border border-dashed border-[var(--border-subtle)] py-12 text-center text-[12.5px] text-[var(--fg-muted)]"
                    style={{ borderRadius: 'var(--radius-lg)' }}
                  >
                    <FileText className="mx-auto mb-2 h-6 w-6 opacity-50" />
                    No documents stored yet.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {documents.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between gap-3 border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-4 py-3"
                        style={{ borderRadius: 'var(--radius-md)' }}
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-medium">{d.name}</div>
                          <div className="text-[11.5px] text-[var(--fg-muted)]">
                            {d.content.length.toLocaleString()} chars
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setAttachments((cur) => [
                                ...cur,
                                {
                                  name: d.name,
                                  mimeType: d.mimeType,
                                  kind: 'text',
                                  data: d.content
                                }
                              ])
                              setView('chat')
                            }}
                            className="h-7.5 border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 text-[11.5px] font-medium text-[var(--accent)] cursor-pointer"
                            style={{ borderRadius: 'var(--radius-sm)' }}
                          >
                            Use in Chat
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDoc(d)
                              setDocName(d.name)
                              setDocBody(d.content)
                              setDocNotes(d.notes)
                            }}
                            className="h-7.5 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11.5px] cursor-pointer"
                            style={{ borderRadius: 'var(--radius-sm)' }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await store.remove(d.id, 'document')
                              refreshFromStore(store)
                            }}
                            className="rounded p-1 text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                          >
                            <Trash2 className="h-3.75 w-3.75" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ==================== MEMORY WORKSPACE ==================== */}
            {view === 'memory' && (
              <div className="mx-auto w-full max-w-3xl flex-1 space-y-4 overflow-y-auto p-5">
                <div
                  className="flex items-center justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4"
                  style={{ borderRadius: 'var(--radius-lg)' }}
                >
                  <div className="flex items-start gap-3">
                    <Brain className="mt-0.5 h-5 w-5 text-[var(--accent)]" />
                    <div>
                      <div className="text-[13.5px] font-semibold">
                        Universal Cross-Model Memory
                      </div>
                      <p className="mt-0.5 text-[12px] text-[var(--fg-muted)]">
                        End-to-end encrypted facts and preferences shared seamlessly across every
                        provider.
                      </p>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.memoryEnabled}
                    onChange={(e) => void updateSettings({ memoryEnabled: e.target.checked })}
                    className="h-4.5 w-4.5 accent-[var(--accent)]"
                  />
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    value={newMemKey}
                    onChange={(e) => setNewMemKey(e.target.value)}
                    placeholder="Key (e.g. Tech stack)"
                    className="h-8.5 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12.5px] outline-none focus:border-[var(--accent)] sm:w-48"
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  />
                  <input
                    value={newMemContent}
                    onChange={(e) => setNewMemContent(e.target.value)}
                    placeholder="Preference or fact to remember across chats…"
                    className="h-8.5 flex-1 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12.5px] outline-none focus:border-[var(--accent)]"
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newMemKey.trim() || !newMemContent.trim()) return
                      await store.put('memory', {
                        id: uid('mem'),
                        key: newMemKey.trim(),
                        content: newMemContent.trim(),
                        category: 'preference',
                        pinned: true,
                        enabled: true,
                        updatedAt: Date.now()
                      } satisfies MemoryItem)
                      setNewMemKey('')
                      setNewMemContent('')
                      refreshFromStore(store)
                    }}
                    className="h-8.5 bg-[var(--accent)] px-4 text-[12.5px] font-medium text-[var(--accent-fg)] cursor-pointer"
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  >
                    Save Memory
                  </button>
                </div>

                <div className="space-y-2">
                  {memories.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-start justify-between gap-3 border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 px-3.5 py-2.5 text-[12.5px]"
                      style={{ borderRadius: 'var(--radius-md)' }}
                    >
                      <div>
                        <span className="font-medium text-[var(--fg-primary)]">{m.key}: </span>
                        <span className="text-[var(--fg-secondary)]">{m.content}</span>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await store.remove(m.id, 'memory')
                          refreshFromStore(store)
                        }}
                        className="rounded p-1 text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Subtle Floating Toast */}
      {toast && (
        <div className="pointer-events-none fixed right-4 bottom-4 z-50">
          <div
            className="flex items-center gap-2 border border-[var(--border-strong)] bg-[var(--bg-popover)] px-3.5 py-2 text-[12.5px] text-[var(--fg-primary)]"
            style={{ borderRadius: 'var(--radius-md)', boxShadow: 'var(--shadow-popover)' }}
          >
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="pointer-events-auto text-[var(--fg-muted)] hover:text-[var(--fg-primary)]"
            >
              <X className="h-3.25 w-3.25" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
