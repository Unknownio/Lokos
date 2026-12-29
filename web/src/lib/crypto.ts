import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual
} from 'node:crypto'

/* ---------- Server-side AES-256-GCM (provider API keys at rest) ---------- */

function masterKey(): Buffer {
  const raw = (process.env.LOKOS_MASTER_KEY ?? '').trim().replace(/^['"]|['"]$/g, '')
  if (!raw) {
    throw new Error('LOKOS_MASTER_KEY is not set in Environment Variables.')
  }
  const asB64 = Buffer.from(raw, 'base64')
  if (asB64.length === 32) return asB64
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex')
  if (raw.length >= 16) return createHash('sha256').update(raw, 'utf8').digest()
  throw new Error('LOKOS_MASTER_KEY must be at least 32 random bytes (base64) or 16+ characters.')
}

/** Returns "iv.tag.ciphertext" (base64url). */
export function encryptSecret(plain: string, key: Buffer = masterKey()): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64url')).join('.')
}

export function decryptSecret(blob: string, key: Buffer = masterKey()): string {
  const [iv, tag, ct] = blob.split('.').map((p) => Buffer.from(p, 'base64url'))
  if (!iv || !tag || !ct) throw new Error('Malformed encrypted secret.')
  const d = createDecipheriv('aes-256-gcm', key, iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8')
}

/* ---------- Password hashing (scrypt) ---------- */

function scrypt(password: string, salt: Buffer, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(
      password.normalize('NFKC'),
      salt,
      keylen,
      { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 },
      (err, dk) => (err ? reject(err) : resolve(dk))
    )
  })
}

/** Returns "scrypt$salt$hash" (base64url). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const dk = await scrypt(password, salt, 32)
  return `scrypt$${salt.toString('base64url')}$${dk.toString('base64url')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, saltB64, hashB64] = stored.split('$')
  if (alg !== 'scrypt' || !saltB64 || !hashB64) return false
  const expected = Buffer.from(hashB64, 'base64url')
  const dk = await scrypt(password, Buffer.from(saltB64, 'base64url'), expected.length)
  return dk.length === expected.length && timingSafeEqual(dk, expected)
}

/* ---------- Account code & session tokens ---------- */

// Crockford-like alphabet without ambiguous characters (no 0/O/1/I/L)
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** LKS-XXXX-XXXX-XXXX-XXXX = 16 chars * log2(31) ~ 79 bits. */
export function generateAccountCode(): string {
  const bytes = randomBytes(32)
  let out = ''
  for (let i = 0; out.length < 16; i++) {
    const b = bytes[i]!
    // rejection sampling to avoid modulo bias
    if (b < 248) out += CODE_ALPHABET[b % CODE_ALPHABET.length]
  }
  return `LKS-${out.match(/.{4}/g)!.join('-')}`
}

export function normalizeAccountCode(input: string): string {
  const compact = input.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const body = compact.startsWith('LKS') ? compact.slice(3) : compact
  return `LKS-${(body.match(/.{1,4}/g) ?? []).join('-')}`
}

export function hashAccountCode(code: string): string {
  return createHash('sha256').update(normalizeAccountCode(code)).digest('hex')
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function hashEmail(email: string): string {
  return createHash('sha256').update(normalizeEmail(email)).digest('hex')
}

export function newOpaqueToken(): string {
  return randomBytes(32).toString('base64url')
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function randomSaltB64(bytes = 16): string {
  return randomBytes(bytes).toString('base64')
}
