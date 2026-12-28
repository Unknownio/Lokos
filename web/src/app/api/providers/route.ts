import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { errorResponse, json, readJson, requireUser } from '@/lib/http'
import { CLOUD_PROVIDER_KINDS, createProvider, listProviders } from '@/lib/provider-service'

const createBody = z.object({
  kind: z.enum(CLOUD_PROVIDER_KINDS),
  name: z.string().min(1).max(80),
  baseUrl: z.string().max(500).optional(),
  apiKey: z.string().max(500).nullable().optional(),
  enabled: z.boolean().optional()
})

export async function GET(req: NextRequest) {
  try {
    const { user } = await requireUser(req)
    return json({ providers: await listProviders(getDb(), user.id) })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user } = await requireUser(req)
    const input = await readJson(req, createBody)
    const provider = await createProvider(getDb(), user.id, input)
    return json({ provider }, 201)
  } catch (e) {
    return errorResponse(e)
  }
}
