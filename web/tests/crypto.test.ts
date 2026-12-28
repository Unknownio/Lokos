import { beforeAll, describe, expect, it } from 'vitest'
import {
  b64encode,
  decryptJson,
  deriveE2eKey,
  encryptJson,
  makeKeyCheck,
  verifyKeyCheck
} from '@/lib/client-crypto'
import {
  decryptSecret,
  encryptSecret,
  generateAccountCode,
  hashAccountCode,
  hashPassword,
  normalizeAccountCode,
  verifyPassword
} from '@/lib/crypto'
import { TEST_MASTER_KEY } from './helpers/testdb'

beforeAll(() => {
  process.env.LOKOS_MASTER_KEY = TEST_MASTER_KEY
})

describe('server crypto', () => {
  it('encrypts provider keys with AES-256-GCM and detects tampering / wrong key', () => {
    const enc = encryptSecret('sk-live-secret-123')
    expect(enc).not.toContain('sk-live')
    expect(decryptSecret(enc)).toBe('sk-live-secret-123')
    expect(encryptSecret('sk-live-secret-123')).not.toBe(enc) // random IV

    const parts = enc.split('.')
    parts[2] = Buffer.from('tampered').toString('base64url')
    expect(() => decryptSecret(parts.join('.'))).toThrow()
    expect(() => decryptSecret(enc, Buffer.alloc(32, 9))).toThrow()
  })

  it('hashes passwords with scrypt and rejects wrong ones', async () => {
    const h = await hashPassword('correct horse battery')
    expect(h.startsWith('scrypt$')).toBe(true)
    expect(await verifyPassword('correct horse battery', h)).toBe(true)
    expect(await verifyPassword('wrong horse battery', h)).toBe(false)
    expect(await verifyPassword('x', 'garbage')).toBe(false)
  })

  it('generates well-formed, normalizable account codes', () => {
    const code = generateAccountCode()
    expect(code).toMatch(/^LKS(-[A-HJKMNP-Z2-9]{4}){4}$/)
    expect(generateAccountCode()).not.toBe(code)
    const messy = code.toLowerCase().replace(/-/g, ' ')
    expect(normalizeAccountCode(messy)).toBe(code)
    expect(hashAccountCode(messy)).toBe(hashAccountCode(code))
  })
})

describe('client-side E2E crypto', () => {
  const salt = b64encode(new Uint8Array(16).fill(3))

  it('round-trips JSON and fails with the wrong password', async () => {
    const key = await deriveE2eKey('my recovery password!', salt, 1000)
    const payload = await encryptJson(key, { title: 'secret chat', n: 1 })
    expect(payload.data).not.toContain('secret')
    expect(await decryptJson(key, payload)).toEqual({ title: 'secret chat', n: 1 })

    const wrong = await deriveE2eKey('another password!!', salt, 1000)
    await expect(decryptJson(wrong, payload)).rejects.toThrow()
  })

  it('detects tampered ciphertext', async () => {
    const key = await deriveE2eKey('my recovery password!', salt, 1000)
    const p = await encryptJson(key, 'hello')
    const bytes = Buffer.from(p.data, 'base64')
    bytes[0] = bytes[0]! ^ 0xff
    await expect(decryptJson(key, { ...p, data: bytes.toString('base64') })).rejects.toThrow()
  })

  it('key-check verifies the right password and rejects the wrong one', async () => {
    const key = await deriveE2eKey('my recovery password!', salt, 1000)
    const kc = await makeKeyCheck(key)
    expect(await verifyKeyCheck(key, kc)).toBe(true)
    const wrong = await deriveE2eKey('nope nope nope nope', salt, 1000)
    expect(await verifyKeyCheck(wrong, kc)).toBe(false)
    expect(await verifyKeyCheck(key, 'garbage')).toBe(false)
  })
})
