import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
import { AnalyticsService } from '../src/main/services/analytics-service'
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

const noopDesktop: DesktopPlatformBridge = {
  async listScreenSources() {
    return []
  },
  async captureScreen() {
    throw new Error('no screen')
  },
  getDisplayBounds() {
    return { x: 0, y: 0, width: 1920, height: 1080 }
  },
  async openPath() {
    return ''
  },
  async openExternalUrl() {},
  readClipboard: () => '',
  writeClipboard: () => {}
}

describe('Estimated API Cost Catalog, Agent Multi-Step Ledger & Live OpenRouter Billing', () => {
  let tmpDir: string
  let server: ReturnType<typeof createServer>
  let baseOrigin: string
  let agentStepCounter = 0

  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'lokos-cost-'))
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      // 1. OpenAI mock (/models omits pricing — tests catalog pricing + stream without usage chunk!)
      if (req.url === '/openai/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'gpt-4o', created: 1730000000 }] }))
        return
      }
      if (req.url === '/openai/v1/chat/completions') {
        agentStepCounter++
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        if (agentStepCounter === 1) {
          // Step 1 calls calculator tool (and intentionally omits usage chunk to verify token fallback!)
          const toolReply =
            'Let me calculate.\n<lokos_tool_call>{"name":"calculator","arguments":{"expression":"21 * 2"}}</lokos_tool_call>'
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: toolReply }, finish_reason: 'stop' }] })}\n\n`
          )
        } else {
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: 'The result is 42.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 400, completion_tokens: 80 } })}\n\n`
          )
        }
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }

      // 2. OpenRouter mock (/key returns real $1.425 billed spend!)
      if (req.url === '/openrouter/v1/key') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: {
              label: 'main-key',
              usage: 1.425,
              usage_daily: 0.35,
              usage_monthly: 1.425,
              limit: 10,
              limit_remaining: 8.575,
              is_free_tier: false
            }
          })
        )
        return
      }
      if (req.url === '/openrouter/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              {
                id: 'anthropic/claude-sonnet-4',
                name: 'Claude Sonnet 4',
                pricing: { prompt: '0.000003', completion: '0.000015' }
              }
            ]
          })
        )
        return
      }

      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    baseOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()))
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  })

  it('computes catalog cost for OpenAI, tracks multi-step Agent costs, and syncs $1+ OpenRouter /key spend', async () => {
    const db = openDatabase(join(tmpDir, 'cost.db'))
    const credentials = new CredentialStore(db, testCipher)
    const settings = new SettingsService(db)
    settings.update({ memoryEnabled: false })
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(
      db,
      credentials,
      http,
      activity,
      createLogger('test-cost')
    )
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
    const tools = new AgentToolsService(http, noopDesktop, memory)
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
      credentials,
      http,
      tmpDir
    )
    const analytics = new AnalyticsService(db, providers, registry, credentials, settings, http)

    const openai = providers.create({
      kind: 'openai',
      name: 'OpenAI Direct',
      baseUrl: `${baseOrigin}/openai/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'gpt-4o',
      params: {},
      apiKey: 'sk-test-openai-1234567890'
    })
    await providers.refreshModels(openai.id)

    const openrouter = providers.create({
      kind: 'openrouter',
      name: 'OpenRouter Main',
      baseUrl: `${baseOrigin}/openrouter/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'anthropic/claude-sonnet-4',
      params: {},
      apiKey: 'sk-or-v1-test-1234567890'
    })
    await providers.refreshModels(openrouter.id)

    // 1. Registry assigns catalog-estimate pricing ($2.50 / $10.00 per 1M) to OpenAI gpt-4o
    const gpt4oReg = registry.getModel(openai.id, 'gpt-4o')
    expect(gpt4oReg?.pricing).toEqual({
      inputPerMTok: 2.5,
      outputPerMTok: 10,
      source: 'catalog-estimate'
    })

    // 2. Multi-step Agent run tracks tokens & non-zero USD cost across both steps!
    const analyst = agents.listAgents().find((a) => a.id === 'builtin-agent-analyst')!
    const run = agents.createRun(analyst.id, 'Cost Tracking Session')
    const completedRun = await agents.executeRun(
      {
        runRequestId: 'req_agent_cost_1',
        agentId: analyst.id,
        runId: run.id,
        prompt: 'What is 21 * 2?',
        overrideConfigId: openai.id,
        overrideModelId: 'gpt-4o'
      },
      () => undefined
    )
    const assistantTurn = completedRun.turns.find((t) => t.role === 'assistant')!
    expect(assistantTurn.inputTokens).toBeGreaterThan(400)
    expect(assistantTurn.outputTokens).toBeGreaterThan(80)
    expect(assistantTurn.estimatedCostUsd).toBeGreaterThan(0.001)

    // 3. Chat turn on OpenAI also calculates non-zero estimatedCostUsd
    const conv = conversations.createConversation({
      configId: openai.id,
      modelId: 'gpt-4o'
    })
    const afterChat = await conversations.send(
      {
        requestId: 'req_chat_cost_1',
        conversationId: conv.id,
        configId: openai.id,
        modelId: 'gpt-4o',
        content: 'Quick check',
        attachments: []
      },
      () => undefined
    )
    const chatReply = afterChat.messages.find((m) => m.role === 'assistant')!
    expect(chatReply.estimatedCostUsd).toBeGreaterThan(0)

    // 4. Analytics summary combines verified $1.425 OpenRouter /key spend + OpenAI tracked spend!
    const summary = await analytics.getSummary({ refreshBilling: true })
    expect(summary.providerBilledUsd).toBe(1.425)
    expect(summary.localTrackedCostUsd).toBeGreaterThan(0.002)
    expect(summary.effectiveTotalCostUsd).toBeGreaterThan(1.427)
    expect(summary.bySource.agentsCalls).toBe(2) // 2 LLM steps in the agent run!
    expect(summary.bySource.agentsCostUsd).toBeGreaterThan(0.001)
    expect(summary.bySource.chatCalls).toBe(1)
    expect(summary.bySource.chatCostUsd).toBeGreaterThan(0)

    db.close()
  })
})
