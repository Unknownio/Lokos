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
import { ComparisonService } from '../src/main/services/comparison-service'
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

describe('Automatic Background Cross-Model Memory & Mid-Turn <memory_check> Continuation', () => {
  let server: ReturnType<typeof createServer>
  let origin = ''
  let protectedDir = ''

  const localPayloads: any[] = []
  const cloudPayloads: any[] = []

  beforeAll(async () => {
    protectedDir = mkdtempSync(join(tmpdir(), 'lokos-mem-prot-'))

    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'

      if (url === '/local/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'qwen-local-7b', context_length: 32768 }] }))
        return
      }

      if (url === '/cloud/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'gpt-4.1-cloud', context_length: 128000 }] }))
        return
      }

      if (url === '/local/v1/chat/completions') {
        const body = JSON.parse(await readBody(req))
        localPayloads.push(body)
        const sysMsg = String(body.messages?.[0]?.content ?? '')
        res.writeHead(200, { 'content-type': 'text/event-stream' })

        if (sysMsg.includes('silent background memory curator')) {
          // Active model deciding in the background what to save and how to structure it!
          const userTranscript = String(body.messages?.[1]?.content ?? '')
          if (userTranscript.includes('gateway runs on port 4050')) {
            const ops = JSON.stringify({
              operations: [
                {
                  action: 'upsert',
                  key: 'User Name',
                  content: 'User name is Luni.',
                  category: 'fact',
                  tags: ['identity'],
                  pinned: true
                },
                {
                  action: 'upsert',
                  key: 'Gateway Staging Port',
                  content: 'Backend gateway service runs on port 4050 over HTTPS.',
                  category: 'project',
                  tags: ['gateway', 'port', 'backend'],
                  pinned: false
                }
              ]
            })
            res.write(
              `data: ${JSON.stringify({ choices: [{ delta: { content: ops }, finish_reason: 'stop' }] })}\n\n`
            )
          } else {
            res.write(
              `data: ${JSON.stringify({ choices: [{ delta: { content: '{"operations":[]}' }, finish_reason: 'stop' }] })}\n\n`
            )
          }
        } else {
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: 'Got it, I will keep your setup in mind!' }, finish_reason: 'stop' }] })}\n\n`
          )
        }
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }

      if (url === '/cloud/v1/chat/completions') {
        const body = JSON.parse(await readBody(req))
        cloudPayloads.push(body)
        const sysMsg = String(body.messages?.[0]?.content ?? '')
        const lastMsg = JSON.stringify(body.messages?.[body.messages.length - 1] ?? '')
        res.writeHead(200, { 'content-type': 'text/event-stream' })

        if (sysMsg.includes('silent background memory curator')) {
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: '{"operations":[]}' }, finish_reason: 'stop' }] })}\n\n`
          )
        } else if (lastMsg.includes('Background Memory Lookup for')) {
          // Step 2 after <memory_check>: model received the recalled memory and continues seamlessly!
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: 'Your backend gateway runs on port 4050 over HTTPS, Luni!' }, finish_reason: 'stop' }] })}\n\n`
          )
        } else if (lastMsg.includes('What number did I configure earlier')) {
          // Ambiguous phrasing ("What number did I configure earlier") didn't say "gateway" or "port",
          // so the model isn't sure -> checks memory via <memory_check>gateway port</memory_check>!
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: '<memory_check>gateway port</memory_check>' }, finish_reason: 'stop' }] })}\n\n`
          )
        } else {
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: 'Cloud model response.' }, finish_reason: 'stop' }] })}\n\n`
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
    rmSync(protectedDir, { recursive: true, force: true })
  })

  it('automatically extracts memories in the background on Model A, checks memory mid-turn when unsure on Model B, and respects the ON/OFF switch', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('mem-auto-test'))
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
    const comparison = new ComparisonService(db, providers, registry, conversations, memory, settings)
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
      creds,
      http,
      protectedDir
    )

    expect(agents.listAgents()[0]?.enabledTools).toContain('memory_recall')

    const localProv = providers.create({
      kind: 'lmstudio',
      name: 'Local Qwen',
      baseUrl: `${origin}/local/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'qwen-local-7b',
      params: {},
      apiKey: null
    })
    await providers.refreshModels(localProv.id)

    const cloudProv = providers.create({
      kind: 'openai',
      name: 'Cloud OpenAI',
      baseUrl: `${origin}/cloud/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'gpt-4.1-cloud',
      params: {},
      apiKey: 'sk-test-memory-cloud-12345'
    })
    await providers.refreshModels(cloudProv.id)

    // 1. User talks normally to Local Model A — no manual memory buttons pressed!
    const convA = conversations.createConversation({
      configId: localProv.id,
      modelId: 'qwen-local-7b'
    })
    await conversations.send(
      {
        requestId: 'turn_local_learn_1',
        conversationId: convA.id,
        configId: localProv.id,
        modelId: 'qwen-local-7b',
        content: 'Hey, I am Luni and our backend gateway runs on port 4050 over HTTPS.',
        attachments: []
      },
      () => {}
    )

    // Wait for Local Model A's silent background memory extraction to finish
    await memory.flushBackgroundExtractions()
    const saved = memory.list()
    expect(saved).toHaveLength(2)
    expect(saved.some((m) => m.key === 'User Name' && m.pinned === true)).toBe(true)
    expect(saved.some((m) => m.key === 'Gateway Staging Port' && m.pinned === false)).toBe(true)

    // Seed 16 extra contextual memories so "Gateway Staging Port" isn't auto-included when query has no keyword match
    for (let i = 1; i <= 16; i++) {
      memory.create({
        key: `Archive Note ${i}`,
        content: `Unrelated design token note #${i}`,
        category: 'general',
        pinned: false,
        enabled: true
      })
    }

    // 2. User opens a brand-new conversation on Cloud Model B and asks an ambiguous question!
    // Cloud Model B isn't sure -> emits <memory_check>gateway port</memory_check> -> system looks up memory & continues!
    const streamedDeltas: string[] = []
    const convB = conversations.createConversation({
      configId: cloudProv.id,
      modelId: 'gpt-4.1-cloud'
    })
    const resultB = await conversations.send(
      {
        requestId: 'turn_cloud_unsure_1',
        conversationId: convB.id,
        configId: cloudProv.id,
        modelId: 'gpt-4.1-cloud',
        content: 'What number did I configure earlier?',
        attachments: []
      },
      (_msgId, ev) => {
        if (ev.type === 'delta') streamedDeltas.push(ev.text)
      }
    )
    await memory.flushBackgroundExtractions()

    const visibleStreamed = streamedDeltas.join('')
    const savedAssistantReply = resultB.messages[1]!.content
    // User NEVER sees <memory_check> tags in streamed output or persisted message!
    expect(visibleStreamed).not.toContain('<memory_check>')
    expect(savedAssistantReply).not.toContain('<memory_check>')
    expect(savedAssistantReply).toContain('Your backend gateway runs on port 4050 over HTTPS, Luni!')

    // 3. Turning the Settings switch OFF disables background memory injection & extraction completely
    settings.update({ memoryEnabled: false })
    cloudPayloads.length = 0
    await comparison.runComparison(
      {
        runRequestId: 'arena_mem_off',
        prompt: 'Test with memory switched off',
        attachments: [],
        targets: [
          { configId: localProv.id, modelId: 'qwen-local-7b' },
          { configId: cloudProv.id, modelId: 'gpt-4.1-cloud' }
        ]
      },
      () => {}
    )
    expect(JSON.stringify(cloudPayloads[0].messages)).not.toContain('Automatic Background Memory')

    db.close()
  })

  it('never leaks Agent workspace project memories (e.g. newyear\\index.html) into "ping" or unrelated normal chats', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('mem-ping-test'))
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

    // Reproduce exact scenario from lokos.db: an Agent coding session saved a pinned project memory
    memory.create({
      key: 'website_project',
      content:
        'Working in C:\\Users\\Luni\\Downloads\\newyear; previously analyzed index.html for Christmas tree rendering improvements using canvas-based fixes.',
      category: 'project',
      source: 'agent',
      tags: ['newyear', 'canvas'],
      pinned: true,
      enabled: true
    })
    memory.create({
      key: 'User Name',
      content: 'User name is Luni.',
      category: 'fact',
      source: 'chat',
      pinned: true,
      enabled: true
    })

    // 1. Bare "ping" connectivity test skips memory injection completely
    const pingCtx = memory.buildMemoryContextForPrompt('ping')
    expect(pingCtx.block).toBe('')
    expect(pingCtx.items).toHaveLength(0)

    // 2. Unrelated normal chat question includes core user fact ("Luni") but NOT the Agent newyear project path
    const unrelatedCtx = memory.buildMemoryContextForPrompt('Explain how TCP three-way handshake works.')
    expect(unrelatedCtx.block).toContain('User name is Luni.')
    expect(unrelatedCtx.block).not.toContain('newyear')
    expect(unrelatedCtx.block).not.toContain('Christmas tree')

    // 3. When user explicitly asks about the New Year website, contextual scoring pulls it in
    const relevantCtx = memory.buildMemoryContextForPrompt('What did we fix in the newyear Christmas tree?')
    expect(relevantCtx.block).toContain('newyear')
    expect(relevantCtx.block).toContain('Christmas tree')

    // 4. End-to-end ConversationService.send("ping") sends no Agent project instructions in system prompt
    const localProv = providers.create({
      kind: 'lmstudio',
      name: 'Local Test',
      baseUrl: `${origin}/local/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'qwen-local-7b',
      params: {},
      apiKey: null
    })
    await providers.refreshModels(localProv.id)
    localPayloads.length = 0

    const conv = conversations.createConversation({
      configId: localProv.id,
      modelId: 'qwen-local-7b'
    })
    await conversations.send(
      {
        requestId: 'turn_ping_clean_1',
        conversationId: conv.id,
        configId: localProv.id,
        modelId: 'qwen-local-7b',
        content: 'ping',
        attachments: []
      },
      () => {}
    )

    const chatPayload = localPayloads[0]
    const sysPrompt = JSON.stringify(chatPayload.messages[0])
    expect(sysPrompt).not.toContain('newyear')
    expect(sysPrompt).not.toContain('Continue working until the user')
    expect(sysPrompt).toContain('Pong!')

    // 5. Pinned Agent tool-instruction memories ("expects_action_not_narration") are NEVER injected into normal AI Chat,
    // and typing "ping" inside an existing thread with an old polluted assistant reply still sends a clean standalone ping!
    memory.create({
      key: 'expects_action_not_narration',
      content:
        'User expects the assistant to invoke tools, read/edit files, and produce output rather than stopping at planning.',
      category: 'instruction',
      source: 'agent',
      pinned: true,
      enabled: true
    })
    const normalChatCtx = memory.buildMemoryContextForPrompt('How do I make healthy pancakes?', 14, true, 'chat')
    expect(normalChatCtx.block).not.toContain('invoke tools')

    db.prepare(
      `INSERT INTO messages (id, conversation_id, seq, role, content, status, params, created_at)
       VALUES ('polluted_old_turn', ?, 99, 'assistant', 'Okay, let us start with C:\\Users\\Luni\\Downloads\\newyear\\index.html', 'complete', '{}', ?)`
    ).run(conv.id, Date.now())

    localPayloads.length = 0
    await conversations.send(
      {
        requestId: 'turn_ping_existing_thread_2',
        conversationId: conv.id,
        configId: localProv.id,
        modelId: 'qwen-local-7b',
        content: 'ping',
        attachments: []
      },
      () => {}
    )
    const secondPingWire = JSON.stringify(localPayloads[0].messages)
    expect(secondPingWire).not.toContain('newyear')
    expect(secondPingWire).not.toContain('invoke tools')
    expect(secondPingWire).toContain('Pong!')

    db.close()
  })
})
