import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { Db } from '@/db'
import { providerKeys, type ProviderKeyRow } from '@/db/schema'
import { decryptSecret, encryptSecret } from './crypto'
import { HttpError } from './http'
import { assertSafeUpstreamUrl, redactSecrets } from './ssrf'
import {
  CLOUD_PROVIDER_KINDS,
  DEFAULT_BASE_URLS,
  type AdminCatalogModelDTO,
  type CloudModelDTO,
  type CloudProviderKind,
  type KnownModelCapability,
  type ProviderDTO,
  type WebModelPolicyMode
} from './provider-types'
import { filterModelsForWebPolicy, getWebModelPolicy } from './web-model-policy'

export {
  CLOUD_PROVIDER_KINDS,
  DEFAULT_BASE_URLS,
  type CloudModelDTO,
  type CloudProviderKind,
  type ProviderDTO
}

function inferProviderLocality(kind: CloudProviderKind, baseUrl: string): 'local' | 'cloud' {
  if (kind === 'ollama' || kind === 'lmstudio') return 'local'
  if (kind === 'openrouter' || kind === 'openai' || kind === 'gemini' || kind === 'anthropic') {
    return 'cloud'
  }
  if (/localhost|127\.0\.0\.1|trycloudflare\.com|ts\.net|ngrok/i.test(baseUrl)) return 'local'
  return 'cloud'
}

/** Only attributes capabilities when reliably known for the model family; never guesses unsupported claims. */
export function inferKnownCapabilities(
  kind: CloudProviderKind,
  modelId: string
): KnownModelCapability[] {
  const m = modelId.toLowerCase()
  const caps: KnownModelCapability[] = ['chat']

  if (
    /\b(?:o1|o3|o4)\b/.test(m) ||
    m.includes('deepseek-r1') ||
    m.includes('qwq') ||
    m.includes('thinking') ||
    m.includes('reasoner') ||
    m.includes('gemini-2.5-pro') ||
    m.includes('claude-opus-4') ||
    m.includes('claude-sonnet-4')
  ) {
    caps.push('reasoning')
  }

  if (
    kind === 'gemini' ||
    kind === 'anthropic' ||
    m.includes('gpt-4o') ||
    m.includes('gpt-4.1') ||
    m.includes('vision') ||
    m.includes('-vl') ||
    m.includes('pixtral') ||
    m.includes('gemma-3')
  ) {
    caps.push('vision')
  }

  if (
    m.includes('coder') ||
    m.includes('codestral') ||
    m.includes('sonnet') ||
    m.includes('opus') ||
    m.includes('gpt-4.1') ||
    m.includes('deepseek')
  ) {
    caps.push('code')
  }

  return caps
}

function inferModelMeta(
  kind: CloudProviderKind,
  modelId: string,
  upstreamCtx?: number | null,
  upstreamDesc?: string | null
): { contextWindow: number | null; description: string } {
  const m = modelId.toLowerCase()
  let ctx = upstreamCtx && upstreamCtx > 0 ? upstreamCtx : null
  if (!ctx) {
    if (m.includes('gemini-2.5') || m.includes('gemini-2.0') || m.includes('gemini-3')) ctx = 1_048_576
    else if (m.includes('claude')) ctx = 200_000
    else if (m.includes('gpt-4.1')) ctx = 1_000_000
    else if (m.includes('gpt-4o') || m.includes('o3') || m.includes('o4') || m.includes('deepseek')) ctx = 128_000
    else if (m.includes('qwen') || m.includes('llama-3') || m.includes('gemma-3')) ctx = 131_072
    else if (kind === 'ollama' || kind === 'lmstudio') ctx = 32_768
  }

  if (upstreamDesc && upstreamDesc.trim()) {
    return { contextWindow: ctx, description: upstreamDesc.trim().slice(0, 140) }
  }
  if (m.includes('sonnet')) return { contextWindow: ctx, description: 'Balanced frontier coding, reasoning, and nuanced writing.' }
  if (m.includes('haiku')) return { contextWindow: ctx, description: 'Fast, low-latency responses for everyday tasks.' }
  if (m.includes('opus')) return { contextWindow: ctx, description: 'Deep multi-step reasoning and complex synthesis.' }
  if (m.includes('flash-lite')) return { contextWindow: ctx, description: 'Ultra-low latency, high-throughput multimodal model.' }
  if (m.includes('flash')) return { contextWindow: ctx, description: 'Fast multimodal reasoning with 1M context window.' }
  if (m.includes('gemini') && m.includes('pro')) return { contextWindow: ctx, description: 'High-capability long-context reasoning and coding.' }
  if (m.includes('gpt-4o-mini') || m.includes('mini')) return { contextWindow: ctx, description: 'Compact, cost-efficient model for fast chat and code.' }
  if (m.includes('gpt-4') || m.includes('gpt-5') || m.startsWith('o3') || m.startsWith('o4')) {
    return { contextWindow: ctx, description: 'High-accuracy general intelligence, coding, and analysis.' }
  }
  if (m.includes('coder')) return { contextWindow: ctx, description: 'Specialized for software engineering and code generation.' }
  if (m.includes('deepseek-r1') || m.includes('qwq') || m.includes('thinking')) {
    return { contextWindow: ctx, description: 'Chain-of-thought reasoning model for math, logic, and code.' }
  }
  if (kind === 'ollama' || kind === 'lmstudio') {
    return { contextWindow: ctx, description: 'Self-hosted local inference model.' }
  }
  return {
    contextWindow: ctx,
    description: m.endsWith(':free') ? 'Zero-cost community cloud endpoint.' : 'General-purpose chat and coding model.'
  }
}

function normalizeInputBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed
  // If user omitted scheme (e.g. "my-host:8000/v1" or "203.0.113.10:11434/v1"), default to http://
  return `http://${trimmed}`
}

async function validateProviderEndpointUrl(kind: CloudProviderKind, baseUrl: string): Promise<void> {
  const isDevLocal =
    process.env.NODE_ENV === 'development' &&
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(baseUrl)
  if (isDevLocal) return

  if (
    (kind === 'ollama' || kind === 'lmstudio') &&
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(baseUrl) &&
    process.env.LOKOS_ALLOW_LOOPBACK_FOR_TESTS !== '1'
  ) {
    throw new HttpError(
      400,
      'tunnel_required',
      `${kind === 'ollama' ? 'Ollama' : 'LM Studio'} on cloud deployments requires a public URL or tunnel (http:// or https://) because Vercel servers cannot reach your PC's localhost directly.`
    )
  }
  await assertSafeUpstreamUrl(baseUrl)
}

function toDTO(r: ProviderKeyRow): ProviderDTO {
  const kind = r.kind as CloudProviderKind
  const baseUrl = r.baseUrl || DEFAULT_BASE_URLS[kind] || ''
  return {
    id: r.id,
    kind,
    name: r.name,
    baseUrl,
    enabled: r.enabled,
    hasKey: Boolean(r.encKey),
    locality: inferProviderLocality(kind, baseUrl),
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
  const baseUrl = normalizeInputBaseUrl(input.baseUrl?.trim() || DEFAULT_BASE_URLS[input.kind])
  if (!baseUrl) {
    throw new HttpError(400, 'bad_request', 'Base URL is required for custom OpenAI-compatible endpoints.')
  }
  await validateProviderEndpointUrl(input.kind, baseUrl)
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

  const kind = existing.kind as CloudProviderKind
  const nextUrl =
    input.baseUrl !== undefined
      ? normalizeInputBaseUrl(input.baseUrl.trim() || DEFAULT_BASE_URLS[kind])
      : existing.baseUrl
  await validateProviderEndpointUrl(kind, nextUrl)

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

async function fetchRawProviderCatalog(
  db: Db,
  userId: string,
  providerId: string,
  opts: { freeOnly?: boolean } = {}
): Promise<CloudModelDTO[]> {
  const { row, apiKey } = await getDecryptedProvider(db, userId, providerId)
  const base = row.baseUrl.replace(/\/+$/, '')
  await validateProviderEndpointUrl(row.kind, base)

  try {
    if (row.kind === 'anthropic') {
      return [
        {
          providerId: row.id,
          providerName: row.name,
          providerKind: row.kind,
          locality: 'cloud',
          modelId: 'claude-sonnet-4-5',
          displayName: 'Claude Sonnet 4.5',
          description: 'Frontier coding, agentic workflows, and nuanced technical writing.',
          contextWindow: 200_000,
          capabilities: ['chat', 'reasoning', 'vision', 'code'],
          isFree: false,
          inputPerMTokUsd: 3,
          outputPerMTokUsd: 15
        },
        {
          providerId: row.id,
          providerName: row.name,
          providerKind: row.kind,
          locality: 'cloud',
          modelId: 'claude-opus-4-5',
          displayName: 'Claude Opus 4.5',
          description: 'Maximum reasoning depth for architecture and complex research.',
          contextWindow: 200_000,
          capabilities: ['chat', 'reasoning', 'vision', 'code'],
          isFree: false,
          inputPerMTokUsd: 15,
          outputPerMTokUsd: 75
        },
        {
          providerId: row.id,
          providerName: row.name,
          providerKind: row.kind,
          locality: 'cloud',
          modelId: 'claude-3-5-haiku-latest',
          displayName: 'Claude 3.5 Haiku',
          description: 'Instant, lightweight responses with low token cost.',
          contextWindow: 200_000,
          capabilities: ['chat', 'vision'],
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
          description?: string
          inputTokenLimit?: number
          supportedGenerationMethods?: string[]
        }[]
      }
      return (data.models ?? [])
        .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => {
          const modelId = (m.name ?? '').replace(/^models\//, '')
          const meta = inferModelMeta(row.kind, modelId, m.inputTokenLimit ?? null, m.description)
          return {
            providerId: row.id,
            providerName: row.name,
            providerKind: row.kind,
            locality: 'cloud' as const,
            modelId,
            displayName: m.displayName || modelId,
            description: meta.description,
            contextWindow: meta.contextWindow,
            capabilities: inferKnownCapabilities(row.kind, modelId),
            isFree: false,
            inputPerMTokUsd: /flash-lite/i.test(modelId) ? 0.1 : /flash/i.test(modelId) ? 0.3 : 1.25,
            outputPerMTokUsd: /flash-lite/i.test(modelId) ? 0.4 : /flash/i.test(modelId) ? 2.5 : 10
          }
        })
        .filter((m) => m.modelId && !DEPRECATED_GEMINI_RE.test(m.modelId))
    }

    // OpenAI / OpenRouter / Ollama / LM Studio / Custom OpenAI-compatible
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
        description?: string
        context_length?: number
        max_context_length?: number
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
        const isLocal = row.locality === 'local'
        const isFree =
          isLocal ||
          id.endsWith(':free') ||
          (pIn !== null && pOut !== null && pIn === 0 && pOut === 0) ||
          row.kind === 'openai-compatible'
        const meta = inferModelMeta(
          row.kind,
          id,
          m.context_length ?? m.max_context_length ?? null,
          m.description
        )
        return {
          providerId: row.id,
          providerName: row.name,
          providerKind: row.kind,
          locality: row.locality,
          modelId: id,
          displayName: m.name || id,
          description: meta.description,
          contextWindow: meta.contextWindow,
          capabilities: inferKnownCapabilities(row.kind, id),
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
    if (e instanceof HttpError) throw e
    throw new HttpError(
      502,
      'upstream_error',
      redactSecrets((e as Error).message || 'Provider connection failed.', [apiKey])
    )
  }
}

export async function fetchProviderModelsWithPolicy(
  db: Db,
  userId: string,
  providerId: string,
  opts: { freeOnly?: boolean } = {}
): Promise<{
  models: CloudModelDTO[]
  hiddenCodingCount: number
  hiddenByPolicyCount: number
  policyMode: WebModelPolicyMode
  adminCatalog: AdminCatalogModelDTO[]
}> {
  const [rawModels, policy] = await Promise.all([
    fetchRawProviderCatalog(db, userId, providerId, opts),
    getWebModelPolicy(db)
  ])
  const filtered = filterModelsForWebPolicy(rawModels, policy)
  return {
    ...filtered,
    policyMode: policy.mode
  }
}

export async function fetchProviderModels(
  db: Db,
  userId: string,
  providerId: string,
  opts: { freeOnly?: boolean } = {}
): Promise<CloudModelDTO[]> {
  const res = await fetchProviderModelsWithPolicy(db, userId, providerId, opts)
  return res.models
}
