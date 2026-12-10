import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CloudEscalationPromptDTO } from '../src/shared/types'
import { openDatabase } from '../src/main/db/database'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import { ActivityService } from '../src/main/services/activity-service'
import { AgentService } from '../src/main/services/agent-service'
import {
  AgentToolsService,
  type DesktopPlatformBridge
} from '../src/main/services/agent-tools-service'
import { ConversationService } from '../src/main/services/conversation-service'
import { MemoryService } from '../src/main/services/memory-service'
import { ModelRegistryService } from '../src/main/services/model-registry-service'
import { PromptService } from '../src/main/services/prompt-service'
import { ProviderService } from '../src/main/services/provider-service'
import { RouterService } from '../src/main/services/router-service'
import { SettingsService } from '../src/main/services/settings-service'

const testCipher: SecretCipher = {
  isAvailable: () => true,
  backend: () => 'windows-dpapi',
  encrypt: (plain) => Buffer.from(plain, 'utf8'),
  decrypt: (buf) => buf.toString('utf8')
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => resolve(raw))
  })
}

const noopDesktop: DesktopPlatformBridge = {
  async listScreenSources() {
    return []
  },
  async captureScreen() {
    throw new Error('not used')
  },
  getDisplayBounds() {
    return { x: 0, y: 0, width: 1920, height: 1080 }
  },
  async openPath() {
    return ''
  },
  async openExternalUrl() {
    return
  },
  readClipboard: () => '',
  writeClipboard: () => undefined
}

describe('Context Compaction, $0 Free Workspace File Mapper & User-Prompted Cloud Escalation', () => {
  let server: ReturnType<typeof createServer>
  let origin = ''
  let tempWorkspace = ''
  let protectedDir = ''

  const freeModelCalls: any[] = []
  const localAgentCalls: any[] = []
  const cloudModelCalls: any[] = []

  beforeAll(async () => {
    tempWorkspace = mkdtempSync(join(tmpdir(), 'lokos-fmap-ws-'))
    protectedDir = mkdtempSync(join(tmpdir(), 'lokos-fmap-prot-'))

    writeFileSync(
      join(tempWorkspace, 'billing.ts'),
      'export function calculateDiscount(price: number, pct: number): number {\n  return price + (price * pct) // BUG: adds instead of subtracts\n}\n',
      'utf8'
    )
    writeFileSync(
      join(tempWorkspace, 'logger.ts'),
      '/** Formats structured JSON audit logs for workspace services. */\nexport function formatLog(msg: string): string {\n  return `[LOG] ${msg}`\n}\n',
      'utf8'
    )

    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'

      // Local LM Studio / OpenAI-compatible free endpoint
      if (url === '/local/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [{ id: 'gemma-3-4b-local', context_length: 32768 }]
          })
        )
        return
      }

      // Cloud OpenRouter / OpenAI endpoint
      if (url === '/cloud/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              {
                id: 'meta-llama/llama-3.3-70b:free',
                context_length: 65536,
                pricing: { prompt: '0', completion: '0' }
              },
              {
                id: 'anthropic/claude-sonnet-4',
                context_length: 200000,
                pricing: { prompt: '0.000003', completion: '0.000015' }
              }
            ]
          })
        )
        return
      }

      if (url === '/local/v1/chat/completions') {
        const body = JSON.parse(await readBody(req))
        const sysText = String(body.messages?.[0]?.content ?? '')

        res.writeHead(200, { 'content-type': 'text/event-stream' })
        if (sysText.includes('index code repositories')) {
          freeModelCalls.push(body)
          const jsonOut = JSON.stringify({
            files: [
              {
                path: 'billing.ts',
                purpose: 'Computes percentage discounts on product prices (calculateDiscount).'
              },
              {
                path: 'logger.ts',
                purpose: 'Formats structured audit log lines (formatLog).'
              }
            ]
          })
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: jsonOut }, finish_reason: 'stop' }] })}\n\n`
          )
        } else if (sysText.includes('context compaction engine') || sysText.includes('Summarize this coding')) {
          freeModelCalls.push(body)
          const summary =
            '- **Goals**: Build billing module and verify discount math.\n- **Key Decisions**: Keep zero external runtime dependencies.\n- **Technical Artifacts**: `billing.ts` (`calculateDiscount`).'
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: summary }, finish_reason: 'stop' }] })}\n\n`
          )
        } else {
          // Local model attempting to solve coding bug, but repeatedly failing oldText match
          localAgentCalls.push(body)
          const stepNum = localAgentCalls.length
          if (stepNum <= 2) {
            const badPatch =
              'Trying patch...\n<tool_call>{"name":"write_workspace_file","arguments":{"path":"billing.ts","oldText":"NON_EXISTENT_LINE_' +
              stepNum +
              '","newText":"return price - (price * pct)"}}</tool_call>'
            res.write(
              `data: ${JSON.stringify({ choices: [{ delta: { content: badPatch }, finish_reason: 'stop' }] })}\n\n`
            )
          } else {
            res.write(
              `data: ${JSON.stringify({ choices: [{ delta: { content: 'I could not match the lines in billing.ts.' }, finish_reason: 'stop' }] })}\n\n`
            )
          }
        }
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }

      if (url === '/cloud/v1/chat/completions') {
        const body = JSON.parse(await readBody(req))
        cloudModelCalls.push(body)
        res.writeHead(200, { 'content-type': 'text/event-stream' })

        const lastMsg = JSON.stringify(body.messages[body.messages.length - 1])
        if (lastMsg.includes('<tool_result')) {
          const doneMsg = 'Resolved the discount bug in `billing.ts` by subtracting `price * pct`.'
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: doneMsg }, finish_reason: 'stop' }] })}\n\n`
          )
        } else if (String(body.messages?.[0]?.content ?? '').includes('Workspace File Map')) {
          // Agent cloud escalation solving turn: patches billing.ts directly thanks to the $0 File Map!
          const fixPatch =
            'Applying clean fix to `billing.ts`.\n<tool_call>{"name":"write_workspace_file","arguments":{"path":"billing.ts","oldText":"return price + (price * pct) // BUG: adds instead of subtracts","newText":"return price - price * pct"}}</tool_call>'
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: fixPatch }, finish_reason: 'stop' }] })}\n\n`
          )
        } else {
          // Regular AI Chat turn on cloud model
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: 'Cloud chat reply referencing compacted context.' }, finish_reason: 'stop' }] })}\n\n`
          )
        }
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }

      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    rmSync(tempWorkspace, { recursive: true, force: true })
    rmSync(protectedDir, { recursive: true, force: true })
  })

  it('compacts long conversations via $0 local/free model while preserving full UI messages and shrinking wire history', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('compact-test'))
    const registry = new ModelRegistryService(db, providers)
    const prompts = new PromptService(db)
    const memory = new MemoryService(db)
    const router = new RouterService(db, providers, registry, settings, activity)
    const conversations = new ConversationService(
      db,
      providers,
      registry,
      prompts,
      memory,
      settings,
      router
    )

    const localProv = providers.create({
      kind: 'lmstudio',
      name: 'Local LM Studio',
      baseUrl: `${origin}/local/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'gemma-3-4b-local',
      params: {},
      apiKey: null
    })
    await providers.refreshModels(localProv.id)

    const cloudProv = providers.create({
      kind: 'openrouter',
      name: 'Cloud OpenRouter',
      baseUrl: `${origin}/cloud/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'anthropic/claude-sonnet-4',
      params: { freeModelsOnly: false },
      apiKey: 'sk-or-test-key-123456'
    })
    await providers.refreshModels(cloudProv.id)

    const conv = conversations.createConversation({
      title: 'Long Architecture Thread',
      configId: cloudProv.id,
      modelId: 'anthropic/claude-sonnet-4'
    })

    // Seed 3 back-and-forth turns (6 messages)
    for (let i = 1; i <= 3; i++) {
      await conversations.send(
        {
          requestId: `chat_seed_${i}`,
          conversationId: conv.id,
          configId: cloudProv.id,
          modelId: 'anthropic/claude-sonnet-4',
          content: `Turn ${i}: Detailed billing architecture requirement #${i} `.repeat(15),
          attachments: []
        },
        () => {}
      )
    }

    await memory.flushBackgroundExtractions()
    freeModelCalls.length = 0
    cloudModelCalls.length = 0

    // Compact conversation keeping last 2 messages verbatim -> summarizes messages 1..4 using $0 local model!
    const compacted = await conversations.compactConversation(conv.id, 2)
    expect(compacted.messages).toHaveLength(6) // Full UI scrollback preserved!
    expect(compacted.compactedUpToSeq).toBe(4)
    expect(compacted.compactedSummary).toContain('calculateDiscount')
    expect(freeModelCalls.length).toBe(1)
    expect(cloudModelCalls.length).toBe(0) // Paid cloud model was NOT billed for compaction!

    // Next cloud turn sends compacted summary + only uncompacted messages (seq > 4) + new user message
    const afterFollowUp = await conversations.send(
      {
        requestId: 'chat_followup_after_compact',
        conversationId: conv.id,
        configId: cloudProv.id,
        modelId: 'anthropic/claude-sonnet-4',
        content: 'Now implement the final check.',
        attachments: []
      },
      () => {}
    )
    expect(afterFollowUp.messages).toHaveLength(8)
    const sentWireMessages = cloudModelCalls[0].messages as { role: string; content: unknown }[]
    // System message (with Compacted Earlier Conversation Context) + seq 5 + seq 6 + seq 7 = 4 wire messages instead of 8!
    expect(sentWireMessages).toHaveLength(4)
    expect(JSON.stringify(sentWireMessages[0])).toContain('Compacted Earlier Conversation Context')

    // Clearing compaction restores full wire history
    const cleared = conversations.clearCompaction(conv.id)
    expect(cleared.compactedSummary).toBeNull()
    expect(cleared.compactedUpToSeq).toBeNull()

    db.close()
  })

  it('indexes workspace files via $0 model (cached by mtime), prompts user on local tool errors without silent cloud calls, and resolves on user-approved cloud escalation', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('escalate-test'))
    const registry = new ModelRegistryService(db, providers)
    const router = new RouterService(db, providers, registry, settings, activity)
    const memory = new MemoryService(db)
    const tools = new AgentToolsService(http, noopDesktop)
    const agents = new AgentService(
      db,
      providers,
      registry,
      router,
      settings,
      memory,
      activity,
      tools,
      noopDesktop,
      creds,
      http,
      protectedDir
    )

    const localProv = providers.create({
      kind: 'lmstudio',
      name: 'Local LM Studio',
      baseUrl: `${origin}/local/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'gemma-3-4b-local',
      params: {},
      apiKey: null
    })
    await providers.refreshModels(localProv.id)

    const cloudProv = providers.create({
      kind: 'openrouter',
      name: 'Cloud OpenRouter',
      baseUrl: `${origin}/cloud/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'anthropic/claude-sonnet-4',
      params: { freeModelsOnly: false },
      apiKey: 'sk-or-test-key-123456'
    })
    await providers.refreshModels(cloudProv.id)

    const coder = agents.listAgents().find((a) => a.id === 'builtin-agent-coder')!
    agents.updateAgent(coder.id, {
      name: coder.name,
      description: coder.description,
      rolePrompt: coder.rolePrompt,
      configId: localProv.id,
      modelId: 'gemma-3-4b-local',
      workspaceFolders: [tempWorkspace],
      enabledTools: coder.enabledTools,
      approvalMode: 'autonomous',
      maxSteps: 4,
      voiceAutoSpeak: false,
      screenWatchEnabled: false,
      screenSourceId: null,
      useFreeFileMap: true,
      promptCloudEscalation: true
    })

    freeModelCalls.length = 0
    localAgentCalls.length = 0
    cloudModelCalls.length = 0

    // 1. Build $0 Workspace File Map explicitly
    const maps1 = await agents.buildWorkspaceFileMaps({
      requestId: 'fmap_req_1',
      agentId: coder.id
    })
    expect(maps1).toHaveLength(1)
    expect(maps1[0]!.indexedCount).toBe(2)
    expect(maps1[0]!.entries.find((e) => e.relPath === 'billing.ts')?.purpose).toContain(
      'calculateDiscount'
    )
    expect(freeModelCalls).toHaveLength(1)
    expect(cloudModelCalls).toHaveLength(0) // $0 indexing never calls paid cloud!

    // Second build with unchanged mtime + size hits SQLite cache (0 model requests!)
    const maps2 = await agents.buildWorkspaceFileMaps({
      requestId: 'fmap_req_2',
      agentId: coder.id
    })
    expect(maps2[0]!.indexedCount).toBe(2)
    expect(freeModelCalls).toHaveLength(1)

    // 2. Run coding task on Local model -> fails write_workspace_file twice -> prompts user for Cloud Escalation!
    const run = agents.createRun(coder.id, 'Fix discount calculation')
    let suggestedEscalation: CloudEscalationPromptDTO | null = null

    await agents.executeRun(
      {
        runRequestId: 'ag_local_struggle_1',
        agentId: coder.id,
        runId: run.id,
        prompt: 'Fix the discount bug in billing.ts'
      },
      (ev) => {
        if (ev.kind === 'escalation-suggested' && ev.escalation) {
          suggestedEscalation = ev.escalation
        }
      }
    )

    // Verify local model received the pre-indexed $0 Workspace File Map in its system prompt
    expect(String(localAgentCalls[0].messages[0].content)).toContain(
      'Workspace File Map (Pre-indexed at $0 to save tokens)'
    )
    expect(String(localAgentCalls[0].messages[0].content)).toContain('calculateDiscount')

    // CRITICAL INVARIANT: Cloud model was NOT called automatically! User received an interactive prompt instead.
    expect(cloudModelCalls).toHaveLength(0)
    expect(suggestedEscalation).not.toBeNull()
    expect(suggestedEscalation!.reason).toContain('2 tool execution errors')
    expect(
      suggestedEscalation!.cloudCandidates.some(
        (c) => c.configId === cloudProv.id && c.modelId === 'anthropic/claude-sonnet-4'
      )
    ).toBe(true)

    // 3. Verify Local-only Mode strictly suppresses cloud escalation suggestions
    settings.update({ localOnlyMode: true })
    let localOnlyEscalation: CloudEscalationPromptDTO | null = null
    localAgentCalls.length = 0
    await agents.executeRun(
      {
        runRequestId: 'ag_local_only_check',
        agentId: coder.id,
        runId: run.id,
        prompt: 'Try again in strict local-only mode'
      },
      (ev) => {
        if (ev.kind === 'escalation-suggested' && ev.escalation) {
          localOnlyEscalation = ev.escalation
        }
      }
    )
    expect(localOnlyEscalation).toBeNull()
    settings.update({ localOnlyMode: false })

    // 4. User clicks "Try Solving with Cloud Model" -> runs one turn with overrideConfigId & escalationContext
    const chosenCloud = suggestedEscalation!.cloudCandidates.find(
      (c) => c.modelId === 'anthropic/claude-sonnet-4'
    )!
    const escalatedResult = await agents.executeRun(
      {
        runRequestId: 'ag_cloud_approved_1',
        agentId: coder.id,
        runId: run.id,
        prompt: suggestedEscalation!.originalPrompt,
        overrideConfigId: chosenCloud.configId,
        overrideModelId: chosenCloud.modelId,
        escalationContext: suggestedEscalation!.failureDetails
      },
      () => {}
    )

    expect(cloudModelCalls.length).toBeGreaterThanOrEqual(2)
    expect(String(cloudModelCalls[0].messages[0].content)).toContain('Workspace File Map')
    expect(readFileSync(join(tempWorkspace, 'billing.ts'), 'utf8')).toContain(
      'return price - price * pct'
    )
    const finalTurn = escalatedResult.turns[escalatedResult.turns.length - 1]!
    expect(finalTurn.locality).toBe('cloud')
    expect(finalTurn.modelId).toBe('anthropic/claude-sonnet-4')
    expect(finalTurn.content).toContain('Resolved the discount bug')

    // Agent's default model remains pinned to the user's $0 local model
    expect(agents.getAgent(coder.id).configId).toBe(localProv.id)

    db.close()
  })
})
