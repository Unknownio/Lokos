import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { login } from '@/lib/auth-service'
import { errorResponse, json, rateLimit, readJson, setSessionCookie } from '@/lib/http'

const body = z
  .object({
    identifier: z.string().min(4).max(254).optional(),
    email: z.string().min(4).max(254).optional(),
    accountCode: z.string().min(8).max(64).optional(),
    password: z.string().min(1).max(200),
    deviceLabel: z.string().max(120).optional()
  })
  .refine((d) => Boolean(d.identifier || d.email || d.accountCode), {
    message: 'Enter your email address or Account Code.'
  })

export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'login', 20, 10 * 60_000)
    const input = await readJson(req, body)
    const s = await login(getDb(), input)
    const res = json({
      user: {
        id: s.user.id,
        email: s.user.email,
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
