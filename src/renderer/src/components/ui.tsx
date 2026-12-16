import type { ProviderKind } from '@shared/types'
import clsx from 'clsx'
import {
  useEffect,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes
} from 'react'

/* ============================ Status & Badges ============================ */

export function StatusDot({
  tone = 'muted',
  pulse = false,
  title
}: {
  tone?: 'ok' | 'warn' | 'danger' | 'accent' | 'muted'
  pulse?: boolean
  title?: string
}) {
  const colors: Record<string, string> = {
    ok: 'bg-[var(--ok)]',
    warn: 'bg-[var(--warn)]',
    danger: 'bg-[var(--danger)]',
    accent: 'bg-[var(--accent)]',
    muted: 'bg-[var(--fg-faint)]'
  }
  return (
    <span
      title={title}
      className={clsx(
        'inline-block h-1.75 w-1.75 shrink-0 rounded-full',
        colors[tone],
        pulse && 'animate-pulse'
      )}
    />
  )
}

export function Badge({
  tone = 'neutral',
  children,
  className
}: {
  tone?: 'neutral' | 'accent' | 'violet' | 'ok' | 'warn' | 'danger'
  children: ReactNode
  className?: string
}) {
  const styles: Record<string, string> = {
    neutral: 'bg-[var(--bg-elevated)] text-[var(--fg-secondary)] border-[var(--border-subtle)]',
    accent: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/22',
    violet: 'bg-[var(--violet-soft)] text-[var(--violet)] border-[var(--violet)]/22',
    ok: 'bg-[var(--ok-soft)] text-[var(--ok)] border-[var(--ok)]/22',
    warn: 'bg-[var(--warn-soft)] text-[var(--warn)] border-[var(--warn)]/25',
    danger: 'bg-[var(--danger-soft)] text-[var(--danger)] border-[var(--danger)]/25'
  }
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 rounded-[5px] border px-1.75 py-0.5 text-[11px] leading-tight font-medium tracking-tight select-none',
        styles[tone],
        className
      )}
    >
      {children}
    </span>
  )
}

/* =============================== Buttons =============================== */

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle'
  size?: 'xs' | 'sm' | 'md'
}) {
  const variants: Record<string, string> = {
    primary:
      'bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] border-transparent',
    secondary:
      'bg-[var(--bg-elevated)] text-[var(--fg-primary)] hover:bg-[var(--bg-active)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]',
    subtle:
      'bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-90 border-[var(--accent)]/20',
    ghost:
      'bg-transparent text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] hover:bg-[var(--bg-hover)] border-transparent',
    danger:
      'bg-[var(--danger-soft)] text-[var(--danger)] hover:opacity-90 border-[var(--danger)]/25'
  }
  const sizes: Record<string, string> = {
    xs: 'h-6.5 px-2 text-[11.5px] gap-1 rounded-[5px]',
    sm: 'h-7.5 px-2.5 text-[12px] gap-1.5 rounded-[6px]',
    md: 'h-8.5 px-3 text-[12.5px] gap-1.5 rounded-[7px]'
  }
  return (
    <button
      type="button"
      className={clsx(
        'inline-flex shrink-0 items-center justify-center border font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] disabled:pointer-events-none disabled:opacity-40 cursor-pointer select-none',
        variants[variant],
        sizes[size],
        className
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

export function IconButton({
  active = false,
  size = 'md',
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean
  size?: 'sm' | 'md'
}) {
  return (
    <button
      type="button"
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-[6px] border transition-colors duration-150 focus-visible:outline-1 focus-visible:outline-[var(--accent)] disabled:pointer-events-none disabled:opacity-40 cursor-pointer',
        size === 'sm' ? 'h-6.5 w-6.5' : 'h-7.5 w-7.5',
        active
          ? 'border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-transparent text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]',
        className
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

/* =========================== Form Controls =========================== */

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={clsx(
        'h-8.5 w-full rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.75 text-[12.5px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] focus:border-[var(--border-focus)] focus:outline-none transition-colors duration-150',
        className
      )}
      {...rest}
    />
  )
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={clsx(
        'w-full rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.75 text-[12.5px] leading-relaxed text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] focus:border-[var(--border-focus)] focus:outline-none transition-colors duration-150',
        className
      )}
      {...rest}
    />
  )
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  const hasCustomWidth = Boolean(className && /\bw-/.test(className))
  const hasCustomHeight = Boolean(className && /\bh-/.test(className))
  return (
    <select
      className={clsx(
        !hasCustomHeight && 'h-8.5',
        !hasCustomWidth && 'w-full',
        'rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-[12.5px] text-[var(--fg-primary)] focus:border-[var(--border-focus)] focus:outline-none transition-colors duration-150',
        className
      )}
      {...rest}
    >
      {children}
    </select>
  )
}

export function Switch({
  checked,
  onChange,
  disabled,
  label
}: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  label?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={clsx(
        'relative inline-flex h-4.5 w-8 shrink-0 items-center rounded-full border transition-colors duration-150 cursor-pointer focus-visible:outline-1 focus-visible:outline-[var(--accent)] disabled:opacity-40',
        checked
          ? 'border-transparent bg-[var(--accent)]'
          : 'border-[var(--border-strong)] bg-[var(--bg-active)]'
      )}
    >
      <span
        className={clsx(
          'inline-block h-3 w-3 rounded-full bg-white transition-transform duration-150',
          checked ? 'translate-x-4' : 'translate-x-0.5'
        )}
      />
    </button>
  )
}

/* ======================= Surfaces, Kbd & Tooltips ======================= */

export function Card({
  children,
  className
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={clsx(
        'rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]',
        className
      )}
    >
      {children}
    </div>
  )
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={clsx(
        'inline-flex items-center justify-center rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.25 py-0.25 font-mono text-[10px] leading-none text-[var(--fg-muted)] select-none',
        className
      )}
    >
      {children}
    </kbd>
  )
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={clsx(
        'inline-block h-3.5 w-3.5 animate-spin rounded-full border-[1.75px] border-[var(--border-strong)] border-t-[var(--accent)]',
        className
      )}
    />
  )
}

/** Lightweight hover tooltip used primarily for collapsed icon-only sidebar controls. */
export function Tooltip({
  label,
  shortcut,
  side = 'right',
  disabled = false,
  children
}: {
  label: string
  shortcut?: string
  side?: 'right' | 'bottom'
  disabled?: boolean
  children: ReactNode
}) {
  if (disabled) return <>{children}</>
  return (
    <div className="group/tip relative inline-flex">
      {children}
      <div
        role="tooltip"
        className={clsx(
          'pointer-events-none absolute z-50 hidden items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-popover)] px-2 py-1 text-[11.5px] font-medium text-[var(--fg-primary)] shadow-[var(--shadow-popover)] group-hover/tip:inline-flex',
          side === 'right' && 'top-1/2 left-full ml-2 -translate-y-1/2',
          side === 'bottom' && 'top-full left-1/2 mt-1.5 -translate-x-1/2'
        )}
      >
        <span>{label}</span>
        {shortcut && <Kbd>{shortcut}</Kbd>}
      </div>
    </div>
  )
}

/* ================== Original Geometric Provider Glyphs ================== */

const GLYPH_SPEC: Record<
  ProviderKind | 'auto',
  { short: string; tone: string }
> = {
  auto: { short: '✦', tone: 'text-[var(--violet)] bg-[var(--violet-soft)] border-[var(--violet)]/25' },
  openai: { short: 'OA', tone: 'text-[var(--fg-primary)] bg-[var(--bg-elevated)] border-[var(--border-subtle)]' },
  gemini: { short: 'GM', tone: 'text-[var(--accent)] bg-[var(--accent-soft)] border-[var(--accent)]/25' },
  anthropic: { short: 'CL', tone: 'text-[var(--warn)] bg-[var(--warn-soft)] border-[var(--warn)]/25' },
  openrouter: { short: 'OR', tone: 'text-[var(--violet)] bg-[var(--violet-soft)] border-[var(--violet)]/25' },
  ollama: { short: 'OL', tone: 'text-[var(--ok)] bg-[var(--ok-soft)] border-[var(--ok)]/25' },
  lmstudio: { short: 'LM', tone: 'text-[var(--ok)] bg-[var(--ok-soft)] border-[var(--ok)]/25' },
  'openai-compatible': { short: 'API', tone: 'text-[var(--fg-secondary)] bg-[var(--bg-elevated)] border-[var(--border-subtle)]' }
}

export function ProviderGlyph({
  kind,
  size = 'sm'
}: {
  kind: ProviderKind | 'auto'
  size?: 'xs' | 'sm' | 'md'
}) {
  const spec = GLYPH_SPEC[kind] ?? GLYPH_SPEC['openai-compatible']
  const dims =
    size === 'xs'
      ? 'h-4 w-4 text-[8.5px]'
      : size === 'sm'
        ? 'h-5 w-5 text-[9.5px]'
        : 'h-6.5 w-6.5 text-[10.5px]'
  return (
    <span
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-[5px] border font-mono font-semibold tracking-tighter select-none',
        dims,
        spec.tone
      )}
    >
      {spec.short}
    </span>
  )
}

/** Original Lokos geometric logomark (no proprietary external assets). */
export function LokosMark({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="2"
        y="2"
        width="20"
        height="20"
        rx="5.5"
        className="fill-[var(--bg-elevated)] stroke-[var(--border-strong)]"
        strokeWidth="1.25"
      />
      <path
        d="M8.25 7.25V15.75H15.75"
        className="stroke-[var(--accent)]"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="15.25" cy="8.75" r="2" className="fill-[var(--violet)]" />
    </svg>
  )
}

export function formatRelativeTime(ts: number | null): string {
  if (!ts) return 'Never'
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (sec < 5) return 'just now'
  if (sec < 60) return `${sec}s`
  const min = Math.round(sec / 60)
  if (min < 60) return `${min}m`
  const hr = Math.round(min / 60)
  if (hr < 24) return `${hr}h`
  return new Date(ts).toISOString().slice(0, 10)
}

export function formatElapsedTime(ts: number | null): string {
  if (!ts) return ''
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (sec < 5) return 'just now'
  if (sec < 60) return `${sec}s ago`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const days = Math.floor(hr / 24)
  if (days < 14) return `${days}d ago`
  return new Date(ts).toISOString().slice(0, 10)
}

export function RelativeAge({ timestamp }: { timestamp: number | null }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!timestamp) return
    const id = setInterval(() => setTick((t) => t + 1), 15_000)
    return () => clearInterval(id)
  }, [timestamp])
  if (!timestamp) return null
  return (
    <span title={new Date(timestamp).toLocaleString()}>
      {formatElapsedTime(timestamp)}
    </span>
  )
}
