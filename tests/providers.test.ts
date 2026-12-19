import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { normalizeLMStudioMessages } from '../src/main/providers/openai-family'
import { CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import type { ChatMessage } from '../src/shared/types'
import { ActivityService } from '../src/main/services/activity-service'
import { ProviderService } from '../src/main/services/provider-service'
import { SettingsService } from '../src/main/services/settings-service'

const testCipher: SecretCipher = {
  isAvailable: () => true,
  backend: () => 'windows-dpapi',
  encrypt: (plain) => Buffer.from(plain, 'utf8'),
  decrypt: (buf) => buf.toString('utf8')
}

describe('LM Studio message normalization', () => {
  it('merges adjacent same-role turns while preserving system instructions', () => {
    const messages: ChatMessage[] = [
      { role: 'system', content: [{ type: 'text', text: 'System instructions' }] },
      { role: 'system', content: [{ type: 'text', text: 'Additional instructions' }] },
      { role: 'user', content: [{ type: 'text', text: 'First question' }] },
      { role: 'user', content: [{ type: 'text', text: 'Retry question' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'First answer' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Continuation' }] },
      { role: 'user', content: [{ type: 'text', text: 'Next question' }] }
    ]

    const normalized = normalizeLMStudioMessages(messages)

    expect(normalized.map((message) => message.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user'
    ])
    expect(
      normalized.map((message) =>
        message.content.map((part) => (part.type === 'text' ? part.text : '')).join('')
      )
    ).toEqual([
      'System instructions\n\nAdditional instructions',
      'First question\n\nRetry question',
      'First answer\n\nContinuation',
      'Next question'
    ])
    expect(messages.map((message) => message.role)).toEqual([
      'system',
      'system',
      'user',
      'user',
      'assistant',
      'assistant',
      'user'
    ])
  })
})

describe('ProviderService & all 7 ProviderAdapters end-to-end', () => {
  let baseOrigin = ''
  let server: ReturnType<typeof createServer>

  beforeAll(async () => {
    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'

      // 1. OpenAI & Custom OpenAI-compatible & OpenRouter /v1/models
      if (url === '/openai/v1/models') {
        if (req.headers.authorization !== 'Bearer sk-openai-valid-1234567890') {
          res.writeHead(401, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { message: 'Invalid key sk-openai-valid-1234567890' } }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              { id: 'gpt-4o-mini', owned_by: 'openai', created: 1720000000 },
              { id: 'text-embedding-3-small', owned_by: 'openai' }
            ]
          })
        )
        return
      }

      if (url === '/openai/v1/chat/completions' || url === '/lmstudio/v1/chat/completions' || url === '/custom/v1/chat/completions' || url === '/openrouter/v1/chat/completions') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write('data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n')
        res.write('data: {"choices":[{"delta":{"content":"world!"},"finish_reason":"stop"}],"usage":{"prompt_tokens":9,"completion_tokens":3}}\n\n')
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }

      // 2. OpenRouter /key + /models
      if (url === '/openrouter/v1/key') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: { label: 'dev', usage: 0.42, limit: 10, is_free_tier: false } }))
        return
      }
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

      // 3. Google Gemini
      if (url.startsWith('/gemini/v1beta/models?')) {
        if (req.headers['x-goog-api-key'] !== 'AIzaSyTestKey1234567890123456789012345') {
          res.writeHead(403, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { message: 'Permission denied' } }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            models: [
              {
                name: 'models/gemini-1.5-flash',
                displayName: 'Gemini 1.5 Flash (Retired)',
                inputTokenLimit: 1048576,
                outputTokenLimit: 8192,
                supportedGenerationMethods: ['generateContent']
              },
              {
                name: 'models/gemini-2.0-flash',
                displayName: 'Gemini 2.0 Flash (Retired)',
                inputTokenLimit: 1048576,
                outputTokenLimit: 8192,
                supportedGenerationMethods: ['generateContent']
              },
              {
                name: 'models/gemini-3.8-flash',
                displayName: 'Gemini 3.8 Flash',
                inputTokenLimit: 1048576,
                outputTokenLimit: 65536,
                supportedGenerationMethods: ['generateContent']
              }
            ]
          })
        )
        return
      }
      if (url.includes(':streamGenerateContent')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          'data: {"candidates":[{"content":{"parts":[{"text":"Gemini "}]} }],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":2}}\n\n'
        )
        res.write(
          'data: {"candidates":[{"content":{"parts":[{"text":"stream"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":4}}\n\n'
        )
        res.end()
        return
      }

      // 4. Anthropic Claude
      if (url.startsWith('/anthropic/v1/models?')) {
        if (!req.headers['x-api-key'] || !req.headers['anthropic-version']) {
          res.writeHead(401, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { message: 'Missing headers' } }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [{ id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4', max_input_tokens: 200000 }],
            has_more: false
          })
        )
        return
      }
      if (url === '/anthropic/v1/messages') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":11,"output_tokens":0}}}\n\n')
        res.write('event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Claude ok"}}\n\n')
        res.write('event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}\n\n')
        res.end()
        return
      }

      // 5. Ollama
      if (url === '/ollama/api/version') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ version: '0.6.4' }))
        return
      }
      if (url === '/ollama/api/tags') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            models: [
              {
                name: 'qwen2.5:7b',
                size: 4_700_000_000,
                details: { family: 'qwen2', parameter_size: '7.6B', quantization_level: 'Q4_K_M' }
              }
            ]
          })
        )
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
        res.writeHead(200, { 'content-type': 'application/x-ndjson' })
        res.write(JSON.stringify({ message: { content: 'Local ' }, done: false }) + '\n')
        res.write(JSON.stringify({ message: { content: 'Ollama' }, done: true, done_reason: 'stop', prompt_eval_count: 8, eval_count: 2 }) + '\n')
        res.end()
        return
      }
      if (url === '/ollama/api/pull') {
        res.writeHead(200, { 'content-type': 'application/x-ndjson' })
        res.write(JSON.stringify({ status: 'downloading', completed: 50, total: 100 }) + '\n')
        res.write(JSON.stringify({ status: 'success', completed: 100, total: 100 }) + '\n')
        res.end()
        return
      }

      // 6. LM Studio native /api/v0/models
      if (url === '/lmstudio/api/v0/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              {
                id: 'llama-3.2-3b-instruct',
                type: 'llm',
                state: 'loaded',
                max_context_length: 131072,
                quantization: 'Q4_K_M',
                capabilities: ['tool_use']
              }
            ]
          })
        )
        return
      }

      // 7. Custom OpenAI-compatible
      if (url === '/custom/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'mistral-nemo-instruct', max_model_len: 16384 }] }))
        return
      }

      res.writeHead(404)
      res.end('not found')
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    baseOrigin = `http://127.0.0.1:${port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('connects, discovers models, and streams chat across all 7 provider adapters', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const svc = new ProviderService(db, creds, http, activity, createLogger('test'))

    // 1. OpenAI (plus a second OpenAI config to verify multi-instance support)
    const openai1 = svc.create({
      kind: 'openai',
      name: 'OpenAI Primary',
      baseUrl: `${baseOrigin}/openai/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'gpt-4o-mini',
      params: { organization: 'org-123' },
      apiKey: 'sk-openai-valid-1234567890'
    })
    const openai2 = svc.create({
      kind: 'openai',
      name: 'OpenAI Bad Key',
      baseUrl: `${baseOrigin}/openai/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: {},
      apiKey: 'sk-openai-wrong-0000000000'
    })
    expect(svc.list()).toHaveLength(2)
    expect((await svc.test(openai1.id)).ok).toBe(true)
    const badRes = await svc.test(openai2.id)
    expect(badRes.ok).toBe(false)
    // Error message must never leak keys
    expect(badRes.message).not.toContain('sk-openai-valid-1234567890')
    expect(badRes.message).toContain('[REDACTED]')

    // 2. Google Gemini
    const gemini = svc.create({
      kind: 'gemini',
      name: 'Gemini Studio',
      baseUrl: `${baseOrigin}/gemini/v1beta`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: {},
      apiKey: 'AIzaSyTestKey1234567890123456789012345'
    })
    expect((await svc.test(gemini.id)).ok).toBe(true)
    const geminiModels = await svc.refreshModels(gemini.id)
    expect(geminiModels).toHaveLength(1)
    expect(geminiModels[0]?.modelId).toBe('gemini-3.8-flash')
    expect(svc.get(gemini.id).defaultModel).toBe('gemini-3.8-flash')
    expect(geminiModels[0]?.contextWindow).toBe(1048576)
    const geminiChat = await svc.chatTest('req-gem-1', gemini.id, 'gemini-3.8-flash', 'hi', undefined, {}, () => undefined)
    expect(geminiChat.text).toBe('Gemini stream')
    expect(geminiChat.usage.outputTokens).toBe(4)

    // 3. Anthropic Claude
    const anthropic = svc.create({
      kind: 'anthropic',
      name: 'Anthropic Prod',
      baseUrl: `${baseOrigin}/anthropic/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: {},
      apiKey: 'sk-ant-api03-valid123456789'
    })
    expect((await svc.test(anthropic.id)).ok).toBe(true)
    const antChat = await svc.chatTest('req-ant-1', anthropic.id, 'claude-sonnet-4-20250514', 'hi', 'Be concise', {}, () => undefined)
    expect(antChat.text).toBe('Claude ok')
    expect(antChat.usage).toEqual({ inputTokens: 11, outputTokens: 3 })

    // 4. OpenRouter (pricing & capabilities)
    const openrouter = svc.create({
      kind: 'openrouter',
      name: 'OpenRouter',
      baseUrl: `${baseOrigin}/openrouter/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: { appTitle: 'Lokos Test' },
      apiKey: 'sk-or-v1-1234567890123456'
    })
    const orProbe = await svc.test(openrouter.id)
    expect(orProbe.ok).toBe(true)
    expect(orProbe.serverInfo).toContain('usage $0.4200')
    const orModels = await svc.refreshModels(openrouter.id)
    expect(orModels[0]?.capabilities.vision).toBe(true)
    expect(orModels[0]?.capabilities.tools).toBe(true)
    expect(orModels[0]?.pricing).toEqual({ inputPerMTok: 3, outputPerMTok: 15, source: 'provider-api' })
    expect(svc.get(openrouter.id).defaultModel).toBe('anthropic/claude-sonnet-4')

    // 5. Ollama (local detection, model metadata, streaming & pull)
    const ollama = svc.create({
      kind: 'ollama',
      name: 'Local Ollama',
      baseUrl: `${baseOrigin}/ollama`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'qwen2.5:7b',
      params: { keepAlive: '5m' }
    })
    expect(ollama.locality).toBe('local')
    const olProbe = await svc.test(ollama.id)
    expect(olProbe.ok).toBe(true)
    expect(olProbe.serverInfo).toBe('Ollama 0.6.4')
    const olModels = await svc.refreshModels(ollama.id)
    expect(olModels[0]?.contextWindow).toBe(32768)
    expect(olModels[0]?.capabilities.tools).toBe(true)
    expect(svc.get(ollama.id).defaultModel).toBe('qwen2.5:7b')
    const olChat = await svc.chatTest('req-ol-1', ollama.id, 'qwen2.5:7b', 'hi', undefined, {}, () => undefined)
    expect(olChat.text).toBe('Local Ollama')
    const pullSteps: number[] = []
    await svc.pull('req-pull-1', ollama.id, 'llama3.2:3b', (p) => {
      if (p.completed !== null) pullSteps.push(p.completed)
    })
    expect(pullSteps).toEqual([50, 100])

    // 6. LM Studio (native /api/v0/models metadata + /v1/chat/completions)
    const lmstudio = svc.create({
      kind: 'lmstudio',
      name: 'LM Studio Local',
      baseUrl: `${baseOrigin}/lmstudio/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: {}
    })
    expect((await svc.test(lmstudio.id)).ok).toBe(true)
    const lmsModels = await svc.refreshModels(lmstudio.id)
    expect(lmsModels[0]?.capabilities.tools).toBe(true)
    expect(lmsModels[0]?.details.state).toBe('loaded')
    expect(svc.get(lmstudio.id).defaultModel).toBe('llama-3.2-3b-instruct')
    const lmsChat = await svc.chatTest('req-lms-1', lmstudio.id, 'llama-3.2-3b-instruct', 'hi', undefined, {}, () => undefined)
    expect(lmsChat.text).toBe('Hello world!')

    // 7. Custom OpenAI-compatible
    const custom = svc.create({
      kind: 'openai-compatible',
      name: 'vLLM Workstation',
      baseUrl: `${baseOrigin}/custom/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: {}
    })
    expect((await svc.test(custom.id)).ok).toBe(true)
    const customModels = await svc.refreshModels(custom.id)
    expect(customModels[0]?.contextWindow).toBe(16384)
    expect(svc.get(custom.id).defaultModel).toBe('mistral-nemo-instruct')

    db.close()
  })
})
