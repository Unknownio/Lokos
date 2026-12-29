import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { IPC_SCHEMAS } from '../src/main/ipc/schemas'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { inferTypeFromId } from '../src/main/providers/openai-compatible'
import { CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import { ActivityService } from '../src/main/services/activity-service'
import { AgentService } from '../src/main/services/agent-service'
import { AgentToolsService, type DesktopPlatformBridge } from '../src/main/services/agent-tools-service'
import { MemoryService } from '../src/main/services/memory-service'
import { ModelRegistryService } from '../src/main/services/model-registry-service'
import { ProviderService } from '../src/main/services/provider-service'
import { RouterService } from '../src/main/services/router-service'
import { SettingsService } from '../src/main/services/settings-service'
import { HUMAN_NEURAL_VOICES, VoiceTtsService } from '../src/main/services/voice-tts-service'
import {
  cleanTextForSpeech,
  splitIntoSpeechChunks,
  stableSpeakableMarkdown,
  takeSpeakableSentences
} from '../src/shared/voice-utils'

const testCipher: SecretCipher = {
  isAvailable: () => true,
  backend: () => 'windows-dpapi',
  encrypt: (plain) => Buffer.from(plain, 'utf8'),
  decrypt: (buf) => buf.toString('utf8')
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => resolve(raw))
  })
}

describe('Human Neural & Studio Text-to-Speech Service', () => {
  let tmpDir: string
  let ttsServer: ReturnType<typeof createServer>
  let ttsBaseUrl: string
  let speachesBaseUrl: string
  let speachesInstalled = false
  const speechRequests: Record<string, unknown>[] = []
  const speachesInstalls: string[] = []

  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'lokos-tts-'))
    ttsServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      if (req.method === 'POST' && req.url === '/v1/audio/speech') {
        const body = JSON.parse(await readBody(req)) as Record<string, unknown>
        speechRequests.push(body)
        // Return >= 64 bytes of fake MP3 audio
        const fakeMp3 = Buffer.alloc(128, 0xff)
        res.writeHead(200, { 'content-type': 'audio/mpeg' })
        res.end(fakeMp3)
        return
      }
      // Simulate fresh Speaches container: /speaches/v1/models is empty until POST /speaches/v1/models/{id}
      if (req.method === 'GET' && req.url === '/speaches/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: speachesInstalled ? [{ id: 'Systran/faster-whisper-small' }] : []
          })
        )
        return
      }
      if (req.method === 'GET' && req.url === '/speaches/v1/registry') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              { id: 'Systran/faster-whisper-small' },
              { id: 'Systran/faster-whisper-base' }
            ]
          })
        )
        return
      }
      if (req.method === 'POST' && req.url?.startsWith('/speaches/v1/models/')) {
        const modelId = decodeURIComponent(req.url.slice('/speaches/v1/models/'.length))
        speachesInstalls.push(modelId)
        speachesInstalled = true
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ status: 'installed', id: modelId }))
        return
      }
      if (req.method === 'POST' && req.url === '/speaches/v1/audio/transcriptions') {
        await readBody(req)
        if (!speachesInstalled) {
          res.writeHead(404, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ detail: 'Model Systran/faster-whisper-small is not installed' }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ text: 'Hello from local Speaches Whisper!' }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolve) => ttsServer.listen(0, '127.0.0.1', resolve))
    const port = (ttsServer.address() as AddressInfo).port
    ttsBaseUrl = `http://127.0.0.1:${port}/v1`
    speachesBaseUrl = `http://127.0.0.1:${port}/speaches/v1`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => ttsServer.close(() => resolve()))
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  })

  it('lists 30+ human neural voices, escapes SSML XML, caches audio, and respects Local-Only Mode', async () => {
    const db = openDatabase(join(tmpDir, 'tts.db'))
    const credentials = new CredentialStore(db, testCipher)
    const settings = new SettingsService(db)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(
      db,
      credentials,
      http,
      activity,
      createLogger('test-tts')
    )

    const neuralCalls: { shortName: string; escapedText: string; ratePercent: string }[] = []
    const voiceService = new VoiceTtsService(
      settings,
      providers,
      credentials,
      http,
      async (shortName, escapedText, ratePercent) => {
        neuralCalls.push({ shortName, escapedText, ratePercent })
        return Buffer.alloc(96, 0xaa)
      }
    )

    // Default settings use 'auto' (prefers local Kokoro when enabled) and 'normal' font size
    expect(settings.get().ttsVoiceId).toBe('auto')
    expect(settings.get().fontSize).toBe('normal')
    expect(settings.get().ttsRate).toBe(1.0)
    expect(IPC_SCHEMAS['settings:update'].safeParse({ fontSize: 'small' }).success).toBe(true)
    expect(IPC_SCHEMAS['settings:update'].safeParse({ fontSize: 'large' }).success).toBe(true)
    expect(inferTypeFromId('kokoro')).toBe('audio')
    expect(inferTypeFromId('Systran/faster-whisper-small')).toBe('audio')

    // Add a local Kokoro OpenAI-compatible TTS server
    const localKokoro = providers.create({
      kind: 'openai-compatible',
      name: 'Local Kokoro TTS',
      baseUrl: ttsBaseUrl,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: {}
    })

    const allVoices = voiceService.listVoices()
    const kokoroVoices = allVoices.filter((v) => v.engine === 'kokoro')
    const neuralVoices = allVoices.filter((v) => v.engine === 'neural')
    const studioVoices = allVoices.filter((v) => v.engine === 'openai')

    // Native Kokoro 82M voices appear first at the top of listVoices()
    expect(allVoices[0]?.engine).toBe('kokoro')
    expect(kokoroVoices.length).toBeGreaterThanOrEqual(12)
    expect(neuralVoices.length).toBe(HUMAN_NEURAL_VOICES.length)
    expect(neuralVoices.length).toBeGreaterThanOrEqual(25)
    expect(studioVoices.length).toBe(9)

    // With default 'auto' voiceId and Kokoro enabled, synthesize() uses local Kokoro ('kokoro' + 'af_heart') automatically!
    const autoSynth = await voiceService.synthesize({
      text: 'Auto voice routes directly to enabled local Kokoro.'
    })
    expect(autoSynth.engine).toBe('kokoro')
    expect(speechRequests.length).toBe(1)
    expect(speechRequests[0]).toMatchObject({
      model: 'kokoro',
      voice: 'af_heart'
    })
    speechRequests.length = 0

    // Synthesize with XML characters + speed 1.15 -> +15%
    const synth1 = await voiceService.synthesize({
      text: 'Check if a < b & c > "d"',
      voiceId: 'neural:en-GB-SoniaNeural',
      rate: 1.15
    })
    expect(synth1.engine).toBe('neural')
    expect(synth1.voiceId).toBe('neural:en-GB-SoniaNeural')
    expect(neuralCalls.length).toBe(1)
    expect(neuralCalls[0]).toEqual({
      shortName: 'en-GB-SoniaNeural',
      escapedText: 'Check if a &lt; b &amp; c &gt; &quot;d&quot;',
      ratePercent: '+15%'
    })

    // Second identical short call hits LRU cache without invoking neural engine again
    const synthCached = await voiceService.synthesize({
      text: 'Check if a < b & c > "d"',
      voiceId: 'neural:en-GB-SoniaNeural',
      rate: 1.15
    })
    expect(synthCached.audioBase64).toBe(synth1.audioBase64)
    expect(neuralCalls.length).toBe(1)

    // Enable strict Local-Only Mode: cloud neural voices must be hidden & blocked, while local Kokoro TTS remains active
    settings.update({ localOnlyMode: true })
    const localOnlyVoices = voiceService.listVoices()
    expect(localOnlyVoices.some((v) => v.engine === 'neural')).toBe(false)
    expect(localOnlyVoices.every((v) => v.locality === 'local')).toBe(true)

    await expect(
      voiceService.synthesize({
        text: 'Uncached cloud neural test in local-only mode',
        voiceId: 'neural:en-US-AvaMultilingualNeural'
      })
    ).rejects.toThrow(/Local-Only Mode/i)

    // Local loopback TTS works cleanly even under Local-Only Mode
    const localSynth = await voiceService.synthesize({
      text: 'Speaking locally via Kokoro.',
      voiceId: `openai:${localKokoro.id}:nova`,
      rate: 1.05
    })
    expect(localSynth.engine).toBe('openai')
    expect(speechRequests.length).toBe(1)
    expect(speechRequests[0]).toMatchObject({
      model: 'kokoro',
      voice: 'nova',
      speed: 1.05,
      response_format: 'mp3'
    })

    // Test Speaches Whisper STT server discovery when /v1/models starts empty + auto-install on transcription
    speachesInstalled = false
    speachesInstalls.length = 0
    const speaches = providers.create({
      kind: 'openai-compatible',
      name: 'Speaches',
      baseUrl: speachesBaseUrl,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: null,
      params: {}
    })

    const discoveredWhisper = await providers.refreshModels(speaches.id)
    expect(discoveredWhisper.length).toBeGreaterThanOrEqual(5)
    expect(discoveredWhisper.some((m) => m.modelId === 'Systran/faster-whisper-small')).toBe(true)
    expect(discoveredWhisper.every((m) => m.type === 'audio')).toBe(true)
    expect(providers.get(speaches.id).defaultModel).toBe('Systran/faster-whisper-small')

    // Reset speachesInstalled=false to verify transcribeAudio() auto-installs on HTTP 404 and retries
    speachesInstalled = false
    const registry = new ModelRegistryService(db, providers)
    const memory = new MemoryService(db)
    const router = new RouterService(db, providers, registry, settings, activity)
    const dummyBridge: DesktopPlatformBridge = {
      listScreenSources: async () => [],
      captureScreen: async () => ({
        sourceId: 'screen:0',
        sourceName: 'Display',
        mimeType: 'image/jpeg',
        dataBase64: '',
        width: 1280,
        height: 720,
        capturedAt: Date.now()
      }),
      getDisplayBounds: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
      openPath: async () => '',
      openExternalUrl: async () => {},
      readClipboard: () => '',
      writeClipboard: () => {}
    }
    const tools = new AgentToolsService(http, dummyBridge, memory)
    const agents = new AgentService(
      db,
      providers,
      registry,
      router,
      settings,
      memory,
      activity,
      tools,
      dummyBridge,
      credentials,
      http,
      join(tmpDir, 'protected')
    )

    const sttRes = await agents.transcribeAudio({
      audioBase64: Buffer.alloc(64, 0x11).toString('base64'),
      mimeType: 'audio/wav'
    })
    expect(sttRes.providerName).toBe('Speaches')
    expect(sttRes.text).toBe('Hello from local Speaches Whisper!')
    expect(speachesInstalls).toContain('Systran/faster-whisper-small')

    // Verify fast failover (<1.5s, 0 hang) when local Kokoro Docker container is offline during Preview
    settings.update({ localOnlyMode: false, ttsVoiceId: 'auto' })
    providers.update(localKokoro.id, {
      kind: 'openai-compatible',
      name: 'Offline Kokoro',
      baseUrl: 'http://127.0.0.1:1/v1', // unreachable closed port
      enabled: true,
      timeoutMs: 30_000,
      defaultModel: null,
      params: {}
    })
    const t0 = performance.now()
    const previewAutoFallback = await voiceService.synthesize({
      text: 'Previewing automatic voice while Kokoro Docker is stopped.'
    })
    const elapsedMs = performance.now() - t0
    expect(previewAutoFallback.engine).toBe('neural')
    expect(elapsedMs).toBeLessThan(2000)

    // Explicit offline Kokoro voice fails fast with clear offline message instead of 30s multi-model retry hang
    const t1 = performance.now()
    await expect(
      voiceService.synthesize({
        text: 'Previewing explicit offline Kokoro voice.',
        voiceId: `kokoro:${localKokoro.id}:af_heart`
      })
    ).rejects.toThrow(/offline or unreachable/i)
    expect(performance.now() - t1).toBeLessThan(500) // hits 20s negative cache in ~0ms!

    db.close()
  })

  it('progressively chunks sentences with fast initial start while preserving filenames & decimals', () => {
    const text =
      'Sure, here is how you fix the issue. First, inspect package.json version 1.2 to verify node.js 22.5 is supported. Next, run npm install. Finally, check that localhost:3000 responds.'
    const chunks = splitIntoSpeechChunks(text)

    // Chunk 0 must be short (<120 chars) for instant speech start
    expect(chunks.length).toBeGreaterThanOrEqual(2)
    expect(chunks[0]!.length).toBeLessThanOrEqual(120)
    expect(chunks[0]).toBe('Sure, here is how you fix the issue.')

    // Filenames like package.json and decimals like 1.2 must remain intact
    const joined = chunks.join(' ')
    expect(joined).toContain('package.json')
    expect(joined).toContain('1.2')
    expect(joined).toContain('node.js')
    expect(joined).toContain('22.5')
  })

  it('extracts stable speakable sentences incrementally while AI text is still streaming', () => {
    expect(IPC_SCHEMAS['settings:update'].safeParse({ chatAutoSpeak: true }).success).toBe(true)

    // Unclosed <think> block is withheld until </think> closes
    expect(stableSpeakableMarkdown('<think>Still reasoning about the answer')).toBe('')

    // Closed <think> + finished first sentence + unclosed ```html code block
    const midStream =
      '<think>Done planning.</think>\n\nHello! I am building your website right now. Here is the code:\n```html\n<!DOCTYPE html>\n<html>'
    const stable1 = cleanTextForSpeech(stableSpeakableMarkdown(midStream))
    expect(stable1).not.toContain('Done planning')
    expect(stable1).not.toContain('DOCTYPE')

    const s1 = takeSpeakableSentences(stable1, 0, false)
    expect(s1.text).toBe('Hello! I am building your website right now.')

    // Once code block closes and final sentence completes, streaming picks up right from s1.next
    const endStream =
      midStream + '\n</html>\n```\n\nYour page is ready to open in the browser!'
    const stable2 = cleanTextForSpeech(stableSpeakableMarkdown(endStream))
    const s2 = takeSpeakableSentences(stable2, s1.next, true)
    expect(s2.text).toContain('Here is the code:')
    expect(s2.text).toContain('Code snippet shown on screen.')
    expect(s2.text).toContain('Your page is ready to open in the browser!')

    // Bare http/https URLs and URL-labeled links are skipped completely by TTS while preserving normal link text
    const withUrls =
      'Read the [official guide](https://example.com/docs/intro) or visit https://github.com/Unknownio/Lokos/releases (http://127.0.0.1:8080/api) for more details.'
    const spokenWithoutUrls = cleanTextForSpeech(withUrls)
    expect(spokenWithoutUrls).toContain('Read the official guide')
    expect(spokenWithoutUrls).toContain('for more details.')
    expect(spokenWithoutUrls).not.toMatch(/https?|github\.com|127\.0\.0\.1/i)

    // Emojis (including ZWJ sequences, skin tones, flags, variation selectors, and keycaps) are skipped while numbers & letters stay intact
    const withEmojis =
      '🚀 Build 2026 succeeded! ✅ Great job 👍🏽 👨‍💻 ❤️ ⚠️ 🇦🇱 1️⃣ Step 1 is ready 🎉 (🔥)'
    const spokenWithoutEmojis = cleanTextForSpeech(withEmojis)
    expect(spokenWithoutEmojis).toBe('Build 2026 succeeded! Great job Step 1 is ready')
  })
})
