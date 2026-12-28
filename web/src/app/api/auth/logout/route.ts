import type { NextRequest } from 'next/server'
import { getDb } from '@/db'
import { logout } from '@/lib/auth-service'
import { clearSessionCookie, errorResponse, json, SESSION_COOKIE } from '@/lib/http'
import { requireUser } from '@/lib/http'

export const runtime = 'nodejs'

export async function POST(req: NextRequest) {
  try {
    await requireUser(req)
    await logout(getDb(), req.cookies.get(SESSION_COOKIE)?.value)
    const res = json({ ok: true })
    clearSessionCookie(res)
    return res
  } catch (e) {
    return errorResponse(e)
  }
}
