import { randomUUID } from 'node:crypto'
import { and, eq, gt, lt, ne, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { encBlobs, providerKeys, sessions, users, type UserRow } from '@/db/schema'
import {
  DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
  DEFAULT_OPENAI_COMPATIBLE_NAME
} from '@/lib/provider-types'
import {
  decryptSecret,
  encryptSecret,
  generateAccountCode,
  hashAccountCode,
  hashEmail,
  hashPassword,
  newOpaqueToken,
  normalizeEmail,
  sha256Hex,
  verifyPassword
} from '@/lib/crypto'

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
const SESSION_TOUCH_MS = 60 * 60 * 1000
export const MAX_FAILED_BEFORE_LOCK = 5
export const MIN_PASSWORD_LENGTH = 8

export type AuthErrorCode =
  | 'invalid_credentials'
  | 'email_taken'
  | 'invalid_email'
  | 'locked'
  | 'weak_password'
  | 'incomplete_reencryption'
  | 'unauthorized'
  | 'not_found'

export class AuthError extends Error {
  constructor(
    readonly code: AuthErrorCode,
    message: string,
    readonly retryAfterSec?: number
  ) {
    super(message)
  }
}

export interface KdfParams {
  kdfSalt: string
  kdfIterations: number
}

export interface PublicUser extends KdfParams {
  id: string
  email: string | null
  keyCheck: string | null
}

let emailColumnsEnsured = false
async function ensureEmailColumns(db: Db): Promise<void> {
  if (emailColumnsEnsured) return
  try {
    await db.execute(
      sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_hash" text;
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "enc_email" text;
          CREATE UNIQUE INDEX IF NOT EXISTS "users_email_idx" ON "users" USING btree ("email_hash");`
    )
    emailColumnsEnsured = true
  } catch {
    // Table already up to date
  }
}

function safeDecryptEmail(encEmail: string | null): string | null {
  if (!encEmail) return null
  try {
    return decryptSecret(encEmail)
  } catch {
    return null
  }
}

const toPublic = (u: UserRow): PublicUser => ({
  id: u.id,
  email: safeDecryptEmail(u.encEmail ?? null),
  kdfSalt: u.kdfSalt,
  kdfIterations: u.kdfIterations,
  keyCheck: u.keyCheck
})

function assertStrongPassword(pw: string, minLen = MIN_PASSWORD_LENGTH): void {
  if (pw.length < minLen) {
    throw new AuthError('weak_password', `Password must be at least ${minLen} characters.`)
  }
}

function validateOptionalEmail(raw?: string | null): string | null {
  const clean = raw ? normalizeEmail(raw) : ''
  if (!clean) return null
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || clean.length > 254) {
    throw new AuthError('invalid_email', 'Enter a valid email address.')
  }
  return clean
}

let dummyHash: Promise<string> | null = null
const getDummyHash = () => (dummyHash ??= hashPassword('lokos-dummy-password-for-timing'))

/**
 * Creates an account either traditionally (with `email` + `password`) OR anonymously
 * (Account Code + Recovery Password). Every account also receives an Account Code as backup.
 */
export async function signup(
  db: Db,
  input: {
    email?: string | null
    password: string
    kdfSalt: string
    kdfIterations: number
    keyCheck: string
  }
): Promise<{ accountCode: string; user: PublicUser }> {
  await ensureEmailColumns(db)
  const cleanEmail = validateOptionalEmail(input.email)
  // Require 12+ chars for code-only recovery accounts, 8+ chars for email+password accounts
  assertStrongPassword(input.password, cleanEmail ? 8 : 12)

  let emailHash: string | null = null
  let encEmail: string | null = null
  if (cleanEmail) {
    emailHash = hashEmail(cleanEmail)
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.emailHash, emailHash))
      .limit(1)
    if (existing) {
      throw new AuthError('email_taken', 'An account with this email already exists.')
    }
    encEmail = encryptSecret(cleanEmail)
  }

  const accountCode = generateAccountCode()
  const now = Date.now()
  const [row] = await db
    .insert(users)
    .values({
      id: randomUUID(),
      accountCodeHash: hashAccountCode(accountCode),
      emailHash,
      encEmail,
      pwHash: await hashPassword(input.password),
      kdfSalt: input.kdfSalt,
      kdfIterations: input.kdfIterations,
      keyCheck: input.keyCheck,
      createdAt: now
    })
    .returning()

  // Auto-connect default OpenAI-compatible gateway for every new account
  await db.insert(providerKeys).values({
    id: randomUUID(),
    userId: row!.id,
    kind: 'openai-compatible',
    name: DEFAULT_OPENAI_COMPATIBLE_NAME,
    baseUrl: DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
    enabled: true,
    encKey: null,
    createdAt: now,
    updatedAt: now
  })

  return { accountCode, user: toPublic(row!) }
}

async function createSession(
  db: Db,
  userId: string,
  deviceLabel: string
): Promise<{ token: string; sessionId: string; expiresAt: number }> {
  const token = newOpaqueToken()
  const now = Date.now()
  const id = randomUUID()
  const expiresAt = now + SESSION_TTL_MS
  await db.insert(sessions).values({
    id,
    userId,
    tokenHash: sha256Hex(token),
    deviceLabel: deviceLabel.slice(0, 120),
    createdAt: now,
    lastSeen: now,
    expiresAt
  })
  await db.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, now)))
  return { token, sessionId: id, expiresAt }
}

/** Signs in with EITHER Email + Password OR Account Code + Password. */
export async function login(
  db: Db,
  input: {
    accountCode?: string
    email?: string
    identifier?: string
    password: string
    deviceLabel?: string
  }
): Promise<{ token: string; sessionId: string; expiresAt: number; user: PublicUser }> {
  await ensureEmailColumns(db)
  const rawIdent = (input.identifier ?? input.email ?? input.accountCode ?? '').trim()
  const isEmailLogin = rawIdent.includes('@')

  const [user] = rawIdent
    ? await db
        .select()
        .from(users)
        .where(
          isEmailLogin
            ? eq(users.emailHash, hashEmail(rawIdent))
            : eq(users.accountCodeHash, hashAccountCode(rawIdent))
        )
        .limit(1)
    : []

  if (!user) {
    await verifyPassword(input.password, await getDummyHash())
    throw new AuthError(
      'invalid_credentials',
      isEmailLogin
        ? 'Invalid email or password.'
        : 'Invalid Account Code or Recovery Password.'
    )
  }

  const now = Date.now()
  if (user.lockedUntil > now) {
    throw new AuthError(
      'locked',
      'Too many failed attempts. Try again later.',
      Math.ceil((user.lockedUntil - now) / 1000)
    )
  }

  const ok = await verifyPassword(input.password, user.pwHash)
  if (!ok) {
    const failed = user.failedLogins + 1
    const lockMs =
      failed >= MAX_FAILED_BEFORE_LOCK
        ? Math.min(15 * 60_000, 30_000 * 2 ** (failed - MAX_FAILED_BEFORE_LOCK))
        : 0
    await db
      .update(users)
      .set({ failedLogins: failed, lockedUntil: lockMs ? now + lockMs : 0 })
      .where(eq(users.id, user.id))
    throw new AuthError(
      'invalid_credentials',
      isEmailLogin
        ? 'Invalid email or password.'
        : 'Invalid Account Code or Recovery Password.'
    )
  }

  if (user.failedLogins > 0 || user.lockedUntil > 0) {
    await db.update(users).set({ failedLogins: 0, lockedUntil: 0 }).where(eq(users.id, user.id))
  }
  const s = await createSession(db, user.id, input.deviceLabel ?? '')
  return { ...s, user: toPublic(user) }
}

export async function getSessionUser(
  db: Db,
  token: string | undefined
): Promise<{ user: PublicUser; sessionId: string } | null> {
  if (!token) return null
  await ensureEmailColumns(db)
  const now = Date.now()
  const [row] = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256Hex(token)), gt(sessions.expiresAt, now)))
    .limit(1)
  if (!row) return null
  if (now - row.session.lastSeen > SESSION_TOUCH_MS) {
    await db
      .update(sessions)
      .set({ lastSeen: now, expiresAt: now + SESSION_TTL_MS })
      .where(eq(sessions.id, row.session.id))
  }
  return { user: toPublic(row.user), sessionId: row.session.id }
}

export async function logout(db: Db, token: string | undefined): Promise<void> {
  if (!token) return
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256Hex(token)))
}

export async function listDevices(db: Db, userId: string, currentSessionId: string) {
  const rows = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, Date.now())))
  return rows
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .map((s) => ({
      id: s.id,
      deviceLabel: s.deviceLabel,
      createdAt: s.createdAt,
      lastSeen: s.lastSeen,
      current: s.id === currentSessionId
    }))
}

export async function revokeDevice(db: Db, userId: string, sessionId: string): Promise<boolean> {
  const res = await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), eq(sessions.id, sessionId)))
    .returning({ id: sessions.id })
  return res.length > 0
}

export interface ReencryptedBlob {
  id: string
  encData: string
  iv: string
}

export async function changePassword(
  db: Db,
  input: {
    userId: string
    currentSessionId: string
    currentPassword: string
    newPassword: string
    kdfSalt: string
    kdfIterations: number
    keyCheck: string
    blobs: ReencryptedBlob[]
  }
): Promise<void> {
  await ensureEmailColumns(db)
  const [user] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1)
  if (!user) throw new AuthError('not_found', 'Account not found.')
  assertStrongPassword(input.newPassword, user.emailHash ? 8 : 12)
  if (!(await verifyPassword(input.currentPassword, user.pwHash))) {
    throw new AuthError('invalid_credentials', 'Current password is incorrect.')
  }
  const newHash = await hashPassword(input.newPassword)
  const now = Date.now()

  await db.transaction(async (tx) => {
    const live = await tx
      .select({ id: encBlobs.id })
      .from(encBlobs)
      .where(and(eq(encBlobs.userId, input.userId), eq(encBlobs.deleted, false)))
    const supplied = new Set(input.blobs.map((b) => b.id))
    if (live.length !== supplied.size || live.some((b) => !supplied.has(b.id))) {
      throw new AuthError(
        'incomplete_reencryption',
        'Re-encrypted data does not match stored data. Sync and try again.'
      )
    }
    for (const b of input.blobs) {
      await tx
        .update(encBlobs)
        .set({
          encData: b.encData,
          iv: b.iv,
          sizeBytes: b.encData.length,
          updatedAt: now
        })
        .where(and(eq(encBlobs.userId, input.userId), eq(encBlobs.id, b.id)))
    }
    await tx
      .update(users)
      .set({
        pwHash: newHash,
        kdfSalt: input.kdfSalt,
        kdfIterations: input.kdfIterations,
        keyCheck: input.keyCheck,
        failedLogins: 0,
        lockedUntil: 0
      })
      .where(eq(users.id, input.userId))
    await tx
      .delete(sessions)
      .where(and(eq(sessions.userId, input.userId), ne(sessions.id, input.currentSessionId)))
  })
}
