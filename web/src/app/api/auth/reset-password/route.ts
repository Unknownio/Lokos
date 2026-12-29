import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { resetPasswordWithRecoveryKey } from '@/lib/auth-service'
import { errorResponse, json, rateLimit, readJson, setSessionCookie } from '@/lib/http'

const body = z.object({
  identifier: z.string().min(3).max(254),
  recoveryKey: z.string().min(8).max(64),
  newPassword: z.string().min(8).max(200),
  kdfSalt: z.string().min(16).max(64),
  kdfIterations: z.number().int().min(100_000).max(5_000_000),
  keyCheck: z.string().min(10).max(500),
  deviceLabel: z.string().max(120).optional()
})

export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'reset-pw', 10, 30 * 60_000)
    const input = await readJson(req, body)
    const s = await resetPasswordWithRecoveryKey(getDb(), input)
    const res = json({ user: s.user })
    setSessionCookie(res, s.token, { rememberMe: true })
    return res
  } catch (e) {
    return errorResponse(e)
  }
}
