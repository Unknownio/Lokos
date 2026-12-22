import { randomUUID } from 'node:crypto'
import {
  computeUsdCost,
  estimateTokensFromText,
  resolveCatalogPricing
} from '@shared/model-pricing'
import type {
  ChatContentPart,
  ChatMessage,
  ComparisonResultDTO,
  ComparisonRunDTO,
  ComparisonTargetInput,
  ConversationDetailDTO,
  GenerationParams,
  MessageAttachmentInput,
  MessageStatus,
  ProviderKind,
  ProviderLocality,
  StreamEvent
} from '@shared/types'
import type { Db } from '../db/database'
import { ProviderError, toProviderError } from '../providers/errors'
import { estimateCostUsd, type ConversationService } from './conversation-service'
import type { MemoryService } from './memory-service'
import type { ModelRegistryService } from './model-registry-service'
import type { ProviderService } from './provider-service'
import type { SettingsService } from './settings-service'

interface RunRow {
  id: string
  prompt: string
  system_prompt: string
  attachments: string
  params: string
  preferred_result_id: string | null
  created_at: number
}

interface ResultRow {
  id: string
  run_id: string
  config_id: string
  provider_kind: ProviderKind
  provider_name: string
  locality: ProviderLocality
  model_id: string
  content: string
  status: MessageStatus
  error_message: string | null
  input_tokens: number | null
  output_tokens: number | null
  estimated_cost_usd: number | null
  latency_ms: number | null
  first_token_ms: number | null
  finish_reason: string | null
  created_at: number
}

export class ComparisonService {
  constructor(
    private readonly db: Db,
    private readonly providers: ProviderService,
    private readonly registry: ModelRegistryService,
    private readonly conversations: ConversationService,
    private readonly memory?: MemoryService,
    private readonly settings?: SettingsService
  ) {}

  private toResultDTO(r: ResultRow, promptText?: string): ComparisonResultDTO {
    let inputTokens = r.input_tokens
    let outputTokens = r.output_tokens
    let estimatedCostUsd = r.estimated_cost_usd
    if (estimatedCostUsd === null && r.model_id) {
      if (outputTokens === null && r.content) outputTokens = estimateTokensFromText(r.content)
      if (inputTokens === null && outputTokens !== null) {
        inputTokens = estimateTokensFromText(promptText ?? 'comparison prompt')
      }
      const regModel = r.config_id ? this.registry.getModel(r.config_id, r.model_id) : null
      const pricing =
        regModel?.pricing ??
        resolveCatalogPricing({
          modelId: r.model_id,
          locality: r.locality,
          providerKind: r.provider_kind,
          isFree: r.locality === 'local' || regModel?.isFree === true
        })
      estimatedCostUsd = computeUsdCost(inputTokens, outputTokens, pricing)
    }
    return {
      id: r.id,
      runId: r.run_id,
      configId: r.config_id,
      providerKind: r.provider_kind,
      providerName: r.provider_name,
      locality: r.locality,
      modelId: r.model_id,
      content: r.content,
      status: r.status,
      errorMessage: r.error_message,
      inputTokens,
      outputTokens,
      estimatedCostUsd,
      latencyMs: r.latency_ms,
      firstTokenMs: r.first_token_ms,
      finishReason: r.finish_reason,
      createdAt: r.created_at
    }
  }

  private toRunDTO(r: RunRow): ComparisonRunDTO {
    const results = this.db
      .prepare('SELECT * FROM comparison_results WHERE run_id = ? ORDER BY created_at ASC')
      .all(r.id) as unknown as ResultRow[]
    return {
      id: r.id,
      prompt: r.prompt,
      systemPrompt: r.system_prompt,
      attachments: JSON.parse(r.attachments || '[]') as MessageAttachmentInput[],
      params: JSON.parse(r.params || '{}') as GenerationParams,
      preferredResultId: r.preferred_result_id,
      results: results.map((res) => this.toResultDTO(res, r.prompt)),
      createdAt: r.created_at
    }
  }

  listRuns(limit = 30): ComparisonRunDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM comparison_runs ORDER BY created_at DESC LIMIT ?')
      .all(Math.min(Math.max(1, limit), 100)) as unknown as RunRow[]
    return rows.map((r) => this.toRunDTO(r))
  }

  getRun(id: string): ComparisonRunDTO {
    const r = this.db.prepare('SELECT * FROM comparison_runs WHERE id = ?').get(id) as
      | RunRow
      | undefined
    if (!r) throw new ProviderError('not_found', 'Comparison run not found.')
    return this.toRunDTO(r)
  }

  deleteRun(id: string): void {
    this.getRun(id)
    this.db.prepare('DELETE FROM comparison_runs WHERE id = ?').run(id)
  }

  selectPreferred(runId: string, resultId: string | null): ComparisonRunDTO {
    const run = this.getRun(runId)
    if (resultId !== null && !run.results.some((r) => r.id === resultId)) {
      throw new ProviderError('not_found', 'Comparison result does not belong to this run.')
    }
    this.db
      .prepare('UPDATE comparison_runs SET preferred_result_id = ? WHERE id = ?')
      .run(resultId, runId)
    return this.getRun(runId)
  }

  continueInChat(runId: string, resultId: string): ConversationDetailDTO {
    const run = this.getRun(runId)
    const chosen = run.results.find((r) => r.id === resultId)
    if (!chosen) throw new ProviderError('not_found', 'Comparison result not found.')
    if (!run.preferredResultId) {
      this.selectPreferred(runId, resultId)
    }
    return this.conversations.createFromComparison(run, chosen)
  }

  private buildMessagesForTarget(
    prompt: string,
    systemPrompt: string | undefined,
    attachments: MessageAttachmentInput[],
    configId: string,
    modelId: string
  ): ChatMessage[] {
    const regModel = this.registry.getModel(configId, modelId)
    if (regModel && regModel.type === 'embedding') {
      throw new ProviderError('unsupported', `${modelId} is an embedding model, not a chat model.`)
    }
    const hasImages = attachments.some((a) => a.kind === 'image')
    if (hasImages && regModel && regModel.capabilities.vision === false) {
      throw new ProviderError(
        'unsupported',
        `${modelId} reports that it does not support image/vision inputs.`
      )
    }

    const messages: ChatMessage[] = []
    const sysSections: string[] = [
      '## Task Completion Protocol',
      'Continue working until the user\'s task is fully completed. Do not stop after analysis, planning, or describing a proposed fix. When tools or workspace access are available, use them to implement, test, and verify the solution. If a tool or verification step fails, resolve the issue or explain the specific remaining blocker before concluding.'
    ]
    const appSettings = this.settings?.get()
    if (appSettings?.globalSystemPromptEnabled && appSettings.globalSystemPrompt.trim()) {
      sysSections.push(appSettings.globalSystemPrompt.trim())
    }
    if (systemPrompt?.trim()) {
      sysSections.push(systemPrompt.trim())
    }
    if ((!appSettings || appSettings.memoryEnabled) && this.memory) {
      const { block } = this.memory.buildMemoryContextForPrompt(prompt)
      if (block) sysSections.push(block)
    }
    if (sysSections.length > 0) {
      messages.push({ role: 'system', content: [{ type: 'text', text: sysSections.join('\n\n') }] })
    }

    const parts: ChatContentPart[] = []
    const textChunks: string[] = []
    if (prompt.trim()) textChunks.push(prompt)
    for (const att of attachments) {
      if (att.kind === 'text') {
        textChunks.push(
          `\n--- Attached file: ${att.name} (${att.mimeType}) ---\n${att.data}\n--- End of ${att.name} ---`
        )
      } else if (att.kind === 'image') {
        parts.push({ type: 'image', mimeType: att.mimeType, dataBase64: att.data })
      }
    }
    if (textChunks.length > 0) {
      parts.unshift({ type: 'text', text: textChunks.join('\n\n') })
    }
    messages.push({ role: 'user', content: parts })
    return messages
  }

  /**
   * Dispatches the exact same prompt concurrently to multiple models.
   * Each target runs inside its own isolated promise + AbortController (`targetRequestId`)
   * so one provider failing or being cancelled NEVER interrupts the others.
   */
  async runComparison(
    input: {
      runRequestId: string
      prompt: string
      systemPrompt?: string
      attachments: MessageAttachmentInput[]
      targets: ComparisonTargetInput[]
      params?: GenerationParams
    },
    onTargetStream: (payload: {
      runRequestId: string
      runId: string
      resultId: string
      targetRequestId: string
      configId: string
      modelId: string
      event: StreamEvent
      stageLabel?: string | null
      completedResult?: ComparisonResultDTO
    }) => void
  ): Promise<ComparisonRunDTO> {
    if (!input.prompt.trim() && input.attachments.length === 0) {
      throw new ProviderError('bad_request', 'Comparison prompt cannot be empty.')
    }
    if (input.targets.length < 2 || input.targets.length > 6) {
      throw new ProviderError('bad_request', 'Select between 2 and 6 models to compare.')
    }

    const runId = randomUUID()
    const now = Date.now()
    const params = input.params ?? {}

    this.db
      .prepare(
        `INSERT INTO comparison_runs (id, prompt, system_prompt, attachments, params, preferred_result_id, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(
        runId,
        input.prompt,
        input.systemPrompt ?? '',
        JSON.stringify(input.attachments),
        JSON.stringify(params),
        now
      )

    const localServerLocks = new Map<string, Promise<void>>()
    const distinctModelsPerConfig = new Map<string, Set<string>>()
    for (const t of input.targets) {
      const set = distinctModelsPerConfig.get(t.configId) ?? new Set<string>()
      set.add(t.modelId)
      distinctModelsPerConfig.set(t.configId, set)
    }

    // Prepare metadata & DB rows in user-selected order so panel positions stay stable,
    // then run already-loaded LM Studio / Ollama models first when serializing a single-GPU local server.
    const preparedTargets = input.targets.map((target, idx) => {
      const resultId = randomUUID()
      const targetRequestId = `${input.runRequestId}_t${idx}`
      let providerName = 'Unknown Provider'
      let providerKind: ProviderKind = 'openai-compatible'
      let locality: ProviderLocality = 'local'

      try {
        const p = this.providers.get(target.configId)
        providerName = p.name
        providerKind = p.kind
        locality = p.locality
      } catch {
        // Handled cleanly inside try block below so sibling models still execute!
      }

      this.db
        .prepare(
          `INSERT INTO comparison_results (
             id, run_id, config_id, provider_kind, provider_name, locality, model_id,
             content, status, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, '', 'streaming', ?)`
        )
        .run(
          resultId,
          runId,
          target.configId,
          providerKind,
          providerName,
          locality,
          target.modelId,
          now + idx
        )

      const regModel = this.registry.getModel(target.configId, target.modelId)
      const isAlreadyLoaded = regModel?.details?.state === 'loaded'
      const needsLocalVramQueue =
        (locality === 'local' || providerKind === 'lmstudio' || providerKind === 'ollama') &&
        (distinctModelsPerConfig.get(target.configId)?.size ?? 0) > 1

      return {
        target,
        idx,
        resultId,
        targetRequestId,
        providerKind,
        locality,
        isAlreadyLoaded,
        needsLocalVramQueue
      }
    })

    const executionOrder = [...preparedTargets].sort((a, b) => {
      if (a.target.configId === b.target.configId && a.needsLocalVramQueue && b.needsLocalVramQueue) {
        if (a.isAlreadyLoaded !== b.isAlreadyLoaded) return a.isAlreadyLoaded ? -1 : 1
      }
      return a.idx - b.idx
    })

    // Assign queue position per local server so waiting panels immediately display their queue slot
    const queueRankByConfig = new Map<string, number>()
    for (const item of executionOrder) {
      if (!item.needsLocalVramQueue) continue
      const rank = (queueRankByConfig.get(item.target.configId) ?? 0) + 1
      queueRankByConfig.set(item.target.configId, rank)
      if (rank > 1) {
        onTargetStream({
          runRequestId: input.runRequestId,
          runId,
          resultId: item.resultId,
          targetRequestId: item.targetRequestId,
          configId: item.target.configId,
          modelId: item.target.modelId,
          stageLabel: `Waiting for previous model to finish (#${rank} in queue)…`,
          event: { type: 'delta', text: '' }
        })
      }
    }

    const tasks = executionOrder.map(async (item) => {
      const { target, resultId, targetRequestId, locality, needsLocalVramQueue } = item

      const emitStage = (stageLabel: string | null) => {
        onTargetStream({
          runRequestId: input.runRequestId,
          runId,
          resultId,
          targetRequestId,
          configId: target.configId,
          modelId: target.modelId,
          stageLabel,
          event: { type: 'delta', text: '' }
        })
      }

      const executeOne = async () => {
        if (this.cancelledQueuedTargets.has(targetRequestId)) {
          this.cancelledQueuedTargets.delete(targetRequestId)
          throw new ProviderError('cancelled', 'Request cancelled.')
        }

        if (needsLocalVramQueue) {
          await this.providers.prepareExclusiveModel(
            targetRequestId,
            target.configId,
            target.modelId,
            (_phase, detail) => emitStage(detail)
          )
          if (this.cancelledQueuedTargets.has(targetRequestId)) {
            this.cancelledQueuedTargets.delete(targetRequestId)
            throw new ProviderError('cancelled', 'Request cancelled.')
          }
          emitStage('Generating response…')
        }

        const messages = this.buildMessagesForTarget(
          input.prompt,
          input.systemPrompt,
          input.attachments,
          target.configId,
          target.modelId
        )

        const runStream = (reqId: string) =>
          this.providers.streamMessages(
            reqId,
            target.configId,
            target.modelId,
            messages,
            params,
            (ev) => {
              if (ev.type === 'delta' && ev.text) accumulated += ev.text
              if (ev.type !== 'error') {
                onTargetStream({
                  runRequestId: input.runRequestId,
                  runId,
                  resultId,
                  targetRequestId,
                  configId: target.configId,
                  modelId: target.modelId,
                  stageLabel: ev.type === 'delta' && ev.text ? null : undefined,
                  event: ev
                })
              }
            },
            'comparison.turn'
          )

        try {
          return await runStream(targetRequestId)
        } catch (firstErr) {
          const pe = toProviderError(firstErr)
          if (
            needsLocalVramQueue &&
            pe.code === 'server' &&
            accumulated.length === 0 &&
            !this.cancelledQueuedTargets.has(targetRequestId)
          ) {
            emitStage(`Retrying model load for ${target.modelId}…`)
            await new Promise((r) => setTimeout(r, 1200))
            await this.providers.prepareExclusiveModel(
              `${targetRequestId}_retry`,
              target.configId,
              target.modelId,
              (_phase, detail) => emitStage(detail)
            )
            emitStage('Generating response…')
            return await runStream(`${targetRequestId}_retry`)
          }
          throw firstErr
        }
      }

      let accumulated = ''
      try {
        let res: Awaited<ReturnType<typeof executeOne>>
        if (needsLocalVramQueue) {
          const prev = localServerLocks.get(target.configId) ?? Promise.resolve()
          let releaseLock!: () => void
          const nextLock = new Promise<void>((resolve) => {
            releaseLock = resolve
          })
          localServerLocks.set(
            target.configId,
            prev.then(() => nextLock)
          )
          await prev
          try {
            res = await executeOne()
          } finally {
            releaseLock()
          }
        } else {
          res = await executeOne()
        }

        const regModel = this.registry.getModel(target.configId, target.modelId)
        const estCost =
          locality === 'local'
            ? 0
            : estimateCostUsd(
                res.usage.inputTokens,
                res.usage.outputTokens,
                regModel?.pricing?.inputPerMTok,
                regModel?.pricing?.outputPerMTok
              )

        this.db
          .prepare(
            `UPDATE comparison_results
             SET content = ?, status = 'complete', input_tokens = ?, output_tokens = ?,
                 estimated_cost_usd = ?, latency_ms = ?, first_token_ms = ?, finish_reason = ?
             WHERE id = ?`
          )
          .run(
            res.text,
            res.usage.inputTokens,
            res.usage.outputTokens,
            estCost,
            res.latencyMs,
            res.firstTokenMs,
            res.finishReason,
            resultId
          )

        const row = this.db
          .prepare('SELECT * FROM comparison_results WHERE id = ?')
          .get(resultId) as unknown as ResultRow
        onTargetStream({
          runRequestId: input.runRequestId,
          runId,
          resultId,
          targetRequestId,
          configId: target.configId,
          modelId: target.modelId,
          event: { type: 'done', finishReason: res.finishReason },
          completedResult: this.toResultDTO(row)
        })
      } catch (e) {
        const pe = toProviderError(e)
        const status: MessageStatus = pe.code === 'cancelled' ? 'cancelled' : 'error'
        this.db
          .prepare(
            `UPDATE comparison_results SET content = ?, status = ?, error_message = ? WHERE id = ?`
          )
          .run(accumulated, status, status === 'error' ? pe.message : null, resultId)

        const row = this.db
          .prepare('SELECT * FROM comparison_results WHERE id = ?')
          .get(resultId) as unknown as ResultRow
        onTargetStream({
          runRequestId: input.runRequestId,
          runId,
          resultId,
          targetRequestId,
          configId: target.configId,
          modelId: target.modelId,
          event: { type: 'error', message: pe.message },
          completedResult: this.toResultDTO(row)
        })
      }
    })

    // Isolated execution: wait for every target to settle independently
    await Promise.allSettled(tasks)
    for (const item of preparedTargets) {
      this.cancelledQueuedTargets.delete(item.targetRequestId)
    }
    return this.getRun(runId)
  }

  private readonly cancelledQueuedTargets = new Set<string>()

  cancelTarget(targetRequestId: string): void {
    this.cancelledQueuedTargets.add(targetRequestId)
    this.providers.cancel(targetRequestId)
    this.providers.cancel(`${targetRequestId}_retry`)
  }
}
