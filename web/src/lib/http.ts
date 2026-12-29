import { NextResponse, type NextRequest } from 'next/server'
import type { ZodType } from 'zod'
import { getDb } from '@/db'
import { AuthError, getSessionUser, SESSION_TTL_MS } from '@/lib/auth-service'
import { BlobError } from '@/lib/blob-service'
import { SecurityPolicyError } from '@/lib/ssrf'

export const SESSION_COOKIE = 'lokos_session'

export function json(data: unknown, status = 200, headers?: HeadersInit): NextResponse {
  return NextResponse.json(data, { status, headers: { 'cache-control': 'no-store', ...headers } })
}

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof AuthError) {
    const status =
      e.code === 'locked'
        ? 429
        : e.code === 'unauthorized' || e.code === 'invalid_credentials'
          ? 401
          : e.code === 'not_found'
            ? 404
            : e.code === 'username_taken' || e.code === 'email_taken'
              ? 409
              : 400
    return json(
      { error: { code: e.code, message: e.message, retryAfterSec: e.retryAfterSec } },
      status,
      e.retryAfterSec ? { 'retry-after': String(e.retryAfterSec) } : undefined
    )
  }
  if (e instanceof BlobError) {
    return json({ error: { code: e.code, message: e.message } }, 413)
  }
  if (e instanceof SecurityPolicyError) {
    return json({ error: { code: 'security_policy', message: e.message } }, 400)
  }
  if (e instanceof HttpError) return json({ error: { code: e.code, message: e.message } }, e.status)
  if (e instanceof Error && e.message.includes('LOKOS_MASTER_KEY')) {
    return json({ error: { code: 'config_error', message: e.message } }, 500)
  }
  console.error('[api] unexpected error', e instanceof Error ? e.message : 'unknown')
  return json({ error: { code: 'internal', message: 'Something went wrong.' } }, 500)
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message)
  }
}

/** CSRF defence in depth on top of SameSite=Strict: mutating calls must be same-origin JSON. */
function assertSameOrigin(req: NextRequest): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return
  const origin = req.headers.get('origin')
  const host = req.headers.get('host')
  if (origin && host && new URL(origin).host !== host) {
    throw new HttpError(403, 'forbidden_origin', 'Cross-origin requests are not allowed.')
  }
}

export async function readJson<T>(req: NextRequest, schema: ZodType<T>): Promise<T> {
  assertSameOrigin(req)
  let body: unknown
  try {
    body = await req.json()
  } catch {
    throw new HttpError(400, 'bad_json', 'Request body must be valid JSON.')
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw new HttpError(400, 'bad_request', parsed.error.issues[0]?.message ?? 'Invalid request.')
  }
  return parsed.data
}

export async function requireUser(req: NextRequest) {
  assertSameOrigin(req)
  const s = await getSessionUser(getDb(), req.cookies.get(SESSION_COOKIE)?.value)
  if (!s) throw new HttpError(401, 'unauthorized', 'Please sign in.')
  return s
}

export function setSessionCookie(
  res: NextResponse,
  token: string,
  opts?: { rememberMe?: boolean }
): void {
  const persistent = opts?.rememberMe ?? true
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    ...(persistent ? { maxAge: Math.floor(SESSION_TTL_MS / 1000) } : {})
  })
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE, '', { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 0 })
}

/* Best-effort per-instance limiter (serverless instances are ephemeral; Upstash upgrade is on the to-do list). */
const hits = new Map<string, number[]>()
export function rateLimit(req: NextRequest, bucket: string, max: number, windowMs: number): void {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  const key = `${bucket}:${ip}`
  const now = Date.now()
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
  if (recent.length >= max) {
    throw new HttpError(429, 'rate_limited', 'Too many requests. Slow down.')
  }
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 5000) hits.clear()
}
