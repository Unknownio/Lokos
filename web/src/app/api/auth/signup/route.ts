import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { signup } from '@/lib/auth-service'
import { errorResponse, json, rateLimit, readJson } from '@/lib/http'

export const runtime = 'nodejs'

const body = z.object({
  password: z.string().min(12).max(200),
  kdfSalt: z.string().min(16).max(64),
  kdfIterations: z.number().int().min(100_000).max(5_000_000),
  keyCheck: z.string().min(10).max(500)
})

export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'signup', 5, 60 * 60_000)
    const input = await readJson(req, body)
    const { accountCode, user } = await signup(getDb(), input)
    // The Account Code is shown ONCE. The user must save it; there is no email recovery.
    return json({ accountCode, userId: user.id }, 201)
  } catch (e) {
    return errorResponse(e)
  }
}
