import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export class SecurityPolicyError extends Error {
  constructor(message: string) {
    super(message)
  }
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const v = isIP(ip)
  if (v === 4) {
    const p = ip.split('.').map(Number)
    const [a, b] = [p[0]!, p[1]!]
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT / Tailscale raw IP
    if (a === 169 && b === 254) return true // link-local & cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a >= 224) return true // multicast / reserved
    return false
  }
  if (v === 6) {
    const norm = ip.toLowerCase()
    if (norm === '::' || norm === '::1') return true
    if (norm.startsWith('fc') || norm.startsWith('fd')) return true // ULA fc00::/7
    if (norm.startsWith('fe8') || norm.startsWith('fe9') || norm.startsWith('fea') || norm.startsWith('feb')) {
      return true // link-local fe80::/10
    }
    if (norm.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(norm.slice(7))
    }
    return false
  }
  return true
}

/**
 * Validates an outbound upstream URL against SSRF (blocks metadata IPs, localhost, LAN, non-HTTP(S) schemes).
 * Both `http://` and `https://` are permitted for public endpoints.
 * In tests targeting 127.0.0.1 mock servers, `LOKOS_ALLOW_LOOPBACK_FOR_TESTS=1` permits loopback.
 */
export async function assertSafeUpstreamUrl(rawUrl: string): Promise<URL> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new SecurityPolicyError('Invalid endpoint URL.')
  }

  const allowLocalLoopback =
    (process.env.NODE_ENV === 'test' && process.env.LOKOS_ALLOW_LOOPBACK_FOR_TESTS === '1') ||
    (process.env.NODE_ENV === 'development' && !process.env.VERCEL)

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new SecurityPolicyError('Endpoint URL must use http:// or https://.')
  }
  if (parsed.username || parsed.password) {
    throw new SecurityPolicyError('Credentials in URLs are not allowed.')
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (allowLocalLoopback && (host === '127.0.0.1' || host === 'localhost')) {
    return parsed
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new SecurityPolicyError(`Blocked private hostname "${host}".`)
  }

  if (isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new SecurityPolicyError('Connections to private or metadata IP addresses are blocked.')
    }
    return parsed
  }

  let records: { address: string }[]
  try {
    records = await lookup(host, { all: true })
  } catch {
    throw new SecurityPolicyError(`Could not resolve hostname "${host}".`)
  }
  if (records.length === 0) {
    throw new SecurityPolicyError(`Could not resolve hostname "${host}".`)
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new SecurityPolicyError(
        `Hostname "${host}" resolved to a blocked private/internal IP address.`
      )
    }
  }
  return parsed
}

export function redactSecrets(text: string, secrets: (string | null | undefined)[]): string {
  let out = text
  for (const s of secrets) {
    if (s && s.length >= 6) {
      out = out.split(s).join('[REDACTED]')
    }
  }
  return out.replace(/\b(sk-[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{20,})\b/g, '[REDACTED]')
}
