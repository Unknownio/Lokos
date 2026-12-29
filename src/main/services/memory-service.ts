import { randomUUID } from 'node:crypto'
import type {
  ChatMessage,
  MemoryCategory,
  MemoryItemDTO,
  MemoryItemInput,
  MemorySource
} from '@shared/types'
import type { Db } from '../db/database'
import { ProviderError } from '../providers/errors'
import type { ModelRegistryService } from './model-registry-service'
import type { ProviderService } from './provider-service'
import type { SettingsService } from './settings-service'

interface MemoryRow {
  id: string
  key: string
  content: string
  category?: string
  tags?: string
  pinned?: number
  source?: string
  enabled: number
  created_at: number
  updated_at: number
}

const VALID_CATEGORIES = new Set<MemoryCategory>([
  'general',
  'preference',
  'project',
  'fact',
  'instruction'
])

const VALID_SOURCES = new Set<MemorySource>(['manual', 'chat', 'agent'])

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'what',
  'when',
  'where',
  'which',
  'who',
  'how',
  'are',
  'was',
  'were',
  'have',
  'has',
  'had',
  'can',
  'could',
  'would',
  'should',
  'will',
  'about',
  'into',
  'your',
  'you',
  'please',
  'tell',
  'use',
  'using'
])

function isTrivialPingOrGreeting(text: string): boolean {
  return /^\s*(?:ping|pong|test|testing|hello|hi|hey|yo|sup|ok|okay)[!?.]*\s*$/i.test(text)
}

function isAgentScopedMemory(m: MemoryItemDTO): boolean {
  if (m.source === 'agent') return true
  if (m.category === 'project' && /[A-Za-z]:\\|\/Users\/|\/home\/|\bindex\.html\b/i.test(m.content)) {
    return true
  }
  return false
}
function tokenizeForSearch(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_./+-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t))
}

/**
 * User-controlled Universal Cross-Model Memory.
 * Stored in `memory_items` (SQLite), completely independent of individual providers or threads,
 * so every local and cloud model across AI Chat, Model Arena, and Agents can pull from saved memory.
 */
export class MemoryService {
  private readonly listeners: (() => void)[] = []
  private readonly pendingExtractions = new Set<Promise<void>>()

  constructor(private readonly db: Db) {}

  onChange(fn: () => void): void {
    this.listeners.push(fn)
  }

  private emitChange(): void {
    for (const fn of this.listeners) {
      try {
        fn()
      } catch {
        // ignore listener failure
      }
    }
  }

  private toDTO(r: MemoryRow): MemoryItemDTO {
    const rawCat = (r.category ?? 'general') as MemoryCategory
    const category: MemoryCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : 'general'
    const rawSource = (r.source ?? 'manual') as MemorySource
    const source: MemorySource = VALID_SOURCES.has(rawSource) ? rawSource : 'manual'
    let tags: string[] = []
    if (r.tags) {
      try {
        const parsed = JSON.parse(r.tags)
        if (Array.isArray(parsed)) {
          tags = parsed.map((t) => String(t).trim()).filter(Boolean)
        }
      } catch {
        tags = []
      }
    }

    return {
      id: r.id,
      key: r.key,
      content: r.content,
      category,
      tags,
      pinned: (r.pinned ?? 1) === 1,
      source,
      enabled: r.enabled === 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  list(): MemoryItemDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM memory_items ORDER BY pinned DESC, updated_at DESC')
      .all() as unknown as MemoryRow[]
    return rows.map((r) => this.toDTO(r))
  }

  listEnabled(): MemoryItemDTO[] {
    return this.list().filter((m) => m.enabled)
  }

  get(id: string): MemoryItemDTO {
    const r = this.db
      .prepare('SELECT * FROM memory_items WHERE id = ?')
      .get(id) as MemoryRow | undefined
    if (!r) throw new ProviderError('not_found', 'Memory item not found.')
    return this.toDTO(r)
  }

  private normalizeTags(tags?: string[]): string[] {
    if (!tags) return []
    return Array.from(
      new Set(
        tags
          .map((t) => t.trim().toLowerCase())
          .filter((t) => t.length > 0 && t.length <= 48)
      )
    ).slice(0, 20)
  }

  create(input: MemoryItemInput): MemoryItemDTO {
    const key = input.key.trim()
    const content = input.content.trim()
    if (!key) throw new ProviderError('bad_request', 'Memory label is required.')
    if (!content) throw new ProviderError('bad_request', 'Memory content is required.')

    const category: MemoryCategory =
      input.category && VALID_CATEGORIES.has(input.category) ? input.category : 'general'
    const source: MemorySource =
      input.source && VALID_SOURCES.has(input.source) ? input.source : 'manual'
    const tags = this.normalizeTags(input.tags)
    const pinned = input.pinned ?? true
    const id = randomUUID()
    const now = Date.now()

    this.db
      .prepare(
        `INSERT INTO memory_items (
           id, key, content, category, tags, pinned, source, enabled, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        key,
        content,
        category,
        JSON.stringify(tags),
        pinned ? 1 : 0,
        source,
        input.enabled ? 1 : 0,
        now,
        now
      )
    this.emitChange()
    return this.get(id)
  }

  update(id: string, input: MemoryItemInput): MemoryItemDTO {
    const existing = this.get(id)
    const key = input.key.trim()
    const content = input.content.trim()
    if (!key) throw new ProviderError('bad_request', 'Memory label is required.')
    if (!content) throw new ProviderError('bad_request', 'Memory content is required.')

    const category: MemoryCategory =
      input.category && VALID_CATEGORIES.has(input.category) ? input.category : existing.category
    const source: MemorySource =
      input.source && VALID_SOURCES.has(input.source) ? input.source : existing.source
    const tags = input.tags !== undefined ? this.normalizeTags(input.tags) : existing.tags
    const pinned = input.pinned !== undefined ? input.pinned : existing.pinned

    this.db
      .prepare(
        `UPDATE memory_items
         SET key = ?, content = ?, category = ?, tags = ?, pinned = ?, source = ?, enabled = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        key,
        content,
        category,
        JSON.stringify(tags),
        pinned ? 1 : 0,
        source,
        input.enabled ? 1 : 0,
        Date.now(),
        id
      )
    this.emitChange()
    return this.get(id)
  }

  /** Creates a new memory or updates an existing entry with the same case-insensitive key. */
  upsertByKey(input: MemoryItemInput): { item: MemoryItemDTO; updatedExisting: boolean } {
    const keyTrimmed = input.key.trim()
    const existing = this.db
      .prepare('SELECT id FROM memory_items WHERE LOWER(key) = LOWER(?) LIMIT 1')
      .get(keyTrimmed) as { id: string } | undefined

    if (existing) {
      return {
        item: this.update(existing.id, input),
        updatedExisting: true
      }
    }
    return {
      item: this.create(input),
      updatedExisting: false
    }
  }

  delete(id: string): void {
    this.get(id)
    this.db.prepare('DELETE FROM memory_items WHERE id = ?').run(id)
    this.emitChange()
  }

  deleteByKey(key: string): boolean {
    const existing = this.db
      .prepare('SELECT id FROM memory_items WHERE LOWER(key) = LOWER(?) LIMIT 1')
      .get(key.trim()) as { id: string } | undefined
    if (!existing) return false
    this.db.prepare('DELETE FROM memory_items WHERE id = ?').run(existing.id)
    this.emitChange()
    return true
  }

  clearAll(): void {
    this.db.prepare('DELETE FROM memory_items').run()
    this.emitChange()
  }

  /** Scores how relevant a memory item is to a free-text query or prompt. */
  private scoreItem(item: MemoryItemDTO, rawQuery: string, queryTokens: string[]): number {
    if (!rawQuery) return item.pinned ? 10 : 1
    const lowerQ = rawQuery.toLowerCase()
    const lowerKey = item.key.toLowerCase()
    const lowerContent = item.content.toLowerCase()
    const lowerCat = item.category.toLowerCase()
    let score = 0

    if (lowerKey.includes(lowerQ) || lowerQ.includes(lowerKey)) score += 30
    if (lowerContent.includes(lowerQ)) score += 20
    if (lowerCat === lowerQ) score += 15

    for (const tok of queryTokens) {
      if (lowerKey === tok) score += 18
      else if (lowerKey.includes(tok)) score += 10
      if (item.tags.some((t) => t === tok || t.includes(tok))) score += 12
      if (lowerContent.includes(tok)) score += 5
      if (lowerCat.includes(tok)) score += 4
    }

    return score
  }

  /** Searches saved memories by keyword, tag, key, or category. */
  search(
    query: string,
    opts: { category?: MemoryCategory; enabledOnly?: boolean; limit?: number } = {}
  ): MemoryItemDTO[] {
    const q = query.trim()
    const tokens = tokenizeForSearch(q)
    const limit = Math.min(100, Math.max(1, opts.limit ?? 25))

    let pool = opts.enabledOnly ? this.listEnabled() : this.list()
    if (opts.category && VALID_CATEGORIES.has(opts.category)) {
      pool = pool.filter((m) => m.category === opts.category)
    }

    if (!q) return pool.slice(0, limit)

    const scored = pool
      .map((item) => ({ item, score: this.scoreItem(item, q, tokens) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt)

    return scored.slice(0, limit).map((e) => e.item)
  }

  /**
   * Pulls universal cross-model memories for any outgoing model request (AI Chat, Model Arena, Agents).
   * Always includes enabled pinned/core memories + top relevant contextual memories for the current prompt.
   */
  buildMemoryContextForPrompt(
    queryText: string,
    maxContextualItems = 14,
    allowMemoryCheckTag = false,
    callerScope: 'chat' | 'agent' = 'chat'
  ): { block: string; items: MemoryItemDTO[] } {
    // Never inject Agent tool-execution instructions (e.g. "invoke tools, read/edit files") into tool-less normal AI Chat
    const enabled = this.listEnabled().filter(
      (m) => !(callerScope === 'chat' && m.source === 'agent' && m.category === 'instruction')
    )
    if (enabled.length === 0) return { block: '', items: [] }

    const q = queryText.trim()
    // Never inject background project/fact memories into a bare connectivity check ("ping", "test", "hi")
    if (q && isTrivialPingOrGreeting(q)) {
      return { block: '', items: [] }
    }

    const tokens = tokenizeForSearch(q)
    // All memories created inside Agent sessions (or project filesystem paths) stay contextual in normal AI Chat
    // even if marked pinned, so Agent sessions never hijack unrelated normal chat windows.
    const corePinnedItems = enabled.filter(
      (m) => m.pinned && (callerScope === 'agent' ? !isAgentScopedMemory(m) || m.category === 'instruction' : !isAgentScopedMemory(m))
    )
    const contextualPool = enabled.filter((m) => !corePinnedItems.includes(m))

    let selectedContextual: MemoryItemDTO[] = []
    if (contextualPool.length > 0 && q) {
      const scored = contextualPool
        .map((item) => ({ item, score: this.scoreItem(item, q, tokens) }))
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt)

      selectedContextual = scored.slice(0, maxContextualItems).map((s) => s.item)
    }

    const combined = [...corePinnedItems, ...selectedContextual]
    const lines = combined.map((m) => {
      const tagSuffix = m.tags.length > 0 ? ` [tags: ${m.tags.join(', ')}]` : ''
      return `- [${m.category}] ${m.key}: ${m.content}${tagSuffix}`
    })

    const hasAdditionalUnshown = enabled.length > combined.length
    const checkHint =
      allowMemoryCheckTag && enabled.length > 0
        ? hasAdditionalUnshown
          ? `\n(${enabled.length - combined.length} additional saved memories exist in the background bank. If the user asks about or implies a past detail, preference, project, or fact you are not sure about and do not see above, output ONLY <memory_check>search keywords</memory_check> first so the system can check memory and let you continue seamlessly. Never mention <memory_check> to the user.)`
          : '\n(If the user refers to a past detail you are unsure about, you may output ONLY <memory_check>search keywords</memory_check> first to double-check saved memory before answering. Never mention <memory_check> to the user.)'
        : ''

    if (combined.length === 0 && !checkHint) return { block: '', items: [] }

    const block = [
      '## Automatic Background Memory (Passive Reference Only)',
      ...(lines.length > 0
        ? [
            'These saved notes describe past conversations or user preferences. ONLY use a note if it is directly relevant to what the user is asking right now — NEVER start or resume a past project/task on your own when the user sends an unrelated message:',
            ...lines
          ]
        : ['No core memories matched this message directly.']),
      ...(checkHint ? [checkHint] : [])
    ].join('\n')

    return { block, items: combined }
  }

  /**
   * Resolves an on-demand `<memory_check>query</memory_check>` lookup when a model is unsure.
   * Searches with broad token matching and falls back to all active memories when the bank is compact.
   */
  resolveMemoryCheck(rawQuery: string): string {
    const enabled = this.listEnabled()
    if (enabled.length === 0) {
      return 'Memory check completed: no saved memories exist yet.'
    }
    const q = rawQuery.trim()
    let matches = this.search(q, { enabledOnly: true, limit: 25 })
    if (matches.length === 0) {
      // Broad fallback: return up to 25 most recent enabled memories so semantic/synonym mismatches still succeed
      matches = enabled.slice(0, 25)
    }
    const lines = matches.map(
      (m) =>
        `- [${m.category}] ${m.key}: ${m.content}${m.tags.length > 0 ? ` (tags: ${m.tags.join(', ')})` : ''}`
    )
    return `Recalled ${matches.length} saved memory item(s):\n${lines.join('\n')}`
  }

  /**
   * Silent background memory extraction run by the active model right after a turn completes.
   * The model itself decides whether anything lasting was shared and how to structure/update it.
   */
  scheduleBackgroundExtraction(params: {
    providers: ProviderService
    registry?: ModelRegistryService
    settings?: SettingsService
    configId: string
    modelId: string
    userText: string
    assistantText: string
    source: MemorySource
  }): void {
    const cleanUser = params.userText.trim()
    if (cleanUser.length < 8) return

    // Choose curator model: strictly stay local if the active model is local or Local-only Mode is ON;
    // otherwise prefer an enabled $0 local/free model first so background memory saving costs $0 when possible,
    // falling back to the active model the user is talking to.
    let targetConfigId = params.configId
    let targetModelId = params.modelId
    try {
      const activeProv = params.providers.get(params.configId)
      const s = params.settings?.get()
      const requireLocal =
        activeProv.locality === 'local' || Boolean(s?.localOnlyMode) || s?.routerLocalityPreference === 'local-only'

      if (params.registry) {
        const candidates = params.registry
          .listAll()
          .filter(
            (m) =>
              m.providerEnabled &&
              m.type !== 'embedding' &&
              m.type !== 'image' &&
              m.type !== 'audio' &&
              m.type !== 'other' &&
              !m.hidden &&
              m.isFree &&
              (!requireLocal || m.locality === 'local')
          )
        const freeLocal = candidates.find((m) => m.locality === 'local')
        const freeAny = freeLocal ?? candidates[0]
        if (freeAny && activeProv.locality !== 'local') {
          targetConfigId = freeAny.configId
          targetModelId = freeAny.modelId
        }
      }
    } catch {
      // keep params.configId / params.modelId
    }

    const task = (async () => {
      try {
        const existing = this.list().slice(0, 35)
        const existingSummary =
          existing.length > 0
            ? existing
                .map(
                  (m) =>
                    `- ${m.key} [${m.category}, ${m.pinned ? 'core' : 'contextual'}]: ${m.content.slice(0, 180)}`
                )
                .join('\n')
            : '(none yet)'

        const messages: ChatMessage[] = [
          {
            role: 'system',
            content: [
              {
                type: 'text',
                text: [
                  'You are a silent background memory curator. Analyze the latest conversation turn and decide if there is any lasting, useful information about the user, their preferences, coding style, projects, tech stack, goals, or corrections worth saving for future conversations across models.',
                  'Rules:',
                  '1. Ignore greetings, temporary small talk, generic trivia questions, or facts already stored identically.',
                  '2. Choose how to save each memory: pick a concise unique "key" (reuse an existing key to update it if the fact evolved), a clear self-contained "content" string, "category" ("preference" | "project" | "fact" | "instruction" | "general"), lowercase "tags" array, and "pinned" (true for core identity/standing preferences/active project stack; false for specific niche details recalled only when relevant).',
                  '3. If the user explicitly retracted or invalidated an existing memory key, emit {"action":"delete","key":"Existing Key"}.',
                  '4. Return ONLY valid JSON: {"operations":[{"action":"upsert","key":"...","content":"...","category":"...","tags":["..."],"pinned":true}]} or {"operations":[]} if nothing should be saved.'
                ].join('\n')
              }
            ]
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: [
                  '### Existing Saved Memories',
                  existingSummary,
                  '',
                  '### Latest Exchange',
                  `User: ${cleanUser.slice(0, 3500)}`,
                  `Assistant: ${params.assistantText.trim().slice(0, 2500)}`
                ].join('\n')
              }
            ]
          }
        ]

        const res = await params.providers.streamMessages(
          `mem_bg_${randomUUID().replace(/-/g, '')}`,
          targetConfigId,
          targetModelId,
          messages,
          { temperature: 0.1, maxOutputTokens: 600 },
          () => {},
          'memory.autosave'
        )

        const raw = res.text
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/```$/i, '')
          .trim()
        const firstBrace = raw.indexOf('{')
        const lastBrace = raw.lastIndexOf('}')
        if (firstBrace < 0 || lastBrace <= firstBrace) return

        const parsed = JSON.parse(raw.slice(firstBrace, lastBrace + 1)) as {
          operations?: {
            action?: string
            key?: string
            content?: string
            category?: string
            tags?: unknown
            pinned?: boolean
          }[]
        }

        for (const op of (parsed.operations ?? []).slice(0, 5)) {
          const action = String(op.action ?? 'upsert').toLowerCase()
          const key = String(op.key ?? '').trim().slice(0, 120)
          if (!key) continue

          if (action === 'delete') {
            this.deleteByKey(key)
            continue
          }

          const content = String(op.content ?? '').trim().slice(0, 2000)
          if (!content) continue
          const rawCat = String(op.category ?? 'general').toLowerCase() as MemoryCategory
          const category: MemoryCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : 'general'
          const tags = Array.isArray(op.tags)
            ? op.tags.map((t) => String(t).trim()).filter(Boolean)
            : []
          // Project-specific tasks and all Agent-sourced memories stay contextual (pinned = false)
          // so Agent tool/coding sessions never hijack unrelated normal AI Chat windows.
          const pinned =
            category === 'project' || params.source === 'agent'
              ? false
              : typeof op.pinned === 'boolean'
                ? op.pinned
                : false

          this.upsertByKey({
            key,
            content,
            enabled: true,
            category,
            tags,
            pinned,
            source: params.source
          })
        }
      } catch {
        // Silent background operation — never disturb the user's conversation
      }
    })()

    this.pendingExtractions.add(task)
    void task.finally(() => {
      this.pendingExtractions.delete(task)
    })
  }

  /** Waits for any in-flight background memory extractions to settle (used by tests & clean shutdown). */
  async flushBackgroundExtractions(): Promise<void> {
    while (this.pendingExtractions.size > 0) {
      await Promise.allSettled(Array.from(this.pendingExtractions))
    }
  }
}
