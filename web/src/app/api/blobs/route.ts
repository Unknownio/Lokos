import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { BLOB_KINDS, listBlobs, putBlob, usedBytes, USER_QUOTA_BYTES } from '@/lib/blob-service'
import { errorResponse, HttpError, json, readJson, requireUser } from '@/lib/http'

export const runtime = 'nodejs'

const putBody = z.object({
  id: z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/),
  kind: z.enum(BLOB_KINDS),
  encData: z.string().min(1).max(6 * 1024 * 1024),
  iv: z.string().min(1).max(64)
})

export async function GET(req: NextRequest) {
  try {
    const { user } = await requireUser(req)
    const kindRaw = req.nextUrl.searchParams.get('kind')
    const kind = kindRaw ? z.enum(BLOB_KINDS).safeParse(kindRaw) : null
    if (kind && !kind.success) throw new HttpError(400, 'bad_request', 'Unknown kind.')
    const since = Number(req.nextUrl.searchParams.get('since') ?? 0)
    const db = getDb()
    return json({
      blobs: await listBlobs(db, user.id, {
        kind: kind?.success ? kind.data : undefined,
        since: Number.isFinite(since) ? since : 0
      }),
      usedBytes: await usedBytes(db, user.id),
      quotaBytes: USER_QUOTA_BYTES,
      serverTime: Date.now()
    })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { user } = await requireUser(req)
    const input = await readJson(req, putBody)
    return json(await putBlob(getDb(), user.id, input))
  } catch (e) {
    return errorResponse(e)
  }
}
