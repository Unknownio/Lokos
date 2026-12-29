import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it } from 'vitest'
import { setDbForTests } from '@/db'
import { POST as changePasswordPost } from '@/app/api/auth/change-password/route'
import { DELETE as revokeDeviceDelete } from '@/app/api/auth/devices/[id]/route'
import { GET as devicesGet } from '@/app/api/auth/devices/route'
import { POST as loginPost } from '@/app/api/auth/login/route'
import { POST as logoutPost } from '@/app/api/auth/logout/route'
import { GET as meGet } from '@/app/api/auth/me/route'
import { POST as signupPost } from '@/app/api/auth/signup/route'
import { DELETE as blobDelete } from '@/app/api/blobs/[id]/route'
import { GET as blobsGet, PUT as blobsPut } from '@/app/api/blobs/route'
import { createTestDb, TEST_MASTER_KEY } from './helpers/testdb'

function makeReq(
  url: string,
  opts: { method?: string; body?: unknown; cookie?: string; origin?: string; ip?: string } = {}
): NextRequest {
  const headers = new Headers({
    host: 'lokos.vercel.app',
    origin: opts.origin ?? 'https://lokos.vercel.app',
    'x-forwarded-for': opts.ip ?? '203.0.113.10'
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
  setDbForTests(await createTestDb())
})

describe('HTTP Route Handlers: /api/auth/* and /api/blobs/*', () => {
  it('completes full signup -> login -> session cookie -> blob sync -> device revoke -> password re-encrypt -> logout flow and blocks CSRF', async () => {
    const signupRes = await signupPost(
      makeReq('/api/auth/signup', {
        method: 'POST',
        body: {
          password: 'super-secret-recovery-pw',
          kdfSalt: 'c2FsdHNhbHRzYWx0c2FsdA==',
          kdfIterations: 600_000,
          keyCheck: 'iv123.ciphercheck456'
        }
      })
    )
    expect(signupRes.status).toBe(201)
    const { accountCode } = (await signupRes.json()) as { accountCode: string }
    expect(accountCode).toMatch(/^LKS-/)

    // Cross-origin CSRF attempt is rejected with 403
    const csrfRes = await loginPost(
      makeReq('/api/auth/login', {
        method: 'POST',
        origin: 'https://evil.example',
        body: { accountCode, password: 'super-secret-recovery-pw' }
      })
    )
    expect(csrfRes.status).toBe(403)

    // Login device 1 & device 2
    const login1 = await loginPost(
      makeReq('/api/auth/login', {
        method: 'POST',
        body: { accountCode, password: 'super-secret-recovery-pw', deviceLabel: 'Android Chrome' }
      })
    )
    expect(login1.status).toBe(200)
    const cookie1 = extractSessionCookie(login1)
    expect(cookie1).toContain('lokos_session=')

    const login2 = await loginPost(
      makeReq('/api/auth/login', {
        method: 'POST',
        body: { accountCode, password: 'super-secret-recovery-pw', deviceLabel: 'iPhone Safari' }
      })
    )
    const cookie2 = extractSessionCookie(login2)

    const meRes = await meGet(makeReq('/api/auth/me', { cookie: cookie1 }))
    expect(meRes.status).toBe(200)

    // Upload encrypted blob & fetch delta
    const putRes = await blobsPut(
      makeReq('/api/blobs', {
        method: 'PUT',
        cookie: cookie1,
        body: { id: 'conv_1', kind: 'conversation', encData: 'CIPHERTEXT_V1', iv: 'IV_V1' }
      })
    )
    expect(putRes.status).toBe(200)

    const listRes = await blobsGet(makeReq('/api/blobs?kind=conversation', { cookie: cookie2 }))
    const listed = (await listRes.json()) as { blobs: { id: string; encData: string }[] }
    expect(listed.blobs).toHaveLength(1)
    expect(listed.blobs[0]?.encData).toBe('CIPHERTEXT_V1')

    // List devices (1 from signup + 2 explicit device logins = 3) and revoke iPhone Safari
    const devRes = await devicesGet(makeReq('/api/auth/devices', { cookie: cookie1 }))
    const { devices } = (await devRes.json()) as {
      devices: { id: string; current: boolean; deviceLabel: string }[]
    }
    expect(devices).toHaveLength(3)
    const other = devices.find((d) => d.deviceLabel === 'iPhone Safari')!
    const revRes = await revokeDeviceDelete(
      makeReq(`/api/auth/devices/${other.id}`, { method: 'DELETE', cookie: cookie1 }),
      { params: Promise.resolve({ id: other.id }) }
    )
    expect(revRes.status).toBe(200)
    expect((await meGet(makeReq('/api/auth/me', { cookie: cookie2 }))).status).toBe(401)

    // Change recovery password with re-encrypted blobs
    const chpwRes = await changePasswordPost(
      makeReq('/api/auth/change-password', {
        method: 'POST',
        cookie: cookie1,
        body: {
          currentPassword: 'super-secret-recovery-pw',
          newPassword: 'updated-recovery-password-2',
          kdfSalt: 'bmV3c2FsdG5ld3NhbHQ=',
          kdfIterations: 600_000,
          keyCheck: 'newiv.newciphercheck',
          blobs: [{ id: 'conv_1', encData: 'CIPHERTEXT_V2', iv: 'IV_V2' }]
        }
      })
    )
    expect(chpwRes.status).toBe(200)

    // Delete blob (tombstone) & logout
    const delRes = await blobDelete(
      makeReq('/api/blobs/conv_1', { method: 'DELETE', cookie: cookie1 }),
      { params: Promise.resolve({ id: 'conv_1' }) }
    )
    expect(delRes.status).toBe(200)

    const outRes = await logoutPost(makeReq('/api/auth/logout', { method: 'POST', cookie: cookie1 }))
    expect(outRes.status).toBe(200)
    expect((await meGet(makeReq('/api/auth/me', { cookie: cookie1 }))).status).toBe(401)
  })
})
