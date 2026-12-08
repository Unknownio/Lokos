import type { Db } from '../db/database'
import { registerSecret, unregisterSecret } from './redact'

/**
 * Abstraction over the OS-backed encryption primitive so the credential store
 * can be unit-tested without Electron.
 */
export interface SecretCipher {
  isAvailable(): boolean
  backend(): string
  encrypt(plain: string): Buffer
  decrypt(cipher: Buffer): string
}

/** Backends that do NOT provide real OS-level protection and are therefore refused. */
const INSECURE_BACKENDS = new Set(['basic_text', 'unknown'])

export class CredentialError extends Error {}

export class CredentialStore {
  constructor(
    private readonly db: Db,
    private readonly cipher: SecretCipher
  ) {}

  status(): { encryptionAvailable: boolean; backend: string } {
    const available = this.cipher.isAvailable() && !INSECURE_BACKENDS.has(this.cipher.backend())
    return { encryptionAvailable: available, backend: this.cipher.backend() }
  }

  set(configId: string, secret: string): void {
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
    const ciphertext = this.cipher.encrypt(trimmed)
    this.db
      .prepare(
        `INSERT INTO credentials (config_id, ciphertext, backend, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(config_id) DO UPDATE SET ciphertext = excluded.ciphertext, backend = excluded.backend, updated_at = excluded.updated_at`
      )
      .run(configId, ciphertext, backend, Date.now())
    registerSecret(trimmed)
  }

  /** Returns the decrypted key, or null if none is stored. Never send the result to the renderer. */
  get(configId: string): string | null {
    const row = this.db.prepare('SELECT ciphertext FROM credentials WHERE config_id = ?').get(configId) as
      | { ciphertext: Uint8Array }
      | undefined
    if (!row) return null
    try {
      const plain = this.cipher.decrypt(Buffer.from(row.ciphertext))
      registerSecret(plain)
      return plain
    } catch {
      throw new CredentialError(
        'The stored API key could not be decrypted (the OS keystore may have changed). Please re-enter the key.'
      )
    }
  }

  has(configId: string): boolean {
    return !!this.db.prepare('SELECT 1 AS x FROM credentials WHERE config_id = ?').get(configId)
  }

  remove(configId: string): void {
    try {
      unregisterSecret(this.get(configId))
    } catch {
      // Undecryptable secrets are removed anyway.
    }
    this.db.prepare('DELETE FROM credentials WHERE config_id = ?').run(configId)
  }

  /** Registers every stored secret with the redactor at startup. */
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
}
