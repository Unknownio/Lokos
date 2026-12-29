import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it } from 'vitest'
import { setDbForTests } from '@/db'
import { PATCH as profilePatch } from '@/app/api/account/profile/route'
import { DELETE as accountDelete } from '@/app/api/account/route'
import { GET as checkUsernameGet } from '@/app/api/auth/check-username/route'
import { POST as loginPost } from '@/app/api/auth/login/route'
import { POST as logoutPost } from '@/app/api/auth/logout/route'
import { GET as meGet } from '@/app/api/auth/me/route'
import { POST as resetPasswordPost } from '@/app/api/auth/reset-password/route'
import { POST as signupPost } from '@/app/api/auth/signup/route'
import { GET as blobsGet, PUT as blobsPut } from '@/app/api/blobs/route'
import { PATCH as providerPatch } from '@/app/api/providers/[id]/route'
import { GET as providersGet, POST as providersPost } from '@/app/api/providers/route'
import { evaluatePasswordStrength } from '@/components/AuthPages'
import { createTestDb, TEST_MASTER_KEY } from './helpers/testdb'

function makeReq(
  url: string,
  opts: { method?: string; body?: unknown; cookie?: string; ip?: string } = {}
): NextRequest {
  const headers = new Headers({
    host: 'lokos-ai.vercel.app',
    origin: 'https://lokos-ai.vercel.app',
    'x-forwarded-for': opts.ip ?? '198.51.100.77'
  })
  if (opts.cookie) headers.set('cookie', opts.cookie)
  if (opts.body !== undefined) headers.set('content-type', 'application/json')
  return new NextRequest(new URL(url, 'https://lokos-ai.vercel.app'), {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  })
}

function extractSessionCookie(res: Response): { cookie: string; rawSetCookie: string } {
  const raw = res.headers.get('set-cookie') ?? ''
  const match = /lokos_session=([^;]+)/.exec(raw)
  return {
    cookie: match?.[1] ? `lokos_session=${match[1]}` : '',
    rawSetCookie: raw
  }
}

const SAMPLE_AVATAR =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

beforeAll(async () => {
  process.env.LOKOS_MASTER_KEY = TEST_MASTER_KEY
  setDbForTests(await createTestDb())
})

describe('SaaS Platform Auth, Unique Usernames, Account Settings & Strict Ownership Isolation', () => {
  it('validates username availability, registers with immediate session, blocks duplicates, and supports username/email login + Remember Me', async () => {
    // Password strength helper scoring
    expect(evaluatePasswordStrength('short').score).toBe(1)
    expect(evaluatePasswordStrength('StrongPass2026!').score).toBe(4)

    // Reserved & short usernames are rejected
    const resReserved = await checkUsernameGet(
      makeReq('/api/auth/check-username?username=admin')
    )
    expect(await resReserved.json()).toMatchObject({ available: false })

    const resAvail = await checkUsernameGet(
      makeReq('/api/auth/check-username?username=Luni_Dev')
    )
    expect(await resAvail.json()).toEqual({ available: true, normalized: 'luni_dev' })

    // Register User A with username, email, and password -> receives immediate HttpOnly session cookie
    const regA = await signupPost(
      makeReq('/api/auth/signup', {
        method: 'POST',
        body: {
          username: 'Luni_Dev',
          email: 'luni@example.com',
          password: 'StrongPassword123!',
          kdfSalt: 'c2FsdHNhbHRzYWx0c2FsdA==',
          kdfIterations: 600_000,
          keyCheck: 'iv123.ciphercheck456',
          rememberMe: true,
          deviceLabel: 'Windows · Chrome'
        }
      })
    )
    expect(regA.status).toBe(201)
    const regAData = (await regA.json()) as {
      accountCode: string
      userId: string
      username: string
      email: string
    }
    expect(regAData.username).toBe('luni_dev')
    expect(regAData.email).toBe('luni@example.com')
    const { cookie: cookieA, rawSetCookie: rawA } = extractSessionCookie(regA)
    expect(cookieA).toContain('lokos_session=')
    expect(rawA.toLowerCase()).toContain('max-age=')

    // Duplicate username (even different casing) is blocked with 409
    const dupUser = await signupPost(
      makeReq('/api/auth/signup', {
        method: 'POST',
        body: {
          username: 'LUNI_DEV',
          email: 'other@example.com',
          password: 'StrongPassword123!',
          kdfSalt: 'c2FsdHNhbHRzYWx0c2FsdA==',
          kdfIterations: 600_000,
          keyCheck: 'iv123.ciphercheck456'
        }
      })
    )
    expect(dupUser.status).toBe(409)

    // Availability check now reports taken
    const resTaken = await checkUsernameGet(
      makeReq('/api/auth/check-username?username=luni_dev')
    )
    expect(await resTaken.json()).toMatchObject({ available: false })

    // Session persistence check via /api/auth/me
    const meA = await meGet(makeReq('/api/auth/me', { cookie: cookieA }))
    expect(meA.status).toBe(200)
    const meAData = (await meA.json()) as {
      user: { username: string; email: string; createdAt: number }
    }
    expect(meAData.user.username).toBe('luni_dev')
    expect(meAData.user.email).toBe('luni@example.com')
    expect(typeof meAData.user.createdAt).toBe('number')

    // Login via username with rememberMe: false omits Max-Age (session-only cookie)
    const ephemeralLogin = await loginPost(
      makeReq('/api/auth/login', {
        method: 'POST',
        body: {
          identifier: 'luni_dev',
          password: 'StrongPassword123!',
          rememberMe: false
        }
      })
    )
    expect(ephemeralLogin.status).toBe(200)
    const { rawSetCookie: ephemeralRaw } = extractSessionCookie(ephemeralLogin)
    expect(ephemeralRaw.toLowerCase()).not.toContain('max-age=')
  })

  it('enforces protected API routes, strict user data isolation, profile updates, password recovery, and account deletion', async () => {
    // Unauthenticated requests to protected endpoints are rejected with 401
    expect((await meGet(makeReq('/api/auth/me'))).status).toBe(401)
    expect((await blobsGet(makeReq('/api/blobs'))).status).toBe(401)
    expect((await providersGet(makeReq('/api/providers'))).status).toBe(401)
    expect(
      (
        await profilePatch(
          makeReq('/api/account/profile', { method: 'PATCH', body: { username: 'hacker' } })
        )
      ).status
    ).toBe(401)

    // Register Alice and Bob as independent accounts
    const aliceReg = await signupPost(
      makeReq('/api/auth/signup', {
        method: 'POST',
        body: {
          username: 'alice_ai',
          email: 'alice@example.com',
          password: 'AlicePassword123!',
          kdfSalt: 'c2FsdHNhbHRzYWx0c2FsdA==',
          kdfIterations: 600_000,
          keyCheck: 'ivA.checkA'
        }
      })
    )
    const aliceInfo = (await aliceReg.json()) as { accountCode: string; userId: string }
    const aliceCookie = extractSessionCookie(aliceReg).cookie

    const bobReg = await signupPost(
      makeReq('/api/auth/signup', {
        method: 'POST',
        body: {
          username: 'bob_builder',
          email: 'bob@example.com',
          password: 'BobPassword123!',
          kdfSalt: 'c2FsdHNhbHRzYWx0c2FsdA==',
          kdfIterations: 600_000,
          keyCheck: 'ivB.checkB'
        }
      })
    )
    const bobCookie = extractSessionCookie(bobReg).cookie

    // Alice stores a conversation & provider key
    await blobsPut(
      makeReq('/api/blobs', {
        method: 'PUT',
        cookie: aliceCookie,
        body: {
          id: 'conv_secret_alice',
          kind: 'conversation',
          encData: 'ALICE_ENCRYPTED_CHAT',
          iv: 'ALICE_IV'
        }
      })
    )

    process.env.LOKOS_ALLOW_LOOPBACK_FOR_TESTS = '1'
    const aliceProvRes = await providersPost(
      makeReq('/api/providers', {
        method: 'POST',
        cookie: aliceCookie,
        body: {
          kind: 'openai',
          name: 'Alice OpenAI',
          baseUrl: 'https://93.184.216.34/v1',
          apiKey: 'sk-alice-private-key-123456789'
        }
      })
    )
    expect(aliceProvRes.status).toBe(201)
    const aliceProvId = ((await aliceProvRes.json()) as { provider: { id: string } }).provider.id

    // Bob NEVER sees Alice's conversations or providers, and cannot modify Alice's provider
    const bobBlobs = (await (
      await blobsGet(makeReq('/api/blobs', { cookie: bobCookie }))
    ).json()) as { blobs: { id: string }[] }
    expect(bobBlobs.blobs).toHaveLength(0)

    const bobProviders = (await (
      await providersGet(makeReq('/api/providers', { cookie: bobCookie }))
    ).json()) as { providers: { id: string }[] }
    expect(bobProviders.providers.some((p) => p.id === aliceProvId)).toBe(false)

    const bobHijack = await providerPatch(
      makeReq(`/api/providers/${aliceProvId}`, {
        method: 'PATCH',
        cookie: bobCookie,
        body: { name: 'Hijacked' }
      }),
      { params: Promise.resolve({ id: aliceProvId }) }
    )
    expect(bobHijack.status).toBe(404)

    // Account Settings: Alice cannot take Bob's username
    const clashPatch = await profilePatch(
      makeReq('/api/account/profile', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { username: 'bob_builder' }
      })
    )
    expect(clashPatch.status).toBe(409)

    // Account Settings: Alice updates her username, email (with currentPassword), and avatar
    const okPatch = await profilePatch(
      makeReq('/api/account/profile', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: {
          username: 'alice_pro',
          email: 'alice.pro@example.com',
          currentPassword: 'AlicePassword123!',
          avatarDataUrl: SAMPLE_AVATAR
        }
      })
    )
    expect(okPatch.status).toBe(200)
    const updatedAlice = ((await okPatch.json()) as {
      user: { username: string; email: string; avatarDataUrl: string }
    }).user
    expect(updatedAlice.username).toBe('alice_pro')
    expect(updatedAlice.email).toBe('alice.pro@example.com')
    expect(updatedAlice.avatarDataUrl).toBe(SAMPLE_AVATAR)

    // Forgot Password Recovery Flow via Recovery Key
    const resetRes = await resetPasswordPost(
      makeReq('/api/auth/reset-password', {
        method: 'POST',
        body: {
          identifier: 'alice_pro',
          recoveryKey: aliceInfo.accountCode,
          newPassword: 'AliceResetPassword456!',
          kdfSalt: 'bmV3c2FsdG5ld3NhbHQ=',
          kdfIterations: 600_000,
          keyCheck: 'ivReset.checkReset'
        }
      })
    )
    expect(resetRes.status).toBe(200)
    const resetAliceCookie = extractSessionCookie(resetRes).cookie
    // Old session was revoked on password reset
    expect((await meGet(makeReq('/api/auth/me', { cookie: aliceCookie }))).status).toBe(401)
    expect((await meGet(makeReq('/api/auth/me', { cookie: resetAliceCookie }))).status).toBe(200)

    // Account Deletion requires matching password
    const badDel = await accountDelete(
      makeReq('/api/account', {
        method: 'DELETE',
        cookie: resetAliceCookie,
        body: { password: 'wrong-password', confirmUsername: 'alice_pro' }
      })
    )
    expect(badDel.status).toBe(401)

    const okDel = await accountDelete(
      makeReq('/api/account', {
        method: 'DELETE',
        cookie: resetAliceCookie,
        body: { password: 'AliceResetPassword456!', confirmUsername: 'alice_pro' }
      })
    )
    expect(okDel.status).toBe(200)
    expect((await meGet(makeReq('/api/auth/me', { cookie: resetAliceCookie }))).status).toBe(401)

    // Deleted username is released and Bob's account remains completely intact
    const released = await checkUsernameGet(
      makeReq('/api/auth/check-username?username=alice_pro')
    )
    expect(await released.json()).toMatchObject({ available: true })

    const bobStillOk = await meGet(makeReq('/api/auth/me', { cookie: bobCookie }))
    expect(bobStillOk.status).toBe(200)
    const outBob = await logoutPost(makeReq('/api/auth/logout', { method: 'POST', cookie: bobCookie }))
    expect(outBob.status).toBe(200)
    delete process.env.LOKOS_ALLOW_LOOPBACK_FOR_TESTS
  })
})
