import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { errorResponse, HttpError, json, readJson, requireUser } from '@/lib/http'
import { deleteProvider, updateProvider } from '@/lib/provider-service'

const patchBody = z.object({
  name: z.string().min(1).max(80).optional(),
  baseUrl: z.string().max(500).optional(),
  apiKey: z.string().max(500).nullable().optional(),
  enabled: z.boolean().optional()
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { user } = await requireUser(req)
    const { id } = await params
    const input = await readJson(req, patchBody)
    return json({ provider: await updateProvider(getDb(), user.id, id, input) })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { user } = await requireUser(req)
    const { id } = await params
    if (!(await deleteProvider(getDb(), user.id, id))) {
      throw new HttpError(404, 'not_found', 'Provider not found.')
    }
    return json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
