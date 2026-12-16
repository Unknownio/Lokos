import {
  cleanTextForSpeech,
  splitIntoSpeechChunks,
  stableSpeakableMarkdown,
  takeSpeakableSentences
} from '@shared/voice-utils'
import { useSyncExternalStore } from 'react'
import { ipcInvoke } from './ipc-client'

export { cleanTextForSpeech, splitIntoSpeechChunks }

/* ==================== Reactive TTS Reading Progress Store ==================== */

export interface TtsPlaybackSnapshot {
  sourceId: string | null
  status: 'idle' | 'buffering' | 'playing'
  chunks: string[]
  activeChunkIndex: number
  /** 0..1 progress within the currently playing sentence chunk */
  chunkProgress: number
  /** 0..1 overall character-weighted reading progress across the entire message */
  overallProgress: number
  activeChunkText: string
}

const IDLE_PLAYBACK_SNAPSHOT: TtsPlaybackSnapshot = {
  sourceId: null,
  status: 'idle',
  chunks: [],
  activeChunkIndex: 0,
  chunkProgress: 0,
  overallProgress: 0,
  activeChunkText: ''
}

let playbackSnapshot: TtsPlaybackSnapshot = IDLE_PLAYBACK_SNAPSHOT
const playbackListeners = new Set<() => void>()
let progressTimer: ReturnType<typeof setInterval> | null = null

function clearProgressTimer(): void {
  if (progressTimer !== null) {
    clearInterval(progressTimer)
    progressTimer = null
  }
}

function setPlaybackSnapshot(next: TtsPlaybackSnapshot): void {
  playbackSnapshot = next
  for (const listener of playbackListeners) {
    listener()
  }
}

function computeOverallProgress(
  chunks: string[],
  activeIdx: number,
  chunkProgress: number
): number {
  if (chunks.length === 0) return 0
  const totalChars = chunks.reduce((s, c) => s + c.length, 0)
  if (totalChars <= 0) return 0
  let completedChars = 0
  for (let i = 0; i < activeIdx && i < chunks.length; i++) {
    completedChars += chunks[i]!.length
  }
  const activeChars = (chunks[activeIdx]?.length ?? 0) * Math.max(0, Math.min(1, chunkProgress))
  return Math.max(0, Math.min(1, (completedChars + activeChars) / totalChars))
}

export function subscribeTtsPlayback(listener: () => void): () => void {
  playbackListeners.add(listener)
  return () => playbackListeners.delete(listener)
}

export function getTtsPlaybackSnapshot(): TtsPlaybackSnapshot {
  return playbackSnapshot
}

export function useTtsPlayback(): TtsPlaybackSnapshot {
  return useSyncExternalStore(subscribeTtsPlayback, getTtsPlaybackSnapshot, getTtsPlaybackSnapshot)
}

/* ==================== Text-to-Speech (Human Neural + Provider + System Voices) ==================== */

export function listSystemVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return []
  return window.speechSynthesis.getVoices()
}

let activeSpeechGen = 0
let activeAudioEl: HTMLAudioElement | null = null
let blessedPlaybackAudio: HTMLAudioElement | null = null
let unlockAudioCtx: AudioContext | null = null
const activeBlobUrls = new Set<string>()

/**
 * Synchronously unlocks Chromium media playback during a user click handler so
 * async IPC synthesis never hits NotAllowedError after transient user activation expires.
 */
function unlockAudioPlaybackOnGesture(): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null
  try {
    if (!unlockAudioCtx && typeof AudioContext !== 'undefined') {
      unlockAudioCtx = new AudioContext()
    }
    if (unlockAudioCtx && unlockAudioCtx.state === 'suspended') {
      void unlockAudioCtx.resume().catch(() => undefined)
    }
  } catch {
    // ignore
  }
  try {
    if (!blessedPlaybackAudio && typeof Audio !== 'undefined') {
      blessedPlaybackAudio = new Audio()
      blessedPlaybackAudio.preload = 'auto'
    }
    blessedPlaybackAudio?.load()
    return blessedPlaybackAudio
  } catch {
    return null
  }
}

function releaseActiveAudio(): void {
  if (activeAudioEl) {
    try {
      activeAudioEl.ontimeupdate = null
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
  clearProgressTimer()
  releaseActiveAudio()
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel()
    } catch {
      // ignore
    }
  }
  if (playbackSnapshot.status !== 'idle') {
    setPlaybackSnapshot(IDLE_PLAYBACK_SNAPSHOT)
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
    sourceId?: string | null
    chunks?: string[]
    chunkOffset?: number
    systemVoiceURI?: string
    rate: number
    gen: number
    onStart?: () => void
    onEnd?: () => void
  }
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    if (opts.gen === activeSpeechGen) {
      setPlaybackSnapshot(IDLE_PLAYBACK_SNAPSHOT)
      opts.onEnd?.()
    }
    return
  }
  const spokenSlice = cleanedText.slice(0, 3000)
  const allChunks = opts.chunks && opts.chunks.length > 0 ? opts.chunks : splitIntoSpeechChunks(spokenSlice)
  const baseIdx = opts.chunkOffset ?? 0
  const utter = new SpeechSynthesisUtterance(spokenSlice)
  utter.rate = opts.rate
  if (opts.systemVoiceURI && opts.systemVoiceURI !== 'default') {
    const matched = window.speechSynthesis
      .getVoices()
      .find((v) => v.voiceURI === opts.systemVoiceURI)
    if (matched) utter.voice = matched
  }
  utter.onstart = () => {
    if (opts.gen === activeSpeechGen) {
      if (opts.sourceId) {
        setPlaybackSnapshot({
          sourceId: opts.sourceId,
          status: 'playing',
          chunks: allChunks,
          activeChunkIndex: baseIdx,
          chunkProgress: 0,
          overallProgress: computeOverallProgress(allChunks, baseIdx, 0),
          activeChunkText: allChunks[baseIdx] ?? spokenSlice
        })
      }
      opts.onStart?.()
    }
  }
  utter.onboundary = (ev: SpeechSynthesisEvent) => {
    if (opts.gen !== activeSpeechGen || !opts.sourceId || allChunks.length === 0) return
    const charIdx = ev.charIndex ?? 0
    let acc = 0
    let resolvedChunk = baseIdx
    let withinChunk = 0
    for (let i = baseIdx; i < allChunks.length; i++) {
      const len = allChunks[i]!.length + 1
      if (charIdx < acc + len || i === allChunks.length - 1) {
        resolvedChunk = i
        withinChunk = len > 0 ? Math.max(0, Math.min(1, (charIdx - acc) / len)) : 0
        break
      }
      acc += len
    }
    setPlaybackSnapshot({
      sourceId: opts.sourceId,
      status: 'playing',
      chunks: allChunks,
      activeChunkIndex: resolvedChunk,
      chunkProgress: withinChunk,
      overallProgress: computeOverallProgress(allChunks, resolvedChunk, withinChunk),
      activeChunkText: allChunks[resolvedChunk] ?? ''
    })
  }
  utter.onend = () => {
    if (opts.gen === activeSpeechGen) {
      clearProgressTimer()
      setPlaybackSnapshot(IDLE_PLAYBACK_SNAPSHOT)
      opts.onEnd?.()
    }
  }
  utter.onerror = () => {
    if (opts.gen === activeSpeechGen) {
      clearProgressTimer()
      setPlaybackSnapshot(IDLE_PLAYBACK_SNAPSHOT)
      opts.onEnd?.()
    }
  }
  try {
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume()
    }
  } catch {
    // ignore
  }
  window.speechSynthesis.speak(utter)
}

interface PreparedChunkResult {
  blobUrl: string | null
  errorMessage: string | null
}

async function prepareBlobFromSynthesis(
  promise: Promise<{ audioBase64: string; mimeType: string }>,
  gen: number
): Promise<PreparedChunkResult> {
  try {
    const res = await promise
    if (gen !== activeSpeechGen) return { blobUrl: null, errorMessage: null }
    const blobUrl = base64ToBlobUrl(res.audioBase64, res.mimeType)
    return { blobUrl, errorMessage: null }
  } catch (err) {
    return {
      blobUrl: null,
      errorMessage: err instanceof Error ? err.message : String(err)
    }
  }
}

export function speakText(
  markdownText: string,
  opts?: {
    /** Optional message or turn ID to drive live TTS sentence highlighting & reading progress UI */
    sourceId?: string | null
    /** Unified voice ID ('auto', 'kokoro:...', 'neural:...', 'openai:...', 'system:...') */
    voiceId?: string
    /** Legacy system voiceURI fallback */
    voiceURI?: string
    rate?: number
    /** When true, do not silently fall back to OS robotic speech if an explicit provider voice fails */
    strictVoicePreview?: boolean
    onStart?: () => void
    onEnd?: () => void
    onError?: (message: string) => void
  }
): void {
  stopSpeaking()
  const gestureAudio = unlockAudioPlaybackOnGesture()
  const gen = activeSpeechGen
  const cleaned = cleanTextForSpeech(markdownText)
  if (!cleaned) {
    opts?.onEnd?.()
    return
  }

  const sourceId = opts?.sourceId ?? null
  const rate = opts?.rate ?? 1.0
  const voiceId = opts?.voiceId || (opts?.voiceURI ? `system:${opts.voiceURI}` : 'auto')
  const chunks = splitIntoSpeechChunks(cleaned)
  if (chunks.length === 0) {
    opts?.onEnd?.()
    return
  }

  if (sourceId) {
    setPlaybackSnapshot({
      sourceId,
      status: 'buffering',
      chunks,
      activeChunkIndex: 0,
      chunkProgress: 0,
      overallProgress: 0,
      activeChunkText: chunks[0] ?? ''
    })
  }

  // Instant 0ms OS speech synthesis
  if (voiceId.startsWith('system:')) {
    const sysUri = voiceId.slice('system:'.length)
    speakViaSystemSynthesis(cleaned, {
      sourceId,
      chunks,
      systemVoiceURI: sysUri,
      rate,
      gen,
      onStart: opts?.onStart,
      onEnd: opts?.onEnd
    })
    return
  }

  void (async () => {
    try {
      // In-flight parallel prefetch pipeline across RAM
      const preparedMap = new Map<number, Promise<PreparedChunkResult>>()

      const getChunkPrepared = (idx: number): Promise<PreparedChunkResult> | null => {
        if (idx >= chunks.length) return null
        if (!preparedMap.has(idx)) {
          const synthPromise = ipcInvoke('voice:synthesize', {
            text: chunks[idx]!,
            voiceId,
            rate
          })
          preparedMap.set(idx, prepareBlobFromSynthesis(synthPromise, gen))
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

        if (!prepared.blobUrl) {
          clearProgressTimer()
          if (prepared.errorMessage) {
            opts?.onError?.(prepared.errorMessage)
          }
          if (opts?.strictVoicePreview && i === 0) {
            setPlaybackSnapshot(IDLE_PLAYBACK_SNAPSHOT)
            opts?.onEnd?.()
            return
          }
          // Fall back gracefully to offline OS speech for remaining sentences if network dropped
          const remaining = chunks.slice(i).join(' ')
          speakViaSystemSynthesis(remaining, {
            sourceId,
            chunks,
            chunkOffset: i,
            rate,
            gen,
            onStart: hasFiredStart ? undefined : opts?.onStart,
            onEnd: opts?.onEnd
          })
          return
        }

        const blobUrl = prepared.blobUrl
        const audio = gestureAudio ?? new Audio()
        audio.ontimeupdate = null
        audio.onended = null
        audio.onerror = null
        audio.src = blobUrl
        audio.preload = 'auto'
        activeAudioEl = audio

        const syncAudioProgress = (forceRatio?: number) => {
          if (gen !== activeSpeechGen || !sourceId) return
          const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0
          const ratio =
            forceRatio !== undefined
              ? forceRatio
              : dur > 0
                ? Math.max(0, Math.min(1, audio.currentTime / dur))
                : 0
          setPlaybackSnapshot({
            sourceId,
            status: 'playing',
            chunks,
            activeChunkIndex: i,
            chunkProgress: ratio,
            overallProgress: computeOverallProgress(chunks, i, ratio),
            activeChunkText: chunks[i] ?? ''
          })
        }

        clearProgressTimer()
        if (sourceId) {
          syncAudioProgress(0)
          progressTimer = setInterval(() => syncAudioProgress(), 85)
        }

        const playPromise = new Promise<boolean>((resolve) => {
          let settled = false
          const settle = (ok: boolean) => {
            if (settled) return
            settled = true
            audio.ontimeupdate = null
            audio.onended = null
            audio.onerror = null
            resolve(ok)
          }
          audio.ontimeupdate = () => syncAudioProgress()
          audio.onended = () => {
            clearProgressTimer()
            syncAudioProgress(1)
            const ok = gen === activeSpeechGen
            settle(ok)
            try {
              audio.removeAttribute('src')
              URL.revokeObjectURL(blobUrl)
              activeBlobUrls.delete(blobUrl)
            } catch {
              // ignore
            }
          }
          audio.onerror = () => {
            clearProgressTimer()
            settle(false)
          }
          audio.play().catch(() => {
            clearProgressTimer()
            settle(false)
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
            sourceId,
            chunks,
            chunkOffset: i,
            rate,
            gen,
            onStart: hasFiredStart ? undefined : opts?.onStart,
            onEnd: opts?.onEnd
          })
          return
        }
      }

      if (gen === activeSpeechGen) {
        clearProgressTimer()
        setPlaybackSnapshot(IDLE_PLAYBACK_SNAPSHOT)
        opts?.onEnd?.()
      }
    } catch {
      if (gen !== activeSpeechGen) return
      clearProgressTimer()
      // Graceful offline fallback
      speakViaSystemSynthesis(cleaned, {
        sourceId,
        chunks,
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
  onStart?: () => void
  onEnd?: () => void
  onError?: (message: string) => void
}): void {
  const shortName = opts.voiceLabel?.split('—')[0]?.trim() || 'your AI assistant'
  const sample = `Hi, I'm ${shortName}. I'm ready to help with your code, research, and tasks in Lokos.`
  const isExplicitProviderVoice =
    opts.voiceId.startsWith('kokoro:') || opts.voiceId.startsWith('openai:')
  speakText(sample, {
    voiceId: opts.voiceId,
    rate: opts.rate ?? 1.0,
    strictVoicePreview: isExplicitProviderVoice,
    onStart: opts.onStart,
    onEnd: opts.onEnd,
    onError: opts.onError
  })
}

/* ==================== Live Read-Aloud While the AI Is Generating ==================== */

export interface StreamingSpeechController {
  /** Identifies the request this speech belongs to (chat requestId or agent runRequestId). */
  key: string
  /** Feed the full reply text generated so far (call on every streamed delta). */
  update: (fullRawText: string) => void
  /** Generation finished: speak whatever is left, then end. */
  finish: (finalRawText?: string) => void
  /** Stop immediately. */
  cancel: () => void
  /** Resolves once the last sentence has finished playing (or speech was stopped). */
  done: Promise<void>
  readonly isActive: () => boolean
}

let activeStreamingSpeech: StreamingSpeechController | null = null

export function getActiveStreamingSpeech(key?: string): StreamingSpeechController | null {
  if (!activeStreamingSpeech || !activeStreamingSpeech.isActive()) return null
  if (key && activeStreamingSpeech.key !== key) return null
  return activeStreamingSpeech
}

/** Resolves when the current live read-aloud (if any) has finished playing. */
export function waitForStreamingSpeechEnd(key?: string): Promise<void> {
  const ctl = getActiveStreamingSpeech(key)
  return ctl ? ctl.done : Promise.resolve()
}

function speakSystemChunk(
  text: string,
  voiceURI: string | undefined,
  rate: number,
  gen: number
): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve(false)
      return
    }
    const utter = new SpeechSynthesisUtterance(text)
    utter.rate = rate
    if (voiceURI && voiceURI !== 'default') {
      const matched = window.speechSynthesis.getVoices().find((v) => v.voiceURI === voiceURI)
      if (matched) utter.voice = matched
    }
    utter.onend = () => resolve(gen === activeSpeechGen)
    utter.onerror = () => resolve(false)
    window.speechSynthesis.speak(utter)
  })
}

/**
 * Starts reading a reply out loud while it is still being generated.
 * Sentences are spoken as soon as they are complete; unfinished thinking blocks,
 * tool calls and code fences are held back until they close (and then skipped as usual).
 */
export function beginStreamingSpeech(opts: {
  key: string
  sourceId?: string | null
  voiceId?: string
  rate?: number
  onStart?: () => void
  onEnd?: () => void
  onError?: (message: string) => void
}): StreamingSpeechController {
  stopSpeaking()
  activeStreamingSpeech?.cancel()
  const gestureAudio = unlockAudioPlaybackOnGesture()
  const gen = activeSpeechGen
  const voiceId = opts.voiceId || 'auto'
  const rate = opts.rate ?? 1.0
  let sourceId = opts.sourceId ?? null

  const queue: string[] = []
  const prepared = new Map<number, Promise<PreparedChunkResult>>()
  let consumed = 0
  let latestRaw = ''
  let finished = false
  let ended = false
  let wake: (() => void) | null = null
  let resolveDone: () => void = () => {}
  const done = new Promise<void>((r) => {
    resolveDone = r
  })
  let errorReported = false

  const alive = () => !ended && gen === activeSpeechGen

  const publish = (status: TtsPlaybackSnapshot['status'], idx: number, ratio: number) => {
    if (!sourceId || !alive()) return
    const chunks = queue.slice()
    setPlaybackSnapshot({
      sourceId,
      status,
      chunks,
      activeChunkIndex: Math.min(idx, Math.max(0, chunks.length - 1)),
      chunkProgress: ratio,
      overallProgress: computeOverallProgress(chunks, idx, ratio),
      activeChunkText: chunks[idx] ?? ''
    })
  }

  const prefetch = (idx: number) => {
    if (voiceId.startsWith('system:')) return
    if (idx >= queue.length || prepared.has(idx)) return
    const synth = ipcInvoke('voice:synthesize', { text: queue[idx]!, voiceId, rate })
    prepared.set(idx, prepareBlobFromSynthesis(synth, gen))
  }

  const enqueueFrom = (raw: string, final: boolean) => {
    const cleaned = cleanTextForSpeech(final ? stableSpeakableMarkdown(raw) : stableSpeakableMarkdown(raw))
    if (consumed > cleaned.length) consumed = cleaned.length
    const picked = takeSpeakableSentences(cleaned, consumed, final, {
      minChars: queue.length === 0 ? 1 : 24
    })
    if (!picked.text) return
    consumed = picked.next
    for (const piece of splitIntoSpeechChunks(picked.text)) {
      if (piece.trim()) queue.push(piece)
    }
  }

  const end = () => {
    if (ended) return
    ended = true
    clearProgressTimer()
    if (gen === activeSpeechGen && playbackSnapshot.status !== 'idle') {
      setPlaybackSnapshot(IDLE_PLAYBACK_SNAPSHOT)
    }
    if (activeStreamingSpeech === controller) activeStreamingSpeech = null
    opts.onEnd?.()
    resolveDone()
  }

  const run = async () => {
    let i = 0
    let started = false
    try {
      while (alive()) {
        if (i >= queue.length) {
          if (finished) break
          if (sourceId && queue.length > 0) publish('playing', Math.max(0, i - 1), 1)
          await new Promise<void>((r) => {
            wake = r
          })
          wake = null
          continue
        }

        prefetch(i)
        prefetch(i + 1)
        prefetch(i + 2)
        if (!started) publish('buffering', i, 0)

        if (voiceId.startsWith('system:')) {
          publish('playing', i, 0)
          if (!started) {
            started = true
            opts.onStart?.()
          }
          const ok = await speakSystemChunk(queue[i]!, voiceId.slice('system:'.length), rate, gen)
          if (!ok && !alive()) break
          publish('playing', i, 1)
          i++
          continue
        }

        const result = await prepared.get(i)!
        if (!alive()) break

        if (!result.blobUrl) {
          if (result.errorMessage && !errorReported) {
            errorReported = true
            opts.onError?.(result.errorMessage)
          }
          // Keep going with the OS voice for this sentence instead of going silent
          publish('playing', i, 0)
          if (!started) {
            started = true
            opts.onStart?.()
          }
          await speakSystemChunk(queue[i]!, undefined, rate, gen)
          i++
          continue
        }

        const blobUrl = result.blobUrl
        const audio = gestureAudio ?? new Audio()
        audio.ontimeupdate = null
        audio.onended = null
        audio.onerror = null
        audio.src = blobUrl
        audio.preload = 'auto'
        activeAudioEl = audio
        const idx = i

        const sync = (force?: number) => {
          const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0
          const ratio = force !== undefined ? force : dur > 0 ? Math.min(1, audio.currentTime / dur) : 0
          publish('playing', idx, ratio)
        }
        clearProgressTimer()
        if (sourceId) {
          sync(0)
          progressTimer = setInterval(() => sync(), 85)
        }

        const ok = await new Promise<boolean>((resolve) => {
          let settled = false
          const settle = (v: boolean) => {
            if (settled) return
            settled = true
            audio.ontimeupdate = null
            audio.onended = null
            audio.onerror = null
            resolve(v)
          }
          audio.onended = () => settle(true)
          audio.onerror = () => settle(false)
          audio.play().catch(() => settle(false))
          if (!started) {
            started = true
            opts.onStart?.()
          }
        })
        clearProgressTimer()
        try {
          audio.removeAttribute('src')
          URL.revokeObjectURL(blobUrl)
          activeBlobUrls.delete(blobUrl)
        } catch {
          // ignore
        }
        if (!alive()) break
        if (!ok) {
          await speakSystemChunk(queue[i]!, undefined, rate, gen)
        }
        sync(1)
        i++
      }
    } finally {
      end()
    }
  }

  const controller: StreamingSpeechController = {
    key: opts.key,
    update(fullRawText: string) {
      if (!alive() || finished) return
      latestRaw = fullRawText
      const before = queue.length
      enqueueFrom(fullRawText, false)
      if (queue.length > before) {
        prefetch(before)
        prefetch(before + 1)
        wake?.()
      }
    },
    finish(finalRawText?: string) {
      if (!alive() || finished) return
      if (finalRawText !== undefined && finalRawText.length >= latestRaw.length) {
        latestRaw = finalRawText
      }
      enqueueFrom(latestRaw, true)
      finished = true
      wake?.()
    },
    cancel() {
      if (ended) return
      finished = true
      if (gen === activeSpeechGen) stopSpeaking()
      wake?.()
      end()
    },
    done,
    isActive: () => alive()
  }

  // Allow callers to attach the real message id once the first delta reveals it
  ;(controller as StreamingSpeechController & { setSourceId?: (id: string) => void }).setSourceId = (
    id: string
  ) => {
    sourceId = id
  }

  activeStreamingSpeech = controller
  void run()
  return controller
}

export function setStreamingSpeechSourceId(key: string, sourceId: string): void {
  const ctl = getActiveStreamingSpeech(key) as
    | (StreamingSpeechController & { setSourceId?: (id: string) => void })
    | null
  ctl?.setSourceId?.(sourceId)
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
  webspeechOnly?: boolean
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
      if (opts.webspeechOnly) {
        return ''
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
