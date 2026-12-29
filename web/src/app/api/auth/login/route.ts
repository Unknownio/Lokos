import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { login } from '@/lib/auth-service'
import { errorResponse, json, rateLimit, readJson, setSessionCookie } from '@/lib/http'

const body = z
  .object({
    identifier: z.string().min(3).max(254).optional(),
    username: z.string().min(3).max(64).optional(),
    email: z.string().min(4).max(254).optional(),
    accountCode: z.string().min(8).max(64).optional(),
    password: z.string().min(1).max(200),
    rememberMe: z.boolean().optional(),
    deviceLabel: z.string().max(120).optional()
  })
  .refine((d) => Boolean(d.identifier || d.username || d.email || d.accountCode), {
    message: 'Enter your username or email address.'
  })

export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'login', 20, 10 * 60_000)
    const input = await readJson(req, body)
    const s = await login(getDb(), input)
    const res = json({ user: s.user })
    setSessionCookie(res, s.token, { rememberMe: input.rememberMe ?? true })
    return res
  } catch (e) {
    return errorResponse(e)
  }
}
