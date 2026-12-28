import type { NextRequest } from 'next/server'
import { getDb } from '@/db'
import { revokeDevice } from '@/lib/auth-service'
import { errorResponse, HttpError, json, requireUser } from '@/lib/http'

export const runtime = 'nodejs'

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { user } = await requireUser(req)
    const { id } = await params
    if (!(await revokeDevice(getDb(), user.id, id))) {
      throw new HttpError(404, 'not_found', 'Device not found.')
    }
    return json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
