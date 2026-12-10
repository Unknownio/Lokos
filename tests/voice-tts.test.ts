import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import { ActivityService } from '../src/main/services/activity-service'
import { ProviderService } from '../src/main/services/provider-service'
import { SettingsService } from '../src/main/services/settings-service'
import { HUMAN_NEURAL_VOICES, VoiceTtsService } from '../src/main/services/voice-tts-service'
import { splitIntoSpeechChunks } from '../src/shared/voice-utils'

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
  const speechRequests: Record<string, unknown>[] = []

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
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolve) => ttsServer.listen(0, '127.0.0.1', resolve))
    const port = (ttsServer.address() as AddressInfo).port
    ttsBaseUrl = `http://127.0.0.1:${port}/v1`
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

    // Default settings include Ava Multilingual Neural
    expect(settings.get().ttsVoiceId).toBe('neural:en-US-AvaMultilingualNeural')
    expect(settings.get().ttsRate).toBe(1.0)

    // Add a local Kokoro OpenAI-compatible TTS server
    const localKokoro = providers.create({
      kind: 'openai-compatible',
      name: 'Local Kokoro TTS',
      baseUrl: ttsBaseUrl,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'kokoro-v1',
      params: {}
    })

    const allVoices = voiceService.listVoices()
    const neuralVoices = allVoices.filter((v) => v.engine === 'neural')
    const studioVoices = allVoices.filter((v) => v.engine === 'openai')

    expect(neuralVoices.length).toBe(HUMAN_NEURAL_VOICES.length)
    expect(neuralVoices.length).toBeGreaterThanOrEqual(25)
    expect(studioVoices.length).toBe(9)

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
      model: 'kokoro-v1',
      voice: 'nova',
      speed: 1.05,
      response_format: 'mp3'
    })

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
})
