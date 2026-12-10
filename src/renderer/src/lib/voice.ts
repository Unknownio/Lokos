import { ipcInvoke } from './ipc-client'

/* ==================== Text-to-Speech (Voice Output) ==================== */

export function cleanTextForSpeech(markdown: string): string {
  return markdown
    .replace(/<(?:lokos_)?tool_call>[\s\S]*?<\/(?:lokos_)?tool_call>/gi, '')
    .replace(/```[\s\S]*?```/g, ' Code snippet shown on screen. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function listSystemVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return []
  return window.speechSynthesis.getVoices()
}

export function stopSpeaking(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel()
  }
}

export function speakText(
  markdownText: string,
  opts?: {
    voiceURI?: string
    rate?: number
    onEnd?: () => void
  }
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    opts?.onEnd?.()
    return
  }
  stopSpeaking()
  const cleaned = cleanTextForSpeech(markdownText)
  if (!cleaned) {
    opts?.onEnd?.()
    return
  }

  const utter = new SpeechSynthesisUtterance(cleaned.slice(0, 2400))
  utter.rate = opts?.rate ?? 1.05
  if (opts?.voiceURI) {
    const matched = window.speechSynthesis.getVoices().find((v) => v.voiceURI === opts.voiceURI)
    if (matched) utter.voice = matched
  }
  utter.onend = () => opts?.onEnd?.()
  utter.onerror = () => opts?.onEnd?.()
  window.speechSynthesis.speak(utter)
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
