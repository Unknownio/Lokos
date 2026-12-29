import type { NextRequest } from 'next/server'
import { getDb } from '@/db'
import { checkUsernameAvailability } from '@/lib/auth-service'
import { errorResponse, json, rateLimit } from '@/lib/http'

export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'check-username', 60, 5 * 60_000)
    const raw = req.nextUrl.searchParams.get('username') ?? ''
    const result = await checkUsernameAvailability(getDb(), raw)
    return json(result)
  } catch (e) {
    return errorResponse(e)
  }
}
