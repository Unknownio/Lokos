import { PROVIDER_CATALOG } from '@shared/provider-catalog'
import type { TtsSynthesizeResultDTO, TtsVoiceDTO } from '@shared/types'
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts'
import type { HttpClient } from '../net/http'
import { ProviderError } from '../providers/errors'
import type { CredentialStore } from '../security/credentials'
import type { ProviderService } from './provider-service'
import type { SettingsService } from './settings-service'

export interface NeuralVoicePreset {
  shortName: string
  name: string
  gender: 'Female' | 'Male' | 'Neutral'
  accent: string
  style: string
  locale: string
}

/**
 * Curated human neural voices ($0 free, zero API key required).
 * Ordered with flagship Multilingual Neural voices first for natural cadence & cross-language fluency.
 */
export const HUMAN_NEURAL_VOICES: NeuralVoicePreset[] = [
  {
    shortName: 'en-US-AvaMultilingualNeural',
    name: 'Ava',
    gender: 'Female',
    accent: 'US · Multilingual',
    style: 'Warm & Expressive',
    locale: 'en-US'
  },
  {
    shortName: 'en-US-AndrewMultilingualNeural',
    name: 'Andrew',
    gender: 'Male',
    accent: 'US · Multilingual',
    style: 'Calm & Natural',
    locale: 'en-US'
  },
  {
    shortName: 'en-US-EmmaMultilingualNeural',
    name: 'Emma',
    gender: 'Female',
    accent: 'US · Multilingual',
    style: 'Friendly & Clear',
    locale: 'en-US'
  },
  {
    shortName: 'en-US-BrianMultilingualNeural',
    name: 'Brian',
    gender: 'Male',
    accent: 'US · Multilingual',
    style: 'Deep & Conversational',
    locale: 'en-US'
  },
  {
    shortName: 'en-US-AriaNeural',
    name: 'Aria',
    gender: 'Female',
    accent: 'US',
    style: 'Lively & Engaging',
    locale: 'en-US'
  },
  {
    shortName: 'en-US-JennyNeural',
    name: 'Jenny',
    gender: 'Female',
    accent: 'US',
    style: 'Helpful Co-Pilot',
    locale: 'en-US'
  },
  {
    shortName: 'en-US-GuyNeural',
    name: 'Guy',
    gender: 'Male',
    accent: 'US',
    style: 'Studio Narrator',
    locale: 'en-US'
  },
  {
    shortName: 'en-US-ChristopherNeural',
    name: 'Christopher',
    gender: 'Male',
    accent: 'US',
    style: 'Steady & Grounded',
    locale: 'en-US'
  },
  {
    shortName: 'en-US-MichelleNeural',
    name: 'Michelle',
    gender: 'Female',
    accent: 'US',
    style: 'Bright & Crisp',
    locale: 'en-US'
  },
  {
    shortName: 'en-US-SteffanNeural',
    name: 'Steffan',
    gender: 'Male',
    accent: 'US',
    style: 'Mature & Articulate',
    locale: 'en-US'
  },
  {
    shortName: 'en-US-EricNeural',
    name: 'Eric',
    gender: 'Male',
    accent: 'US',
    style: 'Relaxed & Casual',
    locale: 'en-US'
  },
  {
    shortName: 'en-US-RogerNeural',
    name: 'Roger',
    gender: 'Male',
    accent: 'US',
    style: 'Rich Baritone',
    locale: 'en-US'
  },
  {
    shortName: 'en-GB-SoniaNeural',
    name: 'Sonia',
    gender: 'Female',
    accent: 'British',
    style: 'Warm & Natural',
    locale: 'en-GB'
  },
  {
    shortName: 'en-GB-RyanNeural',
    name: 'Ryan',
    gender: 'Male',
    accent: 'British',
    style: 'Conversational',
    locale: 'en-GB'
  },
  {
    shortName: 'en-GB-LibbyNeural',
    name: 'Libby',
    gender: 'Female',
    accent: 'British',
    style: 'Friendly & Bright',
    locale: 'en-GB'
  },
  {
    shortName: 'en-GB-ThomasNeural',
    name: 'Thomas',
    gender: 'Male',
    accent: 'British',
    style: 'Composed & Clear',
    locale: 'en-GB'
  },
  {
    shortName: 'en-AU-NatashaNeural',
    name: 'Natasha',
    gender: 'Female',
    accent: 'Australian',
    style: 'Natural & Friendly',
    locale: 'en-AU'
  },
  {
    shortName: 'en-AU-WilliamMultilingualNeural',
    name: 'William',
    gender: 'Male',
    accent: 'Australian · Multilingual',
    style: 'Calm & Clear',
    locale: 'en-AU'
  },
  {
    shortName: 'en-CA-ClaraNeural',
    name: 'Clara',
    gender: 'Female',
    accent: 'Canadian',
    style: 'Warm & Smooth',
    locale: 'en-CA'
  },
  {
    shortName: 'en-IE-EmilyNeural',
    name: 'Emily',
    gender: 'Female',
    accent: 'Irish',
    style: 'Soft & Melodic',
    locale: 'en-IE'
  },
  {
    shortName: 'de-DE-SeraphinaMultilingualNeural',
    name: 'Seraphina',
    gender: 'Female',
    accent: 'German · Multilingual',
    style: 'Expressive',
    locale: 'de-DE'
  },
  {
    shortName: 'de-DE-FlorianMultilingualNeural',
    name: 'Florian',
    gender: 'Male',
    accent: 'German · Multilingual',
    style: 'Calm & Natural',
    locale: 'de-DE'
  },
  {
    shortName: 'fr-FR-VivienneMultilingualNeural',
    name: 'Vivienne',
    gender: 'Female',
    accent: 'French · Multilingual',
    style: 'Warm & Natural',
    locale: 'fr-FR'
  },
  {
    shortName: 'fr-FR-RemyMultilingualNeural',
    name: 'Remy',
    gender: 'Male',
    accent: 'French · Multilingual',
    style: 'Conversational',
    locale: 'fr-FR'
  },
  {
    shortName: 'es-ES-XimenaNeural',
    name: 'Ximena',
    gender: 'Female',
    accent: 'Spanish',
    style: 'Clear & Natural',
    locale: 'es-ES'
  },
  {
    shortName: 'it-IT-GiuseppeMultilingualNeural',
    name: 'Giuseppe',
    gender: 'Male',
    accent: 'Italian · Multilingual',
    style: 'Warm & Expressive',
    locale: 'it-IT'
  },
  {
    shortName: 'pt-BR-ThalitaMultilingualNeural',
    name: 'Thalita',
    gender: 'Female',
    accent: 'Brazilian · Multilingual',
    style: 'Friendly & Natural',
    locale: 'pt-BR'
  },
  {
    shortName: 'ro-RO-AlinaNeural',
    name: 'Alina',
    gender: 'Female',
    accent: 'Romanian',
    style: 'Natural & Clear',
    locale: 'ro-RO'
  },
  {
    shortName: 'ro-RO-EmilNeural',
    name: 'Emil',
    gender: 'Male',
    accent: 'Romanian',
    style: 'Calm & Clear',
    locale: 'ro-RO'
  },
  {
    shortName: 'ja-JP-NanamiNeural',
    name: 'Nanami',
    gender: 'Female',
    accent: 'Japanese',
    style: 'Natural & Bright',
    locale: 'ja-JP'
  }
]

const KOKORO_HUMAN_VOICES: {
  voice: string
  name: string
  gender: 'Female' | 'Male' | 'Neutral'
  accent: string
  style: string
  locale: string
}[] = [
  { voice: 'af_heart', name: 'Heart', gender: 'Female', accent: 'US · Kokoro 82M', style: 'Flagship Warm & Expressive', locale: 'en-US' },
  { voice: 'af_bella', name: 'Bella', gender: 'Female', accent: 'US · Kokoro 82M', style: 'Natural & Conversational', locale: 'en-US' },
  { voice: 'af_nova', name: 'Nova (Kokoro)', gender: 'Female', accent: 'US · Kokoro 82M', style: 'Bright & Friendly', locale: 'en-US' },
  { voice: 'af_sarah', name: 'Sarah', gender: 'Female', accent: 'US · Kokoro 82M', style: 'Calm & Clear', locale: 'en-US' },
  { voice: 'af_nicole', name: 'Nicole', gender: 'Female', accent: 'US · Kokoro 82M', style: 'Soft & Relaxed', locale: 'en-US' },
  { voice: 'af_sky', name: 'Sky', gender: 'Female', accent: 'US · Kokoro 82M', style: 'Crisp & Engaging', locale: 'en-US' },
  { voice: 'am_michael', name: 'Michael', gender: 'Male', accent: 'US · Kokoro 82M', style: 'Grounded & Natural', locale: 'en-US' },
  { voice: 'am_adam', name: 'Adam', gender: 'Male', accent: 'US · Kokoro 82M', style: 'Deep Narrator', locale: 'en-US' },
  { voice: 'am_fenrir', name: 'Fenrir', gender: 'Male', accent: 'US · Kokoro 82M', style: 'Rich & Articulate', locale: 'en-US' },
  { voice: 'am_puck', name: 'Puck', gender: 'Male', accent: 'US · Kokoro 82M', style: 'Lively & Casual', locale: 'en-US' },
  { voice: 'bf_emma', name: 'Emma (British)', gender: 'Female', accent: 'British · Kokoro 82M', style: 'Warm & Polished', locale: 'en-GB' },
  { voice: 'bf_isabella', name: 'Isabella', gender: 'Female', accent: 'British · Kokoro 82M', style: 'Smooth & Clear', locale: 'en-GB' },
  { voice: 'bm_george', name: 'George', gender: 'Male', accent: 'British · Kokoro 82M', style: 'Classic Narrator', locale: 'en-GB' },
  { voice: 'bm_lewis', name: 'Lewis', gender: 'Male', accent: 'British · Kokoro 82M', style: 'Conversational', locale: 'en-GB' }
]

const OPENAI_HUMAN_VOICES: {
  voice: string
  name: string
  gender: 'Female' | 'Male' | 'Neutral'
  style: string
}[] = [
  { voice: 'nova', name: 'Nova', gender: 'Female', style: 'Warm & Energetic' },
  { voice: 'coral', name: 'Coral', gender: 'Female', style: 'Bright & Natural' },
  { voice: 'sage', name: 'Sage', gender: 'Female', style: 'Calm & Thoughtful' },
  { voice: 'alloy', name: 'Alloy', gender: 'Neutral', style: 'Balanced & Clear' },
  { voice: 'echo', name: 'Echo', gender: 'Male', style: 'Smooth & Rounded' },
  { voice: 'ash', name: 'Ash', gender: 'Male', style: 'Crisp & Conversational' },
  { voice: 'onyx', name: 'Onyx', gender: 'Male', style: 'Deep & Studio' },
  { voice: 'shimmer', name: 'Shimmer', gender: 'Female', style: 'Soft & Expressive' },
  { voice: 'fable', name: 'Fable', gender: 'Neutral', style: 'British Storyteller' }
]

function escapeXmlForSsml(raw: string): string {
  return raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .trim()
}

function rateToSsmlPercent(rate: number): string {
  const clamped = Math.max(0.5, Math.min(2.0, Number.isFinite(rate) ? rate : 1.0))
  const delta = Math.round((clamped - 1.0) * 100)
  return delta >= 0 ? `+${delta}%` : `${delta}%`
}

function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

export type NeuralSynthesizeFn = (
  shortName: string,
  escapedText: string,
  ratePercent: string
) => Promise<Buffer>

async function defaultNeuralSynthesize(
  shortName: string,
  escapedText: string,
  ratePercent: string
): Promise<Buffer> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 8_000,
    synthesisTimeoutMs: 25_000
  })
  try {
    await tts.setMetadata(shortName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3)
    const { audioStream } = tts.toStream(escapedText, { rate: ratePercent })
    const chunks: Buffer[] = []
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const buf = Buffer.concat(chunks)
    if (buf.length < 64) {
      throw new Error('Neural TTS stream returned empty audio.')
    }
    return buf
  } finally {
    try {
      tts.close()
    } catch {
      // ignore socket close cleanup errors
    }
  }
}

export class VoiceTtsService {
  private readonly cache = new Map<string, string>()
  private readonly maxCacheEntries = 256
  private readonly neuralSynth: NeuralSynthesizeFn
  private readonly localReachability = new Map<string, { ok: boolean; expiresAt: number }>()

  constructor(
    private readonly settings: SettingsService,
    private readonly providers: ProviderService,
    private readonly credentials: CredentialStore,
    private readonly http: HttpClient,
    neuralSynthOverride?: NeuralSynthesizeFn
  ) {
    this.neuralSynth = neuralSynthOverride ?? defaultNeuralSynthesize
  }

  private isKokoroEndpoint(p: {
    kind: string
    name: string
    baseUrl: string
    defaultModel: string | null
    params: Record<string, unknown>
  }): boolean {
    if (p.kind !== 'openai-compatible') return false
    const sig = `${p.name} ${p.baseUrl} ${p.defaultModel ?? ''} ${String(p.params.ttsModel ?? '')}`
    return /kokoro|:8880\b/i.test(sig)
  }

  private isTtsCapableCompatible(p: {
    kind: string
    name: string
    baseUrl: string
    defaultModel: string | null
    params: Record<string, unknown>
  }): boolean {
    if (p.kind !== 'openai-compatible') return false
    if (p.params.ttsEnabled === true) return true
    const sig = `${p.name} ${p.baseUrl} ${p.defaultModel ?? ''}`
    if (/whisper|speaches|\bstt\b|transcri/i.test(sig) && !/kokoro|piper|tts/i.test(sig)) {
      return false
    }
    return /kokoro|tts|speech|piper|openedai|:8880\b/i.test(sig)
  }

  listVoices(): TtsVoiceDTO[] {
    const localOnly = this.settings.get().localOnlyMode
    const out: TtsVoiceDTO[] = []
    const enabledProviders = this.providers.list().filter((p) => p.enabled)

    // 1. Local Kokoro 82M Neural Voices first ($0 Docker / LAN) so local TTS is front-and-center
    for (const p of enabledProviders) {
      if (localOnly && p.locality !== 'local') continue
      if (!this.isKokoroEndpoint(p)) continue
      for (const kv of KOKORO_HUMAN_VOICES) {
        out.push({
          id: `kokoro:${p.id}:${kv.voice}`,
          engine: 'kokoro',
          voiceName: kv.voice,
          label: `${kv.name} — ${kv.style} (${p.name})`,
          gender: kv.gender,
          accent: kv.accent,
          style: kv.style,
          locale: kv.locale,
          isFree: p.locality === 'local',
          locality: p.locality,
          providerName: p.name
        })
      }
    }

    // 2. Built-in Human Neural Voices ($0 free)
    if (!localOnly) {
      for (const v of HUMAN_NEURAL_VOICES) {
        out.push({
          id: `neural:${v.shortName}`,
          engine: 'neural',
          voiceName: v.shortName,
          label: `${v.name} — ${v.style} (${v.accent})`,
          gender: v.gender,
          accent: v.accent,
          style: v.style,
          locale: v.locale,
          isFree: true,
          locality: 'cloud',
          providerName: 'Neural Human Voice ($0)'
        })
      }
    }

    // 3. OpenAI TTS or TTS-capable OpenAI-compatible studio aliases
    for (const p of enabledProviders) {
      if (localOnly && p.locality !== 'local') continue

      const isOpenAi = p.kind === 'openai'
      const isCompatibleTts = this.isTtsCapableCompatible(p)

      if (!isOpenAi && !isCompatibleTts) continue
      if (PROVIDER_CATALOG[p.kind].apiKey === 'required' && !p.hasApiKey) continue

      for (const ov of OPENAI_HUMAN_VOICES) {
        out.push({
          id: `openai:${p.id}:${ov.voice}`,
          engine: 'openai',
          voiceName: ov.voice,
          label: `${ov.name} — ${ov.style} (${p.name})`,
          gender: ov.gender,
          accent: p.locality === 'local' ? 'Local Studio' : 'OpenAI Studio',
          style: ov.style,
          locale: 'mul',
          isFree: p.locality === 'local',
          locality: p.locality,
          providerName: p.name
        })
      }
    }

    return out
  }

  private pickPreferredLocalTtsTarget(): {
    configId: string
    voiceName: string
    engine: 'kokoro' | 'openai'
    resolvedVoiceId: string
  } | null {
    const enabledLocal = this.providers
      .list()
      .filter((p) => p.enabled && p.locality === 'local' && this.isTtsCapableCompatible(p))
    if (enabledLocal.length === 0) return null
    const kokoro = enabledLocal.find((p) => this.isKokoroEndpoint(p))
    if (kokoro) {
      return {
        configId: kokoro.id,
        voiceName: 'af_heart',
        engine: 'kokoro',
        resolvedVoiceId: `kokoro:${kokoro.id}:af_heart`
      }
    }
    const first = enabledLocal[0]!
    return {
      configId: first.id,
      voiceName: 'nova',
      engine: 'openai',
      resolvedVoiceId: `openai:${first.id}:nova`
    }
  }

  async synthesize(input: {
    text: string
    voiceId?: string | null
    rate?: number
  }): Promise<TtsSynthesizeResultDTO> {
    const trimmed = input.text.trim()
    if (!trimmed) {
      throw new ProviderError('bad_request', 'Cannot synthesize empty speech text.')
    }

    const appSettings = this.settings.get()
    const rate = input.rate ?? appSettings.ttsRate ?? 1.0
    const rawVoiceId = (input.voiceId || appSettings.ttsVoiceId || 'auto').trim()

    if (rawVoiceId.startsWith('system:')) {
      throw new ProviderError(
        'bad_request',
        'System voices are synthesized locally via OS SpeechSynthesis.'
      )
    }

    // Resolve 'auto': prefer enabled local Kokoro / local TTS server first; gracefully fall back to Human Neural if offline
    if (rawVoiceId === 'auto') {
      const localTarget = this.pickPreferredLocalTtsTarget()
      if (localTarget) {
        const reachable = await this.probeLocalTtsReachable(localTarget.configId)
        if (reachable) {
          try {
            return await this.synthesize({
              text: trimmed,
              voiceId: localTarget.resolvedVoiceId,
              rate
            })
          } catch (localErr) {
            if (appSettings.localOnlyMode) throw localErr
            // Local Docker container stopped mid-session — fall through immediately to $0 built-in Human Neural voice
          }
        } else if (appSettings.localOnlyMode) {
          throw new ProviderError(
            'network',
            'Local TTS server (e.g. Kokoro) is offline or unreachable while Local-Only Mode is active.'
          )
        }
      }
      if (appSettings.localOnlyMode) {
        throw new ProviderError(
          'policy',
          'Local-Only Mode is active and no reachable local TTS server (e.g. Kokoro) responded.'
        )
      }
      return this.synthesize({
        text: trimmed,
        voiceId: 'neural:en-US-AvaMultilingualNeural',
        rate
      })
    }

    const voiceId = rawVoiceId
    const isProviderTts = voiceId.startsWith('openai:') || voiceId.startsWith('kokoro:')

    if (!isProviderTts && appSettings.localOnlyMode) {
      throw new ProviderError(
        'policy',
        'Local-Only Mode is active — cloud neural speech synthesis is blocked.'
      )
    }

    const rateKey = rateToSsmlPercent(rate)
    const cacheKey = trimmed.length <= 800 ? `${voiceId}|${rateKey}|${trimmed}` : null
    if (cacheKey && this.cache.has(cacheKey)) {
      const cached = this.cache.get(cacheKey)!
      // Refresh LRU order
      this.cache.delete(cacheKey)
      this.cache.set(cacheKey, cached)
      return {
        audioBase64: cached,
        mimeType: 'audio/mpeg',
        voiceId,
        engine: voiceId.startsWith('kokoro:')
          ? 'kokoro'
          : voiceId.startsWith('openai:')
            ? 'openai'
            : 'neural'
      }
    }

    if (isProviderTts) {
      const parts = voiceId.split(':')
      const prefix = parts[0] === 'kokoro' ? 'kokoro' : 'openai'
      const configId = parts[1] ?? ''
      const voiceName = parts.slice(2).join(':') || (prefix === 'kokoro' ? 'af_heart' : 'nova')
      const audioBase64 = await this.synthesizeOpenAi(configId, voiceName, trimmed, rate)
      this.rememberCache(cacheKey, audioBase64)
      return {
        audioBase64,
        mimeType: 'audio/mpeg',
        voiceId,
        engine: prefix
      }
    }

    // Default / 'neural:<shortName>'
    const requestedShort = voiceId.startsWith('neural:') ? voiceId.slice('neural:'.length) : voiceId
    const matched =
      HUMAN_NEURAL_VOICES.find((v) => v.shortName === requestedShort) ?? HUMAN_NEURAL_VOICES[0]!
    const escaped = escapeXmlForSsml(trimmed)
    if (!escaped) {
      throw new ProviderError('bad_request', 'No speakable characters in text.')
    }

    const buf = await this.neuralSynth(matched.shortName, escaped, rateKey)
    const audioBase64 = buf.toString('base64')
    this.rememberCache(cacheKey, audioBase64)
    return {
      audioBase64,
      mimeType: 'audio/mpeg',
      voiceId: `neural:${matched.shortName}`,
      engine: 'neural'
    }
  }

  /**
   * Fast 1.2s reachability check for local/LAN TTS containers (such as Kokoro on :8880)
   * with a 20s negative cache so offline Docker containers never stall TTS playback or expire
   * Chromium's user-gesture audio window.
   */
  private async probeLocalTtsReachable(configId: string): Promise<boolean> {
    const now = Date.now()
    const cached = this.localReachability.get(configId)
    if (cached && cached.expiresAt > now) {
      return cached.ok
    }
    const provider = this.providers.list().find((p) => p.id === configId && p.enabled)
    if (!provider) return false

    const apiKey = this.credentials.get(provider.id)
    const headers: Record<string, string> = {}
    if (apiKey) headers.authorization = `Bearer ${apiKey}`

    try {
      await this.http.request({
        url: joinUrl(provider.baseUrl, 'models'),
        method: 'GET',
        headers,
        timeoutMs: 1_200,
        label: `${provider.name} TTS reachability probe`
      })
      this.localReachability.set(configId, { ok: true, expiresAt: now + 60_000 })
      return true
    } catch (err) {
      // Only treat network / connect timeout errors as unreachable; custom TTS servers without /models (404) are still reachable
      if (err instanceof ProviderError && (err.code === 'network' || err.code === 'timeout')) {
        this.localReachability.set(configId, { ok: false, expiresAt: now + 20_000 })
        return false
      }
      this.localReachability.set(configId, { ok: true, expiresAt: now + 60_000 })
      return true
    }
  }

  private async synthesizeOpenAi(
    configId: string,
    voiceName: string,
    text: string,
    rate: number
  ): Promise<string> {
    const provider = this.providers.list().find((p) => p.id === configId && p.enabled)
    if (!provider) {
      throw new ProviderError('config', 'Selected TTS provider is disabled or missing.')
    }
    if (this.settings.get().localOnlyMode && provider.locality !== 'local') {
      throw new ProviderError('policy', 'Local-Only Mode blocks cloud TTS providers.')
    }

    if (provider.locality === 'local') {
      const reachable = await this.probeLocalTtsReachable(provider.id)
      if (!reachable) {
        throw new ProviderError(
          'network',
          `${provider.name} (${provider.baseUrl}) is offline or unreachable. Start your local TTS container or select Automatic / Human Neural.`
        )
      }
    }

    const apiKey = this.credentials.get(provider.id)
    if (!apiKey && PROVIDER_CATALOG[provider.kind].apiKey === 'required') {
      throw new ProviderError('auth', `Missing API key for ${provider.name}.`)
    }

    const isKokoro =
      this.isKokoroEndpoint(provider) ||
      this.providers.cachedModels(provider.id).some((m) => m.modelId.toLowerCase() === 'kokoro')

    const configuredModel =
      typeof provider.params.ttsModel === 'string' && provider.params.ttsModel.trim()
        ? provider.params.ttsModel.trim()
        : provider.kind === 'openai-compatible' && provider.defaultModel?.trim()
          ? provider.defaultModel.trim()
          : null

    const modelCandidates = Array.from(
      new Set(
        [
          ...(configuredModel ? [configuredModel] : []),
          ...(isKokoro ? ['kokoro', 'tts-1', 'gpt-4o-mini-tts'] : ['gpt-4o-mini-tts', 'tts-1'])
        ].filter(Boolean)
      )
    )
    const voiceCandidates = Array.from(
      new Set([voiceName, ...(isKokoro ? ['af_heart'] : [])].filter(Boolean))
    )

    const headers: Record<string, string> = {
      'content-type': 'application/json'
    }
    if (apiKey) headers.authorization = `Bearer ${apiKey}`

    const speed = Math.max(0.5, Math.min(2.0, Number.isFinite(rate) ? rate : 1.0))

    const attemptRequest = async (model: string, targetVoice: string): Promise<Buffer> => {
      const res = await this.http.request({
        url: joinUrl(provider.baseUrl, 'audio/speech'),
        method: 'POST',
        headers,
        body: {
          model,
          input: text.slice(0, 4096),
          voice: targetVoice,
          speed,
          response_format: 'mp3'
        },
        timeoutMs: Math.min(provider.timeoutMs, 30_000),
        label: `${provider.name} TTS`
      })
      if (res.status < 200 || res.status >= 300) {
        const errBody = await res.text().catch(() => '')
        throw new ProviderError(
          'server',
          `${provider.name} TTS returned HTTP ${res.status}: ${errBody.slice(0, 220)}`
        )
      }
      const chunks: Buffer[] = []
      for await (const c of res.chunks()) {
        chunks.push(Buffer.from(c))
      }
      return Buffer.concat(chunks)
    }

    let buf: Buffer | null = null
    let lastErr: unknown = null
    outer: for (const v of voiceCandidates) {
      for (const m of modelCandidates) {
        try {
          buf = await attemptRequest(m, v)
          this.localReachability.set(provider.id, { ok: true, expiresAt: Date.now() + 60_000 })
          break outer
        } catch (err) {
          lastErr = err
          // Never retry alternate model/voice names if the host itself is unreachable or timed out
          if (err instanceof ProviderError && (err.code === 'network' || err.code === 'timeout')) {
            this.localReachability.set(provider.id, { ok: false, expiresAt: Date.now() + 20_000 })
            break outer
          }
        }
      }
    }
    if (!buf) {
      throw (lastErr as Error) ?? new ProviderError('server', `${provider.name} TTS request failed.`)
    }

    if (buf.length < 64) {
      throw new ProviderError('server', `${provider.name} TTS returned empty audio.`)
    }
    return buf.toString('base64')
  }

  private rememberCache(key: string | null, audioBase64: string): void {
    if (!key) return
    this.cache.set(key, audioBase64)
    while (this.cache.size > this.maxCacheEntries) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      this.cache.delete(oldest)
    }
  }
}
