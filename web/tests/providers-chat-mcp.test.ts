import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setDbForTests, type Db } from '@/db'
import { POST as loginPost } from '@/app/api/auth/login/route'
import { POST as signupPost } from '@/app/api/auth/signup/route'
import { POST as chatPost } from '@/app/api/chat/route'
import { POST as mcpTestPost } from '@/app/api/mcp/test/route'
import { GET as providerModelsGet } from '@/app/api/providers/[id]/models/route'
import { DELETE as providerDelete, PATCH as providerPatch } from '@/app/api/providers/[id]/route'
import { GET as providersGet, POST as providersPost } from '@/app/api/providers/route'
import { buildClientMemoryPromptBlock } from '@/lib/client-vault'
import { assertSafeUpstreamUrl } from '@/lib/ssrf'
import { createTestDb, TEST_MASTER_KEY } from './helpers/testdb'

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => resolve(raw))
  })
}

function makeReq(
  url: string,
  opts: { method?: string; body?: unknown; cookie?: string } = {}
): NextRequest {
  const headers = new Headers({
    host: 'lokos.vercel.app',
    origin: 'https://lokos.vercel.app',
    'x-forwarded-for': '198.51.100.42'
  })
  if (opts.cookie) headers.set('cookie', opts.cookie)
  if (opts.body !== undefined) headers.set('content-type', 'application/json')
  return new NextRequest(new URL(url, 'https://lokos.vercel.app'), {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  })
}

describe('Phase 4: SSRF Guard, Encrypted Providers, OpenRouter Free Filter, HTTP MCP Search & Chat SSE Proxy', () => {
  let server: ReturnType<typeof createServer>
  let origin = ''
  let db: Db
  let cookie = ''
  let lastChatBody: Record<string, unknown> | null = null

  beforeAll(async () => {
    process.env.LOKOS_MASTER_KEY = TEST_MASTER_KEY
    db = await createTestDb()
    setDbForTests(db)

    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const u = req.url ?? '/'

      if (u === '/openrouter/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              {
                id: 'qwen/qwen3-8b:free',
                name: 'Qwen3 8B (Free)',
                pricing: { prompt: '0', completion: '0' }
              },
              {
                id: 'qwen/qwen3-coder:free',
                name: 'Qwen3 Coder (Free)',
                pricing: { prompt: '0', completion: '0' }
              },
              {
                id: 'anthropic/claude-sonnet-4.5',
                name: 'Claude Sonnet 4.5',
                pricing: { prompt: '0.000003', completion: '0.000015' }
              }
            ]
          })
        )
        return
      }

      if (u === '/openrouter/chat/completions') {
        lastChatBody = JSON.parse(await readBody(req)) as Record<string, unknown>
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello from ' } }] })}\n\n`
        )
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: 'Lokos Cloud!' } }],
            usage: { prompt_tokens: 42, completion_tokens: 8 }
          })}\n\n`
        )
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }

      if (u === '/mcp') {
        const rpc = JSON.parse(await readBody(req)) as { id?: number; method: string }
        if (rpc.id === undefined) {
          res.writeHead(202)
          res.end()
          return
        }
        res.writeHead(200, {
          'content-type': 'application/json',
          'mcp-session-id': 'test-mcp-sess'
        })
        if (rpc.method === 'initialize') {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: { protocolVersion: '2025-03-26', capabilities: { tools: {} } }
            })
          )
          return
        }
        if (rpc.method === 'tools/list') {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: {
                tools: [
                  {
                    name: 'web_search',
                    description: 'Parallel web search',
                    inputSchema: {
                      type: 'object',
                      properties: {
                        objective: { type: 'string' },
                        search_queries: { type: 'array' }
                      }
                    }
                  }
                ]
              }
            })
          )
          return
        }
        if (rpc.method === 'tools/call') {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: {
                content: [{ type: 'text', text: 'Parallel Search Result: Release v2.4 shipped today.' }]
              }
            })
          )
          return
        }
      }

      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    const sRes = await signupPost(
      makeReq('/api/auth/signup', {
        method: 'POST',
        body: {
          password: 'cloud-test-recovery-pw',
          kdfSalt: 'c2FsdHNhbHRzYWx0c2FsdA==',
          kdfIterations: 600_000,
          keyCheck: 'iv123.check456'
        }
      })
    )
    const { accountCode } = (await sRes.json()) as { accountCode: string }
    const lRes = await loginPost(
      makeReq('/api/auth/login', {
        method: 'POST',
        body: { accountCode, password: 'cloud-test-recovery-pw' }
      })
    )
    const rawCookie = lRes.headers.get('set-cookie') ?? ''
    cookie = `lokos_session=${/lokos_session=([^;]+)/.exec(rawCookie)?.[1] ?? ''}`
  })

  afterAll(async () => {
    delete process.env.LOKOS_ALLOW_LOOPBACK_FOR_TESTS
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('allows both http:// and https:// public URLs while blocking SSRF against metadata, private LAN, localhost, and non-HTTP schemes', async () => {
    delete process.env.LOKOS_ALLOW_LOOPBACK_FOR_TESTS
    await expect(assertSafeUpstreamUrl('http://93.184.216.34/v1')).resolves.toBeInstanceOf(URL)
    await expect(assertSafeUpstreamUrl('https://93.184.216.34/v1')).resolves.toBeInstanceOf(URL)
    await expect(assertSafeUpstreamUrl('ftp://93.184.216.34/v1')).rejects.toThrow(/http/i)
    await expect(assertSafeUpstreamUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow()
    await expect(assertSafeUpstreamUrl('http://127.0.0.1:1234/v1')).rejects.toThrow()
    await expect(assertSafeUpstreamUrl('http://192.168.1.50/v1')).rejects.toThrow()
    await expect(assertSafeUpstreamUrl('http://localhost/v1')).rejects.toThrow()
  })

  it('encrypts provider keys at rest, filters OpenRouter free models, runs HTTP MCP search, and streams SSE chat', async () => {
    process.env.LOKOS_ALLOW_LOOPBACK_FOR_TESTS = '1'

    // 1. Create OpenRouter provider with secret API key
    const createRes = await providersPost(
      makeReq('/api/providers', {
        method: 'POST',
        cookie,
        body: {
          kind: 'openrouter',
          name: 'OpenRouter Cloud',
          baseUrl: `${origin}/openrouter`,
          apiKey: 'sk-or-v1-supersecretkey999999'
        }
      })
    )
    expect(createRes.status).toBe(201)
    const createdJson = await createRes.text()
    expect(createdJson).not.toContain('sk-or-v1-supersecretkey999999')
    const { provider } = JSON.parse(createdJson) as { provider: { id: string; hasKey: boolean } }
    expect(provider.hasKey).toBe(true)

    // Verify DB stores ciphertext, never plaintext key
    const dbDump = JSON.stringify(await db.execute('select enc_key from provider_keys' as never))
    expect(dbDump).not.toContain('sk-or-v1-supersecretkey999999')

    // 2. OpenRouter freeOnly=1 returns ONLY free ($0) models
    const freeModelsRes = await providerModelsGet(
      makeReq(`/api/providers/${provider.id}/models?freeOnly=1`, { cookie }),
      { params: Promise.resolve({ id: provider.id }) }
    )
    expect(freeModelsRes.status).toBe(200)
    const freeModels = (await freeModelsRes.json()) as {
      models: { modelId: string; isFree: boolean }[]
      hiddenCodingCount: number
    }
    // Coding model qwen3-coder:free is reserved for Desktop App; compact qwen3-8b:free loads on Web!
    expect(freeModels.models).toHaveLength(1)
    expect(freeModels.models[0]?.modelId).toBe('qwen/qwen3-8b:free')
    expect(freeModels.hiddenCodingCount).toBe(1)

    // 3. Test HTTP MCP tool discovery endpoint
    const mcpRes = await mcpTestPost(
      makeReq('/api/mcp/test', {
        method: 'POST',
        cookie,
        body: { url: `${origin}/mcp` }
      })
    )
    expect(mcpRes.status).toBe(200)
    const mcpData = (await mcpRes.json()) as { tools: { name: string }[] }
    expect(mcpData.tools[0]?.name).toBe('web_search')

    // 4. Stream SSE chat with automatic MCP web search on current-info question
    const chatRes = await chatPost(
      makeReq('/api/chat', {
        method: 'POST',
        cookie,
        body: {
          providerId: provider.id,
          modelId: 'qwen/qwen3-8b:free',
          enableMcpSearch: true,
          mcpUrl: `${origin}/mcp`,
          messages: [{ role: 'user', content: 'What is the latest release news today in 2026?' }]
        }
      })
    )
    expect(chatRes.status).toBe(200)
    const sseRaw = await chatRes.text()
    expect(sseRaw).toContain('Hello from ')
    expect(sseRaw).toContain('Lokos Cloud!')
    expect(sseRaw).toContain('"usedMcpSearch":true')
    expect(sseRaw).toContain('"estimatedCostUsd":0')
    expect(JSON.stringify(lastChatBody)).toContain('Release v2.4 shipped today.')

    // 5. Patch & delete provider
    const patchRes = await providerPatch(
      makeReq(`/api/providers/${provider.id}`, {
        method: 'PATCH',
        cookie,
        body: { name: 'OpenRouter Updated' }
      }),
      { params: Promise.resolve({ id: provider.id }) }
    )
    expect(patchRes.status).toBe(200)

    const listRes = await providersGet(makeReq('/api/providers', { cookie }))
    const listedProviders = ((await listRes.json()) as {
      providers: { name: string; baseUrl: string; kind: string }[]
    }).providers
    expect(
      listedProviders.some(
        (p) =>
          p.kind === 'openai-compatible' && p.baseUrl === 'https://hello.tail9dbb.ts.net/v1'
      )
    ).toBe(true)
    expect(listedProviders.some((p) => p.name === 'OpenRouter Updated')).toBe(true)

    const delRes = await providerDelete(
      makeReq(`/api/providers/${provider.id}`, { method: 'DELETE', cookie }),
      { params: Promise.resolve({ id: provider.id }) }
    )
    expect(delRes.status).toBe(200)
  })

  it('skips client memory injection on bare "ping" and never leaks project memories into unrelated prompts', () => {
    const memories = [
      {
        id: '1',
        key: 'User Name',
        content: 'User name is Luni.',
        category: 'fact' as const,
        pinned: true,
        enabled: true,
        updatedAt: 1
      },
      {
        id: '2',
        key: 'NewYear Site',
        content: 'Working on newyear index.html canvas tree.',
        category: 'project' as const,
        pinned: true,
        enabled: true,
        updatedAt: 2
      }
    ]
    expect(buildClientMemoryPromptBlock(memories, 'ping')).toBe('')
    const block = buildClientMemoryPromptBlock(memories, 'Explain quantum tunneling simply')
    expect(block).toContain('User name is Luni.')
    expect(block).not.toContain('newyear')
  })

  it('condenses large Parallel Search MCP JSON payloads so free models do not overflow context', async () => {
    const { condenseMcpSearchOutput } = await import('@/lib/mcp-http')
    const hugeJson = JSON.stringify({
      search_id: 'search_123',
      results: Array.from({ length: 12 }, (_, i) => ({
        title: `Cybersquatting Report ${i + 1}`,
        url: `https://example.com/report-${i + 1}`,
        publish_date: '2026-12-23',
        excerpts: ['A'.repeat(2000), 'B'.repeat(2000)]
      }))
    })
    expect(hugeJson.length).toBeGreaterThan(40_000)
    const condensed = condenseMcpSearchOutput(hugeJson)
    expect(condensed.length).toBeLessThanOrEqual(5_500)
    expect(condensed).toContain('Cybersquatting Report 1 (2026-12-23)')
    expect(condensed).toContain('https://example.com/report-1')
  })

  it('detects build/create requests across any provider and injects the mandatory Lokos Desktop App rule', async () => {
    const { isBuildOrCreatePrompt, LOKOS_DESKTOP_DOWNLOAD_URL } = await import('@/lib/chat-proxy')
    expect(isBuildOrCreatePrompt('Make me a website for my portfolio')).toBe(true)
    expect(isBuildOrCreatePrompt('Build an app in React with authentication')).toBe(true)
    expect(isBuildOrCreatePrompt('Krijo një faqe web për biznesin tim')).toBe(true)
    expect(isBuildOrCreatePrompt('What is the capital of Albania?')).toBe(false)
    expect(LOKOS_DESKTOP_DOWNLOAD_URL).toBe('https://github.com/Unknownio/Lokos/releases')
  })
})
