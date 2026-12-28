import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { Db } from '@/db'
import { providerKeys, type ProviderKeyRow } from '@/db/schema'
import { decryptSecret, encryptSecret } from './crypto'
import { HttpError } from './http'
import { assertSafeUpstreamUrl, redactSecrets } from './ssrf'

export const CLOUD_PROVIDER_KINDS = [
  'openrouter',
  'openai',
  'gemini',
  'anthropic',
  'openai-compatible'
] as const

export type CloudProviderKind = (typeof CLOUD_PROVIDER_KINDS)[number]

export const DEFAULT_BASE_URLS: Record<CloudProviderKind, string> = {
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com/v1',
  'openai-compatible': ''
}

export interface ProviderDTO {
  id: string
  kind: CloudProviderKind
  name: string
  baseUrl: string
  enabled: boolean
  hasKey: boolean
  updatedAt: number
}

export interface CloudModelDTO {
  providerId: string
  providerName: string
  providerKind: CloudProviderKind
  modelId: string
  displayName: string
  isFree: boolean
  inputPerMTokUsd: number | null
  outputPerMTokUsd: number | null
}

function toDTO(r: ProviderKeyRow): ProviderDTO {
  return {
    id: r.id,
    kind: r.kind as CloudProviderKind,
    name: r.name,
    baseUrl: r.baseUrl || DEFAULT_BASE_URLS[r.kind as CloudProviderKind] || '',
    enabled: r.enabled,
    hasKey: Boolean(r.encKey),
    updatedAt: r.updatedAt
  }
}

export async function listProviders(db: Db, userId: string): Promise<ProviderDTO[]> {
  const rows = await db
    .select()
    .from(providerKeys)
    .where(eq(providerKeys.userId, userId))
  return rows.sort((a, b) => a.createdAt - b.createdAt).map(toDTO)
}

export async function getDecryptedProvider(
  db: Db,
  userId: string,
  providerId: string
): Promise<{ row: ProviderDTO; apiKey: string | null }> {
  const [r] = await db
    .select()
    .from(providerKeys)
    .where(and(eq(providerKeys.userId, userId), eq(providerKeys.id, providerId)))
    .limit(1)
  if (!r) throw new HttpError(404, 'not_found', 'Provider not found.')
  return {
    row: toDTO(r),
    apiKey: r.encKey ? decryptSecret(r.encKey) : null
  }
}

export async function createProvider(
  db: Db,
  userId: string,
  input: {
    kind: CloudProviderKind
    name: string
    baseUrl?: string
    apiKey?: string | null
    enabled?: boolean
  }
): Promise<ProviderDTO> {
  const baseUrl = (input.baseUrl?.trim() || DEFAULT_BASE_URLS[input.kind]).replace(/\/+$/, '')
  if (!baseUrl) {
    throw new HttpError(400, 'bad_request', 'Base URL is required for custom/Home Bridge endpoints.')
  }
  await assertSafeUpstreamUrl(baseUrl)
  const now = Date.now()
  const [row] = await db
    .insert(providerKeys)
    .values({
      id: randomUUID(),
      userId,
      kind: input.kind,
      name: input.name.trim(),
      baseUrl,
      enabled: input.enabled ?? true,
      encKey: input.apiKey?.trim() ? encryptSecret(input.apiKey.trim()) : null,
      createdAt: now,
      updatedAt: now
    })
    .returning()
  return toDTO(row!)
}

export async function updateProvider(
  db: Db,
  userId: string,
  providerId: string,
  input: {
    name?: string
    baseUrl?: string
    apiKey?: string | null
    enabled?: boolean
  }
): Promise<ProviderDTO> {
  const [existing] = await db
    .select()
    .from(providerKeys)
    .where(and(eq(providerKeys.userId, userId), eq(providerKeys.id, providerId)))
    .limit(1)
  if (!existing) throw new HttpError(404, 'not_found', 'Provider not found.')

  const nextUrl =
    input.baseUrl !== undefined
      ? (input.baseUrl.trim() || DEFAULT_BASE_URLS[existing.kind as CloudProviderKind]).replace(
          /\/+$/,
          ''
        )
      : existing.baseUrl
  await assertSafeUpstreamUrl(nextUrl)

  const nextEncKey =
    input.apiKey === undefined
      ? existing.encKey
      : input.apiKey && input.apiKey.trim()
        ? encryptSecret(input.apiKey.trim())
        : null

  const [updated] = await db
    .update(providerKeys)
    .set({
      name: input.name?.trim() || existing.name,
      baseUrl: nextUrl,
      enabled: input.enabled ?? existing.enabled,
      encKey: nextEncKey,
      updatedAt: Date.now()
    })
    .where(and(eq(providerKeys.userId, userId), eq(providerKeys.id, providerId)))
    .returning()
  return toDTO(updated!)
}

export async function deleteProvider(db: Db, userId: string, providerId: string): Promise<boolean> {
  const res = await db
    .delete(providerKeys)
    .where(and(eq(providerKeys.userId, userId), eq(providerKeys.id, providerId)))
    .returning({ id: providerKeys.id })
  return res.length > 0
}

const DEPRECATED_GEMINI_RE = /gemini-(?:1\.0|1\.5|pro-vision)|bison|gecko|aqa|embedding|imagen|veo|tts/i

export async function fetchProviderModels(
  db: Db,
  userId: string,
  providerId: string,
  opts: { freeOnly?: boolean } = {}
): Promise<CloudModelDTO[]> {
  const { row, apiKey } = await getDecryptedProvider(db, userId, providerId)
  const base = row.baseUrl.replace(/\/+$/, '')
  await assertSafeUpstreamUrl(base)

  try {
    if (row.kind === 'anthropic') {
      return [
        {
          providerId: row.id,
          providerName: row.name,
          providerKind: row.kind,
          modelId: 'claude-sonnet-4-5',
          displayName: 'Claude Sonnet 4.5',
          isFree: false,
          inputPerMTokUsd: 3,
          outputPerMTokUsd: 15
        },
        {
          providerId: row.id,
          providerName: row.name,
          providerKind: row.kind,
          modelId: 'claude-3-5-haiku-latest',
          displayName: 'Claude 3.5 Haiku',
          isFree: false,
          inputPerMTokUsd: 0.8,
          outputPerMTokUsd: 4
        }
      ]
    }

    if (row.kind === 'gemini') {
      const u = new URL(`${base}/models`)
      if (apiKey) u.searchParams.set('key', apiKey)
      const res = await fetch(u, { signal: AbortSignal.timeout(15_000) })
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`)
      const data = (await res.json()) as {
        models?: {
          name?: string
          displayName?: string
          supportedGenerationMethods?: string[]
        }[]
      }
      return (data.models ?? [])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => {
          const modelId = (m.name ?? '').replace(/^models\//, '')
          return {
            providerId: row.id,
            providerName: row.name,
            providerKind: row.kind,
            modelId,
            displayName: m.displayName || modelId,
            isFree: false,
            inputPerMTokUsd: /flash-lite/i.test(modelId) ? 0.1 : /flash/i.test(modelId) ? 0.3 : 1.25,
            outputPerMTokUsd: /flash-lite/i.test(modelId) ? 0.4 : /flash/i.test(modelId) ? 2.5 : 10
          }
        })
        .filter((m) => m.modelId && !DEPRECATED_GEMINI_RE.test(m.modelId))
    }

    // OpenAI / OpenRouter / OpenAI-compatible (Home Bridge LM Studio)
    const headers: Record<string, string> = {}
    if (apiKey) headers.authorization = `Bearer ${apiKey}`
    const res = await fetch(`${base}/models`, {
      headers,
      signal: AbortSignal.timeout(15_000)
    })
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      throw new Error(`${row.name} HTTP ${res.status}: ${txt.slice(0, 180)}`)
    }
    const data = (await res.json()) as {
      data?: {
        id?: string
        name?: string
        pricing?: { prompt?: string | number; completion?: string | number }
      }[]
    }

    const models: CloudModelDTO[] = (data.data ?? [])
      .filter((m) => Boolean(m.id) && !/embed|whisper|tts|dall-e|moderation/i.test(m.id!))
      .map((m) => {
        const id = m.id!
        const pIn = m.pricing?.prompt !== undefined ? Number(m.pricing.prompt) * 1_000_000 : null
        const pOut =
          m.pricing?.completion !== undefined ? Number(m.pricing.completion) * 1_000_000 : null
        const isFree =
          id.endsWith(':free') ||
          (pIn !== null && pOut !== null && pIn === 0 && pOut === 0) ||
          row.kind === 'openai-compatible'
        return {
          providerId: row.id,
          providerName: row.name,
          providerKind: row.kind,
          modelId: id,
          displayName: m.name || id,
          isFree,
          inputPerMTokUsd: pIn !== null && Number.isFinite(pIn) ? pIn : isFree ? 0 : null,
          outputPerMTokUsd: pOut !== null && Number.isFinite(pOut) ? pOut : isFree ? 0 : null
        }
      })

    if (row.kind === 'openrouter' && opts.freeOnly) {
      return models.filter((m) => m.isFree)
    }
    return models
  } catch (e) {
    throw new HttpError(
      502,
      'upstream_error',
      redactSecrets((e as Error).message || 'Provider connection failed.', [apiKey])
    )
  }
}
