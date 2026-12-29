import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setDbForTests } from '@/db'
import { POST as signupPost } from '@/app/api/auth/signup/route'
import { POST as chatPost } from '@/app/api/chat/route'
import { GET as policyGet, PUT as policyPut } from '@/app/api/model-policy/route'
import { GET as providerModelsGet } from '@/app/api/providers/[id]/models/route'
import { POST as providersPost } from '@/app/api/providers/route'
import {
  classifyWebModel,
  extractModelParameterBillions,
  isCodingOnlyDesktopModel,
  isLargeModel
} from '@/lib/web-model-policy'
import { createTestDb, TEST_MASTER_KEY } from './helpers/testdb'

function makeReq(
  url: string,
  opts: { method?: string; body?: unknown; cookie?: string; ip?: string } = {}
): NextRequest {
  const headers = new Headers({
    host: 'lokos.vercel.app',
    origin: 'https://lokos.vercel.app',
    'x-forwarded-for': opts.ip ?? '203.0.113.77'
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

describe('Web Model Policy: Default Small Models, Desktop-Only Coding Models & Admin Governance', () => {
  let server: ReturnType<typeof createServer>
  let origin = ''

  beforeAll(async () => {
    process.env.LOKOS_MASTER_KEY = TEST_MASTER_KEY
    process.env.LOKOS_ALLOW_LOOPBACK_FOR_TESTS = '1'
    setDbForTests(await createTestDb())

    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              // Small models (<= 12B or mini/flash)
              { id: 'llama3.2:3b', name: 'Llama 3.2 3B' },
              { id: 'qwen2.5:7b', name: 'Qwen 2.5 7B' },
              { id: 'gpt-4o-mini', name: 'GPT-4o Mini' },
              // Big models (> 12B or flagship)
              { id: 'qwen2.5:32b', name: 'Qwen 2.5 32B' },
              { id: 'llama3.3:70b', name: 'Llama 3.3 70B' },
              { id: 'gpt-4.1', name: 'GPT-4.1' },
              // Dedicated coding models (Desktop App ONLY!)
              { id: 'qwen2.5-coder:7b', name: 'Qwen 2.5 Coder 7B' },
              { id: 'codestral:22b', name: 'Codestral 22B' },
              { id: 'deepseek-coder:6.7b', name: 'DeepSeek Coder 6.7B' }
            ]
          })
        )
        return
      }

      if (req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: 'Allowed model reply' } }],
            usage: { prompt_tokens: 10, completion_tokens: 4 }
          })}\n\n`
        )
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
    delete process.env.LOKOS_ALLOW_LOOPBACK_FOR_TESTS
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('accurately classifies smaller models, big models, and Desktop-only coding models', () => {
    // Parameter parsing
    expect(extractModelParameterBillions('smollm2:360m')).toBeCloseTo(0.36, 2)
    expect(extractModelParameterBillions('llama3.2:3b')).toBe(3)
    expect(extractModelParameterBillions('qwen2.5:7b-instruct-q4_K_M')).toBe(7)
    expect(extractModelParameterBillions('gemma3:12b')).toBe(12)
    expect(extractModelParameterBillions('qwen2.5:32b')).toBe(32)
    expect(extractModelParameterBillions('mixtral-8x7b-instruct')).toBe(56)

    // Coding models (always Desktop App exclusive, even when <= 7B!)
    expect(isCodingOnlyDesktopModel('qwen2.5-coder:7b')).toBe(true)
    expect(isCodingOnlyDesktopModel('qwen/qwen3-coder:free')).toBe(true)
    expect(isCodingOnlyDesktopModel('mistralai/codestral-2501')).toBe(true)
    expect(isCodingOnlyDesktopModel('deepseek-coder-v2')).toBe(true)
    expect(isCodingOnlyDesktopModel('codellama:7b')).toBe(true)
    expect(isCodingOnlyDesktopModel('starcoder2:3b')).toBe(true)
    expect(isCodingOnlyDesktopModel('devstral-small')).toBe(true)
    expect(isCodingOnlyDesktopModel('gpt-5-codex')).toBe(true)
    expect(classifyWebModel({ modelId: 'qwen2.5-coder:7b' })).toBe('coding_desktop_only')

    // Small general models (load by default on Web)
    expect(isCodingOnlyDesktopModel('qwen2.5:7b')).toBe(false)
    expect(isLargeModel({ modelId: 'llama3.2:3b' })).toBe(false)
    expect(isLargeModel({ modelId: 'qwen2.5:7b' })).toBe(false)
    expect(isLargeModel({ modelId: 'gemma3:12b' })).toBe(false)
    expect(isLargeModel({ modelId: 'gpt-4o-mini' })).toBe(false)
    expect(isLargeModel({ modelId: 'gpt-4.1-nano' })).toBe(false)
    expect(isLargeModel({ modelId: 'o3-mini' })).toBe(false)
    expect(isLargeModel({ modelId: 'gemini-2.5-flash' })).toBe(false)
    expect(isLargeModel({ modelId: 'claude-3-5-haiku-latest' })).toBe(false)
    expect(isLargeModel({ modelId: 'deepseek-r1-distill-qwen-7b' })).toBe(false)

    // Big models (avoided on Web by default)
    expect(isLargeModel({ modelId: 'qwen2.5:14b' })).toBe(true)
    expect(isLargeModel({ modelId: 'qwen2.5:32b' })).toBe(true)
    expect(isLargeModel({ modelId: 'llama3.3:70b' })).toBe(true)
    expect(isLargeModel({ modelId: 'llama3.3' })).toBe(true)
    expect(isLargeModel({ modelId: 'gpt-4.1' })).toBe(true)
    expect(isLargeModel({ modelId: 'gpt-4o' })).toBe(true)
    expect(isLargeModel({ modelId: 'o3' })).toBe(true)
    expect(isLargeModel({ modelId: 'gemini-2.5-pro' })).toBe(true)
    expect(isLargeModel({ modelId: 'claude-opus-4-5' })).toBe(true)
    expect(isLargeModel({ modelId: 'claude-sonnet-4-5' })).toBe(true)
    expect(isLargeModel({ modelId: 'deepseek/deepseek-r1' })).toBe(true)
  })

  it('grants admin to initial user, blocks non-admins, loads only small models by default, supports admin all/specific modes, and always keeps coding models Desktop-only', async () => {
    // 1. First user registers -> becomes Admin
    const adminSignup = await signupPost(
      makeReq('/api/auth/signup', {
        method: 'POST',
        body: {
          username: 'founder_user',
          password: 'FounderPassword!123',
          kdfSalt: 'c2FsdHNhbHRzYWx0c2FsdA==',
          kdfIterations: 600_000,
          keyCheck: 'iv12345.ciphercheck1'
        }
      })
    )
    expect(adminSignup.status).toBe(201)
    const adminCookie = extractSessionCookie(adminSignup)
    const adminBody = (await adminSignup.json()) as { user: { isAdmin: boolean } }
    expect(adminBody.user.isAdmin).toBe(true)

    // 2. Second user registers -> regular non-admin user
    const memberSignup = await signupPost(
      makeReq('/api/auth/signup', {
        method: 'POST',
        body: {
          username: 'regular_member',
          password: 'MemberPassword!123',
          kdfSalt: 'c2FsdHNhbHRzYWx0c2FsdA==',
          kdfIterations: 600_000,
          keyCheck: 'iv12345.ciphercheck2'
        }
      })
    )
    expect(memberSignup.status).toBe(201)
    const memberCookie = extractSessionCookie(memberSignup)
    const memberBody = (await memberSignup.json()) as { user: { isAdmin: boolean } }
    expect(memberBody.user.isAdmin).toBe(false)

    // Non-admin cannot change Web Model Policy
    const forbiddenPut = await policyPut(
      makeReq('/api/model-policy', {
        method: 'PUT',
        cookie: memberCookie,
        body: { mode: 'all' }
      })
    )
    expect(forbiddenPut.status).toBe(403)

    // Member connects mock gateway containing small, big, and coding models
    const createProv = await providersPost(
      makeReq('/api/providers', {
        method: 'POST',
        cookie: memberCookie,
        body: {
          kind: 'openai-compatible',
          name: 'Gateway',
          baseUrl: `${origin}/v1`
        }
      })
    )
    expect(createProv.status).toBe(201)
    const { provider } = (await createProv.json()) as { provider: { id: string } }

    // 3. DEFAULT MODE ('small_only'): only smaller models load; big & coding models hidden
    const defaultPolicyRes = await policyGet(
      makeReq('/api/model-policy', { cookie: memberCookie })
    )
    expect(((await defaultPolicyRes.json()) as { policy: { mode: string } }).policy.mode).toBe(
      'small_only'
    )

    const smallRes = await providerModelsGet(
      makeReq(`/api/providers/${provider.id}/models?includeCatalog=1`, {
        cookie: memberCookie
      }),
      { params: Promise.resolve({ id: provider.id }) }
    )
    const smallJson = (await smallRes.json()) as {
      models: { modelId: string }[]
      hiddenCodingCount: number
      hiddenByPolicyCount: number
      adminCatalog?: unknown[]
    }
    expect(smallJson.models.map((m) => m.modelId)).toEqual([
      'llama3.2:3b',
      'qwen2.5:7b',
      'gpt-4o-mini'
    ])
    expect(smallJson.hiddenCodingCount).toBe(3)
    expect(smallJson.hiddenByPolicyCount).toBe(3)
    // Non-admin does NOT receive adminCatalog even if ?includeCatalog=1 was requested
    expect(smallJson.adminCatalog).toBeUndefined()

    // Direct /api/chat attempt with coding model or big model is blocked with 403
    const blockedCodingChat = await chatPost(
      makeReq('/api/chat', {
        method: 'POST',
        cookie: memberCookie,
        body: {
          providerId: provider.id,
          modelId: 'qwen2.5-coder:7b',
          messages: [{ role: 'user', content: 'Write code' }]
        }
      })
    )
    expect(blockedCodingChat.status).toBe(403)
    expect(await blockedCodingChat.text()).toContain('Lokos Desktop App')

    const blockedBigChat = await chatPost(
      makeReq('/api/chat', {
        method: 'POST',
        cookie: memberCookie,
        body: {
          providerId: provider.id,
          modelId: 'llama3.3:70b',
          messages: [{ role: 'user', content: 'Hello' }]
        }
      })
    )
    expect(blockedBigChat.status).toBe(403)

    // Small model chat succeeds
    const allowedSmallChat = await chatPost(
      makeReq('/api/chat', {
        method: 'POST',
        cookie: memberCookie,
        body: {
          providerId: provider.id,
          modelId: 'qwen2.5:7b',
          messages: [{ role: 'user', content: 'Hello' }]
        }
      })
    )
    expect(allowedSmallChat.status).toBe(200)

    // 4. ADMIN SWITCHES TO 'all': all small + big non-coding models load, coding models STILL Desktop-only!
    const setAllRes = await policyPut(
      makeReq('/api/model-policy', {
        method: 'PUT',
        cookie: adminCookie,
        body: { mode: 'all' }
      })
    )
    expect(setAllRes.status).toBe(200)

    const allRes = await providerModelsGet(
      makeReq(`/api/providers/${provider.id}/models`, { cookie: memberCookie }),
      { params: Promise.resolve({ id: provider.id }) }
    )
    const allJson = (await allRes.json()) as {
      models: { modelId: string }[]
      hiddenCodingCount: number
    }
    expect(allJson.models.map((m) => m.modelId)).toEqual([
      'llama3.2:3b',
      'qwen2.5:7b',
      'gpt-4o-mini',
      'qwen2.5:32b',
      'llama3.3:70b',
      'gpt-4.1'
    ])
    expect(allJson.hiddenCodingCount).toBe(3)

    // Coding model STILL blocked on /api/chat even when mode === 'all'
    const stillBlockedCoding = await chatPost(
      makeReq('/api/chat', {
        method: 'POST',
        cookie: memberCookie,
        body: {
          providerId: provider.id,
          modelId: 'codestral:22b',
          messages: [{ role: 'user', content: 'Write Rust' }]
        }
      })
    )
    expect(stillBlockedCoding.status).toBe(403)

    // 5. ADMIN SWITCHES TO 'specific': only admin-chosen non-coding models load (coding models stripped!)
    const setSpecificRes = await policyPut(
      makeReq('/api/model-policy', {
        method: 'PUT',
        cookie: adminCookie,
        body: {
          mode: 'specific',
          allowedModels: ['qwen2.5:32b', 'llama3.2:3b', 'qwen2.5-coder:7b']
        }
      })
    )
    expect(setSpecificRes.status).toBe(200)
    const savedSpecific = (await setSpecificRes.json()) as {
      policy: { mode: string; allowedModels: string[] }
    }
    // Coding model was stripped automatically!
    expect(savedSpecific.policy.allowedModels).toEqual(['qwen2.5:32b', 'llama3.2:3b'])

    const specModelsRes = await providerModelsGet(
      makeReq(`/api/providers/${provider.id}/models`, { cookie: memberCookie }),
      { params: Promise.resolve({ id: provider.id }) }
    )
    const specModelsJson = (await specModelsRes.json()) as {
      models: { modelId: string }[]
    }
    expect(specModelsJson.models.map((m) => m.modelId)).toEqual([
      'llama3.2:3b',
      'qwen2.5:32b'
    ])

    // Unlisted small model is now blocked, while approved specific 32B model succeeds!
    const unlistedChat = await chatPost(
      makeReq('/api/chat', {
        method: 'POST',
        cookie: memberCookie,
        body: {
          providerId: provider.id,
          modelId: 'qwen2.5:7b',
          messages: [{ role: 'user', content: 'Hi' }]
        }
      })
    )
    expect(unlistedChat.status).toBe(403)

    const approvedSpecificChat = await chatPost(
      makeReq('/api/chat', {
        method: 'POST',
        cookie: memberCookie,
        body: {
          providerId: provider.id,
          modelId: 'qwen2.5:32b',
          messages: [{ role: 'user', content: 'Hi' }]
        }
      })
    )
    expect(approvedSpecificChat.status).toBe(200)
  })
})
