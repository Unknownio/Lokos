import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { login } from '@/lib/auth-service'
import { errorResponse, json, rateLimit, readJson, setSessionCookie } from '@/lib/http'

export const runtime = 'nodejs'

const body = z.object({
  accountCode: z.string().min(8).max(64),
  password: z.string().min(1).max(200),
  deviceLabel: z.string().max(120).optional()
})

export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'login', 20, 10 * 60_000)
    const input = await readJson(req, body)
    const s = await login(getDb(), input)
    const res = json({
      user: {
        id: s.user.id,
        kdfSalt: s.user.kdfSalt,
        kdfIterations: s.user.kdfIterations,
        keyCheck: s.user.keyCheck
      }
    })
    setSessionCookie(res, s.token)
    return res
  } catch (e) {
    return errorResponse(e)
  }
}
