/** Incremental parsers for streamed provider responses. */

export interface SseMessage {
  event: string | null
  data: string
}

/** Parses a Server-Sent Events byte stream (WHATWG spec subset used by AI providers). */
export async function* parseSse(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder()
  let buffer = ''
  let event: string | null = null
  let data: string[] = []

  const flush = function* (): Generator<SseMessage> {
    if (data.length > 0) yield { event, data: data.join('\n') }
    event = null
    data = []
  }

  for await (const chunk of chunks) {
    buffer += decoder.decode(chunk, { stream: true })
    let idx: number
    while ((idx = buffer.search(/\r\n|\r|\n/)) >= 0) {
      const line = buffer.slice(0, idx)
      const nl = buffer[idx] === '\r' && buffer[idx + 1] === '\n' ? 2 : 1
      buffer = buffer.slice(idx + nl)
      if (line === '') {
        yield* flush()
        continue
      }
      if (line.startsWith(':')) continue // comment / keep-alive
      const colon = line.indexOf(':')
      const field = colon >= 0 ? line.slice(0, colon) : line
      let value = colon >= 0 ? line.slice(colon + 1) : ''
      if (value.startsWith(' ')) value = value.slice(1)
      if (field === 'event') event = value
      else if (field === 'data') data.push(value)
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) {
    for (const line of buffer.split(/\r\n|\r|\n/)) {
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
      else if (line.startsWith('event:')) event = line.slice(6).trim()
    }
  }
  yield* flush()
}

/** Parses newline-delimited JSON (used by Ollama). */
export async function* parseNdjson<T = unknown>(chunks: AsyncIterable<Uint8Array>): AsyncGenerator<T> {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of chunks) {
    buffer += decoder.decode(chunk, { stream: true })
    let idx: number
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (line) yield JSON.parse(line) as T
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) yield JSON.parse(buffer.trim()) as T
}
