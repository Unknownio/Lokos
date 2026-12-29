/**
 * Pure voice and speech utilities shared across Node main process, Vitest, and Web renderer.
 * Free of DOM and Node-specific APIs.
 */

const EMOJI_SPEECH_STRIP_RE =
  /(?:[0-9#*]\uFE0F?\u20E3|[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\p{Regional_Indicator}\u200D\uFE0E\uFE0F\u20E3\u{E0020}-\u{E007F}]+)/gu

export function stripEmojisForSpeech(text: string): string {
  return text.replace(EMOJI_SPEECH_STRIP_RE, ' ')
}

export function cleanTextForSpeech(markdown: string): string {
  return stripEmojisForSpeech(
    markdown
      .replace(/<(think|thought)(?:\s[^>]*)?>[\s\S]*?(?:<\/\1>|$)/gi, '')
      .replace(/<(?:lokos_)?tool_call>[\s\S]*?<\/(?:lokos_)?tool_call>/gi, '')
      .replace(/<memory_check>[\s\S]*?<\/memory_check>/gi, '')
      .replace(/```(?:lokos_)?tool_call[\s\S]*?```/gi, ' ')
      .replace(/```[\s\S]*?```/g, ' Code snippet shown on screen. ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/<https?:\/\/[^>\s]+>/gi, ' ')
      .replace(/\bhttps?:\/\/[^\s)\]>,"']+/gi, ' ')
  )
    .replace(/\(\s*\)/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Progressive Instant-Start Chunking:
 * - Chunk 0 is kept concise (first sentence or clause, max ~120 chars) so synthesis
 *   completes in under ~1-1.5s and audio starts playing through the speaker almost immediately.
 * - Subsequent chunks bundle 1-2 sentences (~220-280 chars) to balance network
 *   payload efficiency with fluent, uninterrupted streaming.
 * - Protects decimals (3.14), filenames (package.json, main.ts), and abbreviations.
 */
export function splitIntoSpeechChunks(text: string): string[] {
  const trimmed = text.slice(0, 40_000).trim()
  if (!trimmed) return []

  // Match sentence ending punctuation only when followed by whitespace or end of string
  const rawSentences =
    trimmed
      .match(/.*?(?:[.!?;\n]+(?=\s+|$)|$)/g)
      ?.map((s) => s.trim())
      .filter(Boolean) ?? [trimmed]

  const chunks: string[] = []

  // Chunk 0: strictly the first sentence (or first clause if > 140 chars) for ultra-fast initial playback
  if (rawSentences.length > 0) {
    const s0 = rawSentences[0]!
    if (s0.length <= 140) {
      chunks.push(s0)
    } else {
      const clauses0 =
        s0
          .match(/.*?(?:[,:—]+(?=\s+)|$)/g)
          ?.map((c) => c.trim())
          .filter(Boolean) ?? [s0]
      let cur0 = ''
      for (const c of clauses0) {
        if (!cur0) {
          cur0 = c
        } else if (cur0.length + 1 + c.length <= 140) {
          cur0 = `${cur0} ${c}`
        } else {
          chunks.push(cur0)
          cur0 = c
        }
      }
      if (cur0) chunks.push(cur0)
    }
  }

  // Subsequent chunks: bundle sentences up to ~260 chars for fluent network efficiency
  let cur = ''
  for (let i = 1; i < rawSentences.length; i++) {
    const s = rawSentences[i]!
    if (!s) continue
    const maxLen = 260

    if (!cur) {
      if (s.length <= maxLen) {
        cur = s
      } else {
        const clauses =
          s
            .match(/.*?(?:[,:—]+(?=\s+)|$)/g)
            ?.map((c) => c.trim())
            .filter(Boolean) ?? [s]
        for (const c of clauses) {
          if (!cur) {
            cur = c
          } else if (cur.length + 1 + c.length <= maxLen) {
            cur = `${cur} ${c}`
          } else {
            chunks.push(cur)
            cur = c
          }
        }
      }
    } else if (cur.length + 1 + s.length <= maxLen) {
      cur = `${cur} ${s}`
    } else {
      chunks.push(cur)
      cur = s
    }
  }
  if (cur) chunks.push(cur)
  return chunks.filter(Boolean)
}

/* ==================== Live (streaming) read-aloud helpers ==================== */

const SPEECH_HIDDEN_BLOCK_TAGS = ['think', 'thought', 'tool_call', 'lokos_tool_call', 'memory_check']

/**
 * Returns the part of a still-streaming markdown reply that is safe to speak:
 * cuts off any block that has been opened but not closed yet (thinking, tool calls,
 * memory lookups, code fences, inline code, half-written links or tags), so text
 * offsets stay stable while more tokens arrive.
 */
export function stableSpeakableMarkdown(raw: string): string {
  let s = raw

  for (const tag of SPEECH_HIDDEN_BLOCK_TAGS) {
    const openRe = new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'gi')
    let lastOpen = -1
    let m: RegExpExecArray | null
    while ((m = openRe.exec(s)) !== null) lastOpen = m.index
    if (lastOpen >= 0) {
      const closeIdx = s.toLowerCase().indexOf(`</${tag}>`, lastOpen)
      if (closeIdx < 0) s = s.slice(0, lastOpen)
    }
  }

  // Half-typed tag at the very end, e.g. "<thi" or "</tool_c"
  s = s.replace(/<\/?[a-z_]*$/i, '')

  // Unclosed ``` code fence
  const fenceCount = (s.match(/```/g) ?? []).length
  if (fenceCount % 2 === 1) s = s.slice(0, s.lastIndexOf('```'))
  s = s.replace(/`{1,2}$/, '')

  // Unclosed inline `code`
  const withoutFences = s.replace(/```[\s\S]*?```/g, '')
  const inlineTicks = (withoutFences.match(/`/g) ?? []).length
  if (inlineTicks % 2 === 1) s = s.slice(0, s.lastIndexOf('`'))

  // Half-written markdown link or image: "[text", "[text](http://ex"
  const halfLink = /!?\[[^\]\n]*(?:\]\([^)\s]*)?$/.exec(s)
  if (halfLink) s = s.slice(0, halfLink.index)

  // Half-streamed bare http/https URL token at the very end so TTS never pronounces "http" mid-token
  s = s.replace(/\b(?:https?:\/\/\S*|https?:\/?\/?|http)$/i, '')

  return s
}

/**
 * Picks the next complete sentence(s) from cleaned speech text starting at `from`.
 * While streaming, only text up to the last finished sentence is returned so speech
 * never reads half a sentence; when `final` is true everything left is returned.
 */
export function takeSpeakableSentences(
  cleaned: string,
  from: number,
  final: boolean,
  opts: { minChars?: number; longClauseChars?: number } = {}
): { text: string; next: number } {
  const start = Math.max(0, Math.min(from, cleaned.length))
  const rest = cleaned.slice(start)
  if (!rest.trim()) return { text: '', next: start }
  if (final) return { text: rest.trim(), next: cleaned.length }

  const minChars = opts.minChars ?? 1
  const longClauseChars = opts.longClauseChars ?? 240

  let cut = -1
  const sentenceEnd = /[.!?;:]+["')\]]*(?=\s)/g
  let m: RegExpExecArray | null
  while ((m = sentenceEnd.exec(rest)) !== null) {
    const end = m.index + m[0].length
    if (rest.slice(0, end).trim().length >= minChars) cut = end
  }

  // Very long sentence with no full stop yet: speak up to the last comma so voice keeps pace
  if (cut < 0 && rest.length >= longClauseChars) {
    const clauseEnd = /[,—–]+(?=\s)/g
    while ((m = clauseEnd.exec(rest)) !== null) cut = m.index + m[0].length
  }

  if (cut < 0) return { text: '', next: start }
  return { text: rest.slice(0, cut).trim(), next: start + cut }
}
