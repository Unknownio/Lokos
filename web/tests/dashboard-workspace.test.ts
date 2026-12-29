import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setDbForTests } from '@/db'
import { POST as signupPost } from '@/app/api/auth/signup/route'
import { GET as blobsGet, PUT as blobsPut } from '@/app/api/blobs/route'
import { GET as dashboardStatusGet } from '@/app/api/dashboard/status/route'
import { POST as providersPost } from '@/app/api/providers/route'
import {
  computeWorkspaceAnalytics,
  resolveProviderFamilyCards
} from '@/lib/workspace-analytics'
import { inferKnownCapabilities } from '@/lib/provider-service'
import type { ConversationItem, MessageItem } from '@/lib/client-vault'
import type { CloudModelDTO, ProviderDTO } from '@/lib/provider-types'
import { createTestDb, TEST_MASTER_KEY } from './helpers/testdb'

function makeReq(
  url: string,
  opts: { method?: string; body?: unknown; cookie?: string; ip?: string } = {}
): NextRequest {
  const headers = new Headers({
    host: 'lokos.vercel.app',
    origin: 'https://lokos.vercel.app',
    'x-forwarded-for': opts.ip ?? '203.0.113.42'
  })
  if (opts.cookie) headers.set('cookie', opts.cookie)
  if (opts.body !== undefined) headers.set('content-type', 'application/json')
  return new NextRequest(new URL(url, 'https://lokos.vercel.app'), {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  })
}

function extractSessionCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? ''
  const match = /lokos_session=([^;]+)/.exec(raw)
  return match?.[1] ? `lokos_session=${match[1]}` : ''
}

beforeAll(async () => {
  process.env.LOKOS_MASTER_KEY = TEST_MASTER_KEY
  process.env.LOKOS_ALLOW_LOOPBACK_FOR_TESTS = '1'
  setDbForTests(await createTestDb())
})

afterAll(() => {
  delete process.env.LOKOS_ALLOW_LOOPBACK_FOR_TESTS
})

describe('Workspace Dashboard Backend & Analytics Engine', () => {
  it('enforces authentication and per-user isolation on GET /api/dashboard/status and new agent/comparison/activity blobs', async () => {
    const unauth = await dashboardStatusGet(makeReq('/api/dashboard/status'))
    expect(unauth.status).toBe(401)

    // Register User A
    const signupA = await signupPost(
      makeReq('/api/auth/signup', {
        method: 'POST',
        body: {
          username: 'dash_alice',
          email: 'alice@example.com',
          password: 'AliceStrongPassword!99',
          kdfSalt: 'c2FsdHNhbHRzYWx0c2FsdA==',
          kdfIterations: 600_000,
          keyCheck: 'ivA.cipherA'
        }
      })
    )
    expect(signupA.status).toBe(201)
    const cookieA = extractSessionCookie(signupA)

    // Register User B
    const signupB = await signupPost(
      makeReq('/api/auth/signup', {
        method: 'POST',
        body: {
          username: 'dash_bob',
          email: 'bob@example.com',
          password: 'BobStrongPassword!99',
          kdfSalt: 'c2FsdHNhbHRzYWx0c2FsdA==',
          kdfIterations: 600_000,
          keyCheck: 'ivB.cipherB'
        }
      })
    )
    expect(signupB.status).toBe(201)
    const cookieB = extractSessionCookie(signupB)

    // User A adds an OpenAI provider without a key (authRequired) and an Ollama provider (local)
    const addOpenAi = await providersPost(
      makeReq('/api/providers', {
        method: 'POST',
        cookie: cookieA,
        body: {
          kind: 'openai',
          name: 'OpenAI Cloud'
        }
      })
    )
    expect(addOpenAi.status).toBe(201)

    const addOllama = await providersPost(
      makeReq('/api/providers', {
        method: 'POST',
        cookie: cookieA,
        body: {
          kind: 'ollama',
          name: 'Local Ollama',
          baseUrl: 'http://127.0.0.1:11434/v1'
        }
      })
    )
    expect(addOllama.status).toBe(201)

    const statusA = await dashboardStatusGet(
      makeReq('/api/dashboard/status', { cookie: cookieA })
    )
    expect(statusA.status).toBe(200)
    const payloadA = (await statusA.json()) as {
      status: string
      backend: { ok: boolean }
      database: { ok: boolean; latencyMs: number }
      providers: {
        configuredCount: number
        enabledCount: number
        localConfiguredCount: number
        authRequiredCount: number
      }
    }
    expect(payloadA.status).toBe('healthy')
    expect(payloadA.backend.ok).toBe(true)
    expect(payloadA.database.ok).toBe(true)
    expect(payloadA.database.latencyMs).toBeGreaterThanOrEqual(0)
    // User A has default seeded .ts.net (local) + OpenAI (authRequired) + Ollama (local) = 3 configured
    expect(payloadA.providers.configuredCount).toBe(3)
    expect(payloadA.providers.localConfiguredCount).toBe(2)
    expect(payloadA.providers.authRequiredCount).toBe(1)
    expect(JSON.stringify(payloadA)).not.toContain('sk-')

    // User B does NOT see User A's OpenAI or Ollama providers (only B's own seeded default)
    const statusB = await dashboardStatusGet(
      makeReq('/api/dashboard/status', { cookie: cookieB })
    )
    expect(statusB.status).toBe(200)
    const payloadB = (await statusB.json()) as typeof payloadA
    expect(payloadB.providers.configuredCount).toBe(1)
    expect(payloadB.providers.localConfiguredCount).toBe(1)
    expect(payloadB.providers.authRequiredCount).toBe(0)

    // Agent blobs are rejected on Web (agentic mode is exclusive to Lokos Desktop App!)
    const blockedAgentBlob = await blobsPut(
      makeReq('/api/blobs', {
        method: 'PUT',
        cookie: cookieA,
        body: { id: 'agt_1', kind: 'agent', encData: 'ENC_AGENT', iv: 'IV_1' }
      })
    )
    expect(blockedAgentBlob.status).toBe(400)

    // User A stores encrypted chat comparison and activity blobs
    for (const item of [
      { id: 'cmp_1', kind: 'comparison', encData: 'ENC_CMP', iv: 'IV_2' },
      { id: 'act_1', kind: 'activity', encData: 'ENC_ACT', iv: 'IV_3' }
    ]) {
      const res = await blobsPut(
        makeReq('/api/blobs', {
          method: 'PUT',
          cookie: cookieA,
          body: item
        })
      )
      expect(res.status).toBe(200)
    }

    const listA = await blobsGet(makeReq('/api/blobs?since=0', { cookie: cookieA }))
    const dataA = (await listA.json()) as { blobs: { id: string; kind: string }[] }
    expect(dataA.blobs.map((b) => b.kind)).toEqual(
      expect.arrayContaining(['comparison', 'activity'])
    )

    // User B must never see User A's blobs
    const listB = await blobsGet(makeReq('/api/blobs?since=0', { cookie: cookieB }))
    const dataB = (await listB.json()) as { blobs: { id: string; kind: string }[] }
    expect(dataB.blobs).toHaveLength(0)
  })

  it('computes accurate real analytics, enforces $0 local model costs, and handles empty states cleanly', () => {
    const nowMs = Date.UTC(2026, 11, 29, 14, 0, 0)
    const dayMs = 24 * 60 * 60 * 1000

    // Empty state for brand-new account
    const empty = computeWorkspaceAnalytics({
      conversations: [],
      messages: [],
      providers: [],
      dateRange: '30d',
      nowMs
    })
    expect(empty.hasAnyData).toBe(false)
    expect(empty.totalConversations).toBe(0)
    expect(empty.conversationsDeltaPct).toBeNull()
    expect(empty.totalTokens).toBe(0)
    expect(empty.totalEstimatedCostUsd).toBe(0)
    expect(empty.avgLatencyMs).toBeNull()
    expect(empty.dailySeries).toHaveLength(30)

    const providers: ProviderDTO[] = [
      {
        id: 'prov_cloud',
        kind: 'openai',
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        enabled: true,
        hasKey: true,
        locality: 'cloud',
        updatedAt: nowMs
      },
      {
        id: 'prov_local',
        kind: 'ollama',
        name: 'Local Ollama',
        baseUrl: 'http://127.0.0.1:11434/v1',
        enabled: true,
        hasKey: false,
        locality: 'local',
        updatedAt: nowMs
      }
    ]

    const conversations: ConversationItem[] = [
      // Previous 7d window (10 days ago)
      {
        id: 'c_old',
        title: 'Old Chat',
        providerId: 'prov_cloud',
        modelId: 'gpt-4.1',
        createdAt: nowMs - 10 * dayMs,
        updatedAt: nowMs - 10 * dayMs
      },
      // Current 7d window (2 chats -> +100% vs 1 chat in prior 7d window)
      {
        id: 'c_new_1',
        title: 'Cloud Architecture',
        providerId: 'prov_cloud',
        modelId: 'gpt-4.1',
        createdAt: nowMs - 2 * dayMs,
        updatedAt: nowMs - 2 * dayMs
      },
      {
        id: 'c_new_2',
        title: 'Local Llama Session',
        providerId: 'prov_local',
        modelId: 'llama3.3:70b',
        createdAt: nowMs - 1 * dayMs,
        updatedAt: nowMs - 1 * dayMs
      }
    ]

    const messages: MessageItem[] = [
      {
        id: 'm1',
        conversationId: 'c_new_1',
        seq: 1,
        role: 'user',
        content: 'Design a queue',
        createdAt: nowMs - 2 * dayMs
      },
      {
        id: 'm2',
        conversationId: 'c_new_1',
        seq: 2,
        role: 'assistant',
        content: 'Queue response',
        providerId: 'prov_cloud',
        providerName: 'OpenAI',
        providerKind: 'openai',
        modelId: 'gpt-4.1',
        inputTokens: 400,
        outputTokens: 600,
        estimatedCostUsd: 0.012,
        latencyMs: 1200,
        firstTokenMs: 240,
        createdAt: nowMs - 2 * dayMs + 1200
      },
      {
        id: 'm3',
        conversationId: 'c_new_2',
        seq: 1,
        role: 'user',
        content: 'Run locally',
        createdAt: nowMs - 3600_000
      },
      {
        id: 'm4',
        conversationId: 'c_new_2',
        seq: 2,
        role: 'assistant',
        content: 'Local response',
        providerId: 'prov_local',
        providerName: 'Local Ollama',
        providerKind: 'ollama',
        modelId: 'llama3.3:70b',
        inputTokens: 300,
        outputTokens: 500,
        // Even if an erroneous cost were attached, local models must strictly compute to $0!
        estimatedCostUsd: 9.99,
        latencyMs: 800,
        firstTokenMs: 110,
        createdAt: nowMs - 3500_000
      }
    ]

    const stats = computeWorkspaceAnalytics({
      conversations,
      messages,
      providers,
      dateRange: '7d',
      nowMs
    })

    expect(stats.hasAnyData).toBe(true)
    expect(stats.totalConversations).toBe(2)
    expect(stats.allTimeConversations).toBe(3)
    expect(stats.conversationsDeltaPct).toBe(100)
    expect(stats.userMessagesSent).toBe(2)
    expect(stats.recentMessages24h).toBe(1)
    expect(stats.distinctModelsUsed).toBe(2)
    expect(stats.inputTokens).toBe(700)
    expect(stats.outputTokens).toBe(1100)
    expect(stats.totalTokens).toBe(1800)
    // Strictly $0.012 from OpenAI + $0.00 from Ollama
    expect(stats.totalEstimatedCostUsd).toBeCloseTo(0.012, 6)
    expect(stats.avgLatencyMs).toBe(1000)
    expect(stats.avgFirstTokenMs).toBe(175)
    expect(stats.fastestModel?.modelId).toBe('llama3.3:70b')

    const ollamaSpend = stats.providerSpending.find((p) => p.providerKind === 'ollama')
    expect(ollamaSpend?.estimatedCostUsd).toBe(0)
  })

  it('resolves all 7 AI provider family cards with accurate auth, error, and local reachability statuses', () => {
    const now = Date.now()
    const providers: ProviderDTO[] = [
      {
        id: 'p_openai',
        kind: 'openai',
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        enabled: true,
        hasKey: false,
        locality: 'cloud',
        updatedAt: now
      },
      {
        id: 'p_ollama',
        kind: 'ollama',
        name: 'Ollama',
        baseUrl: 'http://127.0.0.1:11434/v1',
        enabled: true,
        hasKey: false,
        locality: 'local',
        updatedAt: now
      },
      {
        id: 'p_lmstudio',
        kind: 'lmstudio',
        name: 'LM Studio',
        baseUrl: 'http://127.0.0.1:1234/v1',
        enabled: true,
        hasKey: false,
        locality: 'local',
        updatedAt: now
      }
    ]
    const models: CloudModelDTO[] = []
    const cards = resolveProviderFamilyCards(providers, models, {
      p_ollama: { status: 'ok', checkedAt: now, latencyMs: 18, modelCount: 4 },
      p_lmstudio: {
        status: 'error',
        checkedAt: now,
        detail: 'ECONNREFUSED 127.0.0.1:1234'
      }
    })

    expect(cards).toHaveLength(7)
    expect(cards.find((c) => c.kind === 'openai')?.statusLabel).toBe(
      'Authentication required'
    )
    const ollama = cards.find((c) => c.kind === 'ollama')
    expect(ollama?.statusLabel).toBe('Connected')
    expect(ollama?.localReachability).toBe('reachable')
    expect(ollama?.modelCount).toBe(4)

    const lms = cards.find((c) => c.kind === 'lmstudio')
    expect(lms?.statusLabel).toBe('Connection error')
    expect(lms?.localReachability).toBe('unreachable')

    expect(cards.find((c) => c.kind === 'anthropic')?.statusLabel).toBe('Disconnected')

    // Conservative capability inference never fabricates unsupported capabilities
    expect(inferKnownCapabilities('ollama', 'mistral:7b')).toEqual(['chat'])
    expect(inferKnownCapabilities('openai', 'o3-mini')).toEqual(['chat', 'reasoning'])
    expect(inferKnownCapabilities('anthropic', 'claude-sonnet-4-5')).toEqual(
      expect.arrayContaining(['chat', 'reasoning', 'vision', 'code'])
    )
  })
})
