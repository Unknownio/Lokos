import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import { ActivityService } from '../src/main/services/activity-service'
import { ConversationService } from '../src/main/services/conversation-service'
import { MemoryService } from '../src/main/services/memory-service'
import { ModelRegistryService } from '../src/main/services/model-registry-service'
import { extractPromptVariables, PromptService } from '../src/main/services/prompt-service'
import { ProviderService } from '../src/main/services/provider-service'
import { SettingsService } from '../src/main/services/settings-service'

const testCipher: SecretCipher = {
  isAvailable: () => true,
  backend: () => 'windows-dpapi',
  encrypt: (plain) => Buffer.from(plain, 'utf8'),
  decrypt: (buf) => buf.toString('utf8')
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch (e) {
        reject(e)
      }
    })
  })
}

describe('Phase 2: Unified Model Registry, Prompt Library, Memory & Multi-Model Chat', () => {
  let server: ReturnType<typeof createServer>
  let origin = ''
  const receivedPayloads: { path: string; body: Record<string, any> }[] = []

  beforeAll(async () => {
    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'

      // Ollama endpoints (text-only model: vision false)
      if (url === '/ollama/api/tags') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ models: [{ name: 'qwen2.5:7b', size: 4_500_000_000 }] }))
        return
      }
      if (url === '/ollama/api/show') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            capabilities: ['completion', 'tools'],
            model_info: { 'qwen2.context_length': 32768 }
          })
        )
        return
      }
      if (url === '/ollama/api/chat') {
        const body = await readJsonBody(req)
        receivedPayloads.push({ path: url, body })
        res.writeHead(200, { 'content-type': 'application/x-ndjson' })
        res.write(JSON.stringify({ message: { content: 'Ollama answer 1' }, done: true, prompt_eval_count: 14, eval_count: 4 }) + '\n')
        res.end()
        return
      }

      // OpenRouter endpoints (vision + priced cloud model)
      if (url === '/openrouter/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              {
                id: 'anthropic/claude-sonnet-4',
                name: 'Claude Sonnet 4',
                context_length: 200000,
                architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
                supported_parameters: ['tools'],
                pricing: { prompt: '0.000003', completion: '0.000015' }
              }
            ]
          })
        )
        return
      }
      if (url === '/openrouter/v1/chat/completions') {
        const body = await readJsonBody(req)
        receivedPayloads.push({ path: url, body })
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write('data: {"choices":[{"delta":{"content":"Cloud follow-up"},"finish_reason":"stop"}],"usage":{"prompt_tokens":100,"completion_tokens":20}}\n\n')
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
  })

  it('manages prompts, variables, collection export/import, and separate application memory', () => {
    const db = openDatabase(':memory:')
    const prompts = new PromptService(db)
    const memory = new MemoryService(db)

    // Migration v2 seeds 5 starter templates across programming, research, writing, analysis
    const initial = prompts.list()
    expect(initial.length).toBeGreaterThanOrEqual(5)
    expect(() => prompts.delete(initial.find((prompt) => prompt.isBuiltin)!.id)).toThrow(
      'Built-in prompt templates cannot be deleted.'
    )
    expect(extractPromptVariables('Review {{file}} in {{language}} for {{file}}.')).toEqual([
      'file',
      'language'
    ])

    const custom = prompts.create({
      title: 'SQL Optimizer',
      description: 'Optimize queries',
      category: 'programming',
      content: 'Optimize for {{dialect}}.'
    })
    expect(custom.variables).toEqual(['dialect'])

    const exported = prompts.exportCollection()
    expect(exported.format).toBe('lokos-prompts-v1')

    const db2 = openDatabase(':memory:')
    const prompts2 = new PromptService(db2)
    const imported = prompts2.importCollection({
      format: 'lokos-prompts-v1',
      exportedAt: Date.now(),
      prompts: [{ title: 'Imported', description: '', category: 'custom', content: 'Hello {{name}}' }]
    })
    expect(imported.imported).toBe(1)
    expect(
      prompts2.importCollection({
        format: 'lokos-prompts-v1',
        exportedAt: Date.now(),
        prompts: [
          {
            title: ' imported ',
            description: 'Different description',
            category: 'custom',
            content: 'Hello {{name}}'
          }
        ]
      })
    ).toEqual({ imported: 0, skipped: 1 })
    db2.close()

    // Memory CRUD & toggle
    const item = memory.create({ key: 'Language', content: 'Prefer TypeScript', enabled: true })
    expect(memory.listEnabled()).toHaveLength(1)
    memory.update(item.id, { key: 'Language', content: 'Prefer TypeScript', enabled: false })
    expect(memory.listEnabled()).toHaveLength(0)
    memory.clearAll()
    expect(memory.list()).toHaveLength(0)

    db.close()
  })

  it('supports mid-conversation model switching, vision capability guards, message editing, regeneration and export', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('p2-test'))
    const registry = new ModelRegistryService(db, providers)
    const prompts = new PromptService(db)
    const memory = new MemoryService(db)
    const conversations = new ConversationService(db, providers, registry, prompts, memory, settings)

    const ollama = providers.create({
      kind: 'ollama',
      name: 'Workstation Ollama',
      baseUrl: `${origin}/ollama`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'qwen2.5:7b',
      params: {}
    })
    const openrouter = providers.create({
      kind: 'openrouter',
      name: 'OpenRouter Cloud',
      baseUrl: `${origin}/openrouter/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'anthropic/claude-sonnet-4',
      params: {},
      apiKey: 'sk-or-v1-test1234567890'
    })

    await providers.refreshModels(ollama.id)
    await providers.refreshModels(openrouter.id)

    // Favorite & assign prompt in Unified Model Registry
    const customPrompt = prompts.create({
      title: 'Concise Rule',
      description: '',
      category: 'custom',
      content: 'Always verify facts.'
    })
    const updatedReg = registry.setPreference(ollama.id, 'qwen2.5:7b', {
      favorite: true,
      systemPromptId: customPrompt.id
    })
    expect(updatedReg?.favorite).toBe(true)
    expect(updatedReg?.capabilities.vision).toBe(false) // Ollama reported completion + tools only

    // Configure global prompt & user memory
    settings.update({
      globalSystemPrompt: 'Global safety rule.',
      globalSystemPromptEnabled: true,
      memoryEnabled: true
    })
    memory.create({ key: 'OS', content: 'Windows 11', enabled: true })

    const folder = conversations.createFolder('Engineering')
    const conv = conversations.createConversation({
      folderId: folder.id,
      configId: ollama.id,
      modelId: 'qwen2.5:7b',
      systemPrompt: 'Thread specific rule.'
    })

    // 1. Vision guard: attaching an image to non-vision qwen2.5:7b must be rejected cleanly
    await expect(
      conversations.send(
        {
          requestId: 'req-img-fail',
          conversationId: conv.id,
          configId: ollama.id,
          modelId: 'qwen2.5:7b',
          content: 'Describe this image',
          attachments: [
            { name: 'screen.png', mimeType: 'image/png', kind: 'image', sizeBytes: 12, data: 'AAAA' }
          ]
        },
        () => undefined
      )
    ).rejects.toThrow(/does not support image\/vision/)

    // 2. Turn 1 on Local Ollama with a code file attachment
    receivedPayloads.length = 0
    const afterTurn1 = await conversations.send(
      {
        requestId: 'req-turn-1',
        conversationId: conv.id,
        configId: ollama.id,
        modelId: 'qwen2.5:7b',
        content: 'Review helper.ts',
        attachments: [
          {
            name: 'helper.ts',
            mimeType: 'text/plain',
            kind: 'text',
            sizeBytes: 28,
            data: 'export const add = (a:number,b:number)=>a+b'
          }
        ]
      },
      () => undefined
    )

    expect(afterTurn1.title).toBe('Review helper.ts')
    expect(afterTurn1.messages).toHaveLength(2)
    expect(afterTurn1.messages[1]?.providerName).toBe('Workstation Ollama')
    expect(afterTurn1.messages[1]?.locality).toBe('local')
    expect(afterTurn1.messages[1]?.content).toBe('Ollama answer 1')

    // Verify system instruction composition included global + model prompt + thread prompt + memory
    const sentSys = receivedPayloads[0]?.body.messages[0]?.content as string
    expect(sentSys).toContain('Global safety rule.')
    expect(sentSys).toContain('Always verify facts.')
    expect(sentSys).toContain('Thread specific rule.')
    expect(sentSys).toContain('OS: Windows 11')

    // 3. Turn 2: Switch model mid-conversation to Cloud OpenRouter (Claude Sonnet 4) WITH image!
    const afterTurn2 = await conversations.send(
      {
        requestId: 'req-turn-2',
        conversationId: conv.id,
        configId: openrouter.id,
        modelId: 'anthropic/claude-sonnet-4',
        content: 'Now compare with this diagram',
        attachments: [
          { name: 'arch.png', mimeType: 'image/png', kind: 'image', sizeBytes: 16, data: 'BBBB' }
        ]
      },
      () => undefined
    )

    expect(afterTurn2.messages).toHaveLength(4)
    const turn2Reply = afterTurn2.messages[3]!
    expect(turn2Reply.providerName).toBe('OpenRouter Cloud')
    expect(turn2Reply.modelId).toBe('anthropic/claude-sonnet-4')
    expect(turn2Reply.locality).toBe('cloud')
    expect(turn2Reply.content).toBe('Cloud follow-up')
    // 100 input tok * $3/1M + 20 output tok * $15/1M = $0.0003 + $0.0003 = $0.0006
    expect(turn2Reply.estimatedCostUsd).toBe(0.0006)

    // Verify full history was forwarded to the switched model
    const orSentMsgs = receivedPayloads[1]?.body.messages as any[]
    expect(orSentMsgs.some((m) => typeof m.content === 'string' && m.content.includes('Ollama answer 1'))).toBe(true)

    // 4. Search across message content
    expect(conversations.listConversations({ query: 'Cloud follow-up' })).toHaveLength(1)
    expect(conversations.listConversations({ query: 'nonexistent-xyz' })).toHaveLength(0)

    // 5. Regenerate assistant turn using Local Ollama instead
    const afterRegen = await conversations.regenerate(
      {
        requestId: 'req-regen-1',
        conversationId: conv.id,
        assistantMessageId: turn2Reply.id,
        configId: ollama.id,
        modelId: 'qwen2.5:7b'
      },
      () => undefined
    )
    expect(afterRegen.messages).toHaveLength(4)
    expect(afterRegen.messages[3]?.providerName).toBe('Workstation Ollama')

    // 6. Edit Turn 1 user message -> truncates Turn 2 and streams fresh reply
    const firstUserMsg = afterRegen.messages[0]!
    const afterEdit = await conversations.editAndSend(
      {
        requestId: 'req-edit-1',
        conversationId: conv.id,
        messageId: firstUserMsg.id,
        configId: ollama.id,
        modelId: 'qwen2.5:7b',
        content: 'Edited first question',
        attachments: []
      },
      () => undefined
    )
    expect(afterEdit.messages).toHaveLength(2)
    expect(afterEdit.messages[0]?.content).toBe('Edited first question')

    // 7. Export Markdown & JSON
    const mdExport = conversations.exportConversation(conv.id, 'markdown')
    expect(mdExport.content).toContain('Workstation Ollama · qwen2.5:7b · local')
    const jsonExport = conversations.exportConversation(conv.id, 'json')
    expect(JSON.parse(jsonExport.content).format).toBe('lokos-conversation-v1')

    db.close()
  })
})
