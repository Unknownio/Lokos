import { sql } from 'drizzle-orm'
import type { NextRequest } from 'next/server'
import { getDb } from '@/db'
import { errorResponse, json, rateLimit, requireUser } from '@/lib/http'
import { listProviders } from '@/lib/provider-service'

/**
 * Authenticated user-specific workspace & infrastructure health summary.
 * Pings Postgres directly without exposing connection strings, hostnames, or API keys.
 */
export async function GET(req: NextRequest) {
  try {
    rateLimit(req, 'dashboard-status', 60, 60_000)
    const apiStart = performance.now()
    const { user } = await requireUser(req)
    const db = getDb()

    let dbConnected = false
    let dbLatencyMs = 0
    try {
      const dbStart = performance.now()
      await db.execute(sql`SELECT 1`)
      dbLatencyMs = Math.max(1, Math.round(performance.now() - dbStart))
      dbConnected = true
    } catch {
      dbConnected = false
    }

    const providers = await listProviders(db, user.id)
    const enabledProviders = providers.filter((p) => p.enabled)
    const localProviders = providers.filter((p) => p.locality === 'local')
    const authRequiredCount = enabledProviders.filter(
      (p) =>
        (p.kind === 'openai' ||
          p.kind === 'anthropic' ||
          p.kind === 'gemini' ||
          p.kind === 'openrouter') &&
        !p.hasKey
    ).length

    return json({
      status: dbConnected ? ('healthy' as const) : ('degraded' as const),
      backend: {
        ok: true,
        status: 'online' as const,
        latencyMs: Math.max(1, Math.round(performance.now() - apiStart)),
        checkedAt: Date.now()
      },
      database: {
        ok: dbConnected,
        status: dbConnected ? ('connected' as const) : ('degraded' as const),
        latencyMs: dbLatencyMs
      },
      providers: {
        total: providers.length,
        configuredCount: providers.length,
        enabled: enabledProviders.length,
        enabledCount: enabledProviders.length,
        localConfigured: localProviders.length,
        localConfiguredCount: localProviders.length,
        localEnabled: localProviders.filter((p) => p.enabled).length,
        authRequiredCount
      }
    })
  } catch (e) {
    return errorResponse(e)
  }
}
