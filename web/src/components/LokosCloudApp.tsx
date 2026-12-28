'use client'

import {
  AlertTriangle,
  ArrowUp,
  Brain,
  Check,
  Copy,
  Download,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Mic,
  Paperclip,
  PlugZap,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Smartphone,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  b64encode,
  DEFAULT_KDF_ITERATIONS,
  deriveE2eKey,
  makeKeyCheck,
  verifyKeyCheck
} from '@/lib/client-crypto'
import {
  buildClientMemoryPromptBlock,
  clearLocalVault,
  ClientVault,
  DEFAULT_CLOUD_SETTINGS,
  type AttachmentItem,
  type CloudSettings,
  type ConversationItem,
  type DocumentItem,
  type MemoryItem,
  type MessageItem
} from '@/lib/client-vault'
import type { StreamProxyEvent } from '@/lib/chat-proxy'
import type { CloudModelDTO, CloudProviderKind, ProviderDTO } from '@/lib/provider-service'

type TabId = 'chat' | 'docs' | 'memory' | 'settings'

interface SessionUserInfo {
  id: string
  kdfSalt: string
  kdfIterations: number
  keyCheck: string | null
}

interface DeviceDTO {
  id: string
  deviceLabel: string
  createdAt: number
  lastSeen: number
  current: boolean
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`
}

function formatAge(ts: number): string {
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (sec < 45) return 'just now'
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`
  return `${Math.floor(sec / 86400)}d ago`
}

function formatUsd(usd: number | null | undefined): string {
  if (usd === null || usd === undefined) return ''
  if (usd === 0) return '$0.00'
  if (usd < 0.01) return `~$${usd.toFixed(5)}`
  return `~$${usd.toFixed(3)}`
}

function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Browser'
  const ua = navigator.userAgent
  if (/iPhone|iPad/i.test(ua)) return 'iPhone / iOS Safari'
  if (/Android/i.test(ua)) return 'Android Browser'
  if (/Windows/i.test(ua)) return 'Windows Browser'
  if (/Mac/i.test(ua)) return 'macOS Browser'
  return 'Web Browser'
}

export function LokosCloudApp() {
  const [booting, setBooting] = useState(true)
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login')
  const [sessionUser, setSessionUser] = useState<SessionUserInfo | null>(null)
  const [vault, setVault] = useState<ClientVault | null>(null)

  // Auth form fields
  const [codeInput, setCodeInput] = useState('')
  const [pwInput, setPwInput] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)

  // One-time post-signup "Save your Account Code" gate
  const [pendingSignupKit, setPendingSignupKit] = useState<{
    accountCode: string
    password: string
  } | null>(null)
  const [confirmedSavedCode, setConfirmedSavedCode] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)

  // iOS Add-to-Home-Screen hint
  const [showIosInstallHint, setShowIosInstallHint] = useState(false)

  // Main app state
  const [tab, setTab] = useState<TabId>('chat')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  // E2E Vault entities
  const [conversations, setConversations] = useState<ConversationItem[]>([])
  const [messages, setMessages] = useState<MessageItem[]>([])
  const [documents, setDocuments] = useState<DocumentItem[]>([])
  const [memories, setMemories] = useState<MemoryItem[]>([])
  const [settings, setSettings] = useState<CloudSettings>(DEFAULT_CLOUD_SETTINGS)
  const [quota, setQuota] = useState<{ usedBytes: number; quotaBytes: number }>({
    usedBytes: 0,
    quotaBytes: 50 * 1024 * 1024
  })
  const [syncing, setSyncing] = useState(false)

  // Providers & models
  const [providers, setProviders] = useState<ProviderDTO[]>([])
  const [models, setModels] = useState<CloudModelDTO[]>([])
  const [selectedProviderId, setSelectedProviderId] = useState<string>('')
  const [selectedModelId, setSelectedModelId] = useState<string>('')
  const [loadingModels, setLoadingModels] = useState(false)

  // Active chat & streaming
  const [activeConvId, setActiveConvId] = useState<string | null>(null)
  const [composer, setComposer] = useState('')
  const [attachments, setAttachments] = useState<AttachmentItem[]>([])
  const [streamingText, setStreamingText] = useState<string | null>(null)
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  // Voice mic recording
  const [recording, setRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const mediaRecRef = useRef<MediaRecorder | null>(null)

  // Docs editor state
  const [editingDoc, setEditingDoc] = useState<DocumentItem | null>(null)
  const [docName, setDocName] = useState('')
  const [docBody, setDocBody] = useState('')
  const [docNotes, setDocNotes] = useState('')

  // Memory UI state
  const [showMemoriesList, setShowMemoriesList] = useState(false)
  const [newMemKey, setNewMemKey] = useState('')
  const [newMemContent, setNewMemContent] = useState('')

  // Settings forms: new provider, devices, MCP test, password change
  const [provKind, setProvKind] = useState<CloudProviderKind>('openrouter')
  const [provName, setProvName] = useState('OpenRouter')
  const [provUrl, setProvUrl] = useState('')
  const [provKey, setProvKey] = useState('')
  const [savingProv, setSavingProv] = useState(false)
  const [devices, setDevices] = useState<DeviceDTO[]>([])
  const [mcpToolsPreview, setMcpToolsPreview] = useState<string[] | null>(null)
  const [testingMcp, setTestingMcp] = useState(false)
  const [curPw, setCurPw] = useState('')
  const [nextPw, setNextPw] = useState('')
  const [changingPw, setChangingPw] = useState(false)

  const notify = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4200)
  }, [])

  // Register PWA Service Worker & detect iOS Safari non-standalone
  useEffect(() => {
    if (typeof window === 'undefined') return
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined)
    }
    const ua = navigator.userAgent
    const isIos = /iPhone|iPad|iPod/i.test(ua)
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as unknown as { standalone?: boolean }).standalone)
    if (isIos && !standalone) setShowIosInstallHint(true)
  }, [])

  // Check existing session cookie on startup
  useEffect(() => {
    fetch('/api/auth/me', { cache: 'no-store' })
      .then(async (res) => {
        if (res.ok) {
          const data = (await res.json()) as { user: SessionUserInfo }
          setSessionUser(data.user)
        }
      })
      .catch(() => undefined)
      .finally(() => setBooting(false))
  }, [])

  const refreshFromVault = useCallback((v: ClientVault) => {
    const convs = v.list<ConversationItem>('conversation')
    setConversations(convs)
    setMessages(v.list<MessageItem>('message'))
    setDocuments(v.list<DocumentItem>('document'))
    setMemories(v.list<MemoryItem>('memory'))
    const st = v.getSettings()
    setSettings(st)
    setActiveConvId((cur) => (cur && convs.some((c) => c.id === cur) ? cur : (convs[0]?.id ?? null)))
  }, [])

  const loadProvidersAndModels = useCallback(
    async (freeOnlyPref: boolean, preferredProvId?: string | null, preferredModelId?: string | null) => {
      const res = await fetch('/api/providers', { cache: 'no-store' })
      if (!res.ok) return
      const { providers: list } = (await res.json()) as { providers: ProviderDTO[] }
      setProviders(list)

      const enabled = list.filter((p) => p.enabled)
      if (enabled.length === 0) {
        setModels([])
        return
      }
      setLoadingModels(true)
      try {
        const allModels: CloudModelDTO[] = []
        await Promise.all(
          enabled.map(async (p) => {
            const q = p.kind === 'openrouter' && freeOnlyPref ? '?freeOnly=1' : ''
            const mr = await fetch(`/api/providers/${p.id}/models${q}`, { cache: 'no-store' })
            if (mr.ok) {
              const d = (await mr.json()) as { models: CloudModelDTO[] }
              allModels.push(...d.models)
            }
          })
        )
        setModels(allModels)
        if (allModels.length > 0) {
          const match =
            allModels.find(
              (m) => m.providerId === preferredProvId && m.modelId === preferredModelId
            ) ?? allModels[0]!
          setSelectedProviderId((cur) => cur || match.providerId)
          setSelectedModelId((cur) => cur || match.modelId)
        }
      } finally {
        setLoadingModels(false)
      }
    },
    []
  )

  const unlockAndBootVault = useCallback(
    async (user: SessionUserInfo, password: string) => {
      const key = await deriveE2eKey(password, user.kdfSalt, user.kdfIterations)
      if (user.keyCheck && !(await verifyKeyCheck(key, user.keyCheck))) {
        throw new Error('Recovery Password does not match your encrypted vault.')
      }
      const v = new ClientVault(user.id, key)
      await v.hydrateFromIndexedDb()
      refreshFromVault(v)
      setVault(v)
      setSyncing(true)
      try {
        const q = await v.sync()
        setQuota(q)
        refreshFromVault(v)
      } finally {
        setSyncing(false)
      }
      const st = v.getSettings()
      void loadProvidersAndModels(st.openRouterFreeOnly, st.defaultProviderId, st.defaultModelId)
    },
    [loadProvidersAndModels, refreshFromVault]
  )

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault()
    setAuthError(null)
    if (pwInput.length < 12) {
      setAuthError('Choose a Recovery Password with at least 12 characters.')
      return
    }
    setAuthBusy(true)
    try {
      const salt = b64encode(crypto.getRandomValues(new Uint8Array(16)))
      const key = await deriveE2eKey(pwInput, salt, DEFAULT_KDF_ITERATIONS)
      const keyCheck = await makeKeyCheck(key)
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          password: pwInput,
          kdfSalt: salt,
          kdfIterations: DEFAULT_KDF_ITERATIONS,
          keyCheck
        })
      })
      const data = (await res.json()) as { accountCode?: string; error?: { message?: string } }
      if (!res.ok || !data.accountCode) {
        throw new Error(data.error?.message || 'Signup failed.')
      }
      setConfirmedSavedCode(false)
      setPendingSignupKit({ accountCode: data.accountCode, password: pwInput })
    } catch (err) {
      setAuthError((err as Error).message)
    } finally {
      setAuthBusy(false)
    }
  }

  const finishSignupLogin = async () => {
    if (!pendingSignupKit) return
    setAuthBusy(true)
    setAuthError(null)
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          accountCode: pendingSignupKit.accountCode,
          password: pendingSignupKit.password,
          deviceLabel: detectDeviceLabel()
        })
      })
      const data = (await res.json()) as { user?: SessionUserInfo; error?: { message?: string } }
      if (!res.ok || !data.user) throw new Error(data.error?.message || 'Sign-in failed.')
      setSessionUser(data.user)
      await unlockAndBootVault(data.user, pendingSignupKit.password)
      setPendingSignupKit(null)
      setPwInput('')
    } catch (err) {
      setAuthError((err as Error).message)
    } finally {
      setAuthBusy(false)
    }
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setAuthError(null)
    setAuthBusy(true)
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          accountCode: codeInput,
          password: pwInput,
          deviceLabel: detectDeviceLabel()
        })
      })
      const data = (await res.json()) as { user?: SessionUserInfo; error?: { message?: string } }
      if (!res.ok || !data.user) throw new Error(data.error?.message || 'Invalid credentials.')
      setSessionUser(data.user)
      await unlockAndBootVault(data.user, pwInput)
      setPwInput('')
    } catch (err) {
      setAuthError((err as Error).message)
    } finally {
      setAuthBusy(false)
    }
  }

  const handleUnlockExistingSession = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!sessionUser) return
    setAuthError(null)
    setAuthBusy(true)
    try {
      await unlockAndBootVault(sessionUser, pwInput)
      setPwInput('')
    } catch (err) {
      setAuthError((err as Error).message)
    } finally {
      setAuthBusy(false)
    }
  }

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined)
    await clearLocalVault()
    setVault(null)
    setSessionUser(null)
    setConversations([])
    setMessages([])
    setDocuments([])
    setMemories([])
  }

  const generateStrongPassword = () => {
    const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789!@#$%&*'
    const bytes = crypto.getRandomValues(new Uint8Array(20))
    setPwInput(Array.from(bytes, (b) => chars[b % chars.length]).join(''))
  }

  const downloadRecoveryTxt = () => {
    if (!pendingSignupKit) return
    const text = [
      'LOKOS CLOUD — ACCOUNT RECOVERY KIT',
      '==================================',
      `Created: ${new Date().toISOString()}`,
      '',
      `Account Code:      ${pendingSignupKit.accountCode}`,
      `Recovery Password: ${pendingSignupKit.password}`,
      '',
      'IMPORTANT: Lokos Cloud has no email or password-reset backdoor.',
      'Your conversations, documents, and memories are end-to-end encrypted with your Recovery Password.',
      'Keep this file in a password manager or safe offline backup.'
    ].join('\n')
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `lokos-recovery-${pendingSignupKit.accountCode.slice(0, 8)}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  const activeMessages = useMemo(
    () =>
      messages
        .filter((m) => m.conversationId === activeConvId)
        .sort((a, b) => a.seq - b.seq),
    [messages, activeConvId]
  )

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activeMessages.length, streamingText])

  const saveSettingsPatch = async (patch: Partial<CloudSettings>) => {
    if (!vault) return
    const next: CloudSettings = { ...settings, ...patch, id: 'settings_singleton' }
    setSettings(next)
    await vault.put('settings', next)
    if (patch.openRouterFreeOnly !== undefined) {
      void loadProvidersAndModels(
        patch.openRouterFreeOnly,
        next.defaultProviderId,
        next.defaultModelId
      )
    }
  }

  const speakMessage = (id: string, text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    if (speakingMsgId === id) {
      setSpeakingMsgId(null)
      return
    }
    const clean = text.replace(/```[\s\S]*?```/g, ' code block ').replace(/[#*_`>~]/g, '')
    const utt = new SpeechSynthesisUtterance(clean)
    utt.rate = settings.ttsRate || 1.0
    utt.onend = () => setSpeakingMsgId(null)
    utt.onerror = () => setSpeakingMsgId(null)
    setSpeakingMsgId(id)
    window.speechSynthesis.speak(utt)
  }

  const maybeExtractAutoMemory = async (
    userPrompt: string,
    assistantReply: string,
    providerId: string,
    modelId: string
  ) => {
    if (!vault || !settings.memoryEnabled || userPrompt.trim().length < 16) return
    if (!/\b(my name|i am|i'm|i prefer|always use|remember that|i work on|my timezone)\b/i.test(userPrompt)) {
      return
    }
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          providerId,
          modelId,
          enableMcpSearch: false,
          temperature: 0.1,
          maxOutputTokens: 220,
          messages: [
            {
              role: 'system',
              content:
                'Extract at most 1 lasting user fact or preference from the user message as strict JSON: {"key":"short label","content":"concise fact","category":"preference"|"fact"|"instruction"} or {"key":""} if nothing lasting was shared.'
            },
            {
              role: 'user',
              content: `User: ${userPrompt.slice(0, 800)}\nAssistant: ${assistantReply.slice(0, 400)}`
            }
          ]
        })
      })
      if (!res.ok || !res.body) return
      const raw = await res.text()
      let txt = ''
      for (const line of raw.split('\n')) {
        if (!line.startsWith('data:')) continue
        const ev = JSON.parse(line.slice(5)) as StreamProxyEvent
        if (ev.type === 'delta' && ev.text) txt += ev.text
      }
      const m = /\{[\s\S]*\}/.exec(txt)
      if (!m) return
      const parsed = JSON.parse(m[0]) as {
        key?: string
        content?: string
        category?: MemoryItem['category']
      }
      if (!parsed.key?.trim() || !parsed.content?.trim()) return
      const existing = vault
        .list<MemoryItem>('memory')
        .find((x) => x.key.toLowerCase() === parsed.key!.trim().toLowerCase())
      const item: MemoryItem = {
        id: existing?.id ?? uid('mem'),
        key: parsed.key.trim().slice(0, 80),
        content: parsed.content.trim().slice(0, 400),
        category: parsed.category ?? 'fact',
        pinned: parsed.category !== 'project',
        enabled: true,
        updatedAt: Date.now()
      }
      await vault.put('memory', item)
      refreshFromVault(vault)
    } catch {
      // silent best-effort background extraction
    }
  }

  const sendTurn = async (opts?: { regenerateFromAssistantId?: string }) => {
    if (!vault || streamingText !== null) return
    if (!selectedProviderId || !selectedModelId) {
      setTab('settings')
      notify('Add and enable a cloud AI provider first.')
      return
    }

    let convId = activeConvId
    let history = activeMessages

    if (opts?.regenerateFromAssistantId) {
      const targetIdx = history.findIndex((m) => m.id === opts.regenerateFromAssistantId)
      if (targetIdx <= 0) return
      const toRemove = history.slice(targetIdx)
      for (const r of toRemove) await vault.remove(r.id, 'message')
      history = history.slice(0, targetIdx)
    } else {
      const text = composer.trim()
      if (!text && attachments.length === 0) return
      const now = Date.now()
      if (!convId) {
        convId = uid('conv')
        const conv: ConversationItem = {
          id: convId,
          title: (text || attachments[0]?.name || 'New Chat').slice(0, 60),
          providerId: selectedProviderId,
          modelId: selectedModelId,
          createdAt: now,
          updatedAt: now
        }
        await vault.put('conversation', conv)
        setActiveConvId(convId)
        history = []
      } else {
        const existing = conversations.find((c) => c.id === convId)
        if (existing) {
          await vault.put('conversation', { ...existing, updatedAt: now })
        }
      }

      const userMsg: MessageItem = {
        id: uid('msg'),
        conversationId: convId,
        seq: (history[history.length - 1]?.seq ?? 0) + 1,
        role: 'user',
        content: text,
        attachments: attachments.length > 0 ? attachments : undefined,
        createdAt: now
      }
      await vault.put('message', userMsg)
      history = [...history, userMsg]
      setComposer('')
      setAttachments([])
    }

    refreshFromVault(vault)
    const lastUser = [...history].reverse().find((m) => m.role === 'user')
    if (!lastUser || !convId) return

    const memBlock = settings.memoryEnabled
      ? buildClientMemoryPromptBlock(memories, lastUser.content)
      : ''
    const systemText = [
      'Respond directly and naturally to the user\'s current message. Never resume unrelated past tasks unless asked.',
      memBlock
    ]
      .filter(Boolean)
      .join('\n\n')

    const wireMessages = [
      { role: 'system' as const, content: systemText },
      ...history.slice(-24).map((m) => ({
        role: m.role,
        content: m.content,
        attachments: m.attachments
      }))
    ]

    const ctl = new AbortController()
    abortRef.current = ctl
    setStreamingText('')

    let full = ''
    let doneMeta: StreamProxyEvent | null = null
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          providerId: selectedProviderId,
          modelId: selectedModelId,
          messages: wireMessages,
          enableMcpSearch: settings.mcpSearchEnabled,
          mcpUrl: settings.mcpSearchUrl
        }),
        signal: ctl.signal
      })
      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
        throw new Error(err.error?.message || `Chat HTTP ${res.status}`)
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
            full += ev.text
            setStreamingText(full)
          } else if (ev.type === 'done') {
            doneMeta = ev
          } else if (ev.type === 'error') {
            throw new Error(ev.message || 'Provider error')
          }
        }
      }

      const provObj = providers.find((p) => p.id === selectedProviderId)
      const assistantMsg: MessageItem = {
        id: uid('msg'),
        conversationId: convId,
        seq: (history[history.length - 1]?.seq ?? 0) + 1,
        role: 'assistant',
        content: full || '(empty response)',
        providerId: selectedProviderId,
        providerName: provObj?.name ?? null,
        modelId: selectedModelId,
        inputTokens: doneMeta?.usage?.inputTokens ?? null,
        outputTokens: doneMeta?.usage?.outputTokens ?? null,
        estimatedCostUsd: doneMeta?.usage?.estimatedCostUsd ?? null,
        latencyMs: doneMeta?.latencyMs ?? null,
        firstTokenMs: doneMeta?.firstTokenMs ?? null,
        usedMcpSearch: doneMeta?.usedMcpSearch ?? false,
        createdAt: Date.now()
      }
      await vault.put('message', assistantMsg)
      refreshFromVault(vault)

      if (settings.autoSpeak && full) {
        speakMessage(assistantMsg.id, full)
      }
      void maybeExtractAutoMemory(lastUser.content, full, selectedProviderId, selectedModelId)
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        notify((err as Error).message)
      }
    } finally {
      setStreamingText(null)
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
          const buf = await blob.arrayBuffer()
          const b64 = b64encode(buf)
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

  const handlePickAttachment = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const next: AttachmentItem[] = []
    for (const f of Array.from(files).slice(0, 4)) {
      if (f.size > 4 * 1024 * 1024) {
        notify(`"${f.name}" exceeds 4 MB mobile limit.`)
        continue
      }
      if (f.type.startsWith('image/')) {
        const b64 = b64encode(await f.arrayBuffer())
        next.push({ name: f.name, mimeType: f.type, kind: 'image', data: b64 })
      } else {
        const text = await f.text()
        next.push({ name: f.name, mimeType: f.type || 'text/plain', kind: 'text', data: text })
      }
    }
    setAttachments((cur) => [...cur, ...next])
  }

  // Load devices when entering Settings
  useEffect(() => {
    if (tab !== 'settings' || !vault) return
    fetch('/api/auth/devices', { cache: 'no-store' })
      .then(async (r) => {
        if (r.ok) {
          const d = (await r.json()) as { devices: DeviceDTO[] }
          setDevices(d.devices)
        }
      })
      .catch(() => undefined)
  }, [tab, vault])

  /* ===================== 1. Loading & Auth Screens ===================== */

  if (booting) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-gray-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-blue-400" />
        Loading Lokos Cloud…
      </div>
    )
  }

  // One-Time Post-Signup Recovery Kit Confirmation Screen
  if (pendingSignupKit) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-y-auto p-4">
        <div className="w-full max-w-md space-y-4 rounded-2xl border border-amber-500/35 bg-[#12141c] p-5 shadow-2xl">
          <div className="flex items-center gap-2.5 text-amber-400">
            <KeyRound className="h-5 w-5 shrink-0" />
            <h1 className="text-base font-semibold">Save Your Account Code (Shown Once)</h1>
          </div>

          <p className="text-xs leading-relaxed text-gray-300">
            Lokos Cloud uses <strong>zero-email accounts</strong> and{' '}
            <strong>browser end-to-end encryption</strong>. We never store your Account Code or
            Recovery Password in plain text — <strong>if you lose them, nobody can recover your account</strong>.
          </p>

          <div className="space-y-2 rounded-xl border border-white/10 bg-[#0b0c10] p-3.5 font-mono text-xs">
            <div className="text-[10px] uppercase tracking-wider text-gray-400">Account Code</div>
            <div className="select-all text-sm font-bold tracking-wide text-blue-400">
              {pendingSignupKit.accountCode}
            </div>
            <div className="pt-1 text-[10px] uppercase tracking-wider text-gray-400">
              Recovery Password
            </div>
            <div className="select-all break-all text-gray-200">{pendingSignupKit.password}</div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(
                  `Account Code: ${pendingSignupKit.accountCode}\nRecovery Password: ${pendingSignupKit.password}`
                )
                setCopiedCode(true)
              }}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#191c26] px-3 py-2.5 text-xs font-medium hover:bg-white/10"
            >
              {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedCode ? 'Copied!' : 'Copy Both'}
            </button>
            <button
              type="button"
              onClick={downloadRecoveryTxt}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-blue-500/30 bg-blue-500/15 px-3 py-2.5 text-xs font-medium text-blue-300 hover:bg-blue-500/25"
            >
              <Download className="h-3.5 w-3.5" />
              Download .txt
            </button>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.02] p-3 text-xs text-gray-300">
            <input
              type="checkbox"
              checked={confirmedSavedCode}
              onChange={(e) => setConfirmedSavedCode(e.target.checked)}
              className="mt-0.5 accent-blue-500"
            />
            <span>
              I saved my Account Code and Recovery Password and understand there is no password reset if lost.
            </span>
          </label>

          {authError && <p className="text-xs text-red-400">{authError}</p>}

          <button
            type="button"
            disabled={!confirmedSavedCode || authBusy}
            onClick={() => void finishSignupLogin()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
          >
            {authBusy && <Loader2 className="h-4 w-4 animate-spin" />}
            Open My Encrypted Workspace
          </button>
        </div>
      </div>
    )
  }

  // Existing Cookie Session -> Unlock E2E Key in Memory
  if (sessionUser && !vault) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <form
          onSubmit={(e) => void handleUnlockExistingSession(e)}
          className="w-full max-w-sm space-y-4 rounded-2xl border border-white/10 bg-[#12141c] p-5 shadow-xl"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-blue-400" />
              <h1 className="text-base font-semibold">Unlock Encrypted Vault</h1>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="text-xs text-gray-400 hover:text-white"
            >
              Switch account
            </button>
          </div>
          <p className="text-xs text-gray-400">
            Your session is active, and your decryption key never touches servers or storage. Enter
            your Recovery Password to unlock your chats on this device.
          </p>
          <input
            type="password"
            value={pwInput}
            onChange={(e) => setPwInput(e.target.value)}
            placeholder="Recovery Password"
            autoFocus
            className="w-full rounded-xl border border-white/10 bg-[#0b0c10] px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
          />
          {authError && <p className="text-xs text-red-400">{authError}</p>}
          <button
            type="submit"
            disabled={authBusy || !pwInput}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
          >
            {authBusy && <Loader2 className="h-4 w-4 animate-spin" />}
            Decrypt &amp; Unlock
          </button>
        </form>
      </div>
    )
  }

  // Logged-Out Login / Signup Screen
  if (!vault) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-y-auto p-4">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-white/10 bg-[#12141c] p-5 shadow-2xl">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-6 w-6 text-blue-400" />
            <div>
              <h1 className="text-base font-bold tracking-tight">Lokos Cloud</h1>
              <p className="text-[11px] text-gray-400">
                24/7 End-to-End Encrypted Mobile &amp; Web AI
              </p>
            </div>
          </div>

          {showIosInstallHint && (
            <div className="flex items-start justify-between gap-2 rounded-xl border border-blue-500/25 bg-blue-500/10 p-2.5 text-[11px] text-blue-200">
              <span>
                <strong>iPhone Tip:</strong> Tap Safari&apos;s Share button →{' '}
                <strong>Add to Home Screen</strong> to install Lokos as a full-screen app.
              </span>
              <button type="button" onClick={() => setShowIosInstallHint(false)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 rounded-xl bg-[#0b0c10] p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setAuthMode('login')
                setAuthError(null)
              }}
              className={`rounded-lg py-2 ${authMode === 'login' ? 'bg-[#191c26] text-white' : 'text-gray-400'}`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('signup')
                setAuthError(null)
              }}
              className={`rounded-lg py-2 ${authMode === 'signup' ? 'bg-[#191c26] text-white' : 'text-gray-400'}`}
            >
              Generate Account
            </button>
          </div>

          {authMode === 'login' ? (
            <form onSubmit={(e) => void handleLogin(e)} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs text-gray-400">Account Code</label>
                <input
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder="LKS-XXXX-XXXX-XXXX-XXXX"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="w-full rounded-xl border border-white/10 bg-[#0b0c10] px-3.5 py-2.5 font-mono text-sm outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-gray-400">Recovery Password</label>
                <input
                  type="password"
                  value={pwInput}
                  onChange={(e) => setPwInput(e.target.value)}
                  placeholder="Your recovery password"
                  className="w-full rounded-xl border border-white/10 bg-[#0b0c10] px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
                />
              </div>
              {authError && <p className="text-xs text-red-400">{authError}</p>}
              <button
                type="submit"
                disabled={authBusy || !codeInput.trim() || !pwInput}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
              >
                {authBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                Sign In &amp; Decrypt
              </button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleSignup(e)} className="space-y-3">
              <p className="text-xs leading-relaxed text-gray-400">
                No email or phone number required. Choose (or generate) a strong Recovery Password —
                we will generate your unique <strong>LKS-… Account Code</strong> next.
              </p>
              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-gray-400">Recovery Password (12+ chars)</span>
                  <button
                    type="button"
                    onClick={generateStrongPassword}
                    className="text-blue-400 hover:underline"
                  >
                    Generate strong
                  </button>
                </div>
                <input
                  type="text"
                  value={pwInput}
                  onChange={(e) => setPwInput(e.target.value)}
                  placeholder="At least 12 characters…"
                  spellCheck={false}
                  className="w-full rounded-xl border border-white/10 bg-[#0b0c10] px-3.5 py-2.5 font-mono text-sm outline-none focus:border-blue-500"
                />
              </div>
              {authError && <p className="text-xs text-red-400">{authError}</p>}
              <button
                type="submit"
                disabled={authBusy || pwInput.length < 12}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
              >
                {authBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                Create Encrypted Account
              </button>
            </form>
          )}
        </div>
      </div>
    )
  }

  /* ===================== 2. Authenticated Mobile PWA Shell ===================== */

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden">
      {/* Top Header */}
      <header className="safe-top flex h-13 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#12141c] px-3">
        <div className="flex min-w-0 items-center gap-2">
          {tab === 'chat' && (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Conversations"
              className="rounded-lg p-1.5 text-gray-300 hover:bg-white/10"
            >
              <Menu className="h-5 w-5" />
            </button>
          )}
          <span className="truncate text-sm font-semibold">
            {tab === 'chat'
              ? (conversations.find((c) => c.id === activeConvId)?.title ?? 'Lokos Chat')
              : tab === 'docs'
                ? 'Documents (E2E)'
                : tab === 'memory'
                  ? 'Cross-Model Memory'
                  : 'Settings & Providers'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {tab === 'chat' && models.length > 0 && (
            <select
              aria-label="Active AI model"
              value={`${selectedProviderId}::${selectedModelId}`}
              onChange={(e) => {
                const [pid, ...rest] = e.target.value.split('::')
                const mid = rest.join('::')
                setSelectedProviderId(pid ?? '')
                setSelectedModelId(mid)
                void saveSettingsPatch({ defaultProviderId: pid ?? null, defaultModelId: mid })
              }}
              className="max-w-[175px] truncate rounded-lg border border-white/10 bg-[#191c26] px-2 py-1 text-xs text-gray-200 outline-none sm:max-w-xs"
            >
              {models.map((m) => (
                <option key={`${m.providerId}::${m.modelId}`} value={`${m.providerId}::${m.modelId}`}>
                  {m.isFree ? '[$0] ' : ''}
                  {m.displayName} ({m.providerName})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            title="Sync encrypted vault"
            onClick={async () => {
              setSyncing(true)
              try {
                const q = await vault.sync()
                setQuota(q)
                refreshFromVault(vault)
                notify('Synced encrypted vault')
              } catch (err) {
                notify((err as Error).message)
              } finally {
                setSyncing(false)
              }
            }}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-white/10 hover:text-white"
          >
            <RefreshCw className={`h-4 w-4 ${syncing || loadingModels ? 'animate-spin text-blue-400' : ''}`} />
          </button>
        </div>
      </header>

      {/* Slide-Over Conversations Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 flex">
          <div className="flex w-72 max-w-[82vw] flex-col border-r border-white/10 bg-[#12141c] p-3">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                Encrypted Chats
              </span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded p-1 text-gray-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveConvId(null)
                setDrawerOpen(false)
              }}
              className="mb-2.5 flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-4 w-4" /> New Chat
            </button>
            <div className="flex-1 space-y-1 overflow-y-auto">
              {conversations.length === 0 ? (
                <p className="py-6 text-center text-xs text-gray-500">No conversations yet.</p>
              ) : (
                conversations.map((c) => (
                  <div
                    key={c.id}
                    className={`flex items-center justify-between rounded-xl px-2.5 py-2 text-xs ${
                      c.id === activeConvId ? 'bg-blue-500/20 text-white' : 'text-gray-300 hover:bg-white/5'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveConvId(c.id)
                        setDrawerOpen(false)
                      }}
                      className="min-w-0 flex-1 truncate text-left"
                    >
                      {c.title}
                    </button>
                    <button
                      type="button"
                      aria-label="Delete conversation"
                      onClick={async () => {
                        for (const m of messages.filter((x) => x.conversationId === c.id)) {
                          await vault.remove(m.id, 'message')
                        }
                        await vault.remove(c.id, 'conversation')
                        refreshFromVault(vault)
                      }}
                      className="ml-1.5 text-gray-500 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
            <div className="mt-2 border-t border-white/10 pt-2 text-[11px] text-gray-400">
              E2E Storage: {(quota.usedBytes / (1024 * 1024)).toFixed(2)} /{' '}
              {(quota.quotaBytes / (1024 * 1024)).toFixed(0)} MB
            </div>
          </div>
          <div className="flex-1 bg-black/60" onClick={() => setDrawerOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* ==================== TAB 1: CHAT ==================== */}
        {tab === 'chat' && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
              {providers.length === 0 && (
                <div className="mx-auto max-w-md rounded-2xl border border-blue-500/30 bg-blue-500/10 p-4 text-xs text-blue-100">
                  <div className="font-semibold">Connect your first Cloud Provider</div>
                  <p className="mt-1 text-blue-200/80">
                    Open <strong>Settings</strong> below to add an OpenRouter key (Free $0 models
                    selected by default), Gemini, OpenAI, Anthropic, or an HTTPS tunnel to your
                    desktop LM Studio.
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('settings')}
                    className="mt-2.5 rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white"
                  >
                    Go to Settings →
                  </button>
                </div>
              )}

              {activeMessages.length === 0 && streamingText === null && providers.length > 0 && (
                <div className="flex h-full flex-col items-center justify-center py-12 text-center">
                  <ShieldCheck className="h-9 w-9 text-blue-400/75" />
                  <div className="mt-2 text-sm font-semibold">End-to-End Encrypted Chat</div>
                  <p className="mt-1 max-w-xs text-xs text-gray-400">
                    Messages, documents, and memories are encrypted on your phone/browser before
                    syncing. Parallel Search MCP is {settings.mcpSearchEnabled ? 'active' : 'off'}.
                  </p>
                </div>
              )}

              {activeMessages.map((m) => {
                const isUser = m.role === 'user'
                const metaBar = !isUser && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-gray-400">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {m.modelId && <span className="font-medium text-gray-300">{m.modelId}</span>}
                      {m.latencyMs !== null && m.latencyMs !== undefined && (
                        <span>· {m.latencyMs}ms</span>
                      )}
                      {m.inputTokens != null && m.outputTokens != null && (
                        <span>
                          · {m.inputTokens}→{m.outputTokens}t
                        </span>
                      )}
                      {m.estimatedCostUsd !== null && m.estimatedCostUsd !== undefined && (
                        <span>· {formatUsd(m.estimatedCostUsd)}</span>
                      )}
                      {m.usedMcpSearch && <span className="text-blue-400">· MCP Search</span>}
                      <span>· {formatAge(m.createdAt)}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title="Speak aloud"
                        onClick={() => speakMessage(m.id, m.content)}
                        className="rounded p-1 hover:bg-white/10 hover:text-white"
                      >
                        {speakingMsgId === m.id ? (
                          <VolumeX className="h-3.5 w-3.5 text-blue-400" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        title="Copy message"
                        onClick={() => {
                          navigator.clipboard.writeText(m.content)
                          setCopiedMsgId(m.id)
                          setTimeout(() => setCopiedMsgId(null), 1500)
                        }}
                        className="rounded p-1 hover:bg-white/10 hover:text-white"
                      >
                        {copiedMsgId === m.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        title="Regenerate with active model"
                        onClick={() => void sendTurn({ regenerateFromAssistantId: m.id })}
                        className="rounded p-1 hover:bg-white/10 hover:text-white"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )

                return (
                  <div
                    key={m.id}
                    className={`mx-auto max-w-3xl rounded-2xl p-3 text-sm ${
                      isUser
                        ? 'ml-auto max-w-[86%] bg-blue-600/25 text-gray-100'
                        : 'border border-white/8 bg-[#12141c]'
                    }`}
                  >
                    {!isUser && <div className="mb-1.5">{metaBar}</div>}
                    <div className="whitespace-pre-wrap break-words leading-relaxed">
                      {m.content}
                    </div>
                    {m.attachments && m.attachments.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {m.attachments.map((a, idx) => (
                          <span
                            key={idx}
                            className="rounded-lg border border-white/10 bg-black/30 px-2 py-0.5 text-[11px] text-gray-300"
                          >
                            {a.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {!isUser && <div className="mt-2 border-t border-white/5 pt-1.5">{metaBar}</div>}
                  </div>
                )
              })}

              {streamingText !== null && (
                <div className="mx-auto max-w-3xl rounded-2xl border border-blue-500/30 bg-[#12141c] p-3 text-sm">
                  <div className="mb-1 flex items-center gap-1.5 text-xs text-blue-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Generating…
                  </div>
                  <div className="whitespace-pre-wrap break-words leading-relaxed">
                    {streamingText || '…'}
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            {/* Big Mobile Composer */}
            <div className="border-t border-white/10 bg-[#12141c] p-2.5">
              {attachments.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {attachments.map((a, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#191c26] px-2 py-1 text-xs"
                    >
                      {a.name}
                      <button
                        type="button"
                        onClick={() => setAttachments((c) => c.filter((_, i) => i !== idx))}
                      >
                        <X className="h-3 w-3 text-gray-400" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="mx-auto flex max-w-3xl items-end gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => void handlePickAttachment(e.target.files)}
                />
                <button
                  type="button"
                  aria-label="Attach file or image"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#191c26] text-gray-300 hover:text-white"
                >
                  <Paperclip className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Voice input"
                  disabled={transcribing}
                  onClick={() => void toggleVoiceMic()}
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                    recording
                      ? 'border-red-500 bg-red-500/20 text-red-400'
                      : 'border-white/10 bg-[#191c26] text-gray-300 hover:text-white'
                  }`}
                >
                  {transcribing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : recording ? (
                    <Square className="h-4 w-4" />
                  ) : (
                    <Mic className="h-4 w-4" />
                  )}
                </button>
                <textarea
                  rows={1}
                  value={composer}
                  onChange={(e) => setComposer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && window.innerWidth >= 768) {
                      e.preventDefault()
                      void sendTurn()
                    }
                  }}
                  placeholder="Message Lokos…"
                  className="max-h-32 min-h-[40px] flex-1 resize-none rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-2.5 text-sm outline-none focus:border-blue-500"
                />
                {streamingText !== null ? (
                  <button
                    type="button"
                    aria-label="Stop generation"
                    onClick={() => abortRef.current?.abort()}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white"
                  >
                    <Square className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label="Send"
                    disabled={!composer.trim() && attachments.length === 0}
                    onClick={() => void sendTurn()}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white disabled:opacity-40"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 2: DOCUMENTS (E2E) ==================== */}
        {tab === 'docs' && (
          <div className="mx-auto w-full max-w-3xl flex-1 space-y-3 overflow-y-auto p-3.5">
            <div className="flex items-center justify-between">
              <p className="text-xs text-gray-400">
                Upload or write notes/code — end-to-end encrypted across phone and web.
              </p>
              <div className="flex gap-1.5">
                <label className="cursor-pointer rounded-xl border border-white/10 bg-[#191c26] px-3 py-1.5 text-xs font-medium">
                  Upload File
                  <input
                    type="file"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0]
                      if (!f) return
                      const text = await f.text()
                      const doc: DocumentItem = {
                        id: uid('doc'),
                        name: f.name,
                        mimeType: f.type || 'text/plain',
                        content: text.slice(0, 500_000),
                        notes: '',
                        createdAt: Date.now(),
                        updatedAt: Date.now()
                      }
                      await vault.put('document', doc)
                      refreshFromVault(vault)
                      notify(`Encrypted & saved "${f.name}"`)
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setEditingDoc({
                      id: uid('doc'),
                      name: 'notes.md',
                      mimeType: 'text/markdown',
                      content: '',
                      notes: '',
                      createdAt: Date.now(),
                      updatedAt: Date.now()
                    })
                    setDocName('notes.md')
                    setDocBody('')
                    setDocNotes('')
                  }}
                  className="rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  + New Doc
                </button>
              </div>
            </div>

            {editingDoc && (
              <div className="space-y-2.5 rounded-2xl border border-blue-500/35 bg-[#12141c] p-3.5">
                <input
                  value={docName}
                  onChange={(e) => setDocName(e.target.value)}
                  placeholder="Document filename (e.g. ideas.md)"
                  className="w-full rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-2 text-sm"
                />
                <textarea
                  rows={8}
                  value={docBody}
                  onChange={(e) => setDocBody(e.target.value)}
                  placeholder="Document content…"
                  className="w-full rounded-xl border border-white/10 bg-[#0b0c10] p-3 font-mono text-xs"
                />
                <input
                  value={docNotes}
                  onChange={(e) => setDocNotes(e.target.value)}
                  placeholder="Optional summary note…"
                  className="w-full rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-1.5 text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingDoc(null)}
                    className="rounded-xl border border-white/10 px-3 py-1.5 text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await vault.put('document', {
                        ...editingDoc,
                        name: docName.trim() || 'untitled.md',
                        content: docBody,
                        notes: docNotes,
                        updatedAt: Date.now()
                      })
                      setEditingDoc(null)
                      refreshFromVault(vault)
                      notify('Saved encrypted document')
                    }}
                    className="rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white"
                  >
                    Save Document
                  </button>
                </div>
              </div>
            )}

            {documents.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-xs text-gray-500">
                No documents saved yet.
              </div>
            ) : (
              <div className="space-y-2">
                {documents.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#12141c] p-3"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{d.name}</div>
                      <div className="truncate text-xs text-gray-400">
                        {d.content.length.toLocaleString()} chars · {formatAge(d.updatedAt)}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setAttachments((cur) => [
                            ...cur,
                            { name: d.name, mimeType: d.mimeType, kind: 'text', data: d.content }
                          ])
                          setTab('chat')
                        }}
                        className="rounded-lg border border-blue-500/30 bg-blue-500/15 px-2.5 py-1 text-xs text-blue-300"
                      >
                        Ask in Chat
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingDoc(d)
                          setDocName(d.name)
                          setDocBody(d.content)
                          setDocNotes(d.notes)
                        }}
                        className="rounded-lg border border-white/10 px-2.5 py-1 text-xs"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await vault.remove(d.id, 'document')
                          refreshFromVault(vault)
                        }}
                        className="p-1 text-gray-500 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 3: MEMORY (E2E) ==================== */}
        {tab === 'memory' && (
          <div className="mx-auto w-full max-w-3xl flex-1 space-y-3.5 overflow-y-auto p-3.5">
            <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-[#12141c] p-4">
              <div>
                <div className="text-sm font-semibold">Automatic Cross-Model Memory</div>
                <p className="mt-0.5 text-xs text-gray-400">
                  Models automatically remember your lasting preferences and facts in the background
                  (end-to-end encrypted) and recall them across any model.
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.memoryEnabled}
                onChange={(e) => void saveSettingsPatch({ memoryEnabled: e.target.checked })}
                className="h-5 w-5 accent-blue-500"
              />
            </div>

            <div className="rounded-2xl border border-white/10 bg-[#12141c] p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-300">
                  Saved Encrypted Memories ({memories.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowMemoriesList((v) => !v)}
                  className="text-xs text-blue-400"
                >
                  {showMemoriesList ? 'Hide list' : 'Inspect / Edit'}
                </button>
              </div>

              {showMemoriesList && (
                <div className="mt-3 space-y-2.5">
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      value={newMemKey}
                      onChange={(e) => setNewMemKey(e.target.value)}
                      placeholder="Label (e.g. Preferred stack)"
                      className="rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-1.5 text-xs sm:w-44"
                    />
                    <input
                      value={newMemContent}
                      onChange={(e) => setNewMemContent(e.target.value)}
                      placeholder="Fact or preference to remember…"
                      className="flex-1 rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        if (!newMemKey.trim() || !newMemContent.trim()) return
                        await vault.put('memory', {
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
                        refreshFromVault(vault)
                      }}
                      className="rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Add
                    </button>
                  </div>

                  {memories.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-start justify-between gap-2 rounded-xl border border-white/8 bg-[#0b0c10] p-2.5 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-gray-200">{m.key}: </span>
                        <span className="text-gray-400">{m.content}</span>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await vault.remove(m.id, 'memory')
                          refreshFromVault(vault)
                        }}
                        className="text-gray-500 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== TAB 4: SETTINGS ==================== */}
        {tab === 'settings' && (
          <div className="mx-auto w-full max-w-3xl flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
            {/* Honest Cloud Mode Capabilities Banner */}
            <div className="rounded-2xl border border-amber-500/25 bg-amber-500/10 p-3.5 text-amber-100">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                Cloud Mode Capabilities &amp; Limits
              </div>
              <p className="mt-1 leading-relaxed text-amber-200/85">
                Runs 24/7 on Vercel with cloud AI providers (OpenRouter incl. Free $0 models,
                Gemini, OpenAI, Anthropic), HTTP MCP servers (Parallel Search MCP), Voice, E2E
                Documents, and Memory. Local-only desktop features (LM Studio/Ollama without an
                HTTPS tunnel, stdio MCP commands, screen watch, mouse/keyboard control, Docker
                Kokoro) require the Lokos desktop app.
              </p>
            </div>

            {/* Cloud Providers Manager */}
            <section className="space-y-3 rounded-2xl border border-white/10 bg-[#12141c] p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">AI Providers (Encrypted at Rest)</h2>
                <label className="flex items-center gap-1.5 text-xs text-gray-300">
                  <input
                    type="checkbox"
                    checked={settings.openRouterFreeOnly}
                    onChange={(e) =>
                      void saveSettingsPatch({ openRouterFreeOnly: e.target.checked })
                    }
                    className="accent-blue-500"
                  />
                  OpenRouter: Free ($0) only
                </label>
              </div>

              {providers.length > 0 && (
                <div className="space-y-2">
                  {providers.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-gray-100">
                          {p.name}{' '}
                          <span className="text-[10.5px] text-gray-400">
                            ({p.kind} · {p.hasKey ? 'key encrypted' : 'no key'})
                          </span>
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-gray-500">
                          {p.baseUrl}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            const q =
                              p.kind === 'openrouter' && settings.openRouterFreeOnly
                                ? '?freeOnly=1'
                                : ''
                            const r = await fetch(`/api/providers/${p.id}/models${q}`)
                            const d = (await r.json()) as {
                              count?: number
                              latencyMs?: number
                              error?: { message?: string }
                            }
                            if (r.ok) {
                              notify(`${p.name}: OK (${d.count} models in ${d.latencyMs}ms)`)
                              void loadProvidersAndModels(settings.openRouterFreeOnly)
                            } else {
                              notify(d.error?.message || 'Connection failed')
                            }
                          }}
                          className="rounded-lg border border-white/10 px-2.5 py-1 hover:bg-white/10"
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(`/api/providers/${p.id}`, { method: 'DELETE' })
                            void loadProvidersAndModels(settings.openRouterFreeOnly)
                          }}
                          className="p-1 text-gray-500 hover:text-red-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 border-t border-white/10 pt-3 sm:grid-cols-2">
                <select
                  value={provKind}
                  onChange={(e) => {
                    const k = e.target.value as CloudProviderKind
                    setProvKind(k)
                    setProvName(
                      k === 'openrouter'
                        ? 'OpenRouter'
                        : k === 'gemini'
                          ? 'Google Gemini'
                          : k === 'openai'
                            ? 'OpenAI'
                            : k === 'anthropic'
                              ? 'Anthropic'
                              : 'Home Bridge (LM Studio Tunnel)'
                    )
                  }}
                  className="rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-2"
                >
                  <option value="openrouter">OpenRouter (Free &amp; Cloud Models)</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="openai-compatible">Home Bridge / Custom HTTPS OpenAI URL</option>
                </select>
                <input
                  value={provName}
                  onChange={(e) => setProvName(e.target.value)}
                  placeholder="Display name"
                  className="rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-2"
                />
                {provKind === 'openai-compatible' && (
                  <input
                    value={provUrl}
                    onChange={(e) => setProvUrl(e.target.value)}
                    placeholder="https://your-tunnel.trycloudflare.com/v1"
                    className="rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-2 font-mono sm:col-span-2"
                  />
                )}
                <input
                  type="password"
                  value={provKey}
                  onChange={(e) => setProvKey(e.target.value)}
                  placeholder="API Key (encrypted at rest, never shown again)"
                  className="rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-2 font-mono sm:col-span-2"
                />
                <button
                  type="button"
                  disabled={savingProv || !provName.trim()}
                  onClick={async () => {
                    setSavingProv(true)
                    try {
                      const res = await fetch('/api/providers', {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({
                          kind: provKind,
                          name: provName,
                          baseUrl: provUrl || undefined,
                          apiKey: provKey || null
                        })
                      })
                      const d = (await res.json()) as { error?: { message?: string } }
                      if (!res.ok) throw new Error(d.error?.message || 'Failed to save provider.')
                      setProvKey('')
                      setProvUrl('')
                      notify('Saved encrypted provider')
                      await loadProvidersAndModels(settings.openRouterFreeOnly)
                    } catch (err) {
                      notify((err as Error).message)
                    } finally {
                      setSavingProv(false)
                    }
                  }}
                  className="rounded-xl bg-blue-600 py-2 font-semibold text-white sm:col-span-2"
                >
                  {savingProv ? 'Saving…' : '+ Add Provider'}
                </button>
              </div>
            </section>

            {/* HTTP MCP Web Search (Parallel Search MCP default) */}
            <section className="space-y-2.5 rounded-2xl border border-white/10 bg-[#12141c] p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <PlugZap className="h-4 w-4 text-blue-400" />
                  HTTP MCP Web Search (Parallel Search Default)
                </div>
                <input
                  type="checkbox"
                  checked={settings.mcpSearchEnabled}
                  onChange={(e) => void saveSettingsPatch({ mcpSearchEnabled: e.target.checked })}
                  className="h-4 w-4 accent-blue-500"
                />
              </div>
              <div className="flex gap-2">
                <input
                  value={settings.mcpSearchUrl}
                  onChange={(e) => void saveSettingsPatch({ mcpSearchUrl: e.target.value })}
                  placeholder="https://search.parallel.ai/mcp"
                  className="flex-1 rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-2 font-mono"
                />
                <button
                  type="button"
                  disabled={testingMcp}
                  onClick={async () => {
                    setTestingMcp(true)
                    try {
                      const r = await fetch('/api/mcp/test', {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ url: settings.mcpSearchUrl })
                      })
                      const d = (await r.json()) as {
                        tools?: { name: string }[]
                        error?: { message?: string }
                      }
                      if (!r.ok) throw new Error(d.error?.message || 'MCP failed')
                      setMcpToolsPreview((d.tools ?? []).map((t) => t.name))
                      notify(`MCP connected (${d.tools?.length ?? 0} tools)`)
                    } catch (err) {
                      notify((err as Error).message)
                    } finally {
                      setTestingMcp(false)
                    }
                  }}
                  className="rounded-xl border border-white/10 bg-[#191c26] px-3 py-2 font-medium"
                >
                  {testingMcp ? 'Testing…' : 'Test MCP'}
                </button>
              </div>
              {mcpToolsPreview && (
                <p className="font-mono text-[11px] text-emerald-400">
                  Discovered tools: {mcpToolsPreview.join(', ') || 'none'}
                </p>
              )}
            </section>

            {/* Voice Output */}
            <section className="flex items-center justify-between rounded-2xl border border-white/10 bg-[#12141c] p-4">
              <div>
                <div className="text-sm font-semibold">Auto-Speak Assistant Replies</div>
                <div className="text-gray-400">Reads replies aloud using your phone/browser voice</div>
              </div>
              <input
                type="checkbox"
                checked={settings.autoSpeak}
                onChange={(e) => void saveSettingsPatch({ autoSpeak: e.target.checked })}
                className="h-4 w-4 accent-blue-500"
              />
            </section>

            {/* Active Devices & Change Recovery Password */}
            <section className="space-y-3 rounded-2xl border border-white/10 bg-[#12141c] p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Smartphone className="h-4 w-4 text-blue-400" />
                  Signed-In Devices ({devices.length})
                </div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/15 px-2.5 py-1 text-red-300"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign Out
                </button>
              </div>
              <div className="space-y-1.5">
                {devices.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between rounded-xl border border-white/8 bg-[#0b0c10] px-3 py-2"
                  >
                    <div>
                      <span className="font-medium">{d.deviceLabel || 'Browser Session'}</span>
                      {d.current && <span className="ml-2 text-emerald-400">(This device)</span>}
                      <div className="text-[10.5px] text-gray-500">
                        Active {formatAge(d.lastSeen)}
                      </div>
                    </div>
                    {!d.current && (
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/auth/devices/${d.id}`, { method: 'DELETE' })
                          setDevices((cur) => cur.filter((x) => x.id !== d.id))
                        }}
                        className="rounded-lg border border-white/10 px-2 py-1 text-red-300"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="space-y-2 border-t border-white/10 pt-3">
                <div className="font-semibold text-gray-200">
                  Change Recovery Password (Re-encrypts All Blobs)
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="password"
                    value={curPw}
                    onChange={(e) => setCurPw(e.target.value)}
                    placeholder="Current Recovery Password"
                    className="rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-2"
                  />
                  <input
                    type="password"
                    value={nextPw}
                    onChange={(e) => setNextPw(e.target.value)}
                    placeholder="New Recovery Password (12+ chars)"
                    className="rounded-xl border border-white/10 bg-[#0b0c10] px-3 py-2"
                  />
                </div>
                <button
                  type="button"
                  disabled={changingPw || !curPw || nextPw.length < 12}
                  onClick={async () => {
                    setChangingPw(true)
                    try {
                      await vault.changeRecoveryPassword(curPw, nextPw)
                      setCurPw('')
                      setNextPw('')
                      notify('Re-encrypted vault & updated Recovery Password!')
                    } catch (err) {
                      notify((err as Error).message)
                    } finally {
                      setChangingPw(false)
                    }
                  }}
                  className="rounded-xl border border-blue-500/35 bg-blue-500/15 px-3.5 py-2 font-semibold text-blue-300 disabled:opacity-40"
                >
                  {changingPw ? 'Re-encrypting all data…' : 'Re-encrypt & Update Password'}
                </button>
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="safe-bottom grid shrink-0 grid-cols-4 border-t border-white/10 bg-[#12141c] pt-1.5 text-[11px]">
        {(
          [
            { id: 'chat', label: 'Chat', icon: MessageSquare },
            { id: 'docs', label: 'Docs', icon: FileText },
            { id: 'memory', label: 'Memory', icon: Brain },
            { id: 'settings', label: 'Settings', icon: Settings }
          ] as const
        ).map((item) => {
          const Icon = item.icon
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center gap-0.5 py-1 ${
                active ? 'font-semibold text-blue-400' : 'text-gray-400'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{item.label}</span>
            </button>
          )
        })}
      </nav>

      {/* Floating Toast */}
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 top-14 z-50 flex justify-center px-4">
          <div className="rounded-xl border border-white/15 bg-[#191c26] px-3.5 py-2 text-xs text-white shadow-xl">
            {toast}
          </div>
        </div>
      )}
    </div>
  )
}
