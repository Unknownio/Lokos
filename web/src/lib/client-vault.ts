import {
  b64encode,
  decryptJson,
  DEFAULT_KDF_ITERATIONS,
  deriveE2eKey,
  encryptJson,
  makeKeyCheck
} from './client-crypto'

export type VaultKind =
  | 'conversation'
  | 'message'
  | 'document'
  | 'memory'
  | 'settings'
  | 'folder'
  | 'prompt'
  | 'agent'
  | 'comparison'
  | 'activity'

export interface FolderItem {
  id: string
  name: string
  color?: string
  createdAt: number
  updatedAt: number
}

export interface PromptPresetItem {
  id: string
  title: string
  content: string
  createdAt: number
  updatedAt: number
}

export interface ConversationItem {
  id: string
  title: string
  folderId?: string | null
  agentId?: string | null
  systemPrompt?: string
  providerId: string | null
  modelId: string | null
  pinned?: boolean
  archived?: boolean
  ephemeral?: boolean
  createdAt: number
  updatedAt: number
}

export interface AgentProfileItem {
  id: string
  name: string
  role: string
  instructions: string
  providerId: string | null
  modelId: string | null
  temperature: number
  webSearchEnabled: boolean
  documentIds: string[]
  createdAt: number
  updatedAt: number
}

export interface ComparisonTargetResult {
  providerId: string
  providerName: string
  providerKind: string
  locality: 'local' | 'cloud'
  modelId: string
  displayName: string
  content: string
  status: 'streaming' | 'complete' | 'error'
  errorMessage?: string
  latencyMs: number | null
  firstTokenMs: number | null
  inputTokens: number | null
  outputTokens: number | null
  estimatedCostUsd: number | null
}

export interface ComparisonRunItem {
  id: string
  prompt: string
  systemPrompt?: string
  results: ComparisonTargetResult[]
  preferredModelKey?: string | null
  createdAt: number
  updatedAt: number
}

export type ActivityEventKind =
  | 'conversation.created'
  | 'provider.connected'
  | 'provider.updated'
  | 'provider.tested'
  | 'document.uploaded'
  | 'agent.created'
  | 'comparison.completed'
  | 'api.usage'

export interface ActivityEventItem {
  id: string
  kind: ActivityEventKind
  title: string
  detail?: string
  createdAt: number
}

export type DashboardWidgetId =
  | 'stats'
  | 'quickActions'
  | 'recentConversations'
  | 'usageAnalytics'
  | 'providers'
  | 'models'
  | 'systemStatus'
  | 'activityFeed'

export type DashboardDateRange = '7d' | '30d' | '90d' | 'all'

export interface DashboardPreferences {
  widgetOrder: DashboardWidgetId[]
  hiddenWidgets: DashboardWidgetId[]
  dateRange: DashboardDateRange
}

export const DEFAULT_DASHBOARD_WIDGET_ORDER: DashboardWidgetId[] = [
  'stats',
  'quickActions',
  'recentConversations',
  'usageAnalytics',
  'providers',
  'models',
  'systemStatus',
  'activityFeed'
]

export const DEFAULT_DASHBOARD_PREFS: DashboardPreferences = {
  widgetOrder: DEFAULT_DASHBOARD_WIDGET_ORDER,
  hiddenWidgets: [],
  dateRange: '30d'
}

export interface AttachmentItem {
  name: string
  mimeType: string
  kind: 'text' | 'image'
  data: string
}

export interface MessageItem {
  id: string
  conversationId: string
  seq: number
  role: 'user' | 'assistant'
  content: string
  attachments?: AttachmentItem[]
  providerId?: string | null
  providerName?: string | null
  providerKind?: string | null
  modelId?: string | null
  inputTokens?: number | null
  outputTokens?: number | null
  estimatedCostUsd?: number | null
  latencyMs?: number | null
  firstTokenMs?: number | null
  contextWindow?: number | null
  temperature?: number | null
  streamed?: boolean
  usedMcpSearch?: boolean
  stopped?: boolean
  requestId?: string | null
  feedback?: 'up' | 'down' | null
  ephemeral?: boolean
  createdAt: number
}

export interface DocumentItem {
  id: string
  name: string
  mimeType: string
  content: string
  notes: string
  createdAt: number
  updatedAt: number
}

export interface MemoryItem {
  id: string
  key: string
  content: string
  category: 'general' | 'preference' | 'project' | 'fact' | 'instruction'
  pinned: boolean
  enabled: boolean
  updatedAt: number
}

export type ThemeMode = 'dark' | 'light' | 'system'
export type UiLanguage = 'en' | 'sq' | 'es' | 'de' | 'fr' | 'ja'
export type FontSizeScale = 'small' | 'medium' | 'large'
export type UiDensity = 'compact' | 'comfortable' | 'spacious'
export type DefaultLanding = 'dashboard' | 'new-chat' | 'last-chat' | 'documents'
export type AccentColorId = 'blue' | 'indigo' | 'emerald' | 'violet' | 'amber' | 'rose'
export type SidebarBehavior = 'expanded' | 'collapsed' | 'auto'
export type ChatWidthMode = 'narrow' | 'standard' | 'wide' | 'full'
export type CornerRadiusMode = 'sharp' | 'medium' | 'soft'

export interface CloudSettings {
  id: 'settings_singleton'
  /* General */
  theme: ThemeMode
  language: UiLanguage
  fontSize: FontSizeScale
  density: UiDensity
  enterToSend: boolean
  defaultLanding: DefaultLanding

  /* Models & Providers */
  defaultProviderId: string | null
  defaultModelId: string | null
  openRouterFreeOnly: boolean
  favoriteModels: string[]
  recentModels: string[]

  /* Chat Preferences */
  defaultSystemPrompt: string
  temperature: number
  maxOutputTokens: number
  streamResponses: boolean
  autoSaveConversations: boolean
  renderMarkdown: boolean
  renderLatex: boolean
  wrapCodeLines: boolean
  memoryEnabled: boolean
  mcpSearchEnabled: boolean
  mcpSearchUrl: string
  autoSpeak: boolean
  ttsRate: number

  /* Appearance */
  accentColor: AccentColorId
  sidebarBehavior: SidebarBehavior
  sidebarWidth: number
  chatWidth: ChatWidthMode
  roundedCorners: CornerRadiusMode
  animationsEnabled: boolean
  /** Visibility toggle — telemetry is ALWAYS collected & mounted internally */
  nerdMode: boolean

  /* Advanced */
  debugMode: boolean
  clientLogging: boolean
  perfMonitoring: boolean

  /* Dashboard Personalization */
  dashboardPrefs?: DashboardPreferences
}

export const DEFAULT_CLOUD_SETTINGS: CloudSettings = {
  id: 'settings_singleton',
  theme: 'dark',
  language: 'en',
  fontSize: 'medium',
  density: 'comfortable',
  enterToSend: true,
  defaultLanding: 'dashboard',

  defaultProviderId: null,
  defaultModelId: null,
  openRouterFreeOnly: true,
  favoriteModels: [],
  recentModels: [],

  defaultSystemPrompt: '',
  temperature: 0.7,
  maxOutputTokens: 4096,
  streamResponses: true,
  autoSaveConversations: true,
  renderMarkdown: true,
  renderLatex: true,
  wrapCodeLines: false,
  memoryEnabled: true,
  mcpSearchEnabled: true,
  mcpSearchUrl: 'https://search.parallel.ai/mcp',
  autoSpeak: false,
  ttsRate: 1.0,

  accentColor: 'blue',
  sidebarBehavior: 'expanded',
  sidebarWidth: 268,
  chatWidth: 'standard',
  roundedCorners: 'medium',
  animationsEnabled: true,
  nerdMode: true,

    debugMode: false,
  clientLogging: true,
  perfMonitoring: true,
  dashboardPrefs: DEFAULT_DASHBOARD_PREFS
}

export const BUILTIN_PROMPT_PRESETS: PromptPresetItem[] = [
  {
    id: 'preset_default',
    title: 'Balanced Assistant',
    content: '',
    createdAt: 0,
    updatedAt: 0
  },
  {
    id: 'preset_engineer',
    title: 'Principal Engineer',
    content:
      'You are a Principal Software Engineer. Write clean, production-grade, well-typed code. Lead with concrete solutions, flag edge cases and security pitfalls concisely, and avoid filler.',
    createdAt: 0,
    updatedAt: 0
  },
  {
    id: 'preset_concise',
    title: 'Direct & Minimal',
    content:
      'Answer with maximum signal and minimal prose. Use short paragraphs or tight bullet points, omit pleasantries, and go straight to the answer.',
    createdAt: 0,
    updatedAt: 0
  },
  {
    id: 'preset_research',
    title: 'Deep Research Analyst',
    content:
      'Provide rigorous, structured analysis. Distinguish verified facts from assumptions, cite tradeoffs clearly, and organize complex comparisons with markdown tables when helpful.',
    createdAt: 0,
    updatedAt: 0
  }
]

const LOCAL_PREFS_KEY = 'lokos_ui_prefs_v1'

export function loadInstantLocalPrefs(): Partial<CloudSettings> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(LOCAL_PREFS_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as Partial<CloudSettings>
  } catch {
    return {}
  }
}

export function saveInstantLocalPrefs(settings: CloudSettings): void {
  if (typeof window === 'undefined') return
  try {
    const subset: Partial<CloudSettings> = {
      theme: settings.theme,
      language: settings.language,
      fontSize: settings.fontSize,
      density: settings.density,
      enterToSend: settings.enterToSend,
      defaultLanding: settings.defaultLanding,
      accentColor: settings.accentColor,
      sidebarBehavior: settings.sidebarBehavior,
      sidebarWidth: settings.sidebarWidth,
      chatWidth: settings.chatWidth,
      roundedCorners: settings.roundedCorners,
      animationsEnabled: settings.animationsEnabled,
      nerdMode: settings.nerdMode,
      debugMode: settings.debugMode,
      clientLogging: settings.clientLogging,
      perfMonitoring: settings.perfMonitoring,
      dashboardPrefs: settings.dashboardPrefs
    }
    window.localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(subset))
  } catch {
    // ignore storage quota errors
  }
}

interface StoredRecord {
  id: string
  userId?: string
  kind: VaultKind
  payload: unknown
  updatedAt: number
  dirty: boolean
  deleted: boolean
}

const DB_NAME = 'lokos_cloud_e2e_v1'
const STORE_RECORDS = 'records'
const STORE_META = 'meta'

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        db.createObjectStore(STORE_RECORDS, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'k' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function idbGetAll(): Promise<StoredRecord[]> {
  const db = await openIdb()
  if (!db) return []
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RECORDS, 'readonly')
    const req = tx.objectStore(STORE_RECORDS).getAll()
    req.onsuccess = () => resolve((req.result as StoredRecord[]) ?? [])
    req.onerror = () => reject(req.error)
  })
}

async function idbPutRecord(rec: StoredRecord): Promise<void> {
  const db = await openIdb()
  if (!db) return
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RECORDS, 'readwrite')
    tx.objectStore(STORE_RECORDS).put(rec)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function idbGetCursor(userId: string): Promise<number> {
  const db = await openIdb()
  if (!db) return 0
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_META, 'readonly')
    const req = tx.objectStore(STORE_META).get(`since:${userId}`)
    req.onsuccess = () => resolve(Number(req.result?.v ?? 0))
    req.onerror = () => resolve(0)
  })
}

async function idbSetCursor(userId: string, v: number): Promise<void> {
  const db = await openIdb()
  if (!db) return
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_META, 'readwrite')
    tx.objectStore(STORE_META).put({ k: `since:${userId}`, v })
    tx.oncomplete = () => resolve()
    tx.onerror = () => resolve()
  })
}

export async function persistSessionCryptoKey(userId: string, key: CryptoKey): Promise<void> {
  const db = await openIdb()
  if (!db) return
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_META, 'readwrite')
    tx.objectStore(STORE_META).put({ k: `e2e_key:${userId}`, v: key })
    tx.oncomplete = () => resolve()
    tx.onerror = () => resolve()
  })
}

export async function loadPersistedSessionCryptoKey(userId: string): Promise<CryptoKey | null> {
  const db = await openIdb()
  if (!db) return null
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_META, 'readonly')
    const req = tx.objectStore(STORE_META).get(`e2e_key:${userId}`)
    req.onsuccess = () => {
      const candidate = req.result?.v
      resolve(candidate ? (candidate as CryptoKey) : null)
    }
    req.onerror = () => resolve(null)
  })
}

export async function clearLocalWorkspaceData(): Promise<void> {
  const db = await openIdb()
  if (!db) return
  await new Promise<void>((resolve) => {
    const tx = db.transaction([STORE_RECORDS, STORE_META], 'readwrite')
    tx.objectStore(STORE_RECORDS).clear()
    tx.objectStore(STORE_META).clear()
    tx.oncomplete = () => resolve()
    tx.onerror = () => resolve()
  })
}

export const clearLocalVault = clearLocalWorkspaceData

export class ClientVault {
  private readonly mem = new Map<string, StoredRecord>()

  constructor(
    readonly userId: string,
    private key: CryptoKey
  ) {}

  setKey(next: CryptoKey): void {
    this.key = next
  }

  async hydrateFromIndexedDb(): Promise<void> {
    const all = await idbGetAll()
    for (const r of all) {
      if (!r.userId || r.userId === this.userId) {
        this.mem.set(r.id, r)
      }
    }
  }

  list<T>(kind: VaultKind): T[] {
    const out: { updatedAt: number; payload: T }[] = []
    for (const r of this.mem.values()) {
      if (r.kind === kind && !r.deleted && r.payload) {
        out.push({ updatedAt: r.updatedAt, payload: r.payload as T })
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt).map((x) => x.payload)
  }

  getSettings(): CloudSettings {
    const localPrefs = loadInstantLocalPrefs()
    const found = this.list<CloudSettings>('settings')[0]
    return {
      ...DEFAULT_CLOUD_SETTINGS,
      ...localPrefs,
      ...(found ?? {})
    }
  }

  async put<T extends { id: string }>(
    kind: VaultKind,
    item: T,
    opts?: { ephemeralOnly?: boolean }
  ): Promise<void> {
    const rec: StoredRecord = {
      id: item.id,
      userId: this.userId,
      kind,
      payload: item,
      updatedAt: Date.now(),
      dirty: !opts?.ephemeralOnly,
      deleted: false
    }
    this.mem.set(rec.id, rec)
    if (opts?.ephemeralOnly) return
    await idbPutRecord(rec)
    void this.pushOne(rec)
  }

  async remove(id: string, kind: VaultKind, opts?: { ephemeralOnly?: boolean }): Promise<void> {
    if (opts?.ephemeralOnly) {
      this.mem.delete(id)
      return
    }
    const rec: StoredRecord = {
      id,
      userId: this.userId,
      kind,
      payload: null,
      updatedAt: Date.now(),
      dirty: true,
      deleted: true
    }
    this.mem.set(id, rec)
    await idbPutRecord(rec)
    void this.pushDelete(id, rec)
  }

  private async pushOne(rec: StoredRecord): Promise<void> {
    try {
      const enc = await encryptJson(this.key, rec.payload)
      const res = await fetch('/api/blobs', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: rec.id, kind: rec.kind, encData: enc.data, iv: enc.iv })
      })
      if (res.ok) {
        const data = (await res.json()) as { updatedAt: number }
        const cur = this.mem.get(rec.id)
        if (cur && cur.updatedAt === rec.updatedAt) {
          const clean = { ...cur, updatedAt: data.updatedAt, dirty: false }
          this.mem.set(rec.id, clean)
          await idbPutRecord(clean)
        }
      }
    } catch {
      // Offline — stays dirty in IndexedDB and syncs next time sync() runs
    }
  }

  private async pushDelete(id: string, rec: StoredRecord): Promise<void> {
    try {
      const res = await fetch(`/api/blobs/${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (res.ok || res.status === 404) {
        const cur = this.mem.get(id)
        if (cur && cur.updatedAt === rec.updatedAt) {
          const clean = { ...cur, dirty: false }
          this.mem.set(id, clean)
          await idbPutRecord(clean)
        }
      }
    } catch {
      // Offline — retries on next sync()
    }
  }

  /** Pulls remote delta since cursor + flushes any offline dirty changes (Last-Write-Wins by updatedAt). */
  async sync(): Promise<{ usedBytes: number; quotaBytes: number }> {
    for (const r of this.mem.values()) {
      if (!r.dirty) continue
      if (r.deleted) await this.pushDelete(r.id, r)
      else await this.pushOne(r)
    }

    const since = await idbGetCursor(this.userId)
    const res = await fetch(`/api/blobs?since=${since}`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`Sync HTTP ${res.status}`)
    const data = (await res.json()) as {
      blobs: {
        id: string
        kind: VaultKind
        encData: string
        iv: string
        deleted: boolean
        updatedAt: number
      }[]
      usedBytes: number
      quotaBytes: number
    }

    let maxSeen = since
    for (const b of data.blobs) {
      if (b.updatedAt > maxSeen) maxSeen = b.updatedAt
      const local = this.mem.get(b.id)
      if (local && local.dirty && local.updatedAt > b.updatedAt) continue

      if (b.deleted) {
        const tomb: StoredRecord = {
          id: b.id,
          userId: this.userId,
          kind: b.kind,
          payload: null,
          updatedAt: b.updatedAt,
          dirty: false,
          deleted: true
        }
        this.mem.set(b.id, tomb)
        await idbPutRecord(tomb)
        continue
      }

      try {
        const payload = await decryptJson(this.key, { data: b.encData, iv: b.iv })
        const clean: StoredRecord = {
          id: b.id,
          userId: this.userId,
          kind: b.kind,
          payload,
          updatedAt: b.updatedAt,
          dirty: false,
          deleted: false
        }
        this.mem.set(b.id, clean)
        await idbPutRecord(clean)
      } catch {
        // Ignore undecryptable record
      }
    }

    if (maxSeen > since) await idbSetCursor(this.userId, maxSeen)
    return { usedBytes: data.usedBytes, quotaBytes: data.quotaBytes }
  }

  /** Re-encrypts every live item in the browser when changing the account password. */
  async changeRecoveryPassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.sync()
    const saltBytes = crypto.getRandomValues(new Uint8Array(16))
    const kdfSalt = b64encode(saltBytes)
    const kdfIterations = DEFAULT_KDF_ITERATIONS
    const nextKey = await deriveE2eKey(newPassword, kdfSalt, kdfIterations)
    const keyCheck = await makeKeyCheck(nextKey)

    const blobs: { id: string; encData: string; iv: string }[] = []
    for (const r of this.mem.values()) {
      if (r.deleted || !r.payload) continue
      const enc = await encryptJson(nextKey, r.payload)
      blobs.push({ id: r.id, encData: enc.data, iv: enc.iv })
    }

    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        currentPassword,
        newPassword,
        kdfSalt,
        kdfIterations,
        keyCheck,
        blobs
      })
    })
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
      throw new Error(err.error?.message || 'Failed to update password.')
    }
    this.setKey(nextKey)
    await persistSessionCryptoKey(this.userId, nextKey)
  }
}

export const WorkspaceDataStore = ClientVault
export type WorkspaceDataStoreInstance = ClientVault

/** Builds passive cross-model memory context (skips trivial "ping"/"hi", never bleeds project paths). */
export function buildClientMemoryPromptBlock(items: MemoryItem[], prompt: string): string {
  const q = prompt.trim()
  if (!q || /^(?:ping|pong|test|hello|hi|hey|yo|ok|okay)[!.?]*$/i.test(q)) return ''
  const enabled = items.filter((m) => m.enabled)
  if (enabled.length === 0) return ''

  const lower = q.toLowerCase()
  const tokens = lower.split(/[^a-z0-9]+/).filter((t) => t.length >= 3)
  const core = enabled.filter((m) => m.pinned && m.category !== 'project')
  const contextual = enabled
    .filter((m) => !m.pinned || m.category === 'project')
    .filter((m) => {
      const hay = `${m.key} ${m.content}`.toLowerCase()
      return tokens.some((tok) => hay.includes(tok))
    })
    .slice(0, 8)

  const picked = [...core, ...contextual]
  if (picked.length === 0) return ''
  return [
    '## Automatic Background Memory (Passive Reference Only)',
    'Use a note below ONLY if directly relevant to what the user is asking right now:',
    ...picked.map((m) => `- [${m.category}] ${m.key}: ${m.content}`)
  ].join('\n')
}
