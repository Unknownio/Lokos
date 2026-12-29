import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex
} from 'drizzle-orm/pg-core'

const ms = (name: string) => bigint(name, { mode: 'number' })

/** Registered user accounts with unique username, encrypted email, avatar, and E2E KDF parameters. */
export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    /** Unique lowercase username handle (3-24 chars, [a-z0-9_.-]) */
    username: text('username'),
    /** sha256(normalized recovery key) - lookup key, raw recovery key is never stored */
    accountCodeHash: text('account_code_hash').notNull(),
    /** Optional sha256(lowercased email) for email+password login */
    emailHash: text('email_hash'),
    /** Optional AES-256-GCM encrypted email (never stored in plaintext in Postgres) */
    encEmail: text('enc_email'),
    /** Optional resized profile picture data URL (data:image/...;base64,...) */
    avatarDataUrl: text('avatar_data_url'),
    /** scrypt hash of the password (server-side login check) */
    pwHash: text('pw_hash').notNull(),
    /** random salt (base64) used by the BROWSER to derive the E2E key from the password */
    kdfSalt: text('kdf_salt').notNull(),
    kdfIterations: integer('kdf_iterations').notNull().default(600000),
    /** E2E key-check blob (ciphertext of a known string) so the client can verify the derived key */
    keyCheck: text('key_check'),
    /** Platform administrator flag (first registered account or env-configured admin) */
    isAdmin: boolean('is_admin').notNull().default(false),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: ms('locked_until').notNull().default(0),
    createdAt: ms('created_at').notNull()
  },
  (t) => [
    uniqueIndex('users_username_idx').on(t.username),
    uniqueIndex('users_code_idx').on(t.accountCodeHash),
    uniqueIndex('users_email_idx').on(t.emailHash)
  ]
)

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** sha256 of the opaque cookie token */
    tokenHash: text('token_hash').notNull(),
    deviceLabel: text('device_label').notNull().default(''),
    createdAt: ms('created_at').notNull(),
    lastSeen: ms('last_seen').notNull(),
    expiresAt: ms('expires_at').notNull()
  },
  (t) => [
    uniqueIndex('sessions_token_idx').on(t.tokenHash),
    index('sessions_user_idx').on(t.userId)
  ]
)

/** Provider API keys, AES-256-GCM encrypted with the server master key. Never returned to clients. */
export const providerKeys = pgTable(
  'provider_keys',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    baseUrl: text('base_url').notNull().default(''),
    enabled: boolean('enabled').notNull().default(true),
    /** "iv.tag.ciphertext" (base64url) */
    encKey: text('enc_key'),
    createdAt: ms('created_at').notNull(),
    updatedAt: ms('updated_at').notNull()
  },
  (t) => [index('provider_keys_user_idx').on(t.userId)]
)

/** Opaque E2E-encrypted client data (conversations, messages, documents, memory, settings). */
export const encBlobs = pgTable(
  'enc_blobs',
  {
    /** client-chosen id (uuid) */
    id: text('id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** base64 ciphertext (AES-GCM, tag appended) */
    encData: text('enc_data').notNull(),
    iv: text('iv').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    deleted: boolean('deleted').notNull().default(false),
    updatedAt: ms('updated_at').notNull()
  },
  (t) => [
    uniqueIndex('enc_blobs_pk').on(t.userId, t.id),
    index('enc_blobs_sync_idx').on(t.userId, t.kind, t.updatedAt)
  ]
)

export type UserRow = typeof users.$inferSelect
export type SessionRow = typeof sessions.$inferSelect
export type ProviderKeyRow = typeof providerKeys.$inferSelect
export type EncBlobRow = typeof encBlobs.$inferSelect

/** Global platform governance settings configured by administrators (e.g. Web Model Visibility Policy). */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedBy: text('updated_by'),
  updatedAt: ms('updated_at').notNull()
})

export type PlatformSettingRow = typeof platformSettings.$inferSelect
export const _sql = sql
