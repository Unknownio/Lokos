import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { changePassword } from '@/lib/auth-service'
import { errorResponse, json, rateLimit, readJson, requireUser } from '@/lib/http'

export const runtime = 'nodejs'

const body = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(12).max(200),
  kdfSalt: z.string().min(16).max(64),
  kdfIterations: z.number().int().min(100_000).max(5_000_000),
  keyCheck: z.string().min(10).max(500),
  blobs: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        encData: z.string().max(5 * 1024 * 1024),
        iv: z.string().min(1).max(64)
      })
    )
    .max(20_000)
})

export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'chpw', 10, 60 * 60_000)
    const { user, sessionId } = await requireUser(req)
    const input = await readJson(req, body)
    await changePassword(getDb(), { ...input, userId: user.id, currentSessionId: sessionId })
    return json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
