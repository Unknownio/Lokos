/**
 * Pure voice and speech utilities shared across Node main process, Vitest, and Web renderer.
 * Free of DOM and Node-specific APIs.
 */

export function cleanTextForSpeech(markdown: string): string {
  return markdown
    .replace(/<(?:lokos_)?tool_call>[\s\S]*?<\/(?:lokos_)?tool_call>/gi, '')
    .replace(/<memory_check>[\s\S]*?<\/memory_check>/gi, '')
    .replace(/```[\s\S]*?```/g, ' Code snippet shown on screen. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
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
  const trimmed = text.slice(0, 4000).trim()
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
