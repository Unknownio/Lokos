import { redact } from '../security/redact'

export type ProviderErrorCode =
  | 'config'
  | 'auth'
  | 'policy'
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'not_found'
  | 'rate_limit'
  | 'server'
  | 'bad_request'
  | 'bad_response'
  | 'unsupported'

/** Structured, user-presentable error. Messages are always redacted. */
export class ProviderError extends Error {
  readonly code: ProviderErrorCode
  readonly status: number | null

  constructor(code: ProviderErrorCode, message: string, status: number | null = null) {
    super(redact(message))
    this.code = code
    this.status = status
  }
}

export function codeForStatus(status: number): ProviderErrorCode {
  if (status === 401 || status === 403) return 'auth'
  if (status === 404) return 'not_found'
  if (status === 408) return 'timeout'
  if (status === 429) return 'rate_limit'
  if (status >= 500) return 'server'
  return 'bad_request'
}

const HINTS: Partial<Record<ProviderErrorCode, string>> = {
  auth: 'Check that the API key is correct and has access.',
  not_found: 'Check the base URL and model name.',
  rate_limit: 'The provider is rate-limiting requests or the account has no remaining quota.',
  server: 'The provider reported an internal error. Try again later.'
}

/** Pulls the most useful human message out of a provider error body (including Express/HTML error pages). */
export function extractErrorMessage(body: string): string | null {
  try {
    const j = JSON.parse(body) as Record<string, unknown>
    const err = j.error as Record<string, unknown> | string | undefined
    if (typeof err === 'string') return err
    if (err && typeof err.message === 'string') return err.message
    if (typeof j.message === 'string') return j.message
    if (typeof j.detail === 'string') return j.detail
  } catch {
    // not JSON
  }
  const trimmed = body.trim()
  if (!trimmed) return null
  if (/^<!doctype\s+html\b|^<html\b/i.test(trimmed)) {
    const preMatch = /<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(trimmed)
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(trimmed)
    const extracted = (preMatch?.[1] ?? titleMatch?.[1] ?? trimmed)
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return extracted ? extracted.slice(0, 300) : null
  }
  return trimmed.slice(0, 300)
}

export function httpError(status: number, body: string, providerLabel: string): ProviderError {
  const code = codeForStatus(status)
  const detail = extractErrorMessage(body)
  const isLmStudio500 = status >= 500 && /^LM Studio\b/i.test(providerLabel)
  const hint = isLmStudio500
    ? 'LM Studio hit an internal error — ensure Just-In-Time (JIT) Model Loading & Auto-Evict are enabled in LM Studio → Developer, the model is loaded, and enough GPU/RAM memory is available.'
    : HINTS[code]
  const msg = `${providerLabel} returned HTTP ${status}${detail ? `: ${detail}` : ''}${hint ? ` — ${hint}` : ''}`
  return new ProviderError(code, msg, status)
}

export function toProviderError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err
  const e = err as { name?: string; code?: string; message?: string; cause?: { code?: string; message?: string } }
  if (e?.name === 'PolicyError' || e?.code === 'policy') return new ProviderError('policy', e.message ?? 'Blocked by network policy')
  const causeCode = e?.cause?.code ?? e?.code
  const causeMsg = e?.cause?.message ?? e?.message ?? String(err)
  if (causeCode === 'ECONNREFUSED') return new ProviderError('network', `Connection refused — is the server running? (${causeMsg})`)
  if (causeCode === 'ENOTFOUND' || causeCode === 'EAI_AGAIN') return new ProviderError('network', `Host not found (${causeMsg})`)
  if (causeCode === 'ECONNRESET') return new ProviderError('network', `Connection reset by server (${causeMsg})`)
  if (causeCode === 'CERT_HAS_EXPIRED' || causeCode?.startsWith?.('ERR_TLS') || causeCode?.includes?.('CERT'))
    return new ProviderError('network', `TLS certificate problem: ${causeMsg}`)
  if (e?.name === 'PolicyErrorWrapped') return new ProviderError('policy', causeMsg)
  if (e?.cause && (e.cause as { name?: string }).name === 'PolicyError') return new ProviderError('policy', causeMsg)
  return new ProviderError('network', causeMsg)
}
