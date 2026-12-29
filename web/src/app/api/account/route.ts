import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { deleteAccount } from '@/lib/auth-service'
import { clearSessionCookie, errorResponse, json, rateLimit, readJson, requireUser } from '@/lib/http'

const body = z.object({
  password: z.string().min(1).max(200),
  confirmUsername: z.string().max(64).optional()
})

export async function DELETE(req: NextRequest) {
  try {
    rateLimit(req, 'account-delete', 10, 30 * 60_000)
    const { user } = await requireUser(req)
    const input = await readJson(req, body)
    if (
      input.confirmUsername &&
      input.confirmUsername.trim().replace(/^@/, '').toLowerCase() !== user.username.toLowerCase()
    ) {
      return json(
        { error: { code: 'confirmation_mismatch', message: 'Username confirmation did not match.' } },
        400
      )
    }
    await deleteAccount(getDb(), {
      userId: user.id,
      password: input.password
    })
    const res = json({ ok: true })
    clearSessionCookie(res)
    return res
  } catch (e) {
    return errorResponse(e)
  }
}
