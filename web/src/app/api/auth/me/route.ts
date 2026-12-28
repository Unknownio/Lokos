import type { NextRequest } from 'next/server'
import { errorResponse, json, requireUser } from '@/lib/http'

export const runtime = 'nodejs'

/** Returns the signed-in user's KDF params + key check so the browser can re-derive its E2E key. */
export async function GET(req: NextRequest) {
  try {
    const { user } = await requireUser(req)
    return json({ user })
  } catch (e) {
    return errorResponse(e)
  }
}
