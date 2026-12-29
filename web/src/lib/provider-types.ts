export const CLOUD_PROVIDER_KINDS = [
  'openrouter',
  'openai',
  'gemini',
  'anthropic',
  'ollama',
  'lmstudio',
  'openai-compatible'
] as const

export type CloudProviderKind = (typeof CLOUD_PROVIDER_KINDS)[number]

export const DEFAULT_OPENAI_COMPATIBLE_BASE_URL = 'https://hello.tail9dbb.ts.net/v1'
export const DEFAULT_OPENAI_COMPATIBLE_NAME = 'OpenAI-Compatible (Default)'

export const DEFAULT_BASE_URLS: Record<CloudProviderKind, string> = {
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com/v1',
  ollama: 'http://127.0.0.1:11434/v1',
  lmstudio: 'http://127.0.0.1:1234/v1',
  'openai-compatible': DEFAULT_OPENAI_COMPATIBLE_BASE_URL
}

export interface ProviderDTO {
  id: string
  kind: CloudProviderKind
  name: string
  baseUrl: string
  enabled: boolean
  hasKey: boolean
  locality: 'local' | 'cloud'
  updatedAt: number
}

export type KnownModelCapability = 'chat' | 'reasoning' | 'vision' | 'code'

export type WebModelPolicyMode = 'small_only' | 'all' | 'specific'

export type WebModelTier = 'small' | 'large' | 'coding_desktop_only'

export interface WebModelPolicyDTO {
  mode: WebModelPolicyMode
  allowedModels: string[]
  updatedAt: number
}

export interface AdminCatalogModelDTO extends CloudModelDTO {
  tier: WebModelTier
  allowedOnWeb: boolean
  desktopOnlyCoding: boolean
}

export interface CloudModelDTO {
  providerId: string
  providerName: string
  providerKind: CloudProviderKind
  locality: 'local' | 'cloud'
  modelId: string
  displayName: string
  description: string
  contextWindow: number | null
  capabilities?: KnownModelCapability[]
  isFree: boolean
  inputPerMTokUsd: number | null
  outputPerMTokUsd: number | null
}
