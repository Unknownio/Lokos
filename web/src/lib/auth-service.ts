import { randomUUID } from 'node:crypto'
import { and, eq, gt, lt, ne, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { encBlobs, providerKeys, sessions, users, type UserRow } from '@/db/schema'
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
import {
  DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
  DEFAULT_OPENAI_COMPATIBLE_NAME
} from '@/lib/provider-types'

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const EPHEMERAL_SESSION_TTL_MS = 24 * 60 * 60 * 1000
const SESSION_TOUCH_MS = 60 * 60 * 1000
export const MAX_FAILED_BEFORE_LOCK = 5
export const MIN_PASSWORD_LENGTH = 8

const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'api',
  'app',
  'auth',
  'billing',
  'blog',
  'chat',
  'contact',
  'dashboard',
  'docs',
  'help',
  'legal',
  'login',
  'logout',
  'lokos',
  'me',
  'null',
  'pricing',
  'privacy',
  'profile',
  'register',
  'root',
  'security',
  'settings',
  'signin',
  'signout',
  'signup',
  'status',
  'support',
  'system',
  'team',
  'terms',
  'undefined',
  'workspace'
])

export type AuthErrorCode =
  | 'invalid_credentials'
  | 'username_taken'
  | 'invalid_username'
  | 'email_taken'
  | 'invalid_email'
  | 'invalid_avatar'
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
  username: string
  email: string | null
  avatarDataUrl: string | null
  isAdmin: boolean
  createdAt: number
  keyCheck: string | null
}

function isEnvConfiguredAdmin(username: string | null | undefined, email: string | null): boolean {
  const adminUsers = (process.env.LOKOS_ADMIN_USERNAMES ?? '')
    .split(',')
    .map((s) => s.trim().replace(/^@+/, '').toLowerCase())
    .filter(Boolean)
  if (username && adminUsers.includes(username.toLowerCase())) return true

  const adminEmails = (process.env.LOKOS_ADMIN_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  if (email && adminEmails.includes(email.toLowerCase())) return true

  return false
}

let userColumnsEnsured = false
async function ensureUserColumns(db: Db): Promise<void> {
  if (userColumnsEnsured) return
  try {
    await db.execute(
      sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username" text;
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_hash" text;
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "enc_email" text;
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatar_data_url" text;
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "is_admin" boolean NOT NULL DEFAULT false;
          UPDATE "users" SET "username" = 'user_' || substr(replace("id", '-', ''), 1, 8) WHERE "username" IS NULL;
          CREATE UNIQUE INDEX IF NOT EXISTS "users_username_idx" ON "users" USING btree ("username");
          CREATE UNIQUE INDEX IF NOT EXISTS "users_email_idx" ON "users" USING btree ("email_hash");
          UPDATE "users" SET "is_admin" = true WHERE "id" = (SELECT "id" FROM "users" ORDER BY "created_at" ASC LIMIT 1) AND NOT EXISTS (SELECT 1 FROM "users" WHERE "is_admin" = true);`
    )
    userColumnsEnsured = true
  } catch {
    // Columns/indexes already migrated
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

function fallbackUsernameFromId(id: string): string {
  return `user_${id.replace(/-/g, '').slice(0, 8).toLowerCase()}`
}

const toPublic = (u: UserRow): PublicUser => {
  const email = safeDecryptEmail(u.encEmail ?? null)
  const username = u.username || fallbackUsernameFromId(u.id)
  return {
    id: u.id,
    username,
    email,
    avatarDataUrl: u.avatarDataUrl ?? null,
    isAdmin: Boolean(u.isAdmin) || isEnvConfiguredAdmin(username, email),
    createdAt: u.createdAt,
    kdfSalt: u.kdfSalt,
    kdfIterations: u.kdfIterations,
    keyCheck: u.keyCheck
  }
}

function assertStrongPassword(pw: string, minLen = MIN_PASSWORD_LENGTH): void {
  if (pw.length < minLen) {
    throw new AuthError('weak_password', `Password must be at least ${minLen} characters.`)
  }
}

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase()
}

export function validateUsernameFormat(raw: string): {
  valid: boolean
  normalized: string
  reason?: string
} {
  const normalized = normalizeUsername(raw)
  if (normalized.length < 3) {
    return {
      valid: false,
      normalized,
      reason: 'Username must be at least 3 characters.'
    }
  }
  if (normalized.length > 24) {
    return {
      valid: false,
      normalized,
      reason: 'Username cannot exceed 24 characters.'
    }
  }
  if (!/^[a-z0-9](?:[a-z0-9_.-]*[a-z0-9])?$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'Use letters, numbers, underscores, dots, or hyphens (must start and end with a letter or number).'
    }
  }
  if (/[._-]{2,}/.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'Username cannot contain consecutive punctuation.'
    }
  }
  if (RESERVED_USERNAMES.has(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'This username is reserved.'
    }
  }
  return { valid: true, normalized }
}

export async function checkUsernameAvailability(
  db: Db,
  rawUsername: string,
  excludeUserId?: string
): Promise<{ available: boolean; normalized: string; reason?: string }> {
  await ensureUserColumns(db)
  const check = validateUsernameFormat(rawUsername)
  if (!check.valid) {
    return { available: false, normalized: check.normalized, reason: check.reason }
  }
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(
      excludeUserId
        ? and(eq(users.username, check.normalized), ne(users.id, excludeUserId))
        : eq(users.username, check.normalized)
    )
    .limit(1)
  if (existing) {
    return {
      available: false,
      normalized: check.normalized,
      reason: 'Username is already taken.'
    }
  }
  return { available: true, normalized: check.normalized }
}

function validateOptionalEmail(raw?: string | null): string | null {
  const clean = raw ? normalizeEmail(raw) : ''
  if (!clean) return null
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || clean.length > 254) {
    throw new AuthError('invalid_email', 'Enter a valid email address.')
  }
  return clean
}

function validateAvatarDataUrl(raw?: string | null): string | null {
  if (raw === null || raw === undefined || raw === '') return null
  if (
    !/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(raw) ||
    raw.length > 360_000
  ) {
    throw new AuthError(
      'invalid_avatar',
      'Profile image must be a PNG, JPEG, WebP, or GIF under 250 KB.'
    )
  }
  return raw
}

let dummyHash: Promise<string> | null = null
const getDummyHash = () => (dummyHash ??= hashPassword('lokos-dummy-password-for-timing'))

async function createSession(
  db: Db,
  userId: string,
  deviceLabel: string,
  rememberMe = true
): Promise<{ token: string; sessionId: string; expiresAt: number }> {
  const token = newOpaqueToken()
  const now = Date.now()
  const id = randomUUID()
  const ttl = rememberMe ? SESSION_TTL_MS : EPHEMERAL_SESSION_TTL_MS
  const expiresAt = now + ttl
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

/**
 * Registers a user account with unique username, encrypted email, scrypt password hash,
 * and E2E KDF metadata, plus optional immediate session creation.
 */
export async function signup(
  db: Db,
  input: {
    username?: string | null
    email?: string | null
    password: string
    kdfSalt: string
    kdfIterations: number
    keyCheck: string
    createSession?: boolean
    rememberMe?: boolean
    deviceLabel?: string
  }
): Promise<{
  accountCode: string
  user: PublicUser
  token?: string
  sessionId?: string
  expiresAt?: number
}> {
  await ensureUserColumns(db)
  const userId = randomUUID()
  const cleanEmail = validateOptionalEmail(input.email)

  let normalizedUsername: string
  if (input.username && input.username.trim()) {
    const uCheck = validateUsernameFormat(input.username)
    if (!uCheck.valid) {
      throw new AuthError('invalid_username', uCheck.reason ?? 'Invalid username.')
    }
    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, uCheck.normalized))
      .limit(1)
    if (existingUser) {
      throw new AuthError('username_taken', 'That username is already taken.')
    }
    normalizedUsername = uCheck.normalized
  } else {
    normalizedUsername = fallbackUsernameFromId(userId)
  }

  // Require 8+ chars for username/email accounts, 12+ chars for legacy recovery-key-only accounts
  assertStrongPassword(input.password, input.username || cleanEmail ? 8 : 12)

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

  // First registered account on the platform automatically becomes the initial administrator
  const existingAdminCheck = await db
    .select({ id: users.id })
    .from(users)
    .limit(1)
  const grantInitialAdmin =
    existingAdminCheck.length === 0 ||
    isEnvConfiguredAdmin(normalizedUsername, cleanEmail)

  const accountCode = generateAccountCode()
  const now = Date.now()
  const [row] = await db
    .insert(users)
    .values({
      id: userId,
      username: normalizedUsername,
      accountCodeHash: hashAccountCode(accountCode),
      emailHash,
      encEmail,
      avatarDataUrl: null,
      isAdmin: grantInitialAdmin,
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

  const publicUser = toPublic(row!)
  if (input.createSession) {
    const sess = await createSession(
      db,
      row!.id,
      input.deviceLabel ?? '',
      input.rememberMe ?? true
    )
    return {
      accountCode,
      user: publicUser,
      token: sess.token,
      sessionId: sess.sessionId,
      expiresAt: sess.expiresAt
    }
  }

  return { accountCode, user: publicUser }
}

/** Signs in with Username, Email, or Recovery Key + Password. */
export async function login(
  db: Db,
  input: {
    accountCode?: string
    email?: string
    username?: string
    identifier?: string
    password: string
    rememberMe?: boolean
    deviceLabel?: string
  }
): Promise<{ token: string; sessionId: string; expiresAt: number; user: PublicUser }> {
  await ensureUserColumns(db)
  const rawIdent = (
    input.identifier ??
    input.username ??
    input.email ??
    input.accountCode ??
    ''
  ).trim()

  const isEmailLogin = rawIdent.includes('@') && !rawIdent.startsWith('@')
  const looksLikeRecoveryKey =
    Boolean(input.accountCode && !input.identifier && !input.username && !input.email) ||
    /^lks[\s-]/i.test(rawIdent)

  let user: UserRow | undefined
  if (rawIdent) {
    if (isEmailLogin) {
      const [found] = await db
        .select()
        .from(users)
        .where(eq(users.emailHash, hashEmail(rawIdent)))
        .limit(1)
      user = found
    } else if (looksLikeRecoveryKey) {
      const [found] = await db
        .select()
        .from(users)
        .where(eq(users.accountCodeHash, hashAccountCode(rawIdent)))
        .limit(1)
      user = found
    } else {
      const handle = normalizeUsername(rawIdent)
      const [byUsername] = await db
        .select()
        .from(users)
        .where(eq(users.username, handle))
        .limit(1)
      if (byUsername) {
        user = byUsername
      } else {
        const [byCode] = await db
          .select()
          .from(users)
          .where(eq(users.accountCodeHash, hashAccountCode(rawIdent)))
          .limit(1)
        user = byCode
      }
    }
  }

  if (!user) {
    await verifyPassword(input.password, await getDummyHash())
    throw new AuthError('invalid_credentials', 'Invalid username, email, or password.')
  }

  const now = Date.now()
  if (user.lockedUntil > now) {
    throw new AuthError(
      'locked',
      'Too many failed sign-in attempts. Please try again shortly.',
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
    throw new AuthError('invalid_credentials', 'Invalid username, email, or password.')
  }

  if (user.failedLogins > 0 || user.lockedUntil > 0) {
    await db.update(users).set({ failedLogins: 0, lockedUntil: 0 }).where(eq(users.id, user.id))
  }
  const s = await createSession(
    db,
    user.id,
    input.deviceLabel ?? '',
    input.rememberMe ?? true
  )
  return { ...s, user: toPublic(user) }
}

export async function getSessionUser(
  db: Db,
  token: string | undefined
): Promise<{ user: PublicUser; sessionId: string } | null> {
  if (!token) return null
  await ensureUserColumns(db)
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

/** Updates a user's unique username, email address, or profile picture. */
export async function updateProfile(
  db: Db,
  input: {
    userId: string
    username?: string
    email?: string | null
    currentPassword?: string
    avatarDataUrl?: string | null
  }
): Promise<PublicUser> {
  await ensureUserColumns(db)
  const [existing] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1)
  if (!existing) throw new AuthError('not_found', 'Account not found.')

  const patch: Partial<typeof users.$inferInsert> = {}

  if (input.username !== undefined) {
    const check = await checkUsernameAvailability(db, input.username, input.userId)
    if (!check.available) {
      const fmt = validateUsernameFormat(input.username)
      throw new AuthError(
        fmt.valid ? 'username_taken' : 'invalid_username',
        check.reason ?? 'Username is unavailable.'
      )
    }
    patch.username = check.normalized
  }

  if (input.email !== undefined) {
    const currentEmail = safeDecryptEmail(existing.encEmail ?? null)
    const nextEmail = validateOptionalEmail(input.email)
    if (nextEmail !== currentEmail) {
      if (!input.currentPassword || !(await verifyPassword(input.currentPassword, existing.pwHash))) {
        throw new AuthError('invalid_credentials', 'Confirm your current password to change your email address.')
      }
      if (nextEmail) {
        const nextHash = hashEmail(nextEmail)
        const [taken] = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.emailHash, nextHash), ne(users.id, input.userId)))
          .limit(1)
        if (taken) {
          throw new AuthError('email_taken', 'An account with this email already exists.')
        }
        patch.emailHash = nextHash
        patch.encEmail = encryptSecret(nextEmail)
      } else {
        patch.emailHash = null
        patch.encEmail = null
      }
    }
  }

  if (input.avatarDataUrl !== undefined) {
    patch.avatarDataUrl = validateAvatarDataUrl(input.avatarDataUrl)
  }

  if (Object.keys(patch).length === 0) {
    return toPublic(existing)
  }

  const [updated] = await db
    .update(users)
    .set(patch)
    .where(eq(users.id, input.userId))
    .returning()
  return toPublic(updated!)
}

/** Permanently deletes an authenticated user's account and all owned data after password verification. */
export async function deleteAccount(
  db: Db,
  input: {
    userId: string
    password: string
  }
): Promise<void> {
  await ensureUserColumns(db)
  const [user] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1)
  if (!user) throw new AuthError('not_found', 'Account not found.')
  if (!(await verifyPassword(input.password, user.pwHash))) {
    throw new AuthError('invalid_credentials', 'Incorrect password. Account deletion cancelled.')
  }
  await db.delete(users).where(eq(users.id, input.userId))
}

/** Resets forgotten password using username/email + Account Recovery Key. */
export async function resetPasswordWithRecoveryKey(
  db: Db,
  input: {
    identifier: string
    recoveryKey: string
    newPassword: string
    kdfSalt: string
    kdfIterations: number
    keyCheck: string
    deviceLabel?: string
  }
): Promise<{ token: string; sessionId: string; expiresAt: number; user: PublicUser }> {
  await ensureUserColumns(db)
  const rawIdent = input.identifier.trim()
  const isEmail = rawIdent.includes('@') && !rawIdent.startsWith('@')

  const [user] = rawIdent
    ? await db
        .select()
        .from(users)
        .where(
          isEmail
            ? eq(users.emailHash, hashEmail(rawIdent))
            : eq(users.username, normalizeUsername(rawIdent))
        )
        .limit(1)
    : []

  const expectedCodeHash = hashAccountCode(input.recoveryKey.trim())
  if (!user || user.accountCodeHash !== expectedCodeHash) {
    await verifyPassword(input.newPassword, await getDummyHash())
    throw new AuthError(
      'invalid_credentials',
      'Username/email or Account Recovery Key did not match.'
    )
  }

  assertStrongPassword(input.newPassword, 8)
  const newHash = await hashPassword(input.newPassword)

  await db.transaction(async (tx) => {
    // Clear old E2E blobs encrypted under the forgotten password so the account starts cleanly
    await tx.delete(encBlobs).where(eq(encBlobs.userId, user.id))
    await tx.delete(sessions).where(eq(sessions.userId, user.id))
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
      .where(eq(users.id, user.id))
  })

  const [refreshed] = await db.select().from(users).where(eq(users.id, user.id)).limit(1)
  const sess = await createSession(db, user.id, input.deviceLabel ?? '', true)
  return { ...sess, user: toPublic(refreshed!) }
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
  await ensureUserColumns(db)
  const [user] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1)
  if (!user) throw new AuthError('not_found', 'Account not found.')
  assertStrongPassword(input.newPassword, user.username || user.emailHash ? 8 : 12)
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
