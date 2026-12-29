import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import {
  errorResponse,
  HttpError,
  json,
  rateLimit,
  readJson,
  requireUser
} from '@/lib/http'
import { getWebModelPolicy, saveWebModelPolicy } from '@/lib/web-model-policy'

const updatePolicySchema = z.object({
  mode: z.enum(['small_only', 'all', 'specific']),
  allowedModels: z.array(z.string().max(260)).max(500).optional()
})

export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'model-policy-read', 120, 60_000)
    const { user } = await requireUser(req)
    const policy = await getWebModelPolicy(getDb())
    return json({
      policy,
      isAdmin: user.isAdmin
    })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function PUT(req: NextRequest) {
  try {
    rateLimit(req, 'model-policy-write', 30, 60_000)
    const { user } = await requireUser(req)
    if (!user.isAdmin) {
      throw new HttpError(
        403,
        'forbidden',
        'Administrator privileges are required to update the Web Model Policy.'
      )
    }
    const body = await readJson(req, updatePolicySchema)
    const policy = await saveWebModelPolicy(getDb(), user.id, {
      mode: body.mode,
      allowedModels: body.allowedModels ?? []
    })
    return json({
      policy,
      isAdmin: true
    })
  } catch (e) {
    return errorResponse(e)
  }
}
