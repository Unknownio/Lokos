import { resolveCatalogPricing } from '@shared/model-pricing'
import type {
  ModelAvailability,
  ModelCapabilities,
  ModelInfo,
  ModelPreferencePatch,
  ProviderConfigDTO,
  RegistryModelDTO
} from '@shared/types'
import { tx, type Db } from '../db/database'
import type { ProviderService } from './provider-service'

interface PrefRow {
  config_id: string
  model_id: string
  favorite: number
  hidden: number | null
  system_prompt_id: string | null
  capability_overrides: string
  context_window_override: number | null
}

export function isFreeModel(
  model: Pick<ModelInfo, 'modelId' | 'pricing' | 'details'>,
  locality: 'local' | 'cloud',
  provider?: Pick<ProviderConfigDTO, 'kind' | 'params'>
): boolean {
  if (locality === 'local') return true
  if (provider?.kind === 'gemini' && provider.params.freeTier === true) return true
  if (model.details.free === true) return true
  const idLower = model.modelId.toLowerCase()
  if (idLower.endsWith(':free') || idLower === 'openrouter/free') return true
  if (
    model.pricing !== null &&
    model.pricing.inputPerMTok === 0 &&
    model.pricing.outputPerMTok === 0
  ) {
    return true
  }
  return false
}

function availabilityFor(p: ProviderConfigDTO): ModelAvailability {
  if (!p.enabled) return 'disabled'
  if (p.status === 'ok') return 'available'
  if (p.status === 'error') return 'unreachable'
  return 'untested'
}

function mergeCapabilities(
  reported: ModelCapabilities,
  overrides: Partial<ModelCapabilities>
): ModelCapabilities {
  return {
    streaming: overrides.streaming !== undefined ? overrides.streaming : reported.streaming,
    tools: overrides.tools !== undefined ? overrides.tools : reported.tools,
    vision: overrides.vision !== undefined ? overrides.vision : reported.vision,
    embedding: overrides.embedding !== undefined ? overrides.embedding : reported.embedding,
    reasoning: overrides.reasoning !== undefined ? overrides.reasoning : reported.reasoning
  }
}

export class ModelRegistryService {
  constructor(
    private readonly db: Db,
    private readonly providers: ProviderService
  ) {}

  private prefMap(): Map<string, PrefRow> {
    const rows = this.db.prepare('SELECT * FROM model_preferences').all() as unknown as PrefRow[]
    const map = new Map<string, PrefRow>()
    for (const r of rows) map.set(`${r.config_id}::${r.model_id}`, r)
    return map
  }

  private combine(
    model: ModelInfo,
    provider: ProviderConfigDTO,
    pref: PrefRow | undefined
  ): RegistryModelDTO {
    let overrides: Partial<ModelCapabilities> = {}
    if (pref?.capability_overrides) {
      try {
        overrides = JSON.parse(pref.capability_overrides) as Partial<ModelCapabilities>
      } catch {
        overrides = {}
      }
    }
    const ctxOverride = pref?.context_window_override ?? null
    const favorite = pref?.favorite === 1
    const isFree = isFreeModel(model, provider.locality, provider)
    const effectivePricing =
      model.pricing ??
      resolveCatalogPricing({
        modelId: model.modelId,
        locality: provider.locality,
        providerKind: provider.kind,
        isFree
      })
    const hiddenOverride =
      pref?.hidden === 1 ? true : pref?.hidden === 0 ? false : null
    const defaultHiddenByOpenRouterFree =
      provider.kind === 'openrouter' &&
      provider.params.freeModelsOnly === true &&
      !isFree &&
      !favorite
    const hidden = hiddenOverride !== null ? hiddenOverride : defaultHiddenByOpenRouterFree

    return {
      ...model,
      pricing: effectivePricing,
      locality: provider.locality,
      contextWindow: ctxOverride ?? model.contextWindow,
      capabilities: mergeCapabilities(model.capabilities, overrides),
      reportedCapabilities: model.capabilities,
      capabilityOverrides: overrides,
      contextWindowOverride: ctxOverride,
      providerName: provider.name,
      providerEnabled: provider.enabled,
      availability: availabilityFor(provider),
      favorite,
      hidden,
      hiddenOverride,
      isFree,
      systemPromptId: pref?.system_prompt_id ?? null
    }
  }

  listAll(): RegistryModelDTO[] {
    const providers = this.providers.list()
    const prefs = this.prefMap()
    const out: RegistryModelDTO[] = []
    for (const p of providers) {
      for (const m of this.providers.cachedModels(p.id)) {
        out.push(this.combine(m, p, prefs.get(`${p.id}::${m.modelId}`)))
      }
    }
    return out.sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1
      if (a.hidden !== b.hidden) return a.hidden ? 1 : -1
      if (a.providerName !== b.providerName) return a.providerName.localeCompare(b.providerName)
      return a.modelId.localeCompare(b.modelId)
    })
  }

  getModel(configId: string, modelId: string): RegistryModelDTO | null {
    let provider: ProviderConfigDTO
    try {
      provider = this.providers.get(configId)
    } catch {
      return null
    }
    const found = this.providers.cachedModels(configId).find((m) => m.modelId === modelId)
    if (!found) return null
    const pref = this.db
      .prepare('SELECT * FROM model_preferences WHERE config_id = ? AND model_id = ?')
      .get(configId, modelId) as unknown as PrefRow | undefined
    return this.combine(found, provider, pref)
  }

  setPreference(
    configId: string,
    modelId: string,
    patch: ModelPreferencePatch
  ): RegistryModelDTO | null {
    // Ensure provider exists
    this.providers.get(configId)
    const existing = this.db
      .prepare('SELECT * FROM model_preferences WHERE config_id = ? AND model_id = ?')
      .get(configId, modelId) as unknown as PrefRow | undefined

    const prevOverrides: Partial<ModelCapabilities> = existing?.capability_overrides
      ? (JSON.parse(existing.capability_overrides) as Partial<ModelCapabilities>)
      : {}

    const favorite = patch.favorite !== undefined ? (patch.favorite ? 1 : 0) : (existing?.favorite ?? 0)
    const hidden =
      patch.hidden !== undefined
        ? patch.hidden === null
          ? null
          : patch.hidden
            ? 1
            : 0
        : (existing?.hidden ?? null)
    const systemPromptId =
      patch.systemPromptId !== undefined ? patch.systemPromptId : (existing?.system_prompt_id ?? null)

    let nextOverrides = { ...prevOverrides }
    if (patch.capabilityOverrides !== undefined) {
      nextOverrides = { ...prevOverrides, ...patch.capabilityOverrides }
      // Strip undefined keys; null resets override back to provider-reported if explicitly passed as undefined
      for (const k of Object.keys(nextOverrides) as (keyof ModelCapabilities)[]) {
        if (nextOverrides[k] === undefined) delete nextOverrides[k]
      }
    }

    const contextWindowOverride =
      patch.contextWindowOverride !== undefined
        ? patch.contextWindowOverride
        : (existing?.context_window_override ?? null)

    this.db
      .prepare(
        `INSERT INTO model_preferences (config_id, model_id, favorite, hidden, system_prompt_id, capability_overrides, context_window_override, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(config_id, model_id) DO UPDATE SET
           favorite = excluded.favorite,
           hidden = excluded.hidden,
           system_prompt_id = excluded.system_prompt_id,
           capability_overrides = excluded.capability_overrides,
           context_window_override = excluded.context_window_override,
           updated_at = excluded.updated_at`
      )
      .run(
        configId,
        modelId,
        favorite,
        hidden,
        systemPromptId,
        JSON.stringify(nextOverrides),
        contextWindowOverride,
        Date.now()
      )

    return this.getModel(configId, modelId)
  }

  setBulkHidden(items: { configId: string; modelId: string }[], hidden: boolean | null): void {
    if (items.length === 0) return
    const validProviders = new Set(this.providers.list().map((p) => p.id))
    const hiddenVal = hidden === null ? null : hidden ? 1 : 0
    const now = Date.now()

    tx(this.db, () => {
      const stmt = this.db.prepare(
        `INSERT INTO model_preferences (config_id, model_id, favorite, hidden, system_prompt_id, capability_overrides, context_window_override, updated_at)
         VALUES (?, ?, 0, ?, NULL, '{}', NULL, ?)
         ON CONFLICT(config_id, model_id) DO UPDATE SET
           hidden = excluded.hidden,
           updated_at = excluded.updated_at`
      )
      for (const item of items) {
        if (!validProviders.has(item.configId)) continue
        stmt.run(item.configId, item.modelId, hiddenVal, now)
      }
    })
  }
}
