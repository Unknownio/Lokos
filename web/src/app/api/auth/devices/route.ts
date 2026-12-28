import type { NextRequest } from 'next/server'
import { getDb } from '@/db'
import { listDevices } from '@/lib/auth-service'
import { errorResponse, json, requireUser } from '@/lib/http'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  try {
    const { user, sessionId } = await requireUser(req)
    return json({ devices: await listDevices(getDb(), user.id, sessionId) })
  } catch (e) {
    return errorResponse(e)
  }
}
