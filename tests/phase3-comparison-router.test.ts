import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import { ActivityService } from '../src/main/services/activity-service'
import { ComparisonService } from '../src/main/services/comparison-service'
import { ConversationService } from '../src/main/services/conversation-service'
import { MemoryService } from '../src/main/services/memory-service'
import { ModelRegistryService } from '../src/main/services/model-registry-service'
import { PromptService } from '../src/main/services/prompt-service'
import { ProviderService } from '../src/main/services/provider-service'
import { classifyTask, RouterService } from '../src/main/services/router-service'
import { SettingsService } from '../src/main/services/settings-service'

const testCipher: SecretCipher = {
  isAvailable: () => true,
  backend: () => 'windows-dpapi',
  encrypt: (plain) => Buffer.from(plain, 'utf8'),
  decrypt: (buf) => buf.toString('utf8')
}

describe('Phase 3: Multi-Model Comparison & Intelligent AI Model Router', () => {
  let server: ReturnType<typeof createServer>
  let origin = ''
  let cloudChatHitCount = 0
  let brokenOllamaHits = 0
  let activeVramLoadedModels = new Set<string>(['google/gemma-3-4b'])
  let activeInferenceCount = 0
  const vramLifecycleLog: string[] = []

  beforeAll(async () => {
    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'

      // 1. Broken Local Ollama (models list works, chat returns 503 to test fallback)
      if (url === '/broken-ollama/api/tags') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:14b', size: 8_000_000_000 }] }))
        return
      }
      if (url === '/broken-ollama/api/show') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            capabilities: ['completion', 'tools'],
            model_info: { 'qwen2.context_length': 32768 }
          })
        )
        return
      }
      if (url === '/broken-ollama/api/chat') {
        brokenOllamaHits++
        res.writeHead(503, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'GPU out of memory on primary Ollama' }))
        return
      }

      // 2. Healthy Secondary Local LM Studio
      if (url === '/lmstudio/api/v0/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              {
                id: 'llama-3.2-3b-instruct',
                type: 'llm',
                state: 'loaded',
                max_context_length: 65536,
                capabilities: ['tool_use']
              }
            ]
          })
        )
        return
      }
      if (url === '/lmstudio/v1/chat/completions') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          'data: {"choices":[{"delta":{"content":"Recovered on local LM Studio"},"finish_reason":"stop"}],"usage":{"prompt_tokens":12,"completion_tokens":5}}\n\n'
        )
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }

      // 3. Cloud OpenRouter (1 cheap fast vision model + 1 expensive frontier model)
      if (url === '/openrouter/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              {
                id: 'google/gemini-2.5-flash',
                name: 'Gemini 2.5 Flash',
                context_length: 1000000,
                architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
                supported_parameters: ['tools'],
                pricing: { prompt: '0.00000015', completion: '0.0000006' }
              },
              {
                id: 'vendor/ultra-expensive-pro',
                name: 'Ultra Expensive Pro',
                context_length: 200000,
                architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
                supported_parameters: ['tools', 'reasoning'],
                pricing: { prompt: '0.0002', completion: '0.0005' } // $200 / $500 per 1M tokens
              }
            ]
          })
        )
        return
      }
      if (url === '/openrouter/v1/chat/completions') {
        cloudChatHitCount++
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          'data: {"choices":[{"delta":{"content":"Cloud Gemini Flash reply"},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":6}}\n\n'
        )
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }

      // 4. Single-GPU LM Studio Server (MAX 1 model in VRAM at a time — returns HTTP 500 if >1 model loaded or concurrent inference!)
      if (url === '/single-gpu-lms/api/v0/models') {
        const catalog = [
          'qwen/qwen4-35b-a3b',
          'google/gemma-3-4b',
          'nvidia/nemotron-3-nano-4b',
          'qwen/qwen3-vl-4b'
        ]
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: catalog.map((id) => ({
              id,
              type: 'llm',
              state: activeVramLoadedModels.has(id) ? 'loaded' : 'not-loaded',
              max_context_length: 32768
            }))
          })
        )
        return
      }
      if (url === '/single-gpu-lms/api/v1/models') {
        const catalog = [
          'qwen/qwen4-35b-a3b',
          'google/gemma-3-4b',
          'nvidia/nemotron-3-nano-4b',
          'qwen/qwen3-vl-4b'
        ]
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            models: catalog.map((key) => ({
              type: 'llm',
              key,
              loaded_instances: activeVramLoadedModels.has(key) ? [{ id: key }] : []
            }))
          })
        )
        return
      }
      if (url === '/single-gpu-lms/api/v1/models/unload') {
        const chunks: Buffer[] = []
        for await (const c of req) chunks.push(c as Buffer)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { instance_id: string }
        if (activeInferenceCount > 0) {
          res.writeHead(500, { 'content-type': 'text/html' })
          res.end('<!DOCTYPE html><html><body><pre>Internal Server Error</pre></body></html>')
          return
        }
        activeVramLoadedModels.delete(body.instance_id)
        vramLifecycleLog.push(`unload:${body.instance_id}`)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ instance_id: body.instance_id }))
        return
      }
      if (url === '/single-gpu-lms/api/v1/models/load') {
        const chunks: Buffer[] = []
        for await (const c of req) chunks.push(c as Buffer)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model: string }
        if (activeInferenceCount > 0 || activeVramLoadedModels.size >= 1) {
          res.writeHead(500, { 'content-type': 'text/html' })
          res.end('<!DOCTYPE html><html><body><pre>Internal Server Error</pre></body></html>')
          return
        }
        activeVramLoadedModels.add(body.model)
        vramLifecycleLog.push(`load:${body.model}`)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ instance_id: body.model, status: 'loaded' }))
        return
      }
      if (url === '/single-gpu-lms/v1/chat/completions') {
        const chunks: Buffer[] = []
        for await (const c of req) chunks.push(c as Buffer)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model: string }
        if (activeInferenceCount > 0 || !activeVramLoadedModels.has(body.model)) {
          res.writeHead(500, { 'content-type': 'text/html' })
          res.end('<!DOCTYPE html><html><body><pre>Internal Server Error</pre></body></html>')
          return
        }
        activeInferenceCount++
        vramLifecycleLog.push(`run:${body.model}`)
        await new Promise((r) => setTimeout(r, 25))
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: `Answer from ${body.model}` }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 15, completion_tokens: 6 }
          })}\n\n`
        )
        res.write('data: [DONE]\n\n')
        activeInferenceCount--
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

  it('classifies tasks, respects cost limits & rules, and NEVER silently falls back from local to cloud', async () => {
    expect(classifyTask('What is the capital of France?', []).taskCategory).toBe('simple')
    expect(classifyTask('Fix this TypeScript compiler bug in function parse()', []).taskCategory).toBe('coding')
    expect(classifyTask('Summarize our confidential NDA payroll terms', []).taskCategory).toBe('private')
    expect(
      classifyTask('Explain this chart', [
        { name: 'c.png', mimeType: 'image/png', kind: 'image', sizeBytes: 10, data: 'AA==' }
      ]).taskCategory
    ).toBe('vision')

    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('p3-router'))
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

    const brokenOllama = providers.create({
      kind: 'ollama',
      name: 'Primary Ollama',
      baseUrl: `${origin}/broken-ollama`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'qwen2.5-coder:14b',
      params: {}
    })
    const openrouter = providers.create({
      kind: 'openrouter',
      name: 'OpenRouter Cloud',
      baseUrl: `${origin}/openrouter/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'google/gemini-2.5-flash',
      params: {},
      apiKey: 'sk-or-v1-test1234567890'
    })

    await providers.refreshModels(brokenOllama.id)
    await providers.refreshModels(openrouter.id)

    // 1. Max cost ceiling excludes ultra-expensive cloud model ($0.50/1k out > $0.05 limit)
    settings.update({
      routerLocalityPreference: 'prefer-cloud',
      routerMaxCostUsd: 0.05,
      routerMaxRetries: 1,
      routerRetryDelayMs: 100
    })
    const costDecision = router.decide({
      prompt: 'Prove this theorem step-by-step and derive the architecture trade-offs.',
      expectedOutputTokens: 1000
    })
    expect(costDecision.selected.modelId).toBe('google/gemini-2.5-flash')
    expect(
      costDecision.rejected.some(
        (r) => r.modelId === 'vendor/ultra-expensive-pro' && r.reason.includes('exceeds max cost')
      )
    ).toBe(true)

    // 2. NON-NEGOTIABLE PRIVACY INVARIANT:
    // Switch router to 'prefer-local' (with Cloud OpenRouter ALSO enabled!).
    // Primary selected model is Local Primary Ollama (which fails with HTTP 503).
    // With NO other local server configured yet, fallback MUST NOT touch Cloud OpenRouter!
    settings.update({ routerLocalityPreference: 'prefer-local', routerMaxCostUsd: null })
    cloudChatHitCount = 0
    brokenOllamaHits = 0

    const localConv = conversations.createConversation({ configId: 'auto', modelId: 'auto' })
    await expect(
      conversations.send(
        {
          requestId: 'req-never-cloud',
          conversationId: localConv.id,
          configId: 'auto',
          modelId: 'auto',
          content: 'Refactor this TypeScript class',
          attachments: []
        },
        () => undefined
      )
    ).rejects.toThrow(/GPU out of memory/)

    // Primary Ollama was tried (initial + 1 retry = 2 hits), Cloud OpenRouter received ZERO requests!
    expect(brokenOllamaHits).toBe(2)
    expect(cloudChatHitCount).toBe(0)

    // 3. Now add a healthy secondary LOCAL provider (LM Studio) -> Local-to-Local fallback MUST succeed!
    const lmstudio = providers.create({
      kind: 'lmstudio',
      name: 'Secondary LM Studio',
      baseUrl: `${origin}/lmstudio/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'llama-3.2-3b-instruct',
      params: {}
    })
    await providers.refreshModels(lmstudio.id)
    // Favorite brokenOllama's coder model so it remains primary #1 choice for coding
    registry.setPreference(brokenOllama.id, 'qwen2.5-coder:14b', { favorite: true })

    const recoveredConv = await conversations.send(
      {
        requestId: 'req-local-fallback',
        conversationId: localConv.id,
        configId: 'auto',
        modelId: 'auto',
        content: 'Write a TypeScript binary search function',
        attachments: []
      },
      () => undefined
    )

    const lastReply = recoveredConv.messages[recoveredConv.messages.length - 1]!
    expect(lastReply.status).toBe('complete')
    expect(lastReply.content).toBe('Recovered on local LM Studio')
    expect(lastReply.providerName).toBe('Secondary LM Studio')
    expect(lastReply.locality).toBe('local')
    expect(cloudChatHitCount).toBe(0) // Still ZERO cloud calls!
    expect(lastReply.routingDecision?.attempts?.length).toBe(3) // 2 failed tries on Primary Ollama + 1 success on LM Studio

    // 4. Custom user routing rule test
    router.createRule({
      name: 'SQL queries to Gemini Flash',
      enabled: true,
      priority: 1,
      taskCategory: null,
      keywordPattern: '\\bSELECT\\s+\\*\\s+FROM\\b',
      minContextTokens: null,
      requireVision: false,
      targetLocality: 'cloud',
      targetConfigId: openrouter.id,
      targetModelId: 'google/gemini-2.5-flash'
    })
    const ruleDecision = router.decide({ prompt: 'Optimize SELECT * FROM orders WHERE id = 5' })
    expect(ruleDecision.matchedRuleName).toBe('SQL queries to Gemini Flash')
    expect(ruleDecision.selected.modelId).toBe('google/gemini-2.5-flash')

    db.close()
  })

  it('runs concurrent side-by-side comparisons with strict fault isolation and continues in AI Chat', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('p3-cmp'))
    const registry = new ModelRegistryService(db, providers)
    const prompts = new PromptService(db)
    const memory = new MemoryService(db)
    const conversations = new ConversationService(db, providers, registry, prompts, memory, settings)
    const comparison = new ComparisonService(db, providers, registry, conversations)

    const brokenOllama = providers.create({
      kind: 'ollama',
      name: 'Broken Ollama',
      baseUrl: `${origin}/broken-ollama`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'qwen2.5-coder:14b',
      params: {}
    })
    const lmstudio = providers.create({
      kind: 'lmstudio',
      name: 'Local LM Studio',
      baseUrl: `${origin}/lmstudio/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'llama-3.2-3b-instruct',
      params: {}
    })
    const openrouter = providers.create({
      kind: 'openrouter',
      name: 'OpenRouter',
      baseUrl: `${origin}/openrouter/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'google/gemini-2.5-flash',
      params: {},
      apiKey: 'sk-or-v1-test1234567890'
    })

    await providers.refreshModels(brokenOllama.id)
    await providers.refreshModels(lmstudio.id)
    await providers.refreshModels(openrouter.id)

    // Compare 3 models simultaneously: 1 crashes with 503, 2 succeed!
    const run = await comparison.runComparison(
      {
        runRequestId: 'cmp_run_test_1',
        prompt: 'Compare event loops vs threads',
        attachments: [],
        targets: [
          { configId: brokenOllama.id, modelId: 'qwen2.5-coder:14b' },
          { configId: lmstudio.id, modelId: 'llama-3.2-3b-instruct' },
          { configId: openrouter.id, modelId: 'google/gemini-2.5-flash' }
        ]
      },
      () => undefined
    )

    expect(run.results).toHaveLength(3)
    const failed = run.results.find((r) => r.configId === brokenOllama.id)!
    const localOk = run.results.find((r) => r.configId === lmstudio.id)!
    const cloudOk = run.results.find((r) => r.configId === openrouter.id)!

    expect(failed.status).toBe('error')
    expect(failed.errorMessage).toContain('503')

    // Sibling models finished cleanly despite Broken Ollama failing!
    expect(localOk.status).toBe('complete')
    expect(localOk.content).toBe('Recovered on local LM Studio')
    expect(localOk.estimatedCostUsd).toBe(0)

    expect(cloudOk.status).toBe('complete')
    expect(cloudOk.content).toBe('Cloud Gemini Flash reply')
    expect(cloudOk.estimatedCostUsd).toBeGreaterThan(0)

    // Mark preferred response & continue conversation in AI Chat
    const marked = comparison.selectPreferred(run.id, localOk.id)
    expect(marked.preferredResultId).toBe(localOk.id)

    const chatConv = comparison.continueInChat(run.id, localOk.id)
    expect(chatConv.configId).toBe(lmstudio.id)
    expect(chatConv.modelId).toBe('llama-3.2-3b-instruct')
    expect(chatConv.messages).toHaveLength(2)
    expect(chatConv.messages[0]?.content).toBe('Compare event loops vs threads')
    expect(chatConv.messages[1]?.content).toBe('Recovered on local LM Studio')

    db.close()
  })

  it('queues 4 models on a single-GPU LM Studio server sequentially: completes current model, unloads VRAM, loads next model, and prevents HTTP 500', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('p3-4m'))
    const registry = new ModelRegistryService(db, providers)
    const prompts = new PromptService(db)
    const memory = new MemoryService(db)
    const conversations = new ConversationService(db, providers, registry, prompts, memory, settings)
    const comparison = new ComparisonService(db, providers, registry, conversations)

    activeVramLoadedModels = new Set(['google/gemma-3-4b'])
    activeInferenceCount = 0
    vramLifecycleLog.length = 0

    const singleGpuLms = providers.create({
      kind: 'lmstudio',
      name: 'Single GPU LM Studio',
      baseUrl: `${origin}/single-gpu-lms/v1`,
      enabled: true,
      timeoutMs: 15_000,
      defaultModel: 'google/gemma-3-4b',
      params: {}
    })
    await providers.refreshModels(singleGpuLms.id)

    const seenStages: string[] = []
    const run = await comparison.runComparison(
      {
        runRequestId: 'cmp_4models_single_gpu',
        prompt: 'Who is the best League of Legends champion by lore and abilities?',
        attachments: [],
        targets: [
          { configId: singleGpuLms.id, modelId: 'qwen/qwen4-35b-a3b' },
          { configId: singleGpuLms.id, modelId: 'google/gemma-3-4b' }, // Already loaded -> runs #1!
          { configId: singleGpuLms.id, modelId: 'nvidia/nemotron-3-nano-4b' },
          { configId: singleGpuLms.id, modelId: 'qwen/qwen3-vl-4b' }
        ]
      },
      (ev) => {
        if (ev.stageLabel) seenStages.push(`${ev.modelId} :: ${ev.stageLabel}`)
      }
    )

    expect(run.results).toHaveLength(4)
    for (const r of run.results) {
      expect(r.status).toBe('complete')
      expect(r.errorMessage).toBeNull()
      expect(r.content).toBe(`Answer from ${r.modelId}`)
    }

    // Verify exact GPU lifecycle: already-loaded gemma-3-4b ran first, then strict unload -> load -> run for all remaining 3 models!
    expect(vramLifecycleLog).toEqual([
      'run:google/gemma-3-4b',
      'unload:google/gemma-3-4b',
      'load:qwen/qwen4-35b-a3b',
      'run:qwen/qwen4-35b-a3b',
      'unload:qwen/qwen4-35b-a3b',
      'load:nvidia/nemotron-3-nano-4b',
      'run:nvidia/nemotron-3-nano-4b',
      'unload:nvidia/nemotron-3-nano-4b',
      'load:qwen/qwen3-vl-4b',
      'run:qwen/qwen3-vl-4b'
    ])
    expect(seenStages.some((s) => s.includes('Waiting for previous model to finish'))).toBe(true)
    expect(seenStages.some((s) => s.includes('Unloading google/gemma-3-4b'))).toBe(true)
    expect(seenStages.some((s) => s.includes('Loading qwen/qwen4-35b-a3b'))).toBe(true)

    db.close()
  })
})
