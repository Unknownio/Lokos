import type { ProviderKind } from '@shared/types'
import { AnthropicAdapter, GeminiAdapter } from './gemini-anthropic'
import { OllamaAdapter } from './ollama'
import { CustomOpenAIAdapter, LMStudioAdapter, OpenAIAdapter, OpenRouterAdapter } from './openai-family'
import type { ProviderAdapter } from './types'

/** Central adapter registry. Adapters are stateless; one instance per kind. */
const ADAPTERS: Record<ProviderKind, ProviderAdapter> = {
  openai: new OpenAIAdapter(),
  gemini: new GeminiAdapter(),
  anthropic: new AnthropicAdapter(),
  openrouter: new OpenRouterAdapter(),
  ollama: new OllamaAdapter(),
  lmstudio: new LMStudioAdapter(),
  'openai-compatible': new CustomOpenAIAdapter()
}

export function getAdapter(kind: ProviderKind): ProviderAdapter {
  const a = ADAPTERS[kind]
  if (!a) throw new Error(`No adapter registered for provider kind "${kind}"`)
  return a
}
