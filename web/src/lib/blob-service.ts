import { and, eq, gt, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { encBlobs } from '@/db/schema'

export const BLOB_KINDS = [
  'conversation',
  'message',
  'document',
  'memory',
  'settings',
  'folder',
  'prompt',
  'agent',
  'comparison',
  'activity'
] as const
export type BlobKind = (typeof BLOB_KINDS)[number]

export const MAX_BLOB_BYTES = 5 * 1024 * 1024
export const USER_QUOTA_BYTES = 50 * 1024 * 1024

export class BlobError extends Error {
  constructor(
    readonly code: 'too_large' | 'quota_exceeded',
    message: string
  ) {
    super(message)
  }
}

export interface BlobDTO {
  id: string
  kind: BlobKind
  encData: string
  iv: string
  deleted: boolean
  updatedAt: number
}

export async function listBlobs(
  db: Db,
  userId: string,
  opts: { kind?: BlobKind; since?: number } = {}
): Promise<BlobDTO[]> {
  const conds = [eq(encBlobs.userId, userId), gt(encBlobs.updatedAt, opts.since ?? 0)]
  if (opts.kind) conds.push(eq(encBlobs.kind, opts.kind))
  const rows = await db
    .select()
    .from(encBlobs)
    .where(and(...conds))
    .orderBy(encBlobs.updatedAt)
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as BlobKind,
    encData: r.encData,
    iv: r.iv,
    deleted: r.deleted,
    updatedAt: r.updatedAt
  }))
}

export async function usedBytes(db: Db, userId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${encBlobs.sizeBytes}), 0)::float8` })
    .from(encBlobs)
    .where(and(eq(encBlobs.userId, userId), eq(encBlobs.deleted, false)))
  return Number(row?.total ?? 0)
}

/** Last-write-wins upsert. The server stamps updatedAt so it works as a monotonic sync cursor. */
export async function putBlob(
  db: Db,
  userId: string,
  input: { id: string; kind: BlobKind; encData: string; iv: string }
): Promise<{ id: string; updatedAt: number }> {
  const size = input.encData.length
  if (size > MAX_BLOB_BYTES) {
    throw new BlobError('too_large', 'Item is too large (max 5 MB).')
  }
  const [existing] = await db
    .select({ size: encBlobs.sizeBytes, deleted: encBlobs.deleted })
    .from(encBlobs)
    .where(and(eq(encBlobs.userId, userId), eq(encBlobs.id, input.id)))
    .limit(1)
  const already = existing && !existing.deleted ? existing.size : 0
  if ((await usedBytes(db, userId)) - already + size > USER_QUOTA_BYTES) {
    throw new BlobError('quota_exceeded', 'Storage quota exceeded (50 MB).')
  }
  const updatedAt = Date.now()
  await db
    .insert(encBlobs)
    .values({
      id: input.id,
      userId,
      kind: input.kind,
      encData: input.encData,
      iv: input.iv,
      sizeBytes: size,
      deleted: false,
      updatedAt
    })
    .onConflictDoUpdate({
      target: [encBlobs.userId, encBlobs.id],
      set: {
        kind: input.kind,
        encData: input.encData,
        iv: input.iv,
        sizeBytes: size,
        deleted: false,
        updatedAt
      }
    })
  return { id: input.id, updatedAt }
}

/** Soft delete (tombstone) so other devices learn about the deletion when they sync. */
export async function deleteBlob(db: Db, userId: string, id: string): Promise<boolean> {
  const res = await db
    .update(encBlobs)
    .set({ deleted: true, encData: '', iv: '', sizeBytes: 0, updatedAt: Date.now() })
    .where(and(eq(encBlobs.userId, userId), eq(encBlobs.id, id)))
    .returning({ id: encBlobs.id })
  return res.length > 0
}
