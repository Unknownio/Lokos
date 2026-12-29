'use client'

import clsx from 'clsx'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  AtSign,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  XCircle
} from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import {
  b64encode,
  DEFAULT_KDF_ITERATIONS,
  deriveE2eKey,
  makeKeyCheck,
  verifyKeyCheck
} from '@/lib/client-crypto'
import { clearLocalWorkspaceData, persistSessionCryptoKey } from '@/lib/client-vault'
import type { CloudProviderKind } from '@/lib/provider-types'
import { LokosLogo, ProviderLogo } from './ProviderLogo'

function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Browser'
  const ua = navigator.userAgent
  const os = /iPhone|iPad/i.test(ua)
    ? 'iOS'
    : /Android/i.test(ua)
      ? 'Android'
      : /Mac/i.test(ua)
        ? 'macOS'
        : /Win/i.test(ua)
          ? 'Windows'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Device'
  const br = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : 'Browser'
  return `${os} · ${br}`
}

export function evaluatePasswordStrength(pw: string): {
  score: 0 | 1 | 2 | 3 | 4
  label: string
  colorVar: string
} {
  if (!pw) return { score: 0, label: 'Enter a password', colorVar: 'var(--fg-muted)' }
  if (pw.length < 8) return { score: 1, label: 'Too short (min 8 characters)', colorVar: 'var(--danger)' }

  let pts = 1
  if (pw.length >= 12) pts++
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) pts++
  if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) pts++

  const score = Math.min(4, pts) as 1 | 2 | 3 | 4
  if (score === 1) return { score, label: 'Weak', colorVar: 'var(--danger)' }
  if (score === 2) return { score, label: 'Fair', colorVar: 'var(--warn)' }
  if (score === 3) return { score, label: 'Strong', colorVar: 'var(--ok)' }
  return { score, label: 'Very strong', colorVar: 'var(--ok)' }
}

const BRAND_PROVIDERS: CloudProviderKind[] = [
  'openai',
  'anthropic',
  'gemini',
  'openrouter',
  'ollama',
  'lmstudio'
]

function AuthShell({
  children,
  footerLink
}: {
  children: React.ReactNode
  footerLink: React.ReactNode
}) {
  return (
    <div className="relative flex min-h-[100dvh] w-full flex-col justify-between overflow-x-hidden bg-[var(--bg-canvas)] px-4 py-6 text-[var(--fg-primary)] sm:px-6">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 60% 38% at 50% 0%, rgba(79, 140, 255, 0.12), transparent 70%)'
        }}
      />

      {/* Top minimal header */}
      <div className="relative z-10 mx-auto flex w-full max-w-5xl items-center justify-between">
        <Link href="/?preview=1" className="inline-flex items-center gap-2">
          <LokosLogo className="h-6 w-6" />
          <span className="text-[15px] font-semibold tracking-tight">Lokos</span>
        </Link>
        <Link
          href="/?preview=1"
          className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--fg-secondary)] transition-colors hover:text-[var(--fg-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to home</span>
        </Link>
      </div>

      {/* Centered Card */}
      <div className="relative z-10 mx-auto my-8 w-full max-w-[430px]">
        <div
          className="border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]/95 p-6 sm:p-7"
          style={{
            borderRadius: '14px',
            boxShadow: '0 22px 60px -16px rgba(0, 0, 0, 0.55)'
          }}
        >
          {children}

          {/* Subtle Provider Strip */}
          <div className="mt-6 border-t border-[var(--border-hairline)] pt-4">
            <div className="flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
              <span>Works with</span>
              <div className="flex items-center gap-2.5">
                {BRAND_PROVIDERS.map((kind) => (
                  <ProviderLogo key={kind} kind={kind} className="h-3.5 w-3.5 opacity-80" />
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 text-center text-[12.5px] text-[var(--fg-secondary)]">
          {footerLink}
        </div>
      </div>

      {/* Bottom Legal Links */}
      <div className="relative z-10 mx-auto flex w-full max-w-5xl items-center justify-center gap-5 text-[11.5px] text-[var(--fg-muted)]">
        <Link href="/terms" className="hover:text-[var(--fg-secondary)]">
          Terms of Service
        </Link>
        <span>·</span>
        <Link href="/privacy" className="hover:text-[var(--fg-secondary)]">
          Privacy Policy
        </Link>
      </div>
    </div>
  )
}

/* ==================== 1. DEDICATED SIGN-UP VIEW ==================== */

export function SignUpView() {
  const router = useRouter()
  const [username, setUsername] = useState('')
  const [usernameState, setUsernameState] = useState<{
    status: 'idle' | 'checking' | 'available' | 'unavailable'
    normalized?: string
    reason?: string
  }>({ status: 'idle' })

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [showConfirmPw, setShowConfirmPw] = useState(false)
  const [acceptedTerms, setAcceptedTerms] = useState(false)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [createdRecovery, setCreatedRecovery] = useState<{
    username: string
    email: string
    recoveryKey: string
  } | null>(null)
  const [copiedKey, setCopiedKey] = useState(false)

  const strength = useMemo(() => evaluatePasswordStrength(password), [password])

  // Debounced live username availability check
  useEffect(() => {
    const clean = username.trim().replace(/^@+/, '')
    if (!clean) {
      setUsernameState({ status: 'idle' })
      return
    }
    if (clean.length < 3) {
      setUsernameState({
        status: 'unavailable',
        reason: 'Username must be at least 3 characters.'
      })
      return
    }

    setUsernameState({ status: 'checking' })
    const ctrl = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/auth/check-username?username=${encodeURIComponent(clean)}`,
          { signal: ctrl.signal, cache: 'no-store' }
        )
        if (!res.ok) return
        const data = (await res.json()) as {
          available: boolean
          normalized: string
          reason?: string
        }
        setUsernameState({
          status: data.available ? 'available' : 'unavailable',
          normalized: data.normalized,
          reason: data.reason
        })
      } catch {
        // aborted or offline
      }
    }, 260)

    return () => {
      ctrl.abort()
      window.clearTimeout(timer)
    }
  }, [username])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    const trimmedUser = username.trim().replace(/^@+/, '')
    const trimmedEmail = email.trim()

    if (trimmedUser.length < 3) {
      setError('Choose a username with at least 3 characters.')
      return
    }
    if (usernameState.status === 'unavailable') {
      setError(usernameState.reason || 'That username is unavailable.')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Enter a valid email address.')
      return
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    if (!acceptedTerms) {
      setError('Please accept the Terms of Service and Privacy Policy to continue.')
      return
    }

    setBusy(true)
    try {
      const salt = b64encode(crypto.getRandomValues(new Uint8Array(16)))
      const e2eKey = await deriveE2eKey(password, salt, DEFAULT_KDF_ITERATIONS)
      const keyCheck = await makeKeyCheck(e2eKey)

      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: trimmedUser,
          email: trimmedEmail,
          password,
          kdfSalt: salt,
          kdfIterations: DEFAULT_KDF_ITERATIONS,
          keyCheck,
          createSession: true,
          rememberMe: true,
          deviceLabel: detectDeviceLabel()
        })
      })
      const data = (await res.json()) as {
        accountCode?: string
        userId?: string
        username?: string
        email?: string
        error?: { message?: string }
      }
      if (!res.ok || !data.userId || !data.accountCode) {
        throw new Error(data.error?.message || 'Unable to create account.')
      }

      await clearLocalWorkspaceData()
      await persistSessionCryptoKey(data.userId, e2eKey)

      setCreatedRecovery({
        username: data.username || trimmedUser.toLowerCase(),
        email: data.email || trimmedEmail.toLowerCase(),
        recoveryKey: data.accountCode
      })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (createdRecovery) {
    return (
      <AuthShell
        footerLink={
          <span>
            Signed in as <strong className="text-[var(--fg-primary)]">@{createdRecovery.username}</strong>
          </span>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--ok-soft)] text-[var(--ok)]">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-[16px] font-semibold text-[var(--fg-primary)]">
                Welcome, @{createdRecovery.username}
              </h1>
              <p className="text-[12px] text-[var(--fg-secondary)]">
                Your account is active and ready.
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-[var(--fg-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" />
                Backup Account Recovery Key
              </span>
              <span className="text-[10.5px] text-[var(--fg-muted)]">Save for password reset</span>
            </div>
            <div className="mt-2 select-all rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-center font-mono text-[13px] font-semibold tracking-wider text-[var(--fg-primary)]">
              {createdRecovery.recoveryKey}
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(createdRecovery.recoveryKey)
                  setCopiedKey(true)
                  setTimeout(() => setCopiedKey(false), 1800)
                }}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[12px] text-[var(--fg-primary)] hover:border-[var(--border-strong)] cursor-pointer"
              >
                {copiedKey ? (
                  <Check className="h-3.5 w-3.5 text-[var(--ok)]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedKey ? 'Copied' : 'Copy Key'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const txt = [
                    'LOKOS ACCOUNT RECOVERY KEY',
                    `Username: @${createdRecovery.username}`,
                    `Email: ${createdRecovery.email}`,
                    `Recovery Key: ${createdRecovery.recoveryKey}`,
                    `Created: ${new Date().toISOString()}`
                  ].join('\n')
                  const url = URL.createObjectURL(new Blob([txt], { type: 'text/plain' }))
                  const a = document.createElement('a')
                  a.href = url
                  a.download = `lokos-recovery-${createdRecovery.username}.txt`
                  a.click()
                  URL.revokeObjectURL(url)
                }}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[12px] text-[var(--fg-primary)] hover:border-[var(--border-strong)] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download .txt</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              router.push('/app')
              router.refresh()
            }}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[var(--fg-primary)] text-[13px] font-medium text-[var(--bg-canvas)] transition-opacity hover:opacity-90 cursor-pointer"
          >
            <span>Enter Your AI Workspace</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell
      footerLink={
        <>
          Already have an account?{' '}
          <Link href="/signin" className="font-medium text-[var(--fg-primary)] hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <div className="mb-5">
        <h1 className="text-[19px] font-semibold tracking-tight text-[var(--fg-primary)]">
          Create your account
        </h1>
        <p className="mt-1 text-[13px] text-[var(--fg-secondary)]">
          Your AI workspace starts here.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        {/* Username */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label
              htmlFor="signup-username"
              className="text-[12px] font-medium text-[var(--fg-secondary)]"
            >
              Username
            </label>
            {usernameState.status === 'checking' && (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--fg-muted)]">
                <Loader2 className="h-3 w-3 animate-spin" />
                Checking…
              </span>
            )}
            {usernameState.status === 'available' && (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ok)]">
                <CheckCircle2 className="h-3 w-3" />@{usernameState.normalized} available
              </span>
            )}
            {usernameState.status === 'unavailable' && (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--danger)]">
                <XCircle className="h-3 w-3" />
                Unavailable
              </span>
            )}
          </div>
          <div className="relative">
            <AtSign className="pointer-events-none absolute top-2.75 left-3 h-3.75 w-3.75 text-[var(--fg-muted)]" />
            <input
              id="signup-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="alex"
              autoComplete="username"
              maxLength={24}
              required
              className={clsx(
                'h-9.5 w-full rounded-lg border bg-[var(--bg-canvas)] pr-3 pl-9 text-[13px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none transition-colors',
                usernameState.status === 'unavailable'
                  ? 'border-[var(--danger)]/70 focus:border-[var(--danger)]'
                  : usernameState.status === 'available'
                    ? 'border-[var(--ok)]/60 focus:border-[var(--ok)]'
                    : 'border-[var(--border-subtle)] focus:border-[var(--accent)]'
              )}
            />
          </div>
          {usernameState.status === 'unavailable' && usernameState.reason && (
            <p className="mt-1 text-[11px] text-[var(--danger)]">{usernameState.reason}</p>
          )}
        </div>

        {/* Email */}
        <div>
          <label
            htmlFor="signup-email"
            className="mb-1.5 block text-[12px] font-medium text-[var(--fg-secondary)]"
          >
            Email address
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute top-2.75 left-3 h-3.75 w-3.75 text-[var(--fg-muted)]" />
            <input
              id="signup-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@domain.com"
              autoComplete="email"
              required
              className="h-9.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pr-3 pl-9 text-[13px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none transition-colors focus:border-[var(--accent)]"
            />
          </div>
        </div>

        {/* Password + Strength Meter */}
        <div>
          <label
            htmlFor="signup-password"
            className="mb-1.5 block text-[12px] font-medium text-[var(--fg-secondary)]"
          >
            Password
          </label>
          <div className="relative">
            <Lock className="pointer-events-none absolute top-2.75 left-3 h-3.75 w-3.75 text-[var(--fg-muted)]" />
            <input
              id="signup-password"
              type={showPw ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              autoComplete="new-password"
              required
              className="h-9.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pr-9 pl-9 text-[13px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none transition-colors focus:border-[var(--accent)]"
            />
            <button
              type="button"
              aria-label={showPw ? 'Hide password' : 'Show password'}
              onClick={() => setShowPw((v) => !v)}
              className="absolute top-2 right-2 rounded p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              {showPw ? <EyeOff className="h-3.75 w-3.75" /> : <Eye className="h-3.75 w-3.75" />}
            </button>
          </div>

          {password.length > 0 && (
            <div className="mt-2 space-y-1">
              <div className="grid grid-cols-4 gap-1.5">
                {[1, 2, 3, 4].map((bar) => (
                  <div
                    key={bar}
                    className="h-1 rounded-full transition-colors"
                    style={{
                      backgroundColor:
                        strength.score >= bar ? strength.colorVar : 'var(--border-subtle)'
                    }}
                  />
                ))}
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span style={{ color: strength.colorVar }}>{strength.label}</span>
                <span className="text-[var(--fg-muted)]">12+ chars &amp; mixed case recommended</span>
              </div>
            </div>
          )}
        </div>

        {/* Confirm Password */}
        <div>
          <label
            htmlFor="signup-confirm"
            className="mb-1.5 block text-[12px] font-medium text-[var(--fg-secondary)]"
          >
            Confirm password
          </label>
          <div className="relative">
            <Lock className="pointer-events-none absolute top-2.75 left-3 h-3.75 w-3.75 text-[var(--fg-muted)]" />
            <input
              id="signup-confirm"
              type={showConfirmPw ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your password"
              autoComplete="new-password"
              required
              className={clsx(
                'h-9.5 w-full rounded-lg border bg-[var(--bg-canvas)] pr-9 pl-9 text-[13px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none transition-colors',
                confirmPassword.length > 0 && confirmPassword !== password
                  ? 'border-[var(--danger)]/70 focus:border-[var(--danger)]'
                  : 'border-[var(--border-subtle)] focus:border-[var(--accent)]'
              )}
            />
            <button
              type="button"
              aria-label={showConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
              onClick={() => setShowConfirmPw((v) => !v)}
              className="absolute top-2 right-2 rounded p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              {showConfirmPw ? (
                <EyeOff className="h-3.75 w-3.75" />
              ) : (
                <Eye className="h-3.75 w-3.75" />
              )}
            </button>
          </div>
          {confirmPassword.length > 0 && confirmPassword !== password && (
            <p className="mt-1 text-[11px] text-[var(--danger)]">Passwords do not match.</p>
          )}
        </div>

        {/* Terms & Privacy Checkbox */}
        <label className="flex items-start gap-2.5 pt-1 text-[12px] leading-snug text-[var(--fg-secondary)] cursor-pointer">
          <input
            type="checkbox"
            checked={acceptedTerms}
            onChange={(e) => setAcceptedTerms(e.target.checked)}
            className="mt-0.5 h-3.75 w-3.75 rounded border-[var(--border-strong)] accent-[var(--accent)]"
          />
          <span>
            I agree to the{' '}
            <Link
              href="/terms"
              className="font-medium text-[var(--fg-primary)] underline-offset-2 hover:underline"
            >
              Terms of Service
            </Link>{' '}
            and{' '}
            <Link
              href="/privacy"
              className="font-medium text-[var(--fg-primary)] underline-offset-2 hover:underline"
            >
              Privacy Policy
            </Link>
            .
          </span>
        </label>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2.5 text-[12px] text-[var(--danger)]">
            <AlertCircle className="mt-0.5 h-3.75 w-3.75 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="mt-1 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[var(--fg-primary)] text-[13px] font-medium text-[var(--bg-canvas)] transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          <span>{busy ? 'Creating your workspace…' : 'Create Account'}</span>
        </button>
      </form>
    </AuthShell>
  )
}

/* ==================== 2. DEDICATED SIGN-IN & FORGOT PASSWORD VIEW ==================== */

export function SignInView({ expiredSession }: { expiredSession?: boolean }) {
  const router = useRouter()
  const [mode, setMode] = useState<'signin' | 'forgot'>('signin')

  // Sign-in state
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [rememberMe, setRememberMe] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Forgot-password state
  const [recoveryKey, setRecoveryKey] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [showNewPw, setShowNewPw] = useState(false)

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    const cleanIdent = identifier.trim()
    if (!cleanIdent) {
      setError('Enter your username or email address.')
      return
    }
    if (!password) {
      setError('Enter your password.')
      return
    }

    setBusy(true)
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          identifier: cleanIdent,
          password,
          rememberMe,
          deviceLabel: detectDeviceLabel()
        })
      })
      const data = (await res.json()) as {
        user?: {
          id: string
          username: string
          kdfSalt: string
          kdfIterations: number
          keyCheck: string | null
        }
        error?: { message?: string }
      }
      if (!res.ok || !data.user) {
        throw new Error(data.error?.message || 'Invalid username, email, or password.')
      }

      const key = await deriveE2eKey(password, data.user.kdfSalt, data.user.kdfIterations)
      if (data.user.keyCheck && !(await verifyKeyCheck(key, data.user.keyCheck))) {
        throw new Error('Could not verify your account encryption key. Check your password.')
      }

      await persistSessionCryptoKey(data.user.id, key)
      router.push('/app')
      router.refresh()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!identifier.trim()) {
      setError('Enter your username or email address.')
      return
    }
    if (!recoveryKey.trim()) {
      setError('Enter your Account Recovery Key (LKS-…).')
      return
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.')
      return
    }
    if (newPassword !== confirmNewPassword) {
      setError('New passwords do not match.')
      return
    }

    setBusy(true)
    try {
      const salt = b64encode(crypto.getRandomValues(new Uint8Array(16)))
      const nextKey = await deriveE2eKey(newPassword, salt, DEFAULT_KDF_ITERATIONS)
      const keyCheck = await makeKeyCheck(nextKey)

      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          identifier: identifier.trim(),
          recoveryKey: recoveryKey.trim(),
          newPassword,
          kdfSalt: salt,
          kdfIterations: DEFAULT_KDF_ITERATIONS,
          keyCheck,
          deviceLabel: detectDeviceLabel()
        })
      })
      const data = (await res.json()) as {
        user?: { id: string }
        error?: { message?: string }
      }
      if (!res.ok || !data.user) {
        throw new Error(data.error?.message || 'Password reset failed.')
      }

      await clearLocalWorkspaceData()
      await persistSessionCryptoKey(data.user.id, nextKey)
      router.push('/app')
      router.refresh()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (mode === 'forgot') {
    return (
      <AuthShell
        footerLink={
          <button
            type="button"
            onClick={() => {
              setMode('signin')
              setError(null)
            }}
            className="font-medium text-[var(--fg-primary)] hover:underline cursor-pointer"
          >
            ← Return to Sign In
          </button>
        }
      >
        <div className="mb-5">
          <h1 className="text-[19px] font-semibold tracking-tight text-[var(--fg-primary)]">
            Reset your password
          </h1>
          <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--fg-secondary)]">
            Enter your username or email along with the Backup Recovery Key issued when you created
            your account.
          </p>
        </div>

        <form onSubmit={handleResetPassword} className="space-y-3.5" noValidate>
          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-[var(--fg-secondary)]">
              Username or email
            </label>
            <input
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="alex or you@domain.com"
              required
              className="h-9.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-[13px] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-[var(--fg-secondary)]">
              Account Recovery Key
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute top-2.75 left-3 h-3.75 w-3.75 text-[var(--fg-muted)]" />
              <input
                type="text"
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value)}
                placeholder="LKS-XXXX-XXXX-XXXX-XXXX"
                required
                className="h-9.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pr-3 pl-9 font-mono text-[12.5px] outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-[var(--fg-secondary)]">
              New password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-2.75 left-3 h-3.75 w-3.75 text-[var(--fg-muted)]" />
              <input
                type={showNewPw ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                required
                className="h-9.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pr-9 pl-9 text-[13px] outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() => setShowNewPw((v) => !v)}
                className="absolute top-2 right-2 rounded p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                {showNewPw ? (
                  <EyeOff className="h-3.75 w-3.75" />
                ) : (
                  <Eye className="h-3.75 w-3.75" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-[var(--fg-secondary)]">
              Confirm new password
            </label>
            <input
              type={showNewPw ? 'text' : 'password'}
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              placeholder="Re-enter new password"
              required
              className="h-9.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 text-[13px] outline-none focus:border-[var(--accent)]"
            />
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2.5 text-[12px] text-[var(--danger)]">
              <AlertCircle className="mt-0.5 h-3.75 w-3.75 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[var(--fg-primary)] text-[13px] font-medium text-[var(--bg-canvas)] transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{busy ? 'Resetting password…' : 'Reset Password & Sign In'}</span>
          </button>
        </form>
      </AuthShell>
    )
  }

  return (
    <AuthShell
      footerLink={
        <>
          Don&apos;t have an account?{' '}
          <Link href="/signup" className="font-medium text-[var(--fg-primary)] hover:underline">
            Create one
          </Link>
        </>
      }
    >
      <div className="mb-5">
        <h1 className="text-[19px] font-semibold tracking-tight text-[var(--fg-primary)]">
          Sign in to Lokos
        </h1>
        <p className="mt-1 text-[13px] text-[var(--fg-secondary)]">
          Welcome back. Pick up where you left off.
        </p>
      </div>

      {expiredSession && !error && (
        <div className="mb-4 rounded-lg border border-[var(--warn)]/40 bg-[var(--warn-soft)] px-3 py-2 text-[12px] text-[var(--warn)]">
          Your session expired. Sign in again to restore your workspace.
        </div>
      )}

      <form onSubmit={handleSignIn} className="space-y-3.5" noValidate>
        <div>
          <label
            htmlFor="signin-identifier"
            className="mb-1.5 block text-[12px] font-medium text-[var(--fg-secondary)]"
          >
            Username or email
          </label>
          <div className="relative">
            <AtSign className="pointer-events-none absolute top-2.75 left-3 h-3.75 w-3.75 text-[var(--fg-muted)]" />
            <input
              id="signin-identifier"
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="alex or you@domain.com"
              autoComplete="username"
              required
              className="h-9.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pr-3 pl-9 text-[13px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none transition-colors focus:border-[var(--accent)]"
            />
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label
              htmlFor="signin-password"
              className="text-[12px] font-medium text-[var(--fg-secondary)]"
            >
              Password
            </label>
            <button
              type="button"
              onClick={() => {
                setMode('forgot')
                setError(null)
              }}
              className="text-[11.5px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:underline cursor-pointer"
            >
              Forgot password?
            </button>
          </div>
          <div className="relative">
            <Lock className="pointer-events-none absolute top-2.75 left-3 h-3.75 w-3.75 text-[var(--fg-muted)]" />
            <input
              id="signin-password"
              type={showPw ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              autoComplete="current-password"
              required
              className="h-9.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pr-9 pl-9 text-[13px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none transition-colors focus:border-[var(--accent)]"
            />
            <button
              type="button"
              aria-label={showPw ? 'Hide password' : 'Show password'}
              onClick={() => setShowPw((v) => !v)}
              className="absolute top-2 right-2 rounded p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              {showPw ? <EyeOff className="h-3.75 w-3.75" /> : <Eye className="h-3.75 w-3.75" />}
            </button>
          </div>
        </div>

        <label className="flex items-center gap-2 pt-0.5 text-[12px] text-[var(--fg-secondary)] cursor-pointer">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
            className="h-3.75 w-3.75 rounded border-[var(--border-strong)] accent-[var(--accent)]"
          />
          <span>Remember me for 30 days</span>
        </label>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2.5 text-[12px] text-[var(--danger)]">
            <AlertCircle className="mt-0.5 h-3.75 w-3.75 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="mt-1 flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[var(--fg-primary)] text-[13px] font-medium text-[var(--bg-canvas)] transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          <span>{busy ? 'Signing in…' : 'Sign In'}</span>
        </button>
      </form>
    </AuthShell>
  )
}
