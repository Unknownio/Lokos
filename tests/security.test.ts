import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { CredentialError, CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import { redact, redactValue, registerSecret } from '../src/main/security/redact'

function makeTestCipher(backend = 'windows-dpapi', available = true): SecretCipher {
  return {
    isAvailable: () => available,
    backend: () => backend,
    encrypt: (plain) => Buffer.from(plain.split('').reverse().join(''), 'utf8'),
    decrypt: (buf) => buf.toString('utf8').split('').reverse().join('')
  }
}

describe('Secret redaction & OS CredentialStore', () => {
  it('redacts registered secrets and known provider key formats', () => {
    registerSecret('my-super-custom-token-998877')
    const sample = [
      'auth failed for sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz123456',
      'anthropic key sk-ant-api03-1234567890abcdef',
      'gemini url https://example.com?key=AIzaSyA12345678901234567890123456789012&alt=sse',
      'custom my-super-custom-token-998877'
    ].join(' | ')

    const cleaned = redact(sample)
    expect(cleaned).not.toContain('sk-proj-')
    expect(cleaned).not.toContain('sk-ant-')
    expect(cleaned).not.toContain('AIzaSyA')
    expect(cleaned).not.toContain('my-super-custom-token-998877')
    expect(cleaned).toContain('[REDACTED]')

    const obj = redactValue({ apiKey: 'secret123', nested: { msg: 'Bearer abcdefghijklmnop' } }) as {
      apiKey: string
      nested: { msg: string }
    }
    expect(obj.apiKey).toBe('[REDACTED]')
    expect(obj.nested.msg).toBe('Bearer [REDACTED]')
  })

  it('encrypts, retrieves, and deletes credentials linked to provider configs', () => {
    const db = openDatabase(':memory:')
    const now = Date.now()
    db.prepare(
      `INSERT INTO provider_configs (id, kind, name, base_url, enabled, timeout_ms, params, created_at, updated_at)
       VALUES ('cfg-1', 'openai', 'OpenAI', 'https://api.openai.com/v1', 1, 60000, '{}', ?, ?)`
    ).run(now, now)

    const store = new CredentialStore(db, makeTestCipher())
    expect(store.has('cfg-1')).toBe(false)

    store.set('cfg-1', 'sk-test-12345678901234567890')
    expect(store.has('cfg-1')).toBe(true)

    // Verify raw DB blob is encrypted, not plaintext
    const raw = db.prepare('SELECT ciphertext FROM credentials WHERE config_id = ?').get('cfg-1') as {
      ciphertext: Uint8Array
    }
    expect(Buffer.from(raw.ciphertext).toString('utf8')).not.toContain('sk-test-')

    expect(store.get('cfg-1')).toBe('sk-test-12345678901234567890')
    store.remove('cfg-1')
    expect(store.has('cfg-1')).toBe(false)
    expect(store.get('cfg-1')).toBeNull()
    db.close()
  })

  it('refuses to store API keys when OS encryption backend is insecure (basic_text)', () => {
    const db = openDatabase(':memory:')
    const now = Date.now()
    db.prepare(
      `INSERT INTO provider_configs (id, kind, name, base_url, enabled, timeout_ms, params, created_at, updated_at)
       VALUES ('cfg-2', 'openai', 'OpenAI', 'https://api.openai.com/v1', 1, 60000, '{}', ?, ?)`
    ).run(now, now)

    const insecureStore = new CredentialStore(db, makeTestCipher('basic_text', true))
    expect(insecureStore.status().encryptionAvailable).toBe(false)
    expect(() => insecureStore.set('cfg-2', 'sk-secret-key-value-12345')).toThrow(CredentialError)
    db.close()
  })
})
