import type {
  ChatMessage,
  ModelPricing,
  ProviderKind,
  ProviderLocality
} from './types'

interface CatalogPriceRule {
  pattern: RegExp
  inputPerMTok: number
  outputPerMTok: number
}

/**
 * Published per-1M-token USD reference rates used when a cloud provider's /models
 * endpoint does not include inline pricing metadata (OpenAI, Anthropic, paid Gemini,
 * or variable router aliases). Provider-reported pricing always takes precedence.
 */
const CATALOG_PRICE_RULES: CatalogPriceRule[] = [
  /* ------------------------ OpenAI ------------------------ */
  { pattern: /(^|\/)gpt-5-nano\b/i, inputPerMTok: 0.05, outputPerMTok: 0.4 },
  { pattern: /(^|\/)gpt-5-mini\b/i, inputPerMTok: 0.25, outputPerMTok: 2.0 },
  { pattern: /(^|\/)gpt-5(\.\d+)?(-chat|-pro)?\b/i, inputPerMTok: 1.25, outputPerMTok: 10.0 },
  { pattern: /(^|\/)gpt-4\.1-nano\b/i, inputPerMTok: 0.1, outputPerMTok: 0.4 },
  { pattern: /(^|\/)gpt-4\.1-mini\b/i, inputPerMTok: 0.4, outputPerMTok: 1.6 },
  { pattern: /(^|\/)gpt-4\.1\b/i, inputPerMTok: 2.0, outputPerMTok: 8.0 },
  { pattern: /(^|\/)gpt-4o-mini\b/i, inputPerMTok: 0.15, outputPerMTok: 0.6 },
  { pattern: /(^|\/)(chatgpt-4o|gpt-4o)\b/i, inputPerMTok: 2.5, outputPerMTok: 10.0 },
  { pattern: /(^|\/)gpt-4-turbo\b/i, inputPerMTok: 10.0, outputPerMTok: 30.0 },
  { pattern: /(^|\/)gpt-4\b/i, inputPerMTok: 30.0, outputPerMTok: 60.0 },
  { pattern: /(^|\/)gpt-3\.5-turbo\b/i, inputPerMTok: 0.5, outputPerMTok: 1.5 },
  { pattern: /(^|\/)o1-pro\b/i, inputPerMTok: 150.0, outputPerMTok: 600.0 },
  { pattern: /(^|\/)o1-mini\b/i, inputPerMTok: 1.1, outputPerMTok: 4.4 },
  { pattern: /(^|\/)o1\b/i, inputPerMTok: 15.0, outputPerMTok: 60.0 },
  { pattern: /(^|\/)o3-pro\b/i, inputPerMTok: 20.0, outputPerMTok: 80.0 },
  { pattern: /(^|\/)o3-mini\b/i, inputPerMTok: 1.1, outputPerMTok: 4.4 },
  { pattern: /(^|\/)o3\b/i, inputPerMTok: 2.0, outputPerMTok: 8.0 },
  { pattern: /(^|\/)o4-mini\b/i, inputPerMTok: 1.1, outputPerMTok: 4.4 },

  /* -------------------- Anthropic Claude ------------------- */
  { pattern: /(^|\/)claude-(opus-4|4-opus|3-opus)/i, inputPerMTok: 15.0, outputPerMTok: 75.0 },
  {
    pattern: /(^|\/)claude-(sonnet-4|4-sonnet|3[-.]7-sonnet|3[-.]5-sonnet)/i,
    inputPerMTok: 3.0,
    outputPerMTok: 15.0
  },
  {
    pattern: /(^|\/)claude-(haiku-4|4-haiku|3[-.]5-haiku)/i,
    inputPerMTok: 0.8,
    outputPerMTok: 4.0
  },
  { pattern: /(^|\/)claude-3-haiku/i, inputPerMTok: 0.25, outputPerMTok: 1.25 },

  /* --------------------- Google Gemini --------------------- */
  {
    pattern: /(^|\/)gemini-.*(flash-lite|hydrogen)/i,
    inputPerMTok: 0.1,
    outputPerMTok: 0.4
  },
  {
    pattern: /(^|\/)gemini-.*flash/i,
    inputPerMTok: 0.3,
    outputPerMTok: 2.5
  },
  {
    pattern: /(^|\/)gemini-.*(pro|ultra|carbon|titanium)/i,
    inputPerMTok: 1.25,
    outputPerMTok: 10.0
  },
  { pattern: /(^|\/)gemini-/i, inputPerMTok: 0.5, outputPerMTok: 2.5 },

  /* ----------- xAI / DeepSeek / Mistral / Routers ---------- */
  { pattern: /(^|\/)grok-3-mini/i, inputPerMTok: 0.3, outputPerMTok: 0.5 },
  { pattern: /(^|\/)grok-(2|3|4)/i, inputPerMTok: 3.0, outputPerMTok: 15.0 },
  { pattern: /(^|\/)deepseek-(r1|reasoner)/i, inputPerMTok: 0.55, outputPerMTok: 2.19 },
  { pattern: /(^|\/)deepseek-(chat|v3|coder)/i, inputPerMTok: 0.27, outputPerMTok: 1.1 },
  { pattern: /(^|\/)mistral-large/i, inputPerMTok: 2.0, outputPerMTok: 6.0 },
  { pattern: /(^|\/)(codestral|mixtral)/i, inputPerMTok: 0.3, outputPerMTok: 0.9 },
  { pattern: /(^|\/)qwen.*(72b|110b|235b|max)/i, inputPerMTok: 0.8, outputPerMTok: 2.4 },
  { pattern: /(^|\/)qwen/i, inputPerMTok: 0.25, outputPerMTok: 0.75 },
  { pattern: /(^|\/)llama-.*(70b|90b|405b)/i, inputPerMTok: 0.59, outputPerMTok: 0.79 },
  { pattern: /(^|\/)(llama|allam|gemma)/i, inputPerMTok: 0.15, outputPerMTok: 0.3 },
  { pattern: /^openrouter\/auto$/i, inputPerMTok: 2.0, outputPerMTok: 8.0 }
]

export function resolveCatalogPricing(opts: {
  modelId: string | null | undefined
  locality: ProviderLocality | null | undefined
  providerKind?: ProviderKind | null
  isFree?: boolean
}): ModelPricing | null {
  if (opts.locality === 'local' || opts.isFree) {
    return { inputPerMTok: 0, outputPerMTok: 0, source: 'catalog-estimate' }
  }
  const raw = (opts.modelId ?? '').trim()
  if (!raw) return null
  const lower = raw.toLowerCase().replace(/^models\//, '')
  if (lower.endsWith(':free') || lower === 'openrouter/free') {
    return { inputPerMTok: 0, outputPerMTok: 0, source: 'catalog-estimate' }
  }

  for (const rule of CATALOG_PRICE_RULES) {
    if (rule.pattern.test(lower)) {
      return {
        inputPerMTok: rule.inputPerMTok,
        outputPerMTok: rule.outputPerMTok,
        source: 'catalog-estimate'
      }
    }
  }

  // Fallback by cloud provider family if a brand-new dated snapshot ID doesn't match above
  if (opts.providerKind === 'openai') {
    return { inputPerMTok: 2.0, outputPerMTok: 8.0, source: 'catalog-estimate' }
  }
  if (opts.providerKind === 'anthropic') {
    return { inputPerMTok: 3.0, outputPerMTok: 15.0, source: 'catalog-estimate' }
  }
  if (opts.providerKind === 'gemini') {
    return { inputPerMTok: 0.5, outputPerMTok: 2.5, source: 'catalog-estimate' }
  }

  return null
}

export function estimateTokensFromText(text: string | null | undefined): number {
  if (!text) return 0
  return Math.max(1, Math.ceil(text.length / 4))
}

export function estimateTokensFromMessages(messages: ChatMessage[]): number {
  let chars = 0
  let imageTokens = 0
  for (const m of messages) {
    chars += 12 // role/framing overhead
    for (const part of m.content) {
      if (part.type === 'text') chars += part.text.length
      else if (part.type === 'image') imageTokens += 280
    }
  }
  return Math.max(1, Math.ceil(chars / 4) + imageTokens)
}

export function computeUsdCost(
  inputTokens: number | null,
  outputTokens: number | null,
  pricing: Pick<ModelPricing, 'inputPerMTok' | 'outputPerMTok'> | null | undefined
): number | null {
  if (
    inputTokens === null ||
    outputTokens === null ||
    !pricing ||
    pricing.inputPerMTok === null ||
    pricing.outputPerMTok === null
  ) {
    return null
  }
  const cost =
    (inputTokens / 1_000_000) * pricing.inputPerMTok +
    (outputTokens / 1_000_000) * pricing.outputPerMTok
  return Math.round(cost * 1e8) / 1e8
}

export function formatUsd(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return '—'
  if (usd === 0) return '$0.00'
  if (usd >= 1) return `$${usd.toFixed(2)}`
  if (usd >= 0.01) return `$${usd.toFixed(4)}`
  return `$${usd.toFixed(5)}`
}
