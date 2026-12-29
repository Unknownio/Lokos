import type { ProviderKind, ProviderLocality } from './types'

export interface ProviderParamSpec {
  key: string
  label: string
  type: 'string' | 'number' | 'boolean'
  help: string
  placeholder?: string
}

export interface ProviderCatalogEntry {
  kind: ProviderKind
  label: string
  description: string
  defaultBaseUrl: string
  locality: ProviderLocality
  /** 'required' | 'optional' | 'none' */
  apiKey: 'required' | 'optional' | 'none'
  apiKeyHelp: string
  docsUrl: string
  /** Base URL can be edited (always true, but some providers warn). */
  baseUrlHelp: string
  defaultTimeoutMs: number
  params: ProviderParamSpec[]
}

export const PROVIDER_CATALOG: Record<ProviderKind, ProviderCatalogEntry> = {
  openai: {
    kind: 'openai',
    label: 'OpenAI',
    description: 'GPT and o-series models through the official OpenAI API.',
    defaultBaseUrl: 'https://api.openai.com/v1',
    locality: 'cloud',
    apiKey: 'required',
    apiKeyHelp: 'Create a key at platform.openai.com → API keys.',
    docsUrl: 'https://platform.openai.com/docs/api-reference',
    baseUrlHelp: 'Change only for Azure-style gateways or proxies that speak the OpenAI API.',
    defaultTimeoutMs: 60_000,
    params: [
      { key: 'organization', label: 'Organization ID', type: 'string', help: 'Sent as OpenAI-Organization header.', placeholder: 'org-…' },
      { key: 'project', label: 'Project ID', type: 'string', help: 'Sent as OpenAI-Project header.', placeholder: 'proj_…' }
    ]
  },
  gemini: {
    kind: 'gemini',
    label: 'Google Gemini',
    description: 'Active Gemini models through the Google Generative Language API (deprecated generations automatically filtered).',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    locality: 'cloud',
    apiKey: 'required',
    apiKeyHelp: 'Create a key in Google AI Studio → Get API key.',
    docsUrl: 'https://ai.google.dev/api',
    baseUrlHelp: 'Leave at default unless you route through a proxy.',
    defaultTimeoutMs: 60_000,
    params: [
      {
        key: 'freeTier',
        label: 'Google AI Studio Free Tier key ($0)',
        type: 'boolean',
        help: 'Enable if this API key uses Google AI Studio’s $0 free tier (no Cloud Billing attached) so Gemini is included in Free ($0) filters and Free-only Auto Routing.'
      }
    ]
  },
  anthropic: {
    kind: 'anthropic',
    label: 'Anthropic Claude',
    description: 'Claude models through the Anthropic Messages API.',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    locality: 'cloud',
    apiKey: 'required',
    apiKeyHelp: 'Create a key at console.anthropic.com → API keys.',
    docsUrl: 'https://docs.anthropic.com/en/api',
    baseUrlHelp: 'Leave at default unless you route through a proxy.',
    defaultTimeoutMs: 90_000,
    params: [
      { key: 'anthropicVersion', label: 'API version header', type: 'string', help: 'Value of the anthropic-version header.', placeholder: '2023-06-01' }
    ]
  },
  openrouter: {
    kind: 'openrouter',
    label: 'OpenRouter',
    description: 'Hundreds of models from many vendors behind one OpenAI-compatible API.',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    locality: 'cloud',
    apiKey: 'required',
    apiKeyHelp: 'Create a key at openrouter.ai → Keys.',
    docsUrl: 'https://openrouter.ai/docs',
    baseUrlHelp: 'Leave at default.',
    defaultTimeoutMs: 90_000,
    params: [
      {
        key: 'freeModelsOnly',
        label: 'Select free models by default',
        type: 'boolean',
        help: 'Show and select $0 / :free OpenRouter models by default, hiding paid OpenRouter models unless starred or manually unhidden.'
      },
      { key: 'appTitle', label: 'App title (X-Title)', type: 'string', help: 'Optional attribution shown on openrouter.ai.', placeholder: 'Lokos' }
    ]
  },
  ollama: {
    kind: 'ollama',
    label: 'Ollama',
    description: 'Run open models on your own hardware with an Ollama server.',
    defaultBaseUrl: 'http://127.0.0.1:11434',
    locality: 'local',
    apiKey: 'optional',
    apiKeyHelp: 'Only needed if your Ollama server sits behind an authenticating proxy.',
    docsUrl: 'https://github.com/ollama/ollama/blob/main/docs/api.md',
    baseUrlHelp: 'Host and port of the Ollama server, e.g. http://192.168.1.20:11434 for a LAN machine.',
    defaultTimeoutMs: 300_000,
    params: [
      { key: 'keepAlive', label: 'Keep alive', type: 'string', help: 'How long the model stays loaded after a request (e.g. 5m, 1h, -1).', placeholder: '5m' },
      { key: 'numCtx', label: 'Context length (num_ctx)', type: 'number', help: 'Override the context window used for generation.', placeholder: '8192' }
    ]
  },
  lmstudio: {
    kind: 'lmstudio',
    label: 'LM Studio',
    description: 'Local models served by the LM Studio developer server.',
    defaultBaseUrl: 'http://127.0.0.1:1234/v1',
    locality: 'local',
    apiKey: 'optional',
    apiKeyHelp: 'Only needed if you enabled authentication on the LM Studio server.',
    docsUrl: 'https://lmstudio.ai/docs/app/api',
    baseUrlHelp: 'Start the server in LM Studio → Developer. Default port is 1234.',
    defaultTimeoutMs: 300_000,
    params: []
  },
  'openai-compatible': {
    kind: 'openai-compatible',
    label: 'Custom OpenAI-compatible',
    description: 'Any server implementing /v1/models and /v1/chat/completions (vLLM, llama.cpp, LocalAI, TGI, gateways…).',
    defaultBaseUrl: 'https://hello.tail9dbb.ts.net/v1',
    locality: 'local',
    apiKey: 'optional',
    apiKeyHelp: 'Sent as a Bearer token if provided.',
    docsUrl: 'https://platform.openai.com/docs/api-reference/chat',
    baseUrlHelp: 'Full base URL including the /v1 path.',
    defaultTimeoutMs: 120_000,
    params: [
      { key: 'treatAsCloud', label: 'Treat as cloud provider', type: 'boolean', help: 'Enable if this endpoint is a third-party hosted service. Lokos will then treat it as cloud for privacy decisions even if it resolves to a private address.' }
    ]
  }
}

export const PROVIDER_KINDS = Object.keys(PROVIDER_CATALOG) as ProviderKind[]
