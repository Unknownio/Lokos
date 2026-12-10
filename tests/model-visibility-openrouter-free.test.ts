import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase, schemaVersion } from '../src/main/db/database'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { isUsableActiveGeminiModel } from '../src/main/providers/gemini-anthropic'
import { CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import { ActivityService } from '../src/main/services/activity-service'
import { ModelRegistryService } from '../src/main/services/model-registry-service'
import { ProviderService } from '../src/main/services/provider-service'
import { RouterService } from '../src/main/services/router-service'
import { SettingsService } from '../src/main/services/settings-service'

const testCipher: SecretCipher = {
  isAvailable: () => true,
  backend: () => 'windows-dpapi',
  encrypt: (plain) => Buffer.from(plain, 'utf8'),
  decrypt: (buf) => buf.toString('utf8')
}

describe('Model hiding, OpenRouter free defaults, Gemini deprecations & Free-only Auto Router', () => {
  let server: ReturnType<typeof createServer>
  let origin = ''

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (req.url === '/openrouter/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              {
                id: 'anthropic/claude-sonnet-4',
                name: 'Claude Sonnet 4',
                context_length: 200000,
                architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
                supported_parameters: ['tools'],
                pricing: { prompt: '0.000003', completion: '0.000015' }
              },
              {
                id: 'meta-llama/llama-3.3-70b-instruct:free',
                name: 'Llama 3.3 70B (Free)',
                context_length: 131072,
                architecture: { input_modalities: ['text'], output_modalities: ['text'] },
                supported_parameters: ['tools'],
                pricing: { prompt: '0', completion: '0' }
              },
              {
                id: 'deepseek/deepseek-r1:free',
                name: 'DeepSeek R1 (Free)',
                context_length: 65536,
                architecture: { input_modalities: ['text'], output_modalities: ['text'] },
                supported_parameters: ['reasoning'],
                pricing: { prompt: '0', completion: '0' }
              }
            ]
          })
        )
        return
      }

      if (req.url?.startsWith('/gemini/v1beta/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            models: [
              { name: 'models/chat-bison-001', supportedGenerationMethods: ['generateMessage'] },
              { name: 'models/aqa', supportedGenerationMethods: ['generateAnswer'] },
              { name: 'models/gemini-1.0-pro', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-1.5-pro', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.0-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-4-argon', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-4-live', supportedGenerationMethods: ['bidiGenerateContent'] },
              { name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent'] },
              {
                name: 'models/gemini-future-preview',
                description: 'This model is deprecated and will be removed soon.',
                supportedGenerationMethods: ['generateContent']
              },
              // Active supported Gemini models
              {
                name: 'models/gemini-4-carbon',
                displayName: 'Gemini 4 Carbon',
                inputTokenLimit: 1048576,
                supportedGenerationMethods: ['generateContent'],
                thinking: true
              },
              {
                name: 'models/gemini-3.8-flash',
                displayName: 'Gemini 3.8 Flash',
                inputTokenLimit: 1048576,
                supportedGenerationMethods: ['generateContent']
              },
              {
                name: 'models/gemini-3.5-flash-lite',
                displayName: 'Gemini 3.5 Flash-Lite',
                inputTokenLimit: 1048576,
                supportedGenerationMethods: ['generateContent']
              }
            ]
          })
        )
        return
      }

      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('defaults OpenRouter to free models when freeModelsOnly is enabled, while allowing overrides and bulk hiding', async () => {
    const db = openDatabase(':memory:')
    expect(schemaVersion(db)).toBeGreaterThanOrEqual(4)

    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('vis-test'))
    const registry = new ModelRegistryService(db, providers)
    const router = new RouterService(db, providers, registry, settings, activity)

    const orConfig = providers.create({
      kind: 'openrouter',
      name: 'OpenRouter',
      baseUrl: `${origin}/openrouter/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: { freeModelsOnly: true },
      apiKey: 'sk-or-v1-test1234567890'
    })

    await providers.refreshModels(orConfig.id)

    const refreshedProvider = providers.get(orConfig.id)
    expect(refreshedProvider.defaultModel).toMatch(/:free$/)

    const models = registry.listAll()
    expect(models).toHaveLength(3)

    const claude = models.find((m) => m.modelId === 'anthropic/claude-sonnet-4')!
    const llamaFree = models.find((m) => m.modelId === 'meta-llama/llama-3.3-70b-instruct:free')!
    const deepseekFree = models.find((m) => m.modelId === 'deepseek/deepseek-r1:free')!

    expect(claude.isFree).toBe(false)
    expect(claude.hidden).toBe(true)
    expect(llamaFree.isFree).toBe(true)
    expect(llamaFree.hidden).toBe(false)
    expect(deepseekFree.isFree).toBe(true)
    expect(deepseekFree.hidden).toBe(false)

    const decision1 = router.decide({ prompt: 'Write a TypeScript parser' })
    expect(decision1.selected.modelId).not.toBe('anthropic/claude-sonnet-4')
    expect(
      decision1.rejected.some(
        (r) => r.modelId === 'anthropic/claude-sonnet-4' && r.reason.includes('Hidden')
      )
    ).toBe(true)

    const unhiddenClaude = registry.setPreference(orConfig.id, 'anthropic/claude-sonnet-4', {
      hidden: false
    })
    expect(unhiddenClaude?.hidden).toBe(false)

    registry.setBulkHidden(
      [
        { configId: orConfig.id, modelId: 'anthropic/claude-sonnet-4' },
        { configId: orConfig.id, modelId: 'deepseek/deepseek-r1:free' }
      ],
      true
    )

    const afterBulk = registry.listAll().filter((m) => !m.hidden)
    expect(afterBulk.map((m) => m.modelId)).toEqual(['meta-llama/llama-3.3-70b-instruct:free'])

    registry.setBulkHidden(
      models.map((m) => ({ configId: m.configId, modelId: m.modelId })),
      null
    )
    const afterReset = registry.listAll().filter((m) => !m.hidden)
    expect(afterReset).toHaveLength(2)
    expect(afterReset.every((m) => m.isFree)).toBe(true)

    db.close()
  })

  it('filters out deprecated/unusable Gemini models and enforces free-only Auto Routing vs Gemini Free Tier flag', async () => {
    expect(isUsableActiveGeminiModel('models/gemini-1.5-flash')).toBe(false)
    expect(isUsableActiveGeminiModel('models/gemini-2.0-flash')).toBe(false)
    expect(isUsableActiveGeminiModel('models/gemini-2.5-pro')).toBe(false)
    expect(isUsableActiveGeminiModel('models/gemini-4-argon')).toBe(false)
    expect(isUsableActiveGeminiModel('models/gemini-3.8-flash-tts')).toBe(false)
    expect(isUsableActiveGeminiModel('models/gemini-4-carbon')).toBe(true)
    expect(isUsableActiveGeminiModel('models/gemini-3.8-flash')).toBe(true)

    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('gem-free-test'))
    const registry = new ModelRegistryService(db, providers)
    const router = new RouterService(db, providers, registry, settings, activity)

    const orConfig = providers.create({
      kind: 'openrouter',
      name: 'OpenRouter',
      baseUrl: `${origin}/openrouter/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: { freeModelsOnly: true },
      apiKey: 'sk-or-v1-test1234567890'
    })
    const geminiConfig = providers.create({
      kind: 'gemini',
      name: 'Google Gemini',
      baseUrl: `${origin}/gemini/v1beta`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: { freeTier: false },
      apiKey: 'AIzaSyTestKey1234567890123456789012345'
    })

    await providers.refreshModels(orConfig.id)
    const geminiDiscovered = await providers.refreshModels(geminiConfig.id)

    // Only the 3 active usable Gemini models remain (all 12 deprecated/TTS/live/bison models filtered out!)
    expect(geminiDiscovered.map((m) => m.modelId)).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-4-carbon'
    ])

    // When user presses Free ($0) -> Auto, routerLocalityPreference is 'free-only':
    // Gemini (freeTier=false) MUST be excluded so ONLY Free & Local ($0) models are used!
    settings.update({ routerLocalityPreference: 'free-only' })
    const freeOnlyDecision = router.decide({ prompt: 'Solve a complex reasoning proof' })
    expect(freeOnlyDecision.selected.providerKind).toBe('openrouter')
    expect(freeOnlyDecision.selected.modelId).toMatch(/:free$/)
    expect(
      freeOnlyDecision.rejected.some(
        (r) => r.modelId === 'gemini-4-carbon' && r.reason.includes('Free & Local ($0) Only')
      )
    ).toBe(true)

    // If user toggles ON "AI Studio Free Tier ($0)" on their Gemini provider, Gemini becomes eligible in free-only mode
    providers.update(geminiConfig.id, {
      kind: 'gemini',
      name: 'Google Gemini',
      baseUrl: `${origin}/gemini/v1beta`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: { freeTier: true }
    })
    expect(
      registry
        .listAll()
        .filter((m) => m.providerKind === 'gemini')
        .every((m) => m.isFree)
    ).toBe(true)

    const withGeminiFreeTier = router.decide({ prompt: 'Solve a complex reasoning proof' })
    const allEligibleProviders = [
      withGeminiFreeTier.selected.providerKind,
      ...withGeminiFreeTier.fallbacks.map((f) => f.providerKind)
    ]
    expect(allEligibleProviders).toContain('gemini')

    db.close()
  })
})
