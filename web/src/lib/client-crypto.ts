/**
 * Browser-side end-to-end encryption (WebCrypto). Works in modern browsers and Node 20+.
 * The key is derived from the Recovery Password and NEVER leaves the device.
 */

const enc = new TextEncoder()
const dec = new TextDecoder()

export const DEFAULT_KDF_ITERATIONS = 600_000
const KEY_CHECK_PLAINTEXT = 'lokos-e2e-key-check-v1'

export function b64encode(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s)
}

export function b64decode(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64)
  const out = new Uint8Array(new ArrayBuffer(s.length))
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export async function deriveE2eKey(
  recoveryPassword: string,
  saltB64: string,
  iterations = DEFAULT_KDF_ITERATIONS
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    'raw',
    enc.encode(recoveryPassword.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveKey']
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64decode(saltB64), iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

export interface EncryptedPayload {
  /** base64 ciphertext (tag appended by WebCrypto) */
  data: string
  /** base64 12-byte IV */
  iv: string
}

export async function encryptJson(key: CryptoKey, value: unknown): Promise<EncryptedPayload> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    enc.encode(JSON.stringify(value))
  )
  return { data: b64encode(ct), iv: b64encode(iv) }
}

export async function decryptJson<T = unknown>(
  key: CryptoKey,
  payload: EncryptedPayload
): Promise<T> {
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64decode(payload.iv) },
    key,
    b64decode(payload.data)
  )
  return JSON.parse(dec.decode(pt)) as T
}

/** Encrypted known string stored on the server so the client can detect a wrong password locally. */
export async function makeKeyCheck(key: CryptoKey): Promise<string> {
  const p = await encryptJson(key, KEY_CHECK_PLAINTEXT)
  return `${p.iv}.${p.data}`
}

export async function verifyKeyCheck(key: CryptoKey, keyCheck: string): Promise<boolean> {
  const [iv, data] = keyCheck.split('.')
  if (!iv || !data) return false
  try {
    return (await decryptJson<string>(key, { iv, data })) === KEY_CHECK_PLAINTEXT
  } catch {
    return false
  }
}
