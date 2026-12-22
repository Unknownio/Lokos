import { lookup as dnsLookup } from 'node:dns'
import { promisify } from 'node:util'
import { Agent, fetch, type Dispatcher } from 'undici'
import {
  assertAllowed,
  classifyAddress,
  classifyHostLiteral,
  PolicyError,
  worstClass,
  type AddressClass,
  type PolicySettings
} from '../security/network-policy'
import { ProviderError, httpError, toProviderError } from '../providers/errors'

const lookupAll = promisify(dnsLookup)

export interface HttpRequest {
  url: string
  method?: 'GET' | 'POST' | 'DELETE'
  headers?: Record<string, string>
  body?: unknown
  rawBody?: Uint8Array
  /** Total time until response headers arrive, and max idle time between stream chunks. */
  timeoutMs: number
  signal?: AbortSignal
  /** Label used in error messages, e.g. "OpenAI". */
  label: string
  /**
   * Optional allowlist of exact hostnames permitted as HTTPS/loopback redirect targets
   * (used exclusively for verified GitHub release asset downloads; every hop still runs `preflight`).
   */
  allowRedirectsToHosts?: ReadonlySet<string>
}

export interface HttpResponse {
  status: number
  headers: Headers
  /** Address class actually connected to (worst of all resolved addresses). */
  addressClass: AddressClass
  text(): Promise<string>
  json<T = unknown>(): Promise<T>
  /** Body chunks with idle-timeout enforcement. */
  chunks(): AsyncGenerator<Uint8Array>
}

/**
 * The only way the main process talks to AI providers.
 * Enforces the network policy before the request (DNS pre-resolution) and at
 * connect time (custom lookup), so DNS rebinding cannot bypass it.
 */
export class HttpClient {
  private agent: Agent

  constructor(private readonly getPolicy: () => PolicySettings) {
    this.agent = this.createAgent()
  }

  /** Call after policy settings change so pooled connections are not reused. */
  reset(): void {
    const old = this.agent
    this.agent = this.createAgent()
    old.close().catch(() => undefined)
  }

  private createAgent(): Agent {
    const getPolicy = this.getPolicy
    return new Agent({
      keepAliveTimeout: 10_000,
      connect: {
        lookup: (hostname: string, options: object, callback: (...args: unknown[]) => void) => {
          dnsLookup(hostname, { ...(options as object), all: true }, (err, addresses) => {
            if (err) return callback(err)
            const list = addresses as unknown as { address: string; family: number }[]
            try {
              for (const a of list) {
                assertAllowed(classifyAddress(a.address), { protocol: 'https:', hostname, address: a.address }, {
                  ...getPolicy(),
                  // Protocol checks happen in the pre-flight; here we only enforce address classes.
                })
              }
            } catch (e) {
              return callback(e)
            }
            if ((options as { all?: boolean }).all) callback(null, list)
            else callback(null, list[0]!.address, list[0]!.family)
          })
        }
      } as never
    })
  }

  /** Resolves the host and checks every address against the policy. */
  async preflight(urlStr: string): Promise<AddressClass> {
    const url = new URL(urlStr)
    const policy = this.getPolicy()
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const literal = classifyHostLiteral(host)
    let classes: AddressClass[]
    if (literal && literal !== 'loopback') {
      classes = [literal]
      assertAllowed(literal, { protocol: url.protocol, hostname: host, address: host }, policy)
    } else {
      let addrs: { address: string }[]
      try {
        addrs = (await lookupAll(host, { all: true })) as { address: string }[]
      } catch (e) {
        throw new ProviderError('network', `Could not resolve host "${host}": ${(e as Error).message}`)
      }
      if (addrs.length === 0) throw new ProviderError('network', `Host "${host}" did not resolve to any address.`)
      classes = addrs.map((a) => {
        const c = classifyAddress(a.address)
        assertAllowed(c, { protocol: url.protocol, hostname: host, address: a.address }, policy)
        return c
      })
    }
    return worstClass(classes)
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    let addressClass: AddressClass
    try {
      addressClass = await this.preflight(req.url)
    } catch (e) {
      if (e instanceof PolicyError) throw new ProviderError('policy', e.message)
      throw toProviderError(e)
    }

    const controller = new AbortController()
    let timedOut = false
    let timer: NodeJS.Timeout | null = null
    const arm = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, req.timeoutMs)
    }
    const disarm = () => {
      if (timer) clearTimeout(timer)
      timer = null
    }
    const onUserAbort = () => controller.abort()
    if (req.signal?.aborted) throw new ProviderError('cancelled', 'Request cancelled.')
    req.signal?.addEventListener('abort', onUserAbort, { once: true })

    const fail = (e: unknown): ProviderError => {
      disarm()
      if (req.signal?.aborted) return new ProviderError('cancelled', 'Request cancelled.')
      if (timedOut) return new ProviderError('timeout', `${req.label} did not respond within ${Math.round(req.timeoutMs / 1000)} s.`)
      const pe = toProviderError(e)
      return pe
    }

    arm()
    let res: Awaited<ReturnType<typeof fetch>>
    let currentUrl = req.url
    try {
      const maxRedirects = req.allowRedirectsToHosts ? 5 : 0
      let hops = 0
      while (true) {
        const headers: Record<string, string> = { accept: 'application/json', ...req.headers }
        let body: string | Uint8Array | undefined
        if (hops === 0) {
          if (req.rawBody !== undefined) {
            body = req.rawBody
          } else if (req.body !== undefined) {
            headers['content-type'] = 'application/json'
            body = JSON.stringify(req.body)
          }
        }
        res = await fetch(currentUrl, {
          method: hops === 0 ? (req.method ?? (body !== undefined ? 'POST' : 'GET')) : 'GET',
          headers,
          body,
          redirect: 'manual',
          signal: controller.signal,
          dispatcher: this.agent as unknown as Dispatcher
        })

        if (
          res.status >= 300 &&
          res.status < 400 &&
          req.allowRedirectsToHosts &&
          hops < maxRedirects
        ) {
          const loc = res.headers.get('location')
          if (!loc) break
          const nextUrl = new URL(loc, currentUrl)
          const nextHost = nextUrl.hostname.toLowerCase()
          const allowedHost = req.allowRedirectsToHosts.has(nextHost)
          const safeScheme =
            nextUrl.protocol === 'https:' ||
            (nextUrl.protocol === 'http:' && (nextHost === '127.0.0.1' || nextHost === 'localhost'))
          if (!allowedHost || !safeScheme) {
            break
          }
          await res.body?.cancel().catch(() => undefined)
          try {
            addressClass = await this.preflight(nextUrl.toString())
          } catch (e) {
            if (e instanceof PolicyError) throw new ProviderError('policy', e.message)
            throw toProviderError(e)
          }
          currentUrl = nextUrl.toString()
          hops++
          arm()
          continue
        }
        break
      }
    } catch (e) {
      req.signal?.removeEventListener('abort', onUserAbort)
      if (e instanceof ProviderError) {
        disarm()
        throw e
      }
      throw fail(e)
    }

    if (res.status >= 300 && res.status < 400) {
      disarm()
      req.signal?.removeEventListener('abort', onUserAbort)
      const loc = res.headers.get('location') ?? 'unknown location'
      await res.body?.cancel().catch(() => undefined)
      throw new ProviderError(
        'config',
        `${req.label} redirected the request to ${loc}. Redirects are not followed for security; update the base URL instead.`,
        res.status
      )
    }

    const cleanup = () => {
      disarm()
      req.signal?.removeEventListener('abort', onUserAbort)
    }

    const readText = async (): Promise<string> => {
      try {
        const t = await res.text()
        cleanup()
        return t
      } catch (e) {
        throw fail(e)
      }
    }

    if (res.status >= 400) {
      const bodyText = await readText().catch(() => '')
      throw httpError(res.status, bodyText, req.label)
    }

    return {
      status: res.status,
      headers: res.headers as unknown as Headers,
      addressClass,
      text: readText,
      async json<T>() {
        const t = await readText()
        try {
          return JSON.parse(t) as T
        } catch {
          throw new ProviderError('bad_response', `${req.label} returned a response that is not valid JSON.`)
        }
      },
      async *chunks() {
        if (!res.body) {
          cleanup()
          return
        }
        const reader = res.body.getReader()
        try {
          arm()
          while (true) {
            let r: Awaited<ReturnType<typeof reader.read>>
            try {
              r = await reader.read()
            } catch (e) {
              throw fail(e)
            }
            if (r.done) break
            arm()
            yield r.value
          }
        } finally {
          cleanup()
          reader.cancel().catch(() => undefined)
        }
      }
    }
  }
}
