import { isIP } from 'node:net'
import type { NetworkLocality } from '@shared/types'

/**
 * Network policy: decides which destinations provider requests may reach.
 *
 * Rules (applied to every resolved IP address, at connect time as well as before the request):
 *  - Only http: and https: URLs, no embedded credentials.
 *  - Link-local (169.254/16, fe80::/10 - includes cloud metadata endpoints), unspecified,
 *    multicast, broadcast and reserved ranges are always blocked.
 *  - Local-only mode blocks every public address.
 *  - LAN addresses (RFC1918, CGNAT, ULA) require "allow LAN endpoints".
 *  - Plain http to a public address is blocked (credentials and prompts would travel unencrypted).
 *  - Redirects are never followed (enforced by the HTTP client).
 */

export type AddressClass = 'loopback' | 'lan' | 'public' | 'blocked'

export interface PolicySettings {
  localOnlyMode: boolean
  allowLanEndpoints: boolean
}

export class PolicyError extends Error {
  readonly code = 'policy'
  override readonly name = 'PolicyError'
}

function ipv4ToInt(ip: string): number {
  const p = ip.split('.').map(Number)
  return (((p[0]! << 24) >>> 0) + (p[1]! << 16) + (p[2]! << 8) + p[3]!) >>> 0
}

function inV4(ip: string, cidr: string): boolean {
  const [base, bitsStr] = cidr.split('/')
  const bits = Number(bitsStr)
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base!) & mask)
}

function expandV6(ip: string): number[] | null {
  let addr = ip.toLowerCase()
  const zone = addr.indexOf('%')
  if (zone >= 0) addr = addr.slice(0, zone)
  // Embedded IPv4 (e.g. ::ffff:1.2.3.4)
  const v4 = addr.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (v4) {
    const n = ipv4ToInt(v4[1]!)
    addr = addr.replace(v4[1]!, `${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`)
  }
  const halves = addr.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0
  const groups = [...head, ...Array(fill).fill('0'), ...tail]
  if (groups.length !== 8) return null
  return groups.map((g) => parseInt(g || '0', 16))
}

export function classifyAddress(ip: string): AddressClass {
  const family = isIP(ip)
  if (family === 4) {
    if (inV4(ip, '127.0.0.0/8')) return 'loopback'
    if (inV4(ip, '0.0.0.0/8')) return 'blocked'
    if (inV4(ip, '169.254.0.0/16')) return 'blocked' // link-local / cloud metadata
    if (inV4(ip, '224.0.0.0/4')) return 'blocked' // multicast
    if (inV4(ip, '240.0.0.0/4')) return 'blocked' // reserved + broadcast
    if (inV4(ip, '10.0.0.0/8') || inV4(ip, '172.16.0.0/12') || inV4(ip, '192.168.0.0/16') || inV4(ip, '100.64.0.0/10'))
      return 'lan'
    return 'public'
  }
  if (family === 6) {
    const g = expandV6(ip)
    if (!g) return 'blocked'
    if (g.every((x) => x === 0)) return 'blocked' // ::
    if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return 'loopback' // ::1
    // IPv4-mapped ::ffff:a.b.c.d
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
      const v4 = `${g[6]! >> 8}.${g[6]! & 0xff}.${g[7]! >> 8}.${g[7]! & 0xff}`
      return classifyAddress(v4)
    }
    if ((g[0]! & 0xffc0) === 0xfe80) return 'blocked' // link-local
    if ((g[0]! & 0xff00) === 0xff00) return 'blocked' // multicast
    if ((g[0]! & 0xfe00) === 0xfc00) return 'lan' // unique local
    return 'public'
  }
  return 'blocked'
}

const RANK: Record<AddressClass, number> = { loopback: 0, lan: 1, public: 2, blocked: 3 }

/** The most "remote" class of a set of addresses. */
export function worstClass(classes: AddressClass[]): AddressClass {
  return classes.reduce<AddressClass>((a, b) => (RANK[b] > RANK[a] ? b : a), 'loopback')
}

export function toNetworkLocality(c: AddressClass | null): NetworkLocality {
  if (c === 'loopback' || c === 'lan' || c === 'public') return c
  return 'unknown'
}

/** Parses and normalizes a provider base URL. Throws PolicyError with a user-readable message. */
export function validateBaseUrl(raw: string): string {
  const input = raw.trim()
  if (!input) throw new PolicyError('Base URL is required.')
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new PolicyError('Base URL is not a valid URL. Include the scheme, e.g. http://127.0.0.1:11434')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new PolicyError(`Unsupported URL scheme "${url.protocol}". Only http and https are allowed.`)
  }
  if (url.username || url.password) {
    throw new PolicyError('Base URL must not contain a username or password. Use the API key field instead.')
  }
  if (url.search || url.hash) {
    throw new PolicyError('Base URL must not contain a query string or fragment.')
  }
  if (!url.hostname) throw new PolicyError('Base URL has no host.')
  return url.toString().replace(/\/+$/, '')
}

/** Literal-host classification without DNS (used for display before a connection is made). */
export function classifyHostLiteral(hostname: string): AddressClass | null {
  const host = hostname.replace(/^\[|\]$/g, '')
  if (isIP(host)) return classifyAddress(host)
  const lower = host.toLowerCase()
  if (lower === 'localhost' || lower.endsWith('.localhost')) return 'loopback'
  return null
}

/** Throws PolicyError if a connection to an address of class `c` is not allowed. */
export function assertAllowed(
  c: AddressClass,
  ctx: { protocol: string; hostname: string; address: string },
  settings: PolicySettings
): void {
  const where = ctx.address === ctx.hostname ? ctx.hostname : `${ctx.hostname} (${ctx.address})`
  if (c === 'blocked') {
    throw new PolicyError(`Blocked: ${where} is a link-local, multicast or reserved address. Requests to it are never allowed.`)
  }
  if (c === 'public' && settings.localOnlyMode) {
    throw new PolicyError(`Blocked by Local-only mode: ${where} is on the public internet. Disable Local-only mode in Settings → Privacy to use it.`)
  }
  if (c === 'lan' && !settings.allowLanEndpoints) {
    throw new PolicyError(`Blocked: ${where} is on your local network. Enable "Allow LAN endpoints" in Settings → Network to use it.`)
  }
  if (c === 'public' && ctx.protocol === 'http:') {
    throw new PolicyError(`Blocked: ${where} is a public address reached over unencrypted http. Use https.`)
  }
}
