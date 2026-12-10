import { cleanTextForSpeech, splitIntoSpeechChunks } from '@shared/voice-utils'
import { ipcInvoke } from './ipc-client'

export { cleanTextForSpeech, splitIntoSpeechChunks }

/* ==================== Text-to-Speech (Human Neural + Provider + System Voices) ==================== */

export function listSystemVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return []
  return window.speechSynthesis.getVoices()
}

let activeSpeechGen = 0
let activeAudioEl: HTMLAudioElement | null = null
const activeBlobUrls = new Set<string>()

function releaseActiveAudio(): void {
  if (activeAudioEl) {
    try {
      activeAudioEl.onended = null
      activeAudioEl.onerror = null
      activeAudioEl.pause()
      activeAudioEl.removeAttribute('src')
    } catch {
      // ignore
    }
    activeAudioEl = null
  }
  for (const url of activeBlobUrls) {
    try {
      URL.revokeObjectURL(url)
    } catch {
      // ignore
    }
  }
  activeBlobUrls.clear()
}

export function stopSpeaking(): void {
  activeSpeechGen++
  releaseActiveAudio()
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel()
    } catch {
      // ignore
    }
  }
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  const blob = new Blob([bytes], { type: mimeType || 'audio/mpeg' })
  const url = URL.createObjectURL(blob)
  activeBlobUrls.add(url)
  return url
}

function speakViaSystemSynthesis(
  cleanedText: string,
  opts: {
    systemVoiceURI?: string
    rate: number
    gen: number
    onStart?: () => void
    onEnd?: () => void
  }
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    if (opts.gen === activeSpeechGen) opts.onEnd?.()
    return
  }
  const utter = new SpeechSynthesisUtterance(cleanedText.slice(0, 3000))
  utter.rate = opts.rate
  if (opts.systemVoiceURI && opts.systemVoiceURI !== 'default') {
    const matched = window.speechSynthesis
      .getVoices()
      .find((v) => v.voiceURI === opts.systemVoiceURI)
    if (matched) utter.voice = matched
  }
  utter.onstart = () => {
    if (opts.gen === activeSpeechGen) opts.onStart?.()
  }
  utter.onend = () => {
    if (opts.gen === activeSpeechGen) opts.onEnd?.()
  }
  utter.onerror = () => {
    if (opts.gen === activeSpeechGen) opts.onEnd?.()
  }
  window.speechSynthesis.speak(utter)
}

interface PreparedChunkAudio {
  audio: HTMLAudioElement
  blobUrl: string
}

async function prepareAudioFromSynthesis(
  promise: Promise<{ audioBase64: string; mimeType: string }>,
  gen: number
): Promise<PreparedChunkAudio | null> {
  try {
    const res = await promise
    if (gen !== activeSpeechGen) return null
    const blobUrl = base64ToBlobUrl(res.audioBase64, res.mimeType)
    const audio = new Audio(blobUrl)
    audio.preload = 'auto'
    audio.load()
    return { audio, blobUrl }
  } catch {
    return null
  }
}

export function speakText(
  markdownText: string,
  opts?: {
    /** Unified voice ID ('neural:...', 'openai:...', 'system:...') */
    voiceId?: string
    /** Legacy system voiceURI fallback */
    voiceURI?: string
    rate?: number
    onStart?: () => void
    onEnd?: () => void
  }
): void {
  stopSpeaking()
  const gen = activeSpeechGen
  const cleaned = cleanTextForSpeech(markdownText)
  if (!cleaned) {
    opts?.onEnd?.()
    return
  }

  const rate = opts?.rate ?? 1.0
  const voiceId =
    opts?.voiceId ||
    (opts?.voiceURI ? `system:${opts.voiceURI}` : 'neural:en-US-AvaMultilingualNeural')

  // Instant 0ms OS speech synthesis
  if (voiceId.startsWith('system:')) {
    const sysUri = voiceId.slice('system:'.length)
    speakViaSystemSynthesis(cleaned, {
      systemVoiceURI: sysUri,
      rate,
      gen,
      onStart: opts?.onStart,
      onEnd: opts?.onEnd
    })
    return
  }

  const chunks = splitIntoSpeechChunks(cleaned)
  if (chunks.length === 0) {
    opts?.onEnd?.()
    return
  }

  void (async () => {
    try {
      // In-flight parallel prefetch pipeline across RAM
      const synthPromises = new Map<
        number,
        Promise<{ audioBase64: string; mimeType: string }>
      >()
      const preparedMap = new Map<number, Promise<PreparedChunkAudio | null>>()

      const getChunkPrepared = (idx: number): Promise<PreparedChunkAudio | null> | null => {
        if (idx >= chunks.length) return null
        if (!preparedMap.has(idx)) {
          const synthPromise = ipcInvoke('voice:synthesize', {
            text: chunks[idx]!,
            voiceId,
            rate
          }).catch((err) => {
            // Keep error localized to this chunk
            throw err
          })
          synthPromises.set(idx, synthPromise)
          const prep = prepareAudioFromSynthesis(synthPromise, gen)
          preparedMap.set(idx, prep)
        }
        return preparedMap.get(idx)!
      }

      // Concurrently prefetch Chunk 0, Chunk 1, and Chunk 2 right away into RAM
      getChunkPrepared(0)
      if (chunks.length > 1) getChunkPrepared(1)
      if (chunks.length > 2) getChunkPrepared(2)

      let hasFiredStart = false

      for (let i = 0; i < chunks.length; i++) {
        if (gen !== activeSpeechGen) return

        // Always keep 2 chunks ahead prefetching in parallel
        if (i + 2 < chunks.length) getChunkPrepared(i + 2)
        if (i + 3 < chunks.length) getChunkPrepared(i + 3)

        const prepared = await getChunkPrepared(i)!
        if (gen !== activeSpeechGen) return

        if (!prepared) {
          // Fall back gracefully to offline OS speech for remaining sentences if network dropped
          const remaining = chunks.slice(i).join(' ')
          speakViaSystemSynthesis(remaining, {
            rate,
            gen,
            onStart: hasFiredStart ? undefined : opts?.onStart,
            onEnd: opts?.onEnd
          })
          return
        }

        const { audio, blobUrl } = prepared
        activeAudioEl = audio

        const playPromise = new Promise<boolean>((resolve) => {
          audio.onended = () => {
            try {
              URL.revokeObjectURL(blobUrl)
              activeBlobUrls.delete(blobUrl)
            } catch {
              // ignore
            }
            resolve(gen === activeSpeechGen)
          }
          audio.onerror = () => {
            resolve(false)
          }
          audio.play().catch(() => {
            resolve(false)
          })
        })

        if (!hasFiredStart) {
          hasFiredStart = true
          opts?.onStart?.()
        }

        const ok = await playPromise
        if (!ok && gen === activeSpeechGen) {
          const remaining = chunks.slice(i).join(' ')
          speakViaSystemSynthesis(remaining, {
            rate,
            gen,
            onStart: hasFiredStart ? undefined : opts?.onStart,
            onEnd: opts?.onEnd
          })
          return
        }
      }

      if (gen === activeSpeechGen) {
        opts?.onEnd?.()
      }
    } catch {
      if (gen !== activeSpeechGen) return
      // Graceful offline fallback
      speakViaSystemSynthesis(cleaned, {
        rate,
        gen,
        onStart: opts?.onStart,
        onEnd: opts?.onEnd
      })
    }
  })()
}

export function previewVoice(opts: {
  voiceId: string
  voiceLabel?: string
  rate?: number
  onEnd?: () => void
}): void {
  const shortName = opts.voiceLabel?.split('—')[0]?.trim() || 'your AI assistant'
  const sample = `Hi, I'm ${shortName}. I'm ready to help with your code, research, and tasks in Lokos.`
  speakText(sample, {
    voiceId: opts.voiceId,
    rate: opts.rate ?? 1.0,
    onEnd: opts.onEnd
  })
}

/* ==================== PCM 16kHz Mono WAV Encoder ==================== */

function encodeMonoWavBase64(chunks: Float32Array[], sampleRate: number): string {
  const totalSamples = chunks.reduce((acc, c) => acc + c.length, 0)
  const buffer = new ArrayBuffer(44 + totalSamples * 2)
  const view = new DataView(buffer)

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i))
  }

  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + totalSamples * 2, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // 16-bit
  writeStr(36, 'data')
  view.setUint32(40, totalSamples * 2, true)

  let offset = 44
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const s = Math.max(-1, Math.min(1, chunk[i]!))
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
      offset += 2
    }
  }

  const bytes = new Uint8Array(buffer)
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(binary)
}

/* ============= Dual-Engine Voice Input (WebSpeech + WAV IPC) ============= */

interface BrowserSpeechRecognition extends EventTarget {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((ev: any) => void) | null
  onerror: ((ev: any) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

export interface ActiveVoiceSession {
  stopAndTranscribe: () => Promise<string>
  cancel: () => void
}

export async function startVoiceCapture(opts: {
  lang?: string
  preferredConfigId?: string | null
  autoStopOnSilence?: boolean
  onInterimText?: (text: string) => void
  onAudioLevel?: (level: number) => void
  onSilenceAutoStop?: () => void
}): Promise<ActiveVoiceSession> {
  stopSpeaking()

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    }
  })

  const audioCtx = new AudioContext({ sampleRate: 16000 })
  const source = audioCtx.createMediaStreamSource(stream)
  const processor = audioCtx.createScriptProcessor(4096, 1, 1)
  const pcmChunks: Float32Array[] = []

  let hasSpoken = false
  let silenceSince: number | null = null
  let autoStopFired = false
  let stopped = false

  processor.onaudioprocess = (ev) => {
    if (stopped) return
    const input = ev.inputBuffer.getChannelData(0)
    pcmChunks.push(new Float32Array(input))

    // Compute RMS audio level for live voice meter & silence VAD
    let sumSq = 0
    for (let i = 0; i < input.length; i++) sumSq += input[i]! * input[i]!
    const rms = Math.sqrt(sumSq / input.length)
    const level = Math.min(1, rms * 7.5)
    opts.onAudioLevel?.(level)

    if (opts.autoStopOnSilence && !autoStopFired) {
      const now = performance.now()
      if (rms > 0.022) {
        hasSpoken = true
        silenceSince = null
      } else if (hasSpoken) {
        if (silenceSince === null) silenceSince = now
        else if (now - silenceSince > 1550) {
          autoStopFired = true
          opts.onSilenceAutoStop?.()
        }
      }
    }
  }

  source.connect(processor)
  processor.connect(audioCtx.destination)

  // Try Chromium SpeechRecognition in parallel for instant live interim words when supported
  let speechText = ''
  let recognition: BrowserSpeechRecognition | null = null
  const SpeechCtor =
    (window as unknown as { SpeechRecognition?: new () => BrowserSpeechRecognition }).SpeechRecognition ??
    (window as unknown as { webkitSpeechRecognition?: new () => BrowserSpeechRecognition })
      .webkitSpeechRecognition

  if (SpeechCtor) {
    try {
      const rec = new SpeechCtor()
      rec.continuous = true
      rec.interimResults = true
      rec.lang = opts.lang || navigator.language || 'en-US'
      rec.onresult = (ev: any) => {
        let finalStr = ''
        let interimStr = ''
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i]
          if (r.isFinal) finalStr += r[0].transcript + ' '
          else interimStr += r[0].transcript
        }
        const combined = (finalStr + interimStr).trim()
        if (combined) {
          speechText = combined
          opts.onInterimText?.(combined)
        }
      }
      rec.onerror = () => {
        // Silently fall back to WAV provider transcription on stop
      }
      rec.start()
      recognition = rec
    } catch {
      recognition = null
    }
  }

  const cleanupAudio = async () => {
    if (stopped) return
    stopped = true
    opts.onAudioLevel?.(0)
    try {
      recognition?.stop()
    } catch {
      // ignore
    }
    try {
      processor.disconnect()
      source.disconnect()
    } catch {
      // ignore
    }
    for (const track of stream.getTracks()) track.stop()
    await audioCtx.close().catch(() => undefined)
  }

  return {
    async stopAndTranscribe(): Promise<string> {
      const actualSampleRate = audioCtx.sampleRate || 16000
      await cleanupAudio()
      // Give SpeechRecognition 120ms to flush any final result
      await new Promise((r) => setTimeout(r, 120))
      if (speechText.trim()) {
        return speechText.trim()
      }

      const totalSamples = pcmChunks.reduce((a, c) => a + c.length, 0)
      if (totalSamples < actualSampleRate * 0.25) {
        return ''
      }

      const wavBase64 = encodeMonoWavBase64(pcmChunks, actualSampleRate)
      const res = await ipcInvoke('voice:transcribe', {
        audioBase64: wavBase64,
        mimeType: 'audio/wav',
        configId: opts.preferredConfigId ?? null
      })
      return res.text.trim()
    },
    cancel(): void {
      void cleanupAudio()
    }
  }
}
