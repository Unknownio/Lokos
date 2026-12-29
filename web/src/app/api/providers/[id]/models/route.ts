import type { NextRequest } from 'next/server'
import { getDb } from '@/db'
import { errorResponse, json, requireUser } from '@/lib/http'
import { fetchProviderModelsWithPolicy } from '@/lib/provider-service'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { user } = await requireUser(req)
    const { id } = await params
    const freeOnly = req.nextUrl.searchParams.get('freeOnly') === '1'
    const includeCatalog =
      req.nextUrl.searchParams.get('includeCatalog') === '1' && user.isAdmin
    const t0 = performance.now()
    const result = await fetchProviderModelsWithPolicy(getDb(), user.id, id, { freeOnly })
    return json({
      models: result.models,
      count: result.models.length,
      hiddenCodingCount: result.hiddenCodingCount,
      hiddenByPolicyCount: result.hiddenByPolicyCount,
      policyMode: result.policyMode,
      ...(includeCatalog ? { adminCatalog: result.adminCatalog } : {}),
      latencyMs: Math.round(performance.now() - t0)
    })
  } catch (e) {
    return errorResponse(e)
  }
}
