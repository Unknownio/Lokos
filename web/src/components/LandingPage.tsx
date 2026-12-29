'use client'

import clsx from 'clsx'
import {
  Activity,
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  Code2,
  Columns2,
  Cpu,
  FileText,
  Gauge,
  Globe,
  HardDrive,
  KeyRound,
  Laptop,
  Layers,
  Lock,
  Moon,
  Network,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Zap
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { CloudProviderKind } from '@/lib/provider-types'
import { LokosLogo, ProviderLogo } from './ProviderLogo'

interface PreviewScenario {
  id: string
  promptLabel: string
  userPrompt: string
  primary: {
    providerKind: CloudProviderKind
    providerName: string
    modelName: string
    locality: 'CLOUD' | 'LOCAL'
    ttftMs: number
    totalMs: number
    inTokens: number
    outTokens: number
    tokPerSec: string
    cost: string
    summary: string
    codeLang: string
    code: string
  }
  comparison: {
    providerKind: CloudProviderKind
    providerName: string
    modelName: string
    locality: 'CLOUD' | 'LOCAL'
    ttftMs: number
    totalMs: number
    inTokens: number
    outTokens: number
    tokPerSec: string
    cost: string
    summary: string
    codeLang: string
    code: string
  }
}

const PREVIEW_SCENARIOS: PreviewScenario[] = [
  {
    id: 'ratelimit',
    promptLabel: 'Edge sliding-window limiter',
    userPrompt:
      'Design a zero-race sliding-window rate limiter in TypeScript with atomic token accounting.',
    primary: {
      providerKind: 'anthropic',
      providerName: 'Anthropic',
      modelName: 'claude-sonnet-4-5',
      locality: 'CLOUD',
      ttftMs: 214,
      totalMs: 1180,
      inTokens: 54,
      outTokens: 142,
      tokPerSec: '89.4',
      cost: '$0.0023',
      summary:
        'Use a two-bucket weighted sliding window so burst boundaries cannot double-spend quota without storing per-request timestamps:',
      codeLang: 'typescript',
      code: `export function allowRequest(state: WindowState, limit: number, windowMs: number, now = Date.now()) {
  const bucket = Math.floor(now / windowMs)
  const elapsedRatio = (now % windowMs) / windowMs
  const prevCount = bucket === state.bucket + 1 ? state.current : 0
  const curCount = bucket === state.bucket ? state.current : 0
  const estimated = prevCount * (1 - elapsedRatio) + curCount

  if (estimated >= limit) return { allowed: false, retryAfterMs: Math.ceil((1 - elapsedRatio) * windowMs) }
  return { allowed: true, next: { bucket, current: curCount + 1 } }
}`
    },
    comparison: {
      providerKind: 'lmstudio',
      providerName: 'LM Studio',
      modelName: 'qwen3-coder-32b',
      locality: 'LOCAL',
      ttftMs: 92,
      totalMs: 940,
      inTokens: 54,
      outTokens: 126,
      tokPerSec: '134.0',
      cost: '$0.0000',
      summary:
        'Local token-bucket implementation with monotonic refill and zero external network dependency:',
      codeLang: 'typescript',
      code: `export class TokenBucket {
  private tokens: number
  private lastRefill = performance.now()
  constructor(private readonly capacity: number, private readonly refillPerMs: number) {
    this.tokens = capacity
  }
  take(cost = 1, now = performance.now()): boolean {
    this.tokens = Math.min(this.capacity, this.tokens + (now - this.lastRefill) * this.refillPerMs)
    this.lastRefill = now
    if (this.tokens < cost) return false
    this.tokens -= cost
    return true
  }
}`
    }
  },
  {
    id: 'hybrid-search',
    promptLabel: 'Hybrid SQL + vector ranking',
    userPrompt:
      'Write a Reciprocal Rank Fusion (RRF) query combining full-text BM25 and pgvector cosine similarity.',
    primary: {
      providerKind: 'openai',
      providerName: 'OpenAI',
      modelName: 'gpt-4.1',
      locality: 'CLOUD',
      ttftMs: 185,
      totalMs: 1035,
      inTokens: 48,
      outTokens: 138,
      tokPerSec: '96.2',
      cost: '$0.0014',
      summary:
        'Reciprocal Rank Fusion merges lexical precision and semantic recall without fragile score normalization (`k = 60`):',
      codeLang: 'sql',
      code: `WITH lexical AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY ts_rank_cd(tsv, plainto_tsquery($1)) DESC) AS r
  FROM documents WHERE tsv @@ plainto_tsquery($1) LIMIT 40
),
semantic AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY embedding <=> $2::vector) AS r
  FROM documents ORDER BY embedding <=> $2::vector LIMIT 40
)
SELECT COALESCE(lexical.id, semantic.id) AS doc_id,
       COALESCE(1.0 / (60 + lexical.r), 0) + COALESCE(1.0 / (60 + semantic.r), 0) AS rrf_score
FROM lexical FULL OUTER JOIN semantic USING (id)
ORDER BY rrf_score DESC LIMIT 10;`
    },
    comparison: {
      providerKind: 'gemini',
      providerName: 'Google Gemini',
      modelName: 'gemini-2.5-pro',
      locality: 'CLOUD',
      ttftMs: 240,
      totalMs: 1120,
      inTokens: 48,
      outTokens: 131,
      tokPerSec: '117.0',
      cost: '$0.0013',
      summary:
        'Weight exact identifier hits higher (`0.65`) when queries include symbols or code paths:',
      codeLang: 'sql',
      code: `SELECT d.id, d.title,
       0.65 * COALESCE(1.0 / (60 + l.rank), 0) +
       0.35 * COALESCE(1.0 / (60 + s.rank), 0) AS hybrid_score
FROM documents d
LEFT JOIN lexical_top l ON l.id = d.id
LEFT JOIN semantic_top s ON s.id = d.id
WHERE l.id IS NOT NULL OR s.id IS NOT NULL
ORDER BY hybrid_score DESC LIMIT 10;`
    }
  },
  {
    id: 'react-perf',
    promptLabel: 'Eliminate React fetch waterfalls',
    userPrompt:
      'Refactor sequential client useEffect fetches into parallel abort-safe data loading.',
    primary: {
      providerKind: 'openrouter',
      providerName: 'OpenRouter',
      modelName: 'deepseek/deepseek-r1:free',
      locality: 'CLOUD',
      ttftMs: 168,
      totalMs: 890,
      inTokens: 41,
      outTokens: 119,
      tokPerSec: '110.8',
      cost: '$0.0000',
      summary:
        'Start all independent requests in parallel with a shared `AbortController` so total latency equals the slowest single call instead of the sum:',
      codeLang: 'typescript',
      code: `export async function loadWorkspaceSnapshot(userId: string, signal?: AbortSignal) {
  const [profile, providers, activity] = await Promise.all([
    fetchJson<UserProfile>(\`/api/users/\${userId}\`, { signal }),
    fetchJson<ProviderConfig[]>('/api/providers', { signal }),
    fetchJson<UsageMetrics>('/api/metrics', { signal })
  ])
  return { profile, providers, activity }
}`
    },
    comparison: {
      providerKind: 'ollama',
      providerName: 'Ollama',
      modelName: 'llama3.3:70b',
      locality: 'LOCAL',
      ttftMs: 110,
      totalMs: 1010,
      inTokens: 41,
      outTokens: 112,
      tokPerSec: '101.2',
      cost: '$0.0000',
      summary:
        'Preload on route intent hover so data is already resolved before the component mounts:',
      codeLang: 'typescript',
      code: `const cache = new Map<string, Promise<WorkspaceSnapshot>>()

export function prefetchWorkspace(userId: string) {
  if (!cache.has(userId)) {
    cache.set(userId, loadWorkspaceSnapshot(userId).catch((err) => {
      cache.delete(userId)
      throw err
    }))
  }
  return cache.get(userId)!
}`
    }
  }
]

const FEATURES = [
  {
    icon: Layers,
    badge: 'Unified Thread',
    title: 'Multi-model conversations',
    description:
      'Switch between frontier cloud models and local models mid-conversation while preserving full context, attachments, and markdown formatting.'
  },
  {
    icon: Columns2,
    badge: 'Side-by-Side',
    title: 'Compare multiple AI models simultaneously',
    description:
      'Evaluate reasoning quality, latency, and token cost across models side-by-side before promoting the best response into your active thread.'
  },
  {
    icon: Globe,
    badge: 'Frontier Cloud',
    title: 'Connect OpenAI, Gemini, Anthropic & OpenRouter',
    description:
      'Bring your own API keys for GPT-4.1, o3/o4, Gemini 2.5 Pro, Claude Sonnet/Opus 4.5, and 300+ OpenRouter endpoints including zero-cost free models.'
  },
  {
    icon: HardDrive,
    badge: 'Zero Token Cost',
    title: 'Run local models through Ollama & LM Studio',
    description:
      'Connect self-hosted inference servers on your workstation or private tunnel for $0 inference and complete hardware sovereignty.'
  },
  {
    icon: Network,
    badge: 'OpenAI Standard',
    title: 'Custom API endpoints',
    description:
      'Point Lokos at any OpenAI-compatible HTTP or HTTPS gateway—vLLM, llama.cpp, Groq, Together, DeepSeek, or internal enterprise proxies.'
  },
  {
    icon: Bot,
    badge: 'Desktop App Exclusive',
    title: 'AI agents & coding models (Desktop App)',
    description:
      'Lokos Web is dedicated to fast multi-model chatting—download Lokos Desktop for autonomous AI agents, dedicated coding models, file creation, and terminal tools.'
  },
  {
    icon: FileText,
    badge: 'Context Hub',
    title: 'Document uploads and analysis',
    description:
      'Drop code files, technical specs, images, and structured notes directly into prompts or store reusable reference documents in your personal library.'
  },
  {
    icon: Sparkles,
    badge: 'Smart Selection',
    title: 'Intelligent model routing',
    description:
      'Pin favorite models, filter zero-cost endpoints automatically, and keep per-project system prompts ready for coding, research, and architecture.'
  },
  {
    icon: Gauge,
    badge: 'Nerd Mode',
    title: 'Advanced performance analytics',
    description:
      'Inspect time-to-first-token, tokens/sec throughput, prompt → completion token ratios, context window utilization, and estimated API spend on hover.'
  }
]

const SUPPORTED_PROVIDERS: {
  kind: CloudProviderKind
  name: string
  detail: string
  tag: string
}[] = [
  {
    kind: 'openai',
    name: 'OpenAI',
    detail: 'GPT-4.1, GPT-4o, o3 & o4-mini',
    tag: 'Cloud API'
  },
  {
    kind: 'anthropic',
    name: 'Anthropic',
    detail: 'Claude Opus 4.5, Sonnet 4.5 & Haiku',
    tag: 'Cloud API'
  },
  {
    kind: 'gemini',
    name: 'Google Gemini',
    detail: 'Gemini 2.5 Pro & Flash (1M context)',
    tag: 'Cloud API'
  },
  {
    kind: 'openrouter',
    name: 'OpenRouter',
    detail: '300+ models + $0 :free endpoints',
    tag: 'Unified Router'
  },
  {
    kind: 'ollama',
    name: 'Ollama',
    detail: 'Llama 3.3, Qwen, Gemma & Mistral',
    tag: 'Local / Tunnel'
  },
  {
    kind: 'lmstudio',
    name: 'LM Studio',
    detail: 'GGUF & MLX local developer server',
    tag: 'Local / Tunnel'
  },
  {
    kind: 'openai-compatible',
    name: 'Custom Endpoints',
    detail: 'vLLM, Groq, Together, Tailscale & LAN',
    tag: 'HTTP / HTTPS'
  }
]

const FAQS = [
  {
    q: 'Do I need a separate subscription to use Lokos?',
    a: 'No. Create your Lokos account for free and connect your own provider API keys, free OpenRouter models, or zero-cost local servers running via Ollama, LM Studio, or custom OpenAI-compatible endpoints.'
  },
  {
    q: 'How are my conversations and API keys protected?',
    a: 'Your conversations, custom prompts, documents, and personal preferences are encrypted in your browser with AES-256-GCM before syncing. Provider API keys are encrypted at rest with AES-256-GCM on the server and are never exposed back to client JavaScript.'
  },
  {
    q: 'Can another user ever access my chats, prompts, or provider keys?',
    a: 'Never. Every database query enforces strict user-ID ownership checks tied to an HttpOnly session token, and your synced workspace history is encrypted with a key derived from your account password.'
  },
  {
    q: 'Can I connect local models on my own hardware?',
    a: 'Yes. Connect Ollama, LM Studio, or any OpenAI-compatible server over HTTP or HTTPS. For full local filesystem editing, shell execution, and voice + screen co-pilot agents, you can also install the companion Lokos Desktop app.'
  },
  {
    q: 'What is Nerd Mode?',
    a: 'Nerd Mode is an instant visibility toggle for developers. Lokos continuously records time-to-first-token, total latency, tokens/sec, prompt and completion counts, and estimated cost—keeping the UI distraction-free when off, or revealing metrics on hover when enabled.'
  }
]

export function LandingPage({
  signedInUsername
}: {
  signedInUsername?: string | null
}) {
  const [scenarioIdx, setScenarioIdx] = useState(0)
  const [comparePreview, setComparePreview] = useState(false)
  const [nerdPreview, setNerdPreview] = useState(true)
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const [lightMode, setLightMode] = useState(false)

  useEffect(() => {
    const saved = document.documentElement.getAttribute('data-theme')
    setLightMode(saved === 'light')
  }, [])

  const toggleTheme = () => {
    const nextLight = !lightMode
    setLightMode(nextLight)
    const root = document.documentElement
    root.setAttribute('data-theme', nextLight ? 'light' : 'dark')
    root.classList.toggle('dark', !nextLight)
  }

  const active = PREVIEW_SCENARIOS[scenarioIdx] ?? PREVIEW_SCENARIOS[0]!

  return (
    <div className="relative min-h-[100dvh] w-full overflow-x-hidden bg-[var(--bg-canvas)] text-[var(--fg-primary)] selection:bg-[var(--accent)]/25">
      {/* Subtle architectural grid & restrained top spotlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-[0.35]"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 70% 42% at 50% -8%, rgba(79, 140, 255, 0.16), transparent 70%)'
        }}
      />

      {/* ==================== Top Navigation Bar ==================== */}
      <header className="sticky top-0 z-40 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/82 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <LokosLogo className="h-6 w-6" />
            <span className="text-[15px] font-semibold tracking-tight text-[var(--fg-primary)]">
              Lokos
            </span>
          </Link>

          <nav className="hidden items-center gap-6 text-[13px] text-[var(--fg-secondary)] md:flex">
            <a href="#features" className="transition-colors hover:text-[var(--fg-primary)]">
              Features
            </a>
            <a href="#how-it-works" className="transition-colors hover:text-[var(--fg-primary)]">
              How It Works
            </a>
            <a href="#providers" className="transition-colors hover:text-[var(--fg-primary)]">
              Providers
            </a>
            <a href="#local-ai" className="transition-colors hover:text-[var(--fg-primary)]">
              Local AI
            </a>
            <a href="#security" className="transition-colors hover:text-[var(--fg-primary)]">
              Security
            </a>
            <a href="#faq" className="transition-colors hover:text-[var(--fg-primary)]">
              FAQ
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              {lightMode ? <Moon className="h-3.75 w-3.75" /> : <Sun className="h-3.75 w-3.75" />}
            </button>

            {signedInUsername ? (
              <Link
                href="/app"
                className="inline-flex h-8.5 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 text-[12.5px] font-medium text-[var(--accent-fg)] transition-opacity hover:opacity-92"
              >
                <span>Open Workspace (@{signedInUsername})</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <>
                <Link
                  href="/signin"
                  className="inline-flex h-8.5 items-center rounded-md px-3 text-[13px] font-medium text-[var(--fg-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]"
                >
                  Sign In
                </Link>
                <Link
                  href="/signup"
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-md bg-[var(--fg-primary)] px-3.5 text-[12.5px] font-medium text-[var(--bg-canvas)] transition-opacity hover:opacity-90"
                >
                  <span>Get Started</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="relative z-10">
        {/* ==================== Hero Section ==================== */}
        <section className="mx-auto max-w-6xl px-4 pt-16 pb-20 sm:px-6 sm:pt-24">
          <div className="mx-auto max-w-3xl text-center">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-3 py-1 text-[11.5px] text-[var(--fg-secondary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--ok)]" />
              <span>Cloud + Local Inference · Encrypted Sync · Nerd Telemetry</span>
            </div>

            <h1 className="text-4xl font-semibold tracking-[-0.03em] text-[var(--fg-primary)] sm:text-5xl md:text-[56px] md:leading-[1.08]">
              One workspace. Every AI model.
            </h1>

            <p className="mx-auto mt-5 max-w-2xl text-[15.5px] leading-relaxed text-[var(--fg-secondary)] sm:text-[17px]">
              Bring your favorite AI models together. Compare responses, build workflows, connect
              local models, and experience AI without limits.
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                href={signedInUsername ? '/app' : '/signup'}
                className="inline-flex h-10.5 items-center gap-2 rounded-lg bg-[var(--fg-primary)] px-5 text-[13.5px] font-medium text-[var(--bg-canvas)] transition-opacity hover:opacity-90"
              >
                <span>{signedInUsername ? 'Open Your Workspace' : 'Get Started'}</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/signin"
                className="inline-flex h-10.5 items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 text-[13.5px] font-medium text-[var(--fg-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
              >
                <span>Sign In</span>
              </Link>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[12px] text-[var(--fg-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-[var(--ok)]" />
                OpenAI, Anthropic, Gemini &amp; OpenRouter
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-[var(--ok)]" />
                Ollama, LM Studio &amp; Custom APIs
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-3.5 w-3.5 text-[var(--ok)]" />
                Private per-user accounts
              </span>
            </div>
          </div>

          {/* Interactive Live Workspace Preview */}
          <div className="mt-14">
            <div
              className="overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-sidebar)]"
              style={{
                borderRadius: '14px',
                boxShadow: '0 24px 72px -18px rgba(0, 0, 0, 0.58)'
              }}
            >
              {/* Window Top Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/80 px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1.5 pr-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-[var(--border-strong)]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[var(--border-strong)]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[var(--border-strong)]" />
                  </div>
                  <span className="text-[11.5px] font-medium text-[var(--fg-secondary)]">
                    Interactive Workspace Preview
                  </span>
                </div>

                {/* Scenario Switcher + Mode Toggles */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {PREVIEW_SCENARIOS.map((sc, idx) => (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => setScenarioIdx(idx)}
                      className={clsx(
                        'rounded-md px-2.5 py-1 text-[11.5px] transition-colors cursor-pointer',
                        scenarioIdx === idx
                          ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
                          : 'text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-secondary)]'
                      )}
                    >
                      {sc.promptLabel}
                    </button>
                  ))}

                  <span className="mx-1 hidden h-3.5 w-px bg-[var(--border-subtle)] sm:inline-block" />

                  <button
                    type="button"
                    onClick={() => setComparePreview((v) => !v)}
                    className={clsx(
                      'inline-flex items-center gap-1.25 rounded-md border px-2.25 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                      comparePreview
                        ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--fg-secondary)]'
                    )}
                  >
                    <Columns2 className="h-3 w-3" />
                    <span>Compare</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setNerdPreview((v) => !v)}
                    className={clsx(
                      'inline-flex items-center gap-1.25 rounded-md border px-2.25 py-1 font-mono text-[10.5px] font-medium transition-colors cursor-pointer',
                      nerdPreview
                        ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--fg-muted)]'
                    )}
                  >
                    <Gauge className="h-3 w-3" />
                    <span>NERD {nerdPreview ? 'ON' : 'OFF'}</span>
                  </button>
                </div>
              </div>

              {/* Simulated Workspace Split: Mini Rail + Main Conversation */}
              <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr]">
                {/* Left Sidebar Preview */}
                <div className="hidden flex-col justify-between border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-3 lg:flex">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--fg-primary)]">
                      <span>+ New Chat</span>
                      <kbd className="font-mono text-[10px] text-[var(--fg-muted)]">⌘N</kbd>
                    </div>

                    <div className="space-y-1">
                      <div className="px-2 text-[10px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                        Recent Threads
                      </div>
                      {PREVIEW_SCENARIOS.map((sc, idx) => (
                        <button
                          key={sc.id}
                          type="button"
                          onClick={() => setScenarioIdx(idx)}
                          className={clsx(
                            'flex w-full items-center truncate rounded-md px-2 py-1.5 text-left text-[12px] transition-colors cursor-pointer',
                            scenarioIdx === idx
                              ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
                              : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)]'
                          )}
                        >
                          <span className="truncate">{sc.promptLabel}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2">
                    <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-semibold text-[var(--accent)]">
                      A
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-[11.5px] font-medium text-[var(--fg-primary)]">
                        @alex
                      </div>
                      <div className="truncate text-[10px] text-[var(--fg-muted)]">
                        7 providers active
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Conversation Area */}
                <div className="bg-[var(--bg-canvas)] p-4 sm:p-6">
                  {/* User Prompt Bubble */}
                  <div className="mb-5 flex justify-end">
                    <div className="max-w-xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-user-bubble)] px-4 py-2.5 text-[13.5px] text-[var(--fg-primary)]">
                      {active.userPrompt}
                    </div>
                  </div>

                  {/* Primary + Optional Comparison Response Cards */}
                  <div
                    className={clsx(
                      'grid gap-4',
                      comparePreview ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1'
                    )}
                  >
                    {[active.primary, ...(comparePreview ? [active.comparison] : [])].map(
                      (reply) => (
                        <div
                          key={reply.modelName}
                          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 p-4"
                        >
                          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <ProviderLogo kind={reply.providerKind} className="h-4 w-4" />
                              <span className="text-[12.5px] font-semibold text-[var(--fg-primary)]">
                                {reply.modelName}
                              </span>
                              <span
                                className={clsx(
                                  'rounded px-1.5 py-0.25 font-mono text-[9.5px] font-medium',
                                  reply.locality === 'LOCAL'
                                    ? 'bg-[var(--ok-soft)] text-[var(--ok)]'
                                    : 'bg-[var(--bg-elevated)] text-[var(--fg-muted)]'
                                )}
                              >
                                {reply.locality}
                              </span>
                            </div>

                            {nerdPreview && (
                              <div className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                                {reply.totalMs}ms · TTFT {reply.ttftMs}ms · {reply.inTokens}→
                                {reply.outTokens}t · {reply.tokPerSec} tok/s · {reply.cost}
                              </div>
                            )}
                          </div>

                          <p className="mb-3 text-[13px] leading-relaxed text-[var(--fg-secondary)]">
                            {reply.summary}
                          </p>

                          <div className="overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-code)] p-3">
                            <div className="mb-1.5 flex items-center justify-between font-mono text-[10.5px] text-[var(--fg-muted)]">
                              <span>{reply.codeLang}</span>
                              <span>{reply.providerName}</span>
                            </div>
                            <pre className="font-mono text-[11.5px] leading-relaxed text-[var(--fg-primary)]">
                              <code>{reply.code}</code>
                            </pre>
                          </div>
                        </div>
                      )
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ==================== Supported Providers Strip ==================== */}
        <section
          id="providers"
          className="border-y border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/55 py-14"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mb-8 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
              <div>
                <div className="text-[11px] font-semibold tracking-wider text-[var(--accent)] uppercase">
                  Universal Model Connectivity
                </div>
                <h2 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--fg-primary)]">
                  Every frontier cloud and self-hosted runtime in one place
                </h2>
              </div>
              <p className="max-w-md text-[13px] text-[var(--fg-secondary)]">
                Connect official vendor APIs, unified model routers, or private OpenAI-compatible
                gateways over HTTP and HTTPS.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {SUPPORTED_PROVIDERS.map((p) => (
                <div
                  key={p.name}
                  className="flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 p-4 transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)]">
                    <ProviderLogo kind={p.kind} className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13.5px] font-semibold text-[var(--fg-primary)]">
                        {p.name}
                      </span>
                      <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.25 font-mono text-[9.5px] text-[var(--fg-muted)]">
                        {p.tag}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[12px] text-[var(--fg-secondary)]">{p.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ==================== 9 Core Platform Features ==================== */}
        <section id="features" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="max-w-2xl">
            <div className="text-[11px] font-semibold tracking-wider text-[var(--accent)] uppercase">
              Platform Capabilities
            </div>
            <h2 className="mt-1.5 text-3xl font-semibold tracking-tight text-[var(--fg-primary)]">
              Built for engineers, researchers, and builders
            </h2>
            <p className="mt-3 text-[14.5px] leading-relaxed text-[var(--fg-secondary)]">
              Everything you need to evaluate models, organize technical projects, search live web
              context, and maintain full control over latency and spend.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feat) => {
              const Icon = feat.icon
              return (
                <div
                  key={feat.title}
                  className="group flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-5 transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)]"
                >
                  <div>
                    <div className="mb-4 flex items-center justify-between">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--fg-primary)] transition-colors group-hover:border-[var(--accent)]/40 group-hover:text-[var(--accent)]">
                        <Icon className="h-4.5 w-4.5" />
                      </div>
                      <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.25 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
                        {feat.badge}
                      </span>
                    </div>
                    <h3 className="text-[14.5px] font-semibold text-[var(--fg-primary)]">
                      {feat.title}
                    </h3>
                    <p className="mt-2 text-[13px] leading-relaxed text-[var(--fg-secondary)]">
                      {feat.description}
                    </p>
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {/* ==================== How It Works ==================== */}
        <section
          id="how-it-works"
          className="border-y border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/45 py-20"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <div className="text-[11px] font-semibold tracking-wider text-[var(--accent)] uppercase">
                Workflow
              </div>
              <h2 className="mt-1.5 text-3xl font-semibold tracking-tight text-[var(--fg-primary)]">
                Up and running in under sixty seconds
              </h2>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
              {[
                {
                  step: '01',
                  title: 'Claim your username',
                  body: 'Create your personal account with a unique @username, email, and strong password. Your workspace is provisioned immediately with a default OpenAI-compatible connection.'
                },
                {
                  step: '02',
                  title: 'Connect cloud or local models',
                  body: 'Add API keys for OpenAI, Anthropic, Gemini, or OpenRouter—or point Lokos at your own Ollama, LM Studio, or vLLM server.'
                },
                {
                  step: '03',
                  title: 'Chat, compare, and sync anywhere',
                  body: 'Organize threads into project folders, attach documents, enable live MCP web search, and pick up seamlessly across desktop, tablet, and mobile.'
                }
              ].map((item) => (
                <div
                  key={item.step}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-5"
                >
                  <div className="font-mono text-[12px] font-semibold text-[var(--accent)]">
                    STEP {item.step}
                  </div>
                  <h3 className="mt-2 text-[15.5px] font-semibold text-[var(--fg-primary)]">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-[var(--fg-secondary)]">
                    {item.body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ==================== Local AI + Desktop Companion ==================== */}
        <section id="local-ai" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-2">
            <div>
              <div className="text-[11px] font-semibold tracking-wider text-[var(--ok)] uppercase">
                Local-First Architecture
              </div>
              <h2 className="mt-1.5 text-3xl font-semibold tracking-tight text-[var(--fg-primary)]">
                Run local models with zero per-token cost
              </h2>
              <p className="mt-3 text-[14.5px] leading-relaxed text-[var(--fg-secondary)]">
                Connect your workstation&apos;s Ollama or LM Studio server directly—or expose a
                private gateway over Tailscale or Cloudflare Tunnel—to run open-weight models from
                any browser or phone at $0 inference cost.
              </p>

              <div className="mt-6 space-y-3">
                {[
                  {
                    icon: Cpu,
                    title: 'Native Ollama, LM Studio & OpenAI-compatible discovery',
                    text: 'Automatically lists loaded models, context lengths, and streaming reasoning traces.'
                  },
                  {
                    icon: Laptop,
                    title: 'Companion Lokos Desktop IDE for local codebase building',
                    text: 'Need full filesystem read/write, terminal execution, local stdio MCP tools, and screen + voice co-pilot? Pair your cloud workspace with the native desktop app.'
                  },
                  {
                    icon: Zap,
                    title: 'Real-time streaming throughput telemetry',
                    text: 'Measure exact local GPU tok/s and first-token latency alongside cloud endpoints.'
                  }
                ].map((row) => {
                  const Icon = row.icon
                  return (
                    <div key={row.title} className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ok)]">
                        <Icon className="h-3.75 w-3.75" />
                      </div>
                      <div>
                        <div className="text-[13.5px] font-medium text-[var(--fg-primary)]">
                          {row.title}
                        </div>
                        <p className="text-[12.5px] text-[var(--fg-secondary)]">{row.text}</p>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-5">
              <div className="mb-3 flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
                <div className="flex items-center gap-2 text-[12.5px] font-semibold">
                  <Terminal className="h-4 w-4 text-[var(--ok)]" />
                  <span>Connected Inference Endpoints</span>
                </div>
                <span className="rounded bg-[var(--ok-soft)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--ok)]">
                  ONLINE
                </span>
              </div>

              <div className="space-y-2.5 font-mono text-[12px]">
                {[
                  {
                    kind: 'lmstudio' as CloudProviderKind,
                    name: 'LM Studio Workstation',
                    url: 'https://hello.tail9dbb.ts.net/v1',
                    stat: '134 tok/s · $0'
                  },
                  {
                    kind: 'ollama' as CloudProviderKind,
                    name: 'Ollama GPU Node',
                    url: 'http://gpu-node.example:11434/v1',
                    stat: '101 tok/s · $0'
                  },
                  {
                    kind: 'openrouter' as CloudProviderKind,
                    name: 'OpenRouter Free Tier',
                    url: 'https://openrouter.ai/api/v1',
                    stat: '110 tok/s · $0'
                  },
                  {
                    kind: 'anthropic' as CloudProviderKind,
                    name: 'Anthropic Frontier',
                    url: 'https://api.anthropic.com/v1',
                    stat: '200K ctx · KEY ENCRYPTED'
                  }
                ].map((ep) => (
                  <div
                    key={ep.name}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ProviderLogo kind={ep.kind} className="h-4 w-4 shrink-0" />
                      <div className="min-w-0">
                        <div className="truncate font-sans text-[12.5px] font-medium text-[var(--fg-primary)]">
                          {ep.name}
                        </div>
                        <div className="truncate text-[11px] text-[var(--fg-muted)]">{ep.url}</div>
                      </div>
                    </div>
                    <span className="text-[11px] text-[var(--fg-secondary)]">{ep.stat}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ==================== Privacy & Security ==================== */}
        <section
          id="security"
          className="border-y border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/55 py-20"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <div className="text-[11px] font-semibold tracking-wider text-[var(--accent)] uppercase">
                Security &amp; Isolation
              </div>
              <h2 className="mt-1.5 text-3xl font-semibold tracking-tight text-[var(--fg-primary)]">
                Engineered so your data stays strictly yours
              </h2>
              <p className="mt-3 text-[14.5px] leading-relaxed text-[var(--fg-secondary)]">
                Every account is isolated at both the database layer and the cryptographic layer.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  icon: Lock,
                  title: 'Client-side AES-256-GCM',
                  text: 'Conversations, documents, memory notes, and custom prompts are encrypted in the browser before syncing.'
                },
                {
                  icon: KeyRound,
                  title: 'Server-sealed API keys',
                  text: 'Provider credentials are encrypted at rest with AES-256-GCM and proxied server-side—never sent back to browser scripts.'
                },
                {
                  icon: ShieldCheck,
                  title: 'scrypt + Strict Ownership',
                  text: 'Passwords use memory-hard scrypt hashing, brute-force lockout protection, and strict per-user SQL ownership checks.'
                },
                {
                  icon: Activity,
                  title: 'Active Session Control',
                  text: 'HttpOnly SameSite=Strict session cookies with per-device audit logs and one-click remote session revocation.'
                }
              ].map((card) => {
                const Icon = card.icon
                return (
                  <div
                    key={card.title}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-5"
                  >
                    <Icon className="h-5 w-5 text-[var(--accent)]" />
                    <h3 className="mt-3 text-[14px] font-semibold text-[var(--fg-primary)]">
                      {card.title}
                    </h3>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--fg-secondary)]">
                      {card.text}
                    </p>
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* ==================== FAQ ==================== */}
        <section id="faq" className="mx-auto max-w-3xl px-4 py-20 sm:px-6">
          <div className="text-center">
            <div className="text-[11px] font-semibold tracking-wider text-[var(--accent)] uppercase">
              FAQ
            </div>
            <h2 className="mt-1.5 text-3xl font-semibold tracking-tight text-[var(--fg-primary)]">
              Frequently asked questions
            </h2>
          </div>

          <div className="mt-10 divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45">
            {FAQS.map((item, idx) => {
              const open = openFaq === idx
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    onClick={() => setOpenFaq(open ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-[14px] font-medium text-[var(--fg-primary)] hover:bg-[var(--bg-hover)]/50 cursor-pointer"
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      className={clsx(
                        'h-4 w-4 shrink-0 text-[var(--fg-muted)] transition-transform',
                        open && 'rotate-180'
                      )}
                    />
                  </button>
                  {open && (
                    <div className="px-5 pb-4 text-[13px] leading-relaxed text-[var(--fg-secondary)]">
                      {item.a}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>

        {/* ==================== Final CTA ==================== */}
        <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-6 py-14 text-center sm:px-12">
            <LokosLogo className="mx-auto mb-4 h-9 w-9" />
            <h2 className="text-2xl font-semibold tracking-tight text-[var(--fg-primary)] sm:text-3xl">
              Start building in your personal AI workspace
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-[14px] text-[var(--fg-secondary)]">
              Claim your username, connect cloud and local models in seconds, and keep every
              conversation fast, private, and organized.
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <Link
                href={signedInUsername ? '/app' : '/signup'}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-[var(--fg-primary)] px-5 text-[13.5px] font-medium text-[var(--bg-canvas)] transition-opacity hover:opacity-90"
              >
                <span>{signedInUsername ? 'Open Workspace' : 'Get Started'}</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/signin"
                className="inline-flex h-10 items-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 text-[13.5px] font-medium text-[var(--fg-primary)] transition-colors hover:bg-[var(--bg-elevated)]"
              >
                Sign In
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* ==================== Footer ==================== */}
      <footer className="border-t border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/70 py-12">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-4">
            <div className="col-span-2 sm:col-span-1">
              <div className="flex items-center gap-2">
                <LokosLogo className="h-5 w-5" />
                <span className="text-[14px] font-semibold text-[var(--fg-primary)]">Lokos</span>
              </div>
              <p className="mt-2.5 text-[12px] leading-relaxed text-[var(--fg-muted)]">
                One workspace for every frontier cloud and local AI model.
              </p>
            </div>

            <div>
              <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                Product
              </div>
              <ul className="mt-3 space-y-2 text-[12.5px] text-[var(--fg-secondary)]">
                <li>
                  <a href="#features" className="hover:text-[var(--fg-primary)]">
                    Features
                  </a>
                </li>
                <li>
                  <a href="#providers" className="hover:text-[var(--fg-primary)]">
                    Supported Providers
                  </a>
                </li>
                <li>
                  <a href="#local-ai" className="hover:text-[var(--fg-primary)]">
                    Local AI
                  </a>
                </li>
                <li>
                  <a
                    href="https://github.com/Unknownio/Lokos/releases"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 hover:text-[var(--fg-primary)]"
                  >
                    <Code2 className="h-3.25 w-3.25" />
                    <span>Desktop App</span>
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                Account
              </div>
              <ul className="mt-3 space-y-2 text-[12.5px] text-[var(--fg-secondary)]">
                <li>
                  <Link href="/signup" className="hover:text-[var(--fg-primary)]">
                    Create Account
                  </Link>
                </li>
                <li>
                  <Link href="/signin" className="hover:text-[var(--fg-primary)]">
                    Sign In
                  </Link>
                </li>
                <li>
                  <Link href="/app" className="hover:text-[var(--fg-primary)]">
                    AI Workspace
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                Legal &amp; Security
              </div>
              <ul className="mt-3 space-y-2 text-[12.5px] text-[var(--fg-secondary)]">
                <li>
                  <a href="#security" className="hover:text-[var(--fg-primary)]">
                    Security Architecture
                  </a>
                </li>
                <li>
                  <Link href="/privacy" className="hover:text-[var(--fg-primary)]">
                    Privacy Policy
                  </Link>
                </li>
                <li>
                  <Link href="/terms" className="hover:text-[var(--fg-primary)]">
                    Terms of Service
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-col items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-6 text-[11.5px] text-[var(--fg-muted)] sm:flex-row">
            <span>© {new Date().getFullYear()} Lokos. All rights reserved.</span>
            <span>Engineered for high-output AI workflows.</span>
          </div>
        </div>
      </footer>
    </div>
  )
}
