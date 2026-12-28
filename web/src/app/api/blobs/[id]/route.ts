import type { NextRequest } from 'next/server'
import { getDb } from '@/db'
import { deleteBlob } from '@/lib/blob-service'
import { errorResponse, HttpError, json, requireUser } from '@/lib/http'

export const runtime = 'nodejs'

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { user } = await requireUser(req)
    const { id } = await params
    if (!(await deleteBlob(getDb(), user.id, id))) {
      throw new HttpError(404, 'not_found', 'Item not found.')
    }
    return json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
