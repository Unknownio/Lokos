import { randomUUID } from 'node:crypto'
import type {
  ChatContentPart,
  ChatMessage,
  ComparisonResultDTO,
  ComparisonRunDTO,
  ConversationDetailDTO,
  ConversationFolderDTO,
  ConversationSummaryDTO,
  ConversationUpdatePatch,
  GenerationParams,
  MessageAttachmentDTO,
  MessageAttachmentInput,
  MessageDTO,
  MessageStatus,
  ProviderKind,
  ProviderLocality,
  RoutingDecisionDTO,
  StreamEvent
} from '@shared/types'
import { tx, type Db } from '../db/database'
import { ProviderError, toProviderError } from '../providers/errors'
import type { MemoryService } from './memory-service'
import type { ModelRegistryService } from './model-registry-service'
import type { PromptService } from './prompt-service'
import type { ProviderService } from './provider-service'
import { estimateTokensFromText, type RouterService } from './router-service'
import type { SettingsService } from './settings-service'

interface FolderRow {
  id: string
  name: string
  created_at: number
}

interface ConvRow {
  id: string
  title: string
  folder_id: string | null
  pinned: number
  archived: number
  config_id: string | null
  model_id: string | null
  system_prompt: string
  params: string
  created_at: number
  updated_at: number
}

interface MsgRow {
  id: string
  conversation_id: string
  seq: number
  role: 'user' | 'assistant'
  content: string
  config_id: string | null
  provider_kind: ProviderKind | null
  provider_name: string | null
  locality: ProviderLocality | null
  model_id: string | null
  status: MessageStatus
  error_message: string | null
  input_tokens: number | null
  output_tokens: number | null
  estimated_cost_usd: number | null
  latency_ms: number | null
  first_token_ms: number | null
  finish_reason: string | null
  params: string
  routing_explanation: string | null
  created_at: number
}

interface AttRow {
  id: string
  message_id: string
  name: string
  mime_type: string
  kind: 'image' | 'text'
  size_bytes: number
  data: string
}

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024 // 10 MB per attachment

function deriveTitle(text: string, attachments: MessageAttachmentInput[]): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean)
  if (firstLine) return firstLine.length > 64 ? `${firstLine.slice(0, 61)}…` : firstLine
  if (attachments[0]) return `Attachment: ${attachments[0].name}`
  return 'New Conversation'
}

export function estimateCostUsd(
  inputTokens: number | null,
  outputTokens: number | null,
  inputPerMTok: number | null | undefined,
  outputPerMTok: number | null | undefined
): number | null {
  if (
    inputTokens === null ||
    outputTokens === null ||
    inputPerMTok === null ||
    inputPerMTok === undefined ||
    outputPerMTok === null ||
    outputPerMTok === undefined
  ) {
    return null
  }
  const cost = (inputTokens / 1_000_000) * inputPerMTok + (outputTokens / 1_000_000) * outputPerMTok
  return Math.round(cost * 1e8) / 1e8
}

export class ConversationService {
  constructor(
    private readonly db: Db,
    private readonly providers: ProviderService,
    private readonly registry: ModelRegistryService,
    private readonly prompts: PromptService,
    private readonly memory: MemoryService,
    private readonly settings: SettingsService,
    private readonly router?: RouterService
  ) {}

  /* ============================= Folders ============================= */

  listFolders(): ConversationFolderDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM conversation_folders ORDER BY name COLLATE NOCASE ASC')
      .all() as unknown as FolderRow[]
    return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at }))
  }

  createFolder(name: string): ConversationFolderDTO {
    const trimmed = name.trim()
    if (!trimmed) throw new ProviderError('bad_request', 'Folder name is required.')
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare('INSERT INTO conversation_folders (id, name, created_at) VALUES (?, ?, ?)')
      .run(id, trimmed, now)
    return { id, name: trimmed, createdAt: now }
  }

  renameFolder(id: string, name: string): ConversationFolderDTO {
    const trimmed = name.trim()
    if (!trimmed) throw new ProviderError('bad_request', 'Folder name is required.')
    const existing = this.db
      .prepare('SELECT * FROM conversation_folders WHERE id = ?')
      .get(id) as FolderRow | undefined
    if (!existing) throw new ProviderError('not_found', 'Folder not found.')
    this.db.prepare('UPDATE conversation_folders SET name = ? WHERE id = ?').run(trimmed, id)
    return { id, name: trimmed, createdAt: existing.created_at }
  }

  deleteFolder(id: string): void {
    this.db.prepare('DELETE FROM conversation_folders WHERE id = ?').run(id)
  }

  /* ========================== Conversations ========================== */

  private convRow(id: string): ConvRow {
    const r = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as ConvRow | undefined
    if (!r) throw new ProviderError('not_found', 'Conversation not found.')
    return r
  }

  private toSummary(r: ConvRow): ConversationSummaryDTO {
    const stat = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt,
                (SELECT SUBSTR(content, 1, 120) FROM messages WHERE conversation_id = ? ORDER BY seq DESC LIMIT 1) AS preview
         FROM messages WHERE conversation_id = ?`
      )
      .get(r.id, r.id) as { cnt: number; preview: string | null }

    let params: GenerationParams = {}
    try {
      params = JSON.parse(r.params) as GenerationParams
    } catch {
      params = {}
    }

    return {
      id: r.id,
      title: r.title,
      folderId: r.folder_id,
      pinned: r.pinned === 1,
      archived: r.archived === 1,
      configId: r.config_id,
      modelId: r.model_id,
      systemPrompt: r.system_prompt,
      params,
      messageCount: stat.cnt,
      lastMessagePreview: stat.preview,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  listConversations(opts: { query?: string; includeArchived?: boolean } = {}): ConversationSummaryDTO[] {
    const q = opts.query?.trim()
    const includeArchived = opts.includeArchived === true
    let rows: ConvRow[]
    if (q) {
      const pattern = `%${q}%`
      rows = this.db
        .prepare(
          `SELECT DISTINCT c.* FROM conversations c
           LEFT JOIN messages m ON m.conversation_id = c.id
           WHERE (? = 1 OR c.archived = 0)
             AND (c.title LIKE ? OR m.content LIKE ?)
           ORDER BY c.pinned DESC, c.updated_at DESC`
        )
        .all(includeArchived ? 1 : 0, pattern, pattern) as unknown as ConvRow[]
    } else {
      rows = this.db
        .prepare(
          `SELECT * FROM conversations
           WHERE (? = 1 OR archived = 0)
           ORDER BY pinned DESC, updated_at DESC`
        )
        .all(includeArchived ? 1 : 0) as unknown as ConvRow[]
    }
    return rows.map((r) => this.toSummary(r))
  }

  private loadMessages(conversationId: string): MessageDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq ASC')
      .all(conversationId) as unknown as MsgRow[]
    if (rows.length === 0) return []

    const attRows = this.db
      .prepare(
        `SELECT a.* FROM message_attachments a
         INNER JOIN messages m ON m.id = a.message_id
         WHERE m.conversation_id = ?`
      )
      .all(conversationId) as unknown as AttRow[]
    const attByMsg = new Map<string, MessageAttachmentDTO[]>()
    for (const a of attRows) {
      const list = attByMsg.get(a.message_id) ?? []
      list.push({
        id: a.id,
        name: a.name,
        mimeType: a.mime_type,
        kind: a.kind,
        sizeBytes: a.size_bytes,
        data: a.data
      })
      attByMsg.set(a.message_id, list)
    }

    return rows.map((m) => {
      let routingDecision: RoutingDecisionDTO | null = null
      if (m.routing_explanation) {
        try {
          routingDecision = JSON.parse(m.routing_explanation) as RoutingDecisionDTO
        } catch {
          routingDecision = null
        }
      }
      return {
        id: m.id,
        conversationId: m.conversation_id,
        role: m.role,
        content: m.content,
        attachments: attByMsg.get(m.id) ?? [],
        configId: m.config_id,
        providerKind: m.provider_kind,
        providerName: m.provider_name,
        locality: m.locality,
        modelId: m.model_id,
        status: m.status,
        errorMessage: m.error_message,
        inputTokens: m.input_tokens,
        outputTokens: m.output_tokens,
        estimatedCostUsd: m.estimated_cost_usd,
        latencyMs: m.latency_ms,
        firstTokenMs: m.first_token_ms,
        finishReason: m.finish_reason,
        params: JSON.parse(m.params || '{}') as GenerationParams,
        routingDecision,
        createdAt: m.created_at
      }
    })
  }

  getConversation(id: string): ConversationDetailDTO {
    const r = this.convRow(id)
    return { ...this.toSummary(r), messages: this.loadMessages(id) }
  }

  createConversation(input: {
    title?: string
    folderId?: string | null
    configId?: string | null
    modelId?: string | null
    systemPrompt?: string
    params?: GenerationParams
  }): ConversationDetailDTO {
    const s = this.settings.get()
    const id = randomUUID()
    const now = Date.now()
    const defaultParams: GenerationParams = {
      ...(s.defaultTemperature !== null ? { temperature: s.defaultTemperature } : {}),
      ...(s.defaultTopP !== null ? { topP: s.defaultTopP } : {}),
      ...(s.defaultMaxOutputTokens !== null ? { maxOutputTokens: s.defaultMaxOutputTokens } : {}),
      ...input.params
    }
    const rawConfig = input.configId !== undefined ? input.configId : s.defaultConfigId
    const dbConfigId = rawConfig === 'auto' ? null : rawConfig
    const modelId =
      rawConfig === 'auto'
        ? 'auto'
        : input.modelId !== undefined
          ? input.modelId
          : s.defaultModelId
    const title = input.title?.trim() || 'New Conversation'

    this.db
      .prepare(
        `INSERT INTO conversations (id, title, folder_id, pinned, archived, config_id, model_id, system_prompt, params, created_at, updated_at)
         VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        title,
        input.folderId ?? null,
        dbConfigId,
        modelId,
        input.systemPrompt ?? '',
        JSON.stringify(defaultParams),
        now,
        now
      )
    return this.getConversation(id)
  }

  /** Creates a real persistent conversation seeded with a Multi-Model Comparison run & chosen result. */
  createFromComparison(
    run: ComparisonRunDTO,
    chosen: ComparisonResultDTO
  ): ConversationDetailDTO {
    const conv = this.createConversation({
      title: deriveTitle(run.prompt, run.attachments),
      configId: chosen.configId,
      modelId: chosen.modelId,
      systemPrompt: run.systemPrompt,
      params: run.params
    })
    this.insertUserMessage(conv.id, run.prompt, run.attachments)
    const assistantSeq = this.nextSeq(conv.id)
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO messages (
           id, conversation_id, seq, role, content, config_id, provider_kind, provider_name,
           locality, model_id, status, error_message, input_tokens, output_tokens,
           estimated_cost_usd, latency_ms, first_token_ms, finish_reason, params, created_at
         ) VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        randomUUID(),
        conv.id,
        assistantSeq,
        chosen.content,
        chosen.configId,
        chosen.providerKind,
        chosen.providerName,
        chosen.locality,
        chosen.modelId,
        chosen.status,
        chosen.errorMessage,
        chosen.inputTokens,
        chosen.outputTokens,
        chosen.estimatedCostUsd,
        chosen.latencyMs,
        chosen.firstTokenMs,
        chosen.finishReason,
        JSON.stringify(run.params),
        now
      )
    this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, conv.id)
    return this.getConversation(conv.id)
  }

  updateConversation(id: string, patch: ConversationUpdatePatch): ConversationSummaryDTO {
    const r = this.convRow(id)
    const nextTitle = patch.title !== undefined ? patch.title.trim() || r.title : r.title
    const nextFolder = patch.folderId !== undefined ? patch.folderId : r.folder_id
    const nextPinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : r.pinned
    const nextArchived = patch.archived !== undefined ? (patch.archived ? 1 : 0) : r.archived
    const nextConfig =
      patch.configId !== undefined ? (patch.configId === 'auto' ? null : patch.configId) : r.config_id
    const nextModel =
      patch.configId === 'auto'
        ? 'auto'
        : patch.modelId !== undefined
          ? patch.modelId
          : r.model_id
    const nextSystem = patch.systemPrompt !== undefined ? patch.systemPrompt : r.system_prompt
    const nextParams = patch.params !== undefined ? JSON.stringify(patch.params) : r.params

    this.db
      .prepare(
        `UPDATE conversations
         SET title = ?, folder_id = ?, pinned = ?, archived = ?, config_id = ?, model_id = ?, system_prompt = ?, params = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextTitle,
        nextFolder,
        nextPinned,
        nextArchived,
        nextConfig,
        nextModel,
        nextSystem,
        nextParams,
        Date.now(),
        id
      )
    return this.toSummary(this.convRow(id))
  }

  deleteConversation(id: string): void {
    this.convRow(id)
    this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id)
  }

  exportConversation(id: string, format: 'markdown' | 'json'): { filename: string; content: string } {
    const conv = this.getConversation(id)
    const safeSlug =
      conv.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'conversation'

    if (format === 'json') {
      return {
        filename: `${safeSlug}.json`,
        content: JSON.stringify(
          { format: 'lokos-conversation-v1', exportedAt: Date.now(), conversation: conv },
          null,
          2
        )
      }
    }

    const lines: string[] = [`# ${conv.title}`, '']
    if (conv.systemPrompt.trim()) {
      lines.push('## System Prompt', '', conv.systemPrompt.trim(), '')
    }
    for (const m of conv.messages) {
      const ts = new Date(m.createdAt).toISOString()
      if (m.role === 'user') {
        lines.push(`### User (${ts})`, '')
      } else {
        const attribution = [m.providerName, m.modelId, m.locality].filter(Boolean).join(' · ')
        lines.push(`### Assistant — ${attribution || 'AI'} (${ts})`, '')
        if (m.routingDecision) {
          lines.push(`*Routed: ${m.routingDecision.summary}*`, '')
        }
      }
      if (m.attachments.length > 0) {
        lines.push(
          `*Attachments: ${m.attachments.map((a) => `${a.name} (${a.kind})`).join(', ')}*`,
          ''
        )
      }
      lines.push(m.content || (m.errorMessage ? `> Error: ${m.errorMessage}` : '*(empty)*'), '')
    }
    return { filename: `${safeSlug}.md`, content: lines.join('\n') }
  }

  /* ===================== Multi-Model Streaming Chat ===================== */

  private validateAttachments(
    attachments: MessageAttachmentInput[],
    configId: string,
    modelId: string
  ): void {
    for (const a of attachments) {
      if (a.sizeBytes > MAX_ATTACHMENT_BYTES) {
        throw new ProviderError('bad_request', `Attachment “${a.name}” exceeds the 10 MB limit.`)
      }
    }
    // In Auto-Route mode, RouterService automatically filters for vision-capable models!
    if (configId === 'auto' || modelId === 'auto') return

    const hasImages = attachments.some((a) => a.kind === 'image')
    if (hasImages) {
      const regModel = this.registry.getModel(configId, modelId)
      if (regModel && regModel.capabilities.vision === false) {
        throw new ProviderError(
          'unsupported',
          `Model “${modelId}” reports that it does not support image/vision inputs. Switch to a vision-capable model (or override its vision capability in Models if the server supports it).`
        )
      }
    }
  }

  private buildSystemInstruction(conv: ConvRow, configId: string, modelId: string): string {
    const s = this.settings.get()
    const sections: string[] = []

    if (s.globalSystemPromptEnabled && s.globalSystemPrompt.trim()) {
      sections.push(s.globalSystemPrompt.trim())
    }

    const regModel = this.registry.getModel(configId, modelId)
    if (regModel?.systemPromptId) {
      try {
        const tpl = this.prompts.get(regModel.systemPromptId)
        if (tpl.content.trim()) sections.push(tpl.content.trim())
      } catch {
        // prompt deleted
      }
    }

    if (conv.system_prompt.trim()) {
      sections.push(conv.system_prompt.trim())
    }

    if (s.memoryEnabled) {
      const items = this.memory.listEnabled()
      if (items.length > 0) {
        const memLines = items.map((i) => `- ${i.key}: ${i.content}`).join('\n')
        sections.push(`User-approved application memory:\n${memLines}`)
      }
    }

    return sections.join('\n\n')
  }

  private buildWireHistory(
    conv: ConvRow,
    configId: string,
    modelId: string,
    upToSeqInclusive?: number
  ): ChatMessage[] {
    const out: ChatMessage[] = []
    const sys = this.buildSystemInstruction(conv, configId, modelId)
    if (sys) out.push({ role: 'system', content: [{ type: 'text', text: sys }] })

    const allMsgs = this.loadMessages(conv.id)
    const seqRows = this.db
      .prepare('SELECT id, seq FROM messages WHERE conversation_id = ? ORDER BY seq ASC')
      .all(conv.id) as { id: string; seq: number }[]
    const seqMap = new Map(seqRows.map((r) => [r.id, r.seq]))

    const regModel = this.registry.getModel(configId, modelId)
    const allowImages = regModel?.capabilities.vision !== false

    for (const m of allMsgs) {
      const seq = seqMap.get(m.id) ?? 0
      if (upToSeqInclusive !== undefined && seq > upToSeqInclusive) continue
      if (m.role === 'assistant' && !m.content.trim()) continue

      const parts: ChatContentPart[] = []
      const textChunks: string[] = []
      if (m.content.trim()) textChunks.push(m.content)

      for (const att of m.attachments) {
        if (att.kind === 'text') {
          textChunks.push(
            `\n--- Attached file: ${att.name} (${att.mimeType}) ---\n${att.data}\n--- End of ${att.name} ---`
          )
        } else if (att.kind === 'image') {
          if (allowImages) {
            parts.push({ type: 'image', mimeType: att.mimeType, dataBase64: att.data })
          } else {
            textChunks.push(
              `[Image attachment omitted because ${modelId} does not support vision: ${att.name}]`
            )
          }
        }
      }

      if (textChunks.length > 0) {
        parts.unshift({ type: 'text', text: textChunks.join('\n\n') })
      }
      if (parts.length > 0) {
        out.push({ role: m.role, content: parts })
      }
    }
    return out
  }

  private nextSeq(conversationId: string): number {
    const r = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM messages WHERE conversation_id = ?')
      .get(conversationId) as { next: number }
    return r.next
  }

  private insertUserMessage(
    conversationId: string,
    content: string,
    attachments: MessageAttachmentInput[]
  ): { id: string; seq: number } {
    const id = randomUUID()
    const seq = this.nextSeq(conversationId)
    const now = Date.now()
    tx(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO messages (id, conversation_id, seq, role, content, status, params, created_at)
           VALUES (?, ?, ?, 'user', ?, 'complete', '{}', ?)`
        )
        .run(id, conversationId, seq, content, now)
      const insAtt = this.db.prepare(
        `INSERT INTO message_attachments (id, message_id, name, mime_type, kind, size_bytes, data)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      for (const a of attachments) {
        insAtt.run(randomUUID(), id, a.name, a.mimeType, a.kind, a.sizeBytes, a.data)
      }
    })
    return { id, seq }
  }

  private async runAssistantTurn(
    requestId: string,
    conversationId: string,
    configId: string,
    modelId: string,
    upToUserSeq: number,
    overrideParams: GenerationParams | undefined,
    onStream: (assistantMessageId: string, event: StreamEvent) => void
  ): Promise<ConversationDetailDTO> {
    const conv = this.convRow(conversationId)
    const convParams = JSON.parse(conv.params || '{}') as GenerationParams
    const mergedParams: GenerationParams = { ...convParams, ...overrideParams }

    const isAutoRoute = configId === 'auto' || modelId === 'auto'
    if (isAutoRoute) {
      if (!this.router) {
        throw new ProviderError('internal' as never, 'Intelligent Model Router is not initialized.')
      }
      return this.runAutoRoutedTurn(
        requestId,
        conv,
        upToUserSeq,
        mergedParams,
        onStream
      )
    }

    const provider = this.providers.get(configId)
    const regModel = this.registry.getModel(configId, modelId)
    if (regModel && regModel.type === 'embedding') {
      throw new ProviderError(
        'unsupported',
        `“${modelId}” is an embedding model and cannot generate chat responses. Select a chat model.`
      )
    }

    const wireMessages = this.buildWireHistory(conv, configId, modelId, upToUserSeq)
    const assistantId = randomUUID()
    const assistantSeq = this.nextSeq(conversationId)
    const now = Date.now()

    this.db
      .prepare(
        `INSERT INTO messages (
           id, conversation_id, seq, role, content, config_id, provider_kind, provider_name, locality, model_id, status, params, created_at
         ) VALUES (?, ?, ?, 'assistant', '', ?, ?, ?, ?, ?, 'streaming', ?, ?)`
      )
      .run(
        assistantId,
        conversationId,
        assistantSeq,
        provider.id,
        provider.kind,
        provider.name,
        provider.locality,
        modelId,
        JSON.stringify(mergedParams),
        now
      )

    this.db
      .prepare('UPDATE conversations SET config_id = ?, model_id = ?, updated_at = ? WHERE id = ?')
      .run(configId, modelId, now, conversationId)

    let accumulated = ''
    try {
      const result = await this.providers.streamMessages(
        requestId,
        configId,
        modelId,
        wireMessages,
        mergedParams,
        (ev) => {
          if (ev.type === 'delta') accumulated += ev.text
          onStream(assistantId, ev)
        },
        'chat.turn'
      )

      const estCost = estimateCostUsd(
        result.usage.inputTokens,
        result.usage.outputTokens,
        regModel?.pricing?.inputPerMTok,
        regModel?.pricing?.outputPerMTok
      )

      this.db
        .prepare(
          `UPDATE messages
           SET content = ?, status = 'complete', input_tokens = ?, output_tokens = ?,
               estimated_cost_usd = ?, latency_ms = ?, first_token_ms = ?, finish_reason = ?
           WHERE id = ?`
        )
        .run(
          result.text,
          result.usage.inputTokens,
          result.usage.outputTokens,
          estCost,
          result.latencyMs,
          result.firstTokenMs,
          result.finishReason,
          assistantId
        )
      this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(Date.now(), conversationId)
    } catch (e) {
      const pe = toProviderError(e)
      const status: MessageStatus = pe.code === 'cancelled' ? 'cancelled' : 'error'
      this.db
        .prepare('UPDATE messages SET content = ?, status = ?, error_message = ? WHERE id = ?')
        .run(accumulated, status, status === 'error' ? pe.message : null, assistantId)
      this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(Date.now(), conversationId)
      if (status === 'error') throw pe
    }

    return this.getConversation(conversationId)
  }

  private async runAutoRoutedTurn(
    requestId: string,
    conv: ConvRow,
    upToUserSeq: number,
    mergedParams: GenerationParams,
    onStream: (assistantMessageId: string, event: StreamEvent) => void
  ): Promise<ConversationDetailDTO> {
    const router = this.router!
    const allMsgs = this.loadMessages(conv.id)
    const seqRows = this.db
      .prepare('SELECT id, seq FROM messages WHERE conversation_id = ? ORDER BY seq ASC')
      .all(conv.id) as { id: string; seq: number }[]
    const seqMap = new Map(seqRows.map((r) => [r.id, r.seq]))

    const included = allMsgs.filter((m) => (seqMap.get(m.id) ?? 0) <= upToUserSeq)
    const latestUser = [...included].reverse().find((m) => m.role === 'user')
    const priorTokens = included
      .filter((m) => m.id !== latestUser?.id)
      .reduce((acc, m) => acc + estimateTokensFromText(m.content), 0)

    const decision = router.decide({
      prompt: latestUser?.content ?? '',
      attachments: (latestUser?.attachments ?? []).map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        kind: a.kind,
        sizeBytes: a.sizeBytes,
        data: a.data
      })),
      priorHistoryTokens: priorTokens,
      expectedOutputTokens: mergedParams.maxOutputTokens
    })

    const assistantId = randomUUID()
    const assistantSeq = this.nextSeq(conv.id)
    const now = Date.now()

    this.db
      .prepare(
        `INSERT INTO messages (
           id, conversation_id, seq, role, content, config_id, provider_kind, provider_name,
           locality, model_id, status, params, routing_explanation, created_at
         ) VALUES (?, ?, ?, 'assistant', '', ?, ?, ?, ?, ?, 'streaming', ?, ?, ?)`
      )
      .run(
        assistantId,
        conv.id,
        assistantSeq,
        decision.selected.configId,
        decision.selected.providerKind,
        decision.selected.providerName,
        decision.selected.locality,
        decision.selected.modelId,
        JSON.stringify(mergedParams),
        JSON.stringify(decision),
        now
      )

    // Keep conversation marked as auto-routed (`config_id = NULL, model_id = 'auto'`)
    this.db
      .prepare(`UPDATE conversations SET config_id = NULL, model_id = 'auto', updated_at = ? WHERE id = ?`)
      .run(now, conv.id)

    let accumulated = ''
    try {
      const { winner, result, attempts } = await router.executeRoutedStream(
        requestId,
        decision,
        (candConfigId, candModelId) =>
          this.buildWireHistory(conv, candConfigId, candModelId, upToUserSeq),
        mergedParams,
        (cand) => {
          // Reflect active fallback candidate attribution immediately
          this.db
            .prepare(
              `UPDATE messages SET config_id = ?, provider_kind = ?, provider_name = ?, locality = ?, model_id = ? WHERE id = ?`
            )
            .run(
              cand.configId,
              cand.providerKind,
              cand.providerName,
              cand.locality,
              cand.modelId,
              assistantId
            )
        },
        (ev) => {
          if (ev.type === 'delta') accumulated += ev.text
          onStream(assistantId, ev)
        }
      )

      const regModel = this.registry.getModel(winner.configId, winner.modelId)
      const estCost = estimateCostUsd(
        result.usage.inputTokens,
        result.usage.outputTokens,
        regModel?.pricing?.inputPerMTok,
        regModel?.pricing?.outputPerMTok
      )

      const finalDecision: RoutingDecisionDTO = {
        ...decision,
        selected: winner,
        attempts
      }

      this.db
        .prepare(
          `UPDATE messages
           SET content = ?, config_id = ?, provider_kind = ?, provider_name = ?, locality = ?, model_id = ?,
               status = 'complete', input_tokens = ?, output_tokens = ?, estimated_cost_usd = ?,
               latency_ms = ?, first_token_ms = ?, finish_reason = ?, routing_explanation = ?
           WHERE id = ?`
        )
        .run(
          result.text,
          winner.configId,
          winner.providerKind,
          winner.providerName,
          winner.locality,
          winner.modelId,
          result.usage.inputTokens,
          result.usage.outputTokens,
          estCost,
          result.latencyMs,
          result.firstTokenMs,
          result.finishReason,
          JSON.stringify(finalDecision),
          assistantId
        )
      this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(Date.now(), conv.id)
    } catch (e) {
      const pe = toProviderError(e)
      const status: MessageStatus = pe.code === 'cancelled' ? 'cancelled' : 'error'
      this.db
        .prepare('UPDATE messages SET content = ?, status = ?, error_message = ? WHERE id = ?')
        .run(accumulated, status, status === 'error' ? pe.message : null, assistantId)
      this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(Date.now(), conv.id)
      if (status === 'error') {
        onStream(assistantId, { type: 'error', message: pe.message })
        throw pe
      }
    }

    return this.getConversation(conv.id)
  }

  async send(
    input: {
      requestId: string
      conversationId: string
      configId: string
      modelId: string
      content: string
      attachments: MessageAttachmentInput[]
      params?: GenerationParams
    },
    onStream: (assistantMessageId: string, event: StreamEvent) => void
  ): Promise<ConversationDetailDTO> {
    const conv = this.convRow(input.conversationId)
    if (!input.content.trim() && input.attachments.length === 0) {
      throw new ProviderError('bad_request', 'Message cannot be empty.')
    }
    this.validateAttachments(input.attachments, input.configId, input.modelId)

    const priorCount = (
      this.db
        .prepare('SELECT COUNT(*) AS c FROM messages WHERE conversation_id = ?')
        .get(input.conversationId) as { c: number }
    ).c

    const userMsg = this.insertUserMessage(input.conversationId, input.content, input.attachments)

    if (priorCount === 0 && conv.title === 'New Conversation') {
      const autoTitle = deriveTitle(input.content, input.attachments)
      this.db
        .prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?')
        .run(autoTitle, Date.now(), input.conversationId)
    }

    return this.runAssistantTurn(
      input.requestId,
      input.conversationId,
      input.configId,
      input.modelId,
      userMsg.seq,
      input.params,
      onStream
    )
  }

  async editAndSend(
    input: {
      requestId: string
      conversationId: string
      messageId: string
      configId: string
      modelId: string
      content: string
      attachments: MessageAttachmentInput[]
      params?: GenerationParams
    },
    onStream: (assistantMessageId: string, event: StreamEvent) => void
  ): Promise<ConversationDetailDTO> {
    this.convRow(input.conversationId)
    if (!input.content.trim() && input.attachments.length === 0) {
      throw new ProviderError('bad_request', 'Edited message cannot be empty.')
    }
    this.validateAttachments(input.attachments, input.configId, input.modelId)

    const target = this.db
      .prepare('SELECT * FROM messages WHERE id = ? AND conversation_id = ?')
      .get(input.messageId, input.conversationId) as MsgRow | undefined
    if (!target || target.role !== 'user') {
      throw new ProviderError('not_found', 'Target user message not found.')
    }

    tx(this.db, () => {
      this.db
        .prepare('DELETE FROM messages WHERE conversation_id = ? AND seq > ?')
        .run(input.conversationId, target.seq)
      this.db
        .prepare('UPDATE messages SET content = ? WHERE id = ?')
        .run(input.content, target.id)
      this.db.prepare('DELETE FROM message_attachments WHERE message_id = ?').run(target.id)
      const insAtt = this.db.prepare(
        `INSERT INTO message_attachments (id, message_id, name, mime_type, kind, size_bytes, data)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      for (const a of input.attachments) {
        insAtt.run(randomUUID(), target.id, a.name, a.mimeType, a.kind, a.sizeBytes, a.data)
      }
    })

    return this.runAssistantTurn(
      input.requestId,
      input.conversationId,
      input.configId,
      input.modelId,
      target.seq,
      input.params,
      onStream
    )
  }

  async regenerate(
    input: {
      requestId: string
      conversationId: string
      assistantMessageId: string
      configId: string
      modelId: string
      params?: GenerationParams
    },
    onStream: (assistantMessageId: string, event: StreamEvent) => void
  ): Promise<ConversationDetailDTO> {
    this.convRow(input.conversationId)
    const target = this.db
      .prepare('SELECT * FROM messages WHERE id = ? AND conversation_id = ?')
      .get(input.assistantMessageId, input.conversationId) as MsgRow | undefined
    if (!target || target.role !== 'assistant') {
      throw new ProviderError('not_found', 'Target assistant message not found.')
    }

    const precedingUser = this.db
      .prepare(
        `SELECT seq FROM messages
         WHERE conversation_id = ? AND seq < ? AND role = 'user'
         ORDER BY seq DESC LIMIT 1`
      )
      .get(input.conversationId, target.seq) as { seq: number } | undefined
    if (!precedingUser) {
      throw new ProviderError('bad_request', 'No preceding user prompt found to regenerate.')
    }

    this.db
      .prepare('DELETE FROM messages WHERE conversation_id = ? AND seq >= ?')
      .run(input.conversationId, target.seq)

    return this.runAssistantTurn(
      input.requestId,
      input.conversationId,
      input.configId,
      input.modelId,
      precedingUser.seq,
      input.params,
      onStream
    )
  }
}
