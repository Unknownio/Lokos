import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { signup } from '@/lib/auth-service'
import { errorResponse, json, rateLimit, readJson, setSessionCookie } from '@/lib/http'

const body = z.object({
  username: z.string().min(3).max(24).nullable().optional(),
  email: z.string().max(254).nullable().optional(),
  password: z.string().min(8).max(200),
  kdfSalt: z.string().min(16).max(64),
  kdfIterations: z.number().int().min(100_000).max(5_000_000),
  keyCheck: z.string().min(10).max(500),
  createSession: z.boolean().optional(),
  rememberMe: z.boolean().optional(),
  deviceLabel: z.string().max(120).optional()
})

export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'signup', 15, 60 * 60_000)
    const input = await readJson(req, body)
    const result = await signup(getDb(), {
      ...input,
      createSession: input.createSession ?? true
    })
    const res = json(
      {
        accountCode: result.accountCode,
        userId: result.user.id,
        username: result.user.username,
        email: result.user.email,
        user: result.user
      },
      201
    )
    if (result.token) {
      setSessionCookie(res, result.token, { rememberMe: input.rememberMe ?? true })
    }
    return res
  } catch (e) {
    return errorResponse(e)
  }
}
