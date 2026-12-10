import type { Db } from '../db/database'
import { registerSecret, unregisterSecret } from './redact'

/**
 * Abstraction over the OS-backed encryption primitive so the credential store
 * can be unit-tested without Electron while using Electron's non-deprecated
 * async safeStorage methods in production.
 */
export interface SecretCipher {
  isAvailable(): boolean
  isAvailableAsync?(): Promise<boolean>
  backend(): string
  encrypt(plain: string): Buffer
  encryptAsync?(plain: string): Promise<Buffer>
  decrypt(cipher: Buffer): string
  decryptAsync?(cipher: Buffer): Promise<{ result: string; shouldReEncrypt?: boolean }>
}

/** Backends that do NOT provide real OS-level protection and are therefore refused. */
const INSECURE_BACKENDS = new Set(['basic_text', 'unknown'])

export class CredentialError extends Error {}

export class CredentialStore {
  /** In-memory cache populated via async safeStorage so runtime lookups avoid deprecated sync decryption. */
  private readonly cache = new Map<string, string>()
  private asyncAvailability: boolean | null = null

  constructor(
    private readonly db: Db,
    private readonly cipher: SecretCipher
  ) {}

  status(): { encryptionAvailable: boolean; backend: string } {
    const backend = this.cipher.backend()
    const rawAvail =
      this.asyncAvailability !== null ? this.asyncAvailability : this.cipher.isAvailable()
    const available = rawAvail && !INSECURE_BACKENDS.has(backend)
    return { encryptionAvailable: available, backend }
  }

  private validateSecret(secret: string): { trimmed: string; backend: string } {
    const trimmed = secret.trim()
    if (!trimmed) throw new CredentialError('API key is empty.')
    if (trimmed.length > 4096) throw new CredentialError('API key is unreasonably long.')
    if (/\s/.test(trimmed)) throw new CredentialError('API key must not contain whitespace.')
    const { encryptionAvailable, backend } = this.status()
    if (!encryptionAvailable) {
      throw new CredentialError(
        `Secure credential storage is not available (backend: ${backend}). ` +
          'Lokos refuses to store API keys without OS-level encryption. On Linux, install and unlock a keyring (gnome-keyring or KWallet).'
      )
    }
    return { trimmed, backend }
  }

  private saveCiphertext(configId: string, ciphertext: Buffer, backend: string, trimmed: string): void {
    this.db
      .prepare(
        `INSERT INTO credentials (config_id, ciphertext, backend, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(config_id) DO UPDATE SET ciphertext = excluded.ciphertext, backend = excluded.backend, updated_at = excluded.updated_at`
      )
      .run(configId, ciphertext, backend, Date.now())
    this.cache.set(configId, trimmed)
    registerSecret(trimmed)
  }

  set(configId: string, secret: string): void {
    const { trimmed, backend } = this.validateSecret(secret)
    const ciphertext = this.cipher.encrypt(trimmed)
    this.saveCiphertext(configId, ciphertext, backend, trimmed)
  }

  async setAsync(configId: string, secret: string): Promise<void> {
    if (this.asyncAvailability === null && this.cipher.isAvailableAsync) {
      this.asyncAvailability = await this.cipher.isAvailableAsync()
    }
    const { trimmed, backend } = this.validateSecret(secret)
    const ciphertext = this.cipher.encryptAsync
      ? await this.cipher.encryptAsync(trimmed)
      : this.cipher.encrypt(trimmed)
    this.saveCiphertext(configId, ciphertext, backend, trimmed)
  }

  /** Returns the decrypted key, or null if none is stored. Never send the result to the renderer. */
  get(configId: string): string | null {
    const cached = this.cache.get(configId)
    if (cached !== undefined) return cached

    const row = this.db
      .prepare('SELECT ciphertext FROM credentials WHERE config_id = ?')
      .get(configId) as { ciphertext: Uint8Array } | undefined
    if (!row) return null
    try {
      const plain = this.cipher.decrypt(Buffer.from(row.ciphertext))
      this.cache.set(configId, plain)
      registerSecret(plain)
      return plain
    } catch {
      throw new CredentialError(
        'The stored API key could not be decrypted (the OS keystore may have changed). Please re-enter the key.'
      )
    }
  }

  has(configId: string): boolean {
    if (this.cache.has(configId)) return true
    return !!this.db.prepare('SELECT 1 AS x FROM credentials WHERE config_id = ?').get(configId)
  }

  remove(configId: string): void {
    const cached = this.cache.get(configId)
    if (cached !== undefined) {
      unregisterSecret(cached)
      this.cache.delete(configId)
    } else {
      try {
        unregisterSecret(this.get(configId))
      } catch {
        // Undecryptable secrets are removed anyway.
      }
    }
    this.db.prepare('DELETE FROM credentials WHERE config_id = ?').run(configId)
  }

  /** Synchronous startup redaction priming (used in unit tests). */
  primeRedaction(): void {
    const rows = this.db.prepare('SELECT config_id FROM credentials').all() as { config_id: string }[]
    for (const r of rows) {
      try {
        this.get(r.config_id)
      } catch {
        // Reported to the user when the provider is used.
      }
    }
  }

  /**
   * Non-deprecated async startup priming for Electron 45+: checks `isAsyncEncryptionAvailable()`
   * and decrypts stored credentials via `decryptStringAsync` into the in-memory cache.
   */
  async primeRedactionAsync(): Promise<void> {
    if (this.cipher.isAvailableAsync) {
      try {
        this.asyncAvailability = await this.cipher.isAvailableAsync()
      } catch {
        this.asyncAvailability = false
      }
    }
    const rows = this.db
      .prepare('SELECT config_id, ciphertext, backend FROM credentials')
      .all() as { config_id: string; ciphertext: Uint8Array; backend: string }[]

    for (const r of rows) {
      try {
        const buf = Buffer.from(r.ciphertext)
        if (this.cipher.decryptAsync) {
          const dec = await this.cipher.decryptAsync(buf)
          let plain = dec.result
          if (dec.shouldReEncrypt && this.cipher.encryptAsync) {
            const reEncrypted = await this.cipher.encryptAsync(plain)
            this.saveCiphertext(r.config_id, reEncrypted, r.backend, plain)
          } else {
            this.cache.set(r.config_id, plain)
            registerSecret(plain)
          }
        } else {
          const plain = this.cipher.decrypt(buf)
          this.cache.set(r.config_id, plain)
          registerSecret(plain)
        }
      } catch {
        // Reported to the user when the provider is used.
      }
    }
  }
}
