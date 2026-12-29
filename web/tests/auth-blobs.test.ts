import { beforeAll, describe, expect, it } from 'vitest'
import type { Db } from '@/db'
import {
  AuthError,
  changePassword,
  getSessionUser,
  listDevices,
  login,
  logout,
  revokeDevice,
  signup
} from '@/lib/auth-service'
import { BLOB_KINDS, BlobError, deleteBlob, listBlobs, putBlob, usedBytes } from '@/lib/blob-service'
import { createTestDb, TEST_MASTER_KEY } from './helpers/testdb'

const KDF = { kdfSalt: 'c2FsdHNhbHRzYWx0c2FsdA==', kdfIterations: 1000, keyCheck: 'iv.data' }
const PW = 'a long recovery password'

let db: Db
beforeAll(async () => {
  process.env.LOKOS_MASTER_KEY = TEST_MASTER_KEY
  db = await createTestDb()
})

describe('accounts: Account Code + Recovery Password', () => {
  it('signs up, logs in, and manages sessions/devices', async () => {
    await expect(signup(db, { password: 'short', ...KDF })).rejects.toMatchObject({
      code: 'weak_password'
    })

    const { accountCode, user } = await signup(db, { password: PW, ...KDF })
    expect(accountCode).toMatch(/^LKS-/)
    expect(user.kdfSalt).toBe(KDF.kdfSalt)

    const a = await login(db, { accountCode, password: PW, deviceLabel: 'Pixel' })
    const b = await login(db, {
      accountCode: accountCode.toLowerCase().replace(/-/g, ' '),
      password: PW,
      deviceLabel: 'iPhone'
    })
    expect((await getSessionUser(db, a.token))?.user.id).toBe(user.id)
    expect(await getSessionUser(db, 'bogus')).toBeNull()

    const devices = await listDevices(db, user.id, a.sessionId)
    expect(devices).toHaveLength(2)
    expect(devices.find((d) => d.current)?.deviceLabel).toBe('Pixel')

    expect(await revokeDevice(db, user.id, b.sessionId)).toBe(true)
    expect(await getSessionUser(db, b.token)).toBeNull()

    await logout(db, a.token)
    expect(await getSessionUser(db, a.token)).toBeNull()
  })

  it('supports traditional Email + Password signup & sign-in while encrypting email at rest', async () => {
    const { user, accountCode } = await signup(db, {
      email: 'Dev.User@Example.com',
      password: 'password123',
      ...KDF
    })
    expect(user.email).toBe('dev.user@example.com')
    expect(accountCode).toMatch(/^LKS-/)

    // Duplicate email is rejected
    await expect(
      signup(db, { email: 'dev.user@example.com', password: 'password123', ...KDF })
    ).rejects.toMatchObject({ code: 'email_taken' })

    // Login via email (case-insensitive)
    const sess = await login(db, {
      identifier: 'DEV.USER@example.com',
      password: 'password123',
      deviceLabel: 'Desktop'
    })
    expect(sess.user.email).toBe('dev.user@example.com')

    // Email is never stored in plaintext in Postgres
    const dump = JSON.stringify(
      await db.execute('select email_hash, enc_email from users where id = $1' as never)
        .catch(() => db.execute('select email_hash, enc_email from users' as never))
    )
    expect(dump).not.toContain('dev.user@example.com')
  })

  it('rejects wrong credentials and locks the account after 5 failures', async () => {
    const { accountCode } = await signup(db, { password: PW, ...KDF })
    await expect(login(db, { accountCode: 'LKS-AAAA-BBBB-CCCC-DDDD', password: PW })).rejects.toMatchObject({
      code: 'invalid_credentials'
    })
    for (let i = 0; i < 5; i++) {
      await expect(login(db, { accountCode, password: 'wrong password!!' })).rejects.toBeInstanceOf(AuthError)
    }
    // even the CORRECT password is refused while locked
    await expect(login(db, { accountCode, password: PW })).rejects.toMatchObject({ code: 'locked' })
  })

  it('never stores the account code or password in plain text', async () => {
    const { accountCode } = await signup(db, { password: PW, ...KDF })
    const rows = await db.execute('select account_code_hash, pw_hash from users' as never)
    const dump = JSON.stringify(rows)
    expect(dump).not.toContain(accountCode)
    expect(dump).not.toContain(PW)
  })
})

describe('encrypted blob sync', () => {
  it('stores ciphertext only, syncs by cursor, tombstones deletes, isolates users', async () => {
    const u1 = (await signup(db, { password: PW, ...KDF })).user
    const u2 = (await signup(db, { password: PW, ...KDF })).user
    expect(BLOB_KINDS).toContain('conversation')

    const p1 = await putBlob(db, u1.id, { id: 'c1', kind: 'conversation', encData: 'AAAA', iv: 'BBBB' })
    await new Promise((r) => setTimeout(r, 5))
    await putBlob(db, u1.id, { id: 'm1', kind: 'message', encData: 'CCCC', iv: 'DDDD' })
    await putBlob(db, u2.id, { id: 'c1', kind: 'conversation', encData: 'ZZZZ', iv: 'YYYY' })

    expect((await listBlobs(db, u1.id)).map((b) => b.id).sort()).toEqual(['c1', 'm1'])
    expect((await listBlobs(db, u1.id, { kind: 'message' })).map((b) => b.id)).toEqual(['m1'])
    expect((await listBlobs(db, u1.id, { since: p1.updatedAt })).map((b) => b.id)).toEqual(['m1'])
    expect((await listBlobs(db, u2.id))[0]?.encData).toBe('ZZZZ')

    // overwrite = last write wins
    await putBlob(db, u1.id, { id: 'c1', kind: 'conversation', encData: 'NEW1', iv: 'BBBB' })
    expect((await listBlobs(db, u1.id, { kind: 'conversation' }))[0]?.encData).toBe('NEW1')

    expect(await deleteBlob(db, u1.id, 'm1')).toBe(true)
    const tomb = (await listBlobs(db, u1.id)).find((b) => b.id === 'm1')
    expect(tomb).toMatchObject({ deleted: true, encData: '' })
    expect(await deleteBlob(db, u2.id, 'nope')).toBe(false)
    expect(await usedBytes(db, u1.id)).toBe(4)
  })

  it('enforces per-item and per-user quotas', async () => {
    const u = (await signup(db, { password: PW, ...KDF })).user
    await expect(
      putBlob(db, u.id, { id: 'big', kind: 'document', encData: 'x'.repeat(5 * 1024 * 1024 + 1), iv: 'a' })
    ).rejects.toBeInstanceOf(BlobError)
    for (let i = 0; i < 10; i++) {
      await putBlob(db, u.id, { id: `d${i}`, kind: 'document', encData: 'x'.repeat(5 * 1024 * 1024), iv: 'a' })
    }
    await expect(
      putBlob(db, u.id, { id: 'd-over', kind: 'document', encData: 'x', iv: 'a' })
    ).rejects.toMatchObject({ code: 'quota_exceeded' })
    // replacing an existing item does not double count
    await putBlob(db, u.id, { id: 'd0', kind: 'document', encData: 'y'.repeat(5 * 1024 * 1024), iv: 'a' })
  })
})

describe('change recovery password (client re-encrypts everything)', () => {
  it('requires ALL blobs, swaps credentials, and revokes other devices', async () => {
    const { accountCode, user } = await signup(db, { password: PW, ...KDF })
    const s1 = await login(db, { accountCode, password: PW, deviceLabel: 'A' })
    const s2 = await login(db, { accountCode, password: PW, deviceLabel: 'B' })
    await putBlob(db, user.id, { id: 'c1', kind: 'conversation', encData: 'OLD1', iv: 'i1' })
    await putBlob(db, user.id, { id: 'c2', kind: 'conversation', encData: 'OLD2', iv: 'i2' })

    const base = {
      userId: user.id,
      currentSessionId: s1.sessionId,
      currentPassword: PW,
      newPassword: 'a brand new password!',
      kdfSalt: 'bmV3c2FsdG5ld3NhbHQ=',
      kdfIterations: 1000,
      keyCheck: 'newiv.newdata'
    }

    await expect(
      changePassword(db, { ...base, blobs: [{ id: 'c1', encData: 'NEW1', iv: 'n1' }] })
    ).rejects.toMatchObject({ code: 'incomplete_reencryption' })
    await expect(
      changePassword(db, { ...base, currentPassword: 'wrong password!!', blobs: [] })
    ).rejects.toMatchObject({ code: 'invalid_credentials' })
    // nothing changed after the failed attempts
    expect((await listBlobs(db, user.id, { kind: 'conversation' })).map((b) => b.encData).sort()).toEqual(['OLD1', 'OLD2'])

    await changePassword(db, {
      ...base,
      blobs: [
        { id: 'c1', encData: 'NEW1', iv: 'n1' },
        { id: 'c2', encData: 'NEW2', iv: 'n2' }
      ]
    })
    expect((await listBlobs(db, user.id)).map((b) => b.encData).sort()).toEqual(['NEW1', 'NEW2'])
    expect(await getSessionUser(db, s1.token)).not.toBeNull()
    expect(await getSessionUser(db, s2.token)).toBeNull()
    await expect(login(db, { accountCode, password: PW })).rejects.toMatchObject({ code: 'invalid_credentials' })
    const again = await login(db, { accountCode, password: 'a brand new password!' })
    expect(again.user.kdfSalt).toBe('bmV3c2FsdG5ld3NhbHQ=')
    expect(again.user.keyCheck).toBe('newiv.newdata')
  })
})
