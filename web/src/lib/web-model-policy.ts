import { eq, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { platformSettings } from '@/db/schema'
import { HttpError } from './http'
import type {
  AdminCatalogModelDTO,
  CloudModelDTO,
  CloudProviderKind,
  WebModelPolicyDTO,
  WebModelPolicyMode,
  WebModelTier
} from './provider-types'

export const WEB_MODEL_POLICY_KEY = 'web_model_policy_v1'
export const LOKOS_DESKTOP_RELEASES_URL = 'https://github.com/Unknownio/Lokos/releases'

export const DEFAULT_WEB_MODEL_POLICY: WebModelPolicyDTO = {
  mode: 'small_only',
  allowedModels: [],
  updatedAt: 0
}

/**
 * Maximum parameter count (in Billions) considered a "smaller / lightweight" model
 * loaded by default on Lokos Web when mode === 'small_only'.
 */
export const MAX_SMALL_MODEL_BILLIONS = 12

const CODING_ONLY_DESKTOP_RE =
  /(?:^|[\s/:._-])(?:coder|codestral|codellama|code-llama|codegemma|code-gemma|starcoder\d*|codex|devstral|opencoder|olympiccoder|deepcoder|wizardcoder|magicoder|octocoder|santacoder|polycoder|incoder|codegeex\d*|codeqwen|codebooga|codet5\w*|replit-code|granite-code|stable-code|yi-coder|kat-coder|seed-coder|ling-coder|qwen\d*(?:\.\d+)?-coder|deepseek-coder|swe-agent|swe-bench|swe-\d)(?:$|[\s/:._-\d])/i

/**
 * Dedicated coding models are strictly exclusive to the Lokos Desktop App
 * and are never exposed or executable on Lokos Web, regardless of policy mode.
 */
export function isCodingOnlyDesktopModel(modelId: string, displayName?: string | null): boolean {
  if (CODING_ONLY_DESKTOP_RE.test(modelId)) return true
  if (displayName && CODING_ONLY_DESKTOP_RE.test(displayName)) return true
  return false
}

/**
 * Extracts explicit model parameter count in Billions when present in modelId or displayName
 * (e.g. "qwen2.5:7b" -> 7, "llama3.2:3b" -> 3, "smollm:360m" -> 0.36, "mixtral-8x7b" -> 56).
 */
export function extractModelParameterBillions(
  modelId: string,
  displayName?: string | null
): number | null {
  const combined = `${modelId} ${displayName ?? ''}`.toLowerCase()

  // 1. Mixture-of-Experts pattern: e.g. 8x7b, 8x22b, 16x17b
  const moeMatch = /(?:^|[\s/:._-])(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*b(?:$|[\s/:._-])/i.exec(
    combined
  )
  if (moeMatch) {
    const experts = Number(moeMatch[1])
    const perExpert = Number(moeMatch[2])
    if (Number.isFinite(experts) && Number.isFinite(perExpert) && experts > 0 && perExpert > 0) {
      return experts * perExpert
    }
  }

  // 2. Billion-parameter tag: e.g. :7b, -8b, -14b-instruct, :32b-q4_K_M, 0.5b, 1.5b, 70b
  const bMatch =
    /(?:^|[\s/:._-])(\d+(?:\.\d+)?)\s*b(?:$|[\s/:._-]|(?=(?:instruct|chat|it|fp\d+|q\d+|awq|gptq|gguf)))/i.exec(
      combined
    )
  if (bMatch) {
    const val = Number(bMatch[1])
    if (Number.isFinite(val) && val > 0 && val <= 5000) {
      return val
    }
  }

  // 3. Million-parameter tag: e.g. 135m, 270m, 360m, 500m
  const mMatch = /(?:^|[\s/:._-])(\d{2,4})\s*m(?:$|[\s/:._-])/i.exec(combined)
  if (mMatch) {
    const millions = Number(mMatch[1])
    if (Number.isFinite(millions) && millions >= 20 && millions <= 999) {
      return millions / 1000
    }
  }

  return null
}

/**
 * Determines whether a non-coding model is a "big / heavyweight" model that should be
 * avoided on Lokos Web by default (`small_only` mode).
 */
export function isLargeModel(model: {
  providerKind?: CloudProviderKind | string | null
  modelId: string
  displayName?: string | null
  inputPerMTokUsd?: number | null
  outputPerMTokUsd?: number | null
}): boolean {
  const id = model.modelId.toLowerCase()
  const text = `${id} ${(model.displayName ?? '').toLowerCase()}`

  // 1. Explicit parameter count wins whenever present
  const billions = extractModelParameterBillions(model.modelId, model.displayName)
  if (billions !== null) {
    return billions > MAX_SMALL_MODEL_BILLIONS
  }

  // 2. Explicitly small / lightweight model tiers
  const hasSmallTierMarker =
    /(?:^|[\s/:._-])(?:mini|nano|micro|flash-lite|flash|haiku|tiny|lite|small|ministral)(?:$|[\s/:._-\d])/i.test(
      text
    )
  if (hasSmallTierMarker) {
    return false
  }

  // 3. Known big frontier cloud & un-suffixed large open-weight models
  if (
    // Anthropic frontier
    /\bclaude-(?:3-|3\.5-|3\.7-|4-|opus|sonnet)|opus|sonnet/i.test(id) ||
    // Google Gemini Pro / Ultra
    /gemini-[^/\s]*-pro\b|gemini-pro\b|gemini-ultra\b/i.test(id) ||
    // OpenAI full-size flagship & reasoning (non-mini/non-nano already handled above)
    /(?:^|\/)(?:gpt-4(?:\.\d+)?|gpt-4o|gpt-5(?:\.\d+)?|chatgpt-4o|o1|o3|o4)(?:$|-(?!mini|nano)[a-z0-9-]*)/i.test(
      id
    ) ||
    // Large open-weight flagships without explicit <=12B suffix
    /(?:^|[/:._-])(?:llama-?3\.3|qwq|qwen-max|qwen-plus|qwen-turbo-latest-large|mistral-large|mistral-medium|pixtral-large|command-r-plus|command-a|dbrx|yi-large|nemotron-ultra|grok-2|grok-3|phi-4)(?:$|[/:._-])/i.test(
      id
    ) ||
    // Bare DeepSeek V3 / R1 (671B) when not a small distilled variant
    (/deepseek-(?:r1|v3|chat|reasoner)/i.test(id) && !/distill/i.test(id))
  ) {
    return true
  }

  // 4. High cloud pricing tier fallback
  if (
    (typeof model.outputPerMTokUsd === 'number' && model.outputPerMTokUsd >= 8) ||
    (typeof model.inputPerMTokUsd === 'number' && model.inputPerMTokUsd >= 2)
  ) {
    return true
  }

  return false
}

export function classifyWebModel(model: {
  providerKind?: CloudProviderKind | string | null
  modelId: string
  displayName?: string | null
  inputPerMTokUsd?: number | null
  outputPerMTokUsd?: number | null
}): WebModelTier {
  if (isCodingOnlyDesktopModel(model.modelId, model.displayName)) {
    return 'coding_desktop_only'
  }
  if (isLargeModel(model)) {
    return 'large'
  }
  return 'small'
}

export function normalizeAllowedModelTokens(entries: string[]): string[] {
  const seen = new Set<string>()
  const clean: string[] = []
  for (const raw of entries) {
    const trimmed = raw.trim()
    if (!trimmed || trimmed.length > 260) continue
    // Never allow coding models to be added to the Web allowlist
    const modelPart = trimmed.includes('::') ? trimmed.split('::').slice(1).join('::') : trimmed
    if (isCodingOnlyDesktopModel(modelPart)) continue
    const normKey = trimmed.toLowerCase()
    if (seen.has(normKey)) continue
    seen.add(normKey)
    clean.push(trimmed)
  }
  return clean.slice(0, 500)
}

export function matchesSpecificAllowedList(
  allowedModels: string[],
  model: { providerId?: string | null; providerKind?: string | null; modelId: string }
): boolean {
  if (allowedModels.length === 0) return false
  const mid = model.modelId.trim().toLowerCase()
  const kindScoped = model.providerKind ? `${model.providerKind.toLowerCase()}::${mid}` : ''
  const idScoped = model.providerId ? `${model.providerId.toLowerCase()}::${mid}` : ''

  for (const entry of allowedModels) {
    const norm = entry.trim().toLowerCase()
    if (!norm) continue
    if (norm === mid || (kindScoped && norm === kindScoped) || (idScoped && norm === idScoped)) {
      return true
    }
  }
  return false
}

export function isModelAllowedUnderWebPolicy(
  policy: WebModelPolicyDTO,
  model: {
    providerId?: string | null
    providerKind?: CloudProviderKind | string | null
    modelId: string
    displayName?: string | null
    inputPerMTokUsd?: number | null
    outputPerMTokUsd?: number | null
  }
): { allowed: boolean; tier: WebModelTier; reason?: string } {
  const tier = classifyWebModel(model)
  if (tier === 'coding_desktop_only') {
    return {
      allowed: false,
      tier,
      reason: `Coding models ("${model.modelId}") are available exclusively in the Lokos Desktop App (${LOKOS_DESKTOP_RELEASES_URL}).`
    }
  }

  if (policy.mode === 'all') {
    return { allowed: true, tier }
  }

  if (policy.mode === 'specific') {
    const ok = matchesSpecificAllowedList(policy.allowedModels, model)
    return ok
      ? { allowed: true, tier }
      : {
          allowed: false,
          tier,
          reason: `Model "${model.modelId}" is not enabled on Lokos Web by the administrator's model policy. Download Lokos Desktop (${LOKOS_DESKTOP_RELEASES_URL}) for full model access.`
        }
  }

  // Default: 'small_only'
  if (tier === 'large') {
    return {
      allowed: false,
      tier,
      reason: `Large model "${model.modelId}" is disabled on Lokos Web by default to keep Web fast and lightweight. Download Lokos Desktop (${LOKOS_DESKTOP_RELEASES_URL}) to use all large and coding models.`
    }
  }

  return { allowed: true, tier }
}

export function filterModelsForWebPolicy(
  models: CloudModelDTO[],
  policy: WebModelPolicyDTO
): {
  models: CloudModelDTO[]
  hiddenCodingCount: number
  hiddenByPolicyCount: number
  adminCatalog: AdminCatalogModelDTO[]
} {
  const allowed: CloudModelDTO[] = []
  const adminCatalog: AdminCatalogModelDTO[] = []
  let hiddenCodingCount = 0
  let hiddenByPolicyCount = 0

  for (const m of models) {
    const check = isModelAllowedUnderWebPolicy(policy, m)
    if (check.allowed) {
      // Strip 'code' badge on Web if present so Web stays clearly non-coding
      const webCaps = m.capabilities?.filter((c) => c !== 'code')
      allowed.push(webCaps ? { ...m, capabilities: webCaps } : m)
    } else if (check.tier === 'coding_desktop_only') {
      hiddenCodingCount += 1
    } else {
      hiddenByPolicyCount += 1
    }

    adminCatalog.push({
      ...m,
      tier: check.tier,
      allowedOnWeb: check.allowed,
      desktopOnlyCoding: check.tier === 'coding_desktop_only'
    })
  }

  return {
    models: allowed,
    hiddenCodingCount,
    hiddenByPolicyCount,
    adminCatalog
  }
}

export function assertModelAllowedOnWeb(
  policy: WebModelPolicyDTO,
  model: {
    providerId?: string | null
    providerKind?: CloudProviderKind | string | null
    modelId: string
  }
): void {
  const check = isModelAllowedUnderWebPolicy(policy, model)
  if (!check.allowed) {
    throw new HttpError(
      403,
      check.tier === 'coding_desktop_only' ? 'desktop_app_required' : 'model_restricted_on_web',
      check.reason ?? 'This model is only available in the Lokos Desktop App.'
    )
  }
}

let platformSettingsTableEnsured = false
async function ensurePlatformSettingsTable(db: Db): Promise<void> {
  if (platformSettingsTableEnsured) return
  try {
    await db.execute(
      sql`CREATE TABLE IF NOT EXISTS "platform_settings" (
            "key" text PRIMARY KEY NOT NULL,
            "value_json" text NOT NULL,
            "updated_by" text,
            "updated_at" bigint NOT NULL
          );`
    )
    platformSettingsTableEnsured = true
  } catch {
    // Already created by migration
  }
}

export async function getWebModelPolicy(db: Db): Promise<WebModelPolicyDTO> {
  await ensurePlatformSettingsTable(db)
  try {
    const [row] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, WEB_MODEL_POLICY_KEY))
      .limit(1)
    if (!row) return DEFAULT_WEB_MODEL_POLICY
    const parsed = JSON.parse(row.valueJson) as Partial<WebModelPolicyDTO>
    const mode: WebModelPolicyMode =
      parsed.mode === 'all' || parsed.mode === 'specific' || parsed.mode === 'small_only'
        ? parsed.mode
        : 'small_only'
    return {
      mode,
      allowedModels: Array.isArray(parsed.allowedModels)
        ? normalizeAllowedModelTokens(parsed.allowedModels.filter((x) => typeof x === 'string'))
        : [],
      updatedAt: row.updatedAt
    }
  } catch {
    return DEFAULT_WEB_MODEL_POLICY
  }
}

export async function saveWebModelPolicy(
  db: Db,
  adminUserId: string,
  input: {
    mode: WebModelPolicyMode
    allowedModels?: string[]
  }
): Promise<WebModelPolicyDTO> {
  await ensurePlatformSettingsTable(db)
  const cleanAllowed = normalizeAllowedModelTokens(input.allowedModels ?? [])
  const now = Date.now()
  const payload = JSON.stringify({
    mode: input.mode,
    allowedModels: cleanAllowed
  })

  const [existing] = await db
    .select({ key: platformSettings.key })
    .from(platformSettings)
    .where(eq(platformSettings.key, WEB_MODEL_POLICY_KEY))
    .limit(1)

  if (existing) {
    await db
      .update(platformSettings)
      .set({
        valueJson: payload,
        updatedBy: adminUserId,
        updatedAt: now
      })
      .where(eq(platformSettings.key, WEB_MODEL_POLICY_KEY))
  } else {
    await db.insert(platformSettings).values({
      key: WEB_MODEL_POLICY_KEY,
      valueJson: payload,
      updatedBy: adminUserId,
      updatedAt: now
    })
  }

  return {
    mode: input.mode,
    allowedModels: cleanAllowed,
    updatedAt: now
  }
}
