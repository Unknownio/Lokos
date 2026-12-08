/**
 * Secret redaction. Every string that can reach a log file, the renderer, or an
 * error message passes through `redact()`.
 *
 * Two layers:
 *  1. Exact-match scrubbing of every secret the process has decrypted (registered at runtime).
 *  2. Pattern-based scrubbing of well-known credential formats, in case a provider echoes
 *     a key we have not registered (e.g. a key typed into a base URL).
 */

const knownSecrets = new Set<string>()

const PATTERNS: RegExp[] = [
  /sk-ant-[A-Za-z0-9_\-]{8,}/g, // Anthropic
  /sk-or-[A-Za-z0-9_\-]{8,}/g, // OpenRouter
  /sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_\-]{16,}/g, // OpenAI
  /AIza[0-9A-Za-z_\-]{30,}/g, // Google API key
  /(?<=[?&](?:key|api_key|apikey|token|access_token)=)[^&\s"']+/gi, // query-string credentials
  /(?<=Bearer\s+)[A-Za-z0-9._\-~+/]{8,}=*/gi, // bearer tokens
  /(?<=(?:x-api-key|x-goog-api-key|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]{8,}/gi
]

export function registerSecret(secret: string | null | undefined): void {
  if (secret && secret.length >= 6) knownSecrets.add(secret)
}

export function unregisterSecret(secret: string | null | undefined): void {
  if (secret) knownSecrets.delete(secret)
}

export function redact(input: string): string {
  let out = input
  for (const s of knownSecrets) {
    if (out.includes(s)) out = out.split(s).join('[REDACTED]')
  }
  for (const p of PATTERNS) out = out.replace(p, '[REDACTED]')
  return out
}

/** Deep-redacts string values in a JSON-like structure (used for structured log fields). */
export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[…]'
  if (typeof value === 'string') return redact(value)
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = /key|secret|token|password|authorization/i.test(k) ? '[REDACTED]' : redactValue(v, depth + 1)
    }
    return out
  }
  return value
}
