import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { updateProfile } from '@/lib/auth-service'
import { errorResponse, json, rateLimit, readJson, requireUser } from '@/lib/http'

const body = z.object({
  username: z.string().min(3).max(24).optional(),
  email: z.string().max(254).nullable().optional(),
  currentPassword: z.string().min(1).max(200).optional(),
  avatarDataUrl: z.string().max(360_000).nullable().optional()
})

export async function PATCH(req: NextRequest) {
  try {
    rateLimit(req, 'account-profile', 30, 10 * 60_000)
    const { user } = await requireUser(req)
    const input = await readJson(req, body)
    const updated = await updateProfile(getDb(), {
      userId: user.id,
      ...input
    })
    return json({ user: updated })
  } catch (e) {
    return errorResponse(e)
  }
}
