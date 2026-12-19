import type { AppSettings } from '@shared/types'
import type { Db } from '../db/database'

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  fontSize: 'normal',
  localOnlyMode: false,
  allowLanEndpoints: true,
  defaultConfigId: null,
  defaultModelId: null,
  webResearchConfigId: null,
  webResearchModelId: null,
  globalSystemPrompt: '',
  globalSystemPromptEnabled: false,
  memoryEnabled: true,
  defaultTemperature: null,
  defaultTopP: null,
  defaultMaxOutputTokens: null,
  routerLocalityPreference: 'balanced',
  routerEnableFallback: true,
  routerMaxRetries: 1,
  routerRetryDelayMs: 800,
  routerMaxCostUsd: null,
  routerMaxLatencyMs: null,
  checkUpdatesOnStartup: true,
  autoCompactThresholdTokens: 24000,
  ttsVoiceId: 'auto',
  ttsRate: 1.0,
  sttProviderId: 'auto',
  chatAutoSpeak: false,
  thinkingTimeoutSec: null
}

function isCompatibleValue(key: keyof AppSettings, val: unknown): boolean {
  switch (key) {
    case 'theme':
      return val === 'dark' || val === 'light' || val === 'system'
    case 'fontSize':
      return val === 'small' || val === 'normal' || val === 'large'
    case 'routerLocalityPreference':
      return (
        val === 'balanced' ||
        val === 'free-only' ||
        val === 'prefer-local' ||
        val === 'local-only' ||
        val === 'prefer-cloud'
      )
    case 'localOnlyMode':
    case 'allowLanEndpoints':
    case 'globalSystemPromptEnabled':
    case 'memoryEnabled':
    case 'routerEnableFallback':
    case 'checkUpdatesOnStartup':
    case 'chatAutoSpeak':
      return typeof val === 'boolean'
    case 'globalSystemPrompt':
      return typeof val === 'string'
    case 'ttsVoiceId':
    case 'sttProviderId':
      return typeof val === 'string' && val.length > 0 && val.length <= 240
    case 'ttsRate':
      return typeof val === 'number' && Number.isFinite(val) && val >= 0.5 && val <= 2.0
    case 'defaultConfigId':
    case 'defaultModelId':
    case 'webResearchConfigId':
    case 'webResearchModelId':
      return val === null || typeof val === 'string'
    case 'routerMaxRetries':
    case 'routerRetryDelayMs':
      return typeof val === 'number' && Number.isFinite(val)
    case 'defaultTemperature':
    case 'defaultTopP':
    case 'defaultMaxOutputTokens':
    case 'routerMaxCostUsd':
    case 'routerMaxLatencyMs':
    case 'autoCompactThresholdTokens':
      return val === null || (typeof val === 'number' && Number.isFinite(val))
    case 'thinkingTimeoutSec':
      return val === null || (typeof val === 'number' && Number.isFinite(val) && val >= 1 && val <= 3600)
  }
}

export class SettingsService {
  private cache: AppSettings | null = null
  private listeners: ((s: AppSettings, prev: AppSettings) => void)[] = []

  constructor(private readonly db: Db) {}

  get(): AppSettings {
    if (this.cache) return this.cache
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]
    const stored: Record<string, unknown> = {}
    for (const r of rows) {
      try {
        stored[r.key] = JSON.parse(r.value)
      } catch {
        // Corrupt value: fall back to default for that key.
      }
    }
    const merged: AppSettings = { ...DEFAULT_SETTINGS }
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[]) {
      if (k in stored && isCompatibleValue(k, stored[k])) {
        ;(merged as unknown as Record<string, unknown>)[k] = stored[k]
      }
    }
    this.cache = merged
    return merged
  }

  update(patch: Partial<AppSettings>): AppSettings {
    const prev = this.get()
    const next = { ...prev, ...patch }
    const stmt = this.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    )
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) stmt.run(k, JSON.stringify(v))
    }
    this.cache = next
    for (const l of this.listeners) l(next, prev)
    return next
  }

  onChange(fn: (s: AppSettings, prev: AppSettings) => void): void {
    this.listeners.push(fn)
  }
}
