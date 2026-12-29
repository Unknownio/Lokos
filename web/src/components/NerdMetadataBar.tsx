'use client'

import clsx from 'clsx'
import { ChevronDown, ChevronRight, Cpu, Gauge, Terminal } from 'lucide-react'
import { useState } from 'react'
import type { MessageItem } from '@/lib/client-vault'

function formatCost(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || usd === 0) return '$0.00'
  if (usd < 0.01) return `$${usd.toFixed(5)}`
  return `$${usd.toFixed(3)}`
}

function formatContextWindow(ctx: number | null | undefined): string {
  if (!ctx || ctx <= 0) return ''
  if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`
  return `${Math.round(ctx / 1000)}K`
}

/**
 * Always-mounted Nerd Mode technical telemetry bar.
 * - Internally mounted and populated on every AI response regardless of toggle state.
 * - When `nerdMode` is OFF: hidden via CSS visibility/opacity (`aria-hidden="true"`).
 * - When `nerdMode` is ON: revealed ONLY on hover over the parent `.group/ai-msg` container
 *   (or when tapped on touch devices via `touchActive`).
 */
export function NerdMetadataBar({
  message,
  nerdMode,
  debugMode,
  touchActive
}: {
  message: MessageItem
  nerdMode: boolean
  debugMode: boolean
  touchActive: boolean
}) {
  const [detailsOpen, setDetailsOpen] = useState(false)

  const latencyMs = message.latencyMs ?? 0
  const ttftMs = message.firstTokenMs ?? null
  const inTok = message.inputTokens ?? 0
  const outTok = message.outputTokens ?? 0
  const totalTok = inTok + outTok
  const genDurationSec =
    latencyMs > 0 ? Math.max(0.05, (latencyMs - (ttftMs ?? 0)) / 1000) : 0
  const tokPerSec =
    outTok > 0 && genDurationSec > 0 ? (outTok / genDurationSec).toFixed(1) : null

  const ctxLimit = message.contextWindow ?? null
  const ctxPct =
    ctxLimit && ctxLimit > 0 && totalTok > 0
      ? Math.min(100, (totalTok / ctxLimit) * 100)
      : null

  return (
    <div
      data-nerd-mounted="true"
      data-nerd-enabled={nerdMode ? 'true' : 'false'}
      aria-hidden={!nerdMode}
      className={clsx(
        'transition-opacity duration-150',
        !nerdMode
          ? 'pointer-events-none invisible h-0 overflow-hidden opacity-0 select-none'
          : clsx(
              'mt-1.5 pt-1',
              touchActive || detailsOpen
                ? 'opacity-100'
                : 'opacity-0 group-hover/ai-msg:opacity-100 focus-within:opacity-100'
            )
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-[var(--fg-muted)]">
        {/* Core compact telemetry signature: e.g. 2162ms · 29→10t · $0.00 */}
        <span className="inline-flex items-center gap-1 text-[var(--fg-secondary)]">
          <Gauge className="h-3 w-3 text-[var(--accent)]" />
          <span>{latencyMs}ms</span>
        </span>

        <span>·</span>
        <span>
          {inTok}→{outTok}t
        </span>

        <span>·</span>
        <span>{formatCost(message.estimatedCostUsd)}</span>

        {tokPerSec && (
          <>
            <span>·</span>
            <span>{tokPerSec} tok/s</span>
          </>
        )}

        {ttftMs !== null && (
          <>
            <span>·</span>
            <span title="Time to first token">TTFT {ttftMs}ms</span>
          </>
        )}

        {message.modelId && (
          <>
            <span>·</span>
            <span className="inline-flex items-center gap-1 truncate max-w-[220px]">
              <Cpu className="h-2.75 w-2.75 shrink-0" />
              {message.providerName ? `${message.providerName} / ` : ''}
              {message.modelId}
            </span>
          </>
        )}

        {ctxPct !== null && ctxLimit && (
          <>
            <span>·</span>
            <span title={`${totalTok.toLocaleString()} / ${ctxLimit.toLocaleString()} tokens`}>
              {ctxPct < 0.1 ? '<0.1' : ctxPct.toFixed(1)}% of {formatContextWindow(ctxLimit)} ctx
            </span>
          </>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            setDetailsOpen((v) => !v)
          }}
          className="ml-auto inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
        >
          <Terminal className="h-2.75 w-2.75" />
          <span>Inspect</span>
          {detailsOpen || debugMode ? (
            <ChevronDown className="h-2.75 w-2.75" />
          ) : (
            <ChevronRight className="h-2.75 w-2.75" />
          )}
        </button>
      </div>

      {(detailsOpen || debugMode) && (
        <div
          className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)]/70 px-3 py-2 font-mono text-[10.5px] text-[var(--fg-secondary)] sm:grid-cols-4"
          style={{ borderRadius: 'var(--radius-sm)' }}
        >
          <div>
            <span className="text-[var(--fg-muted)]">Request ID: </span>
            <span>{message.requestId ?? message.id.slice(0, 14)}</span>
          </div>
          <div>
            <span className="text-[var(--fg-muted)]">Provider: </span>
            <span>{message.providerName ?? message.providerKind ?? 'cloud'}</span>
          </div>
          <div>
            <span className="text-[var(--fg-muted)]">Mode: </span>
            <span>{message.streamed !== false ? 'SSE Stream' : 'Batch JSON'}</span>
          </div>
          <div>
            <span className="text-[var(--fg-muted)]">Temp: </span>
            <span>{message.temperature ?? 0.7}</span>
          </div>
          <div>
            <span className="text-[var(--fg-muted)]">Prompt tokens: </span>
            <span>{inTok.toLocaleString()}</span>
          </div>
          <div>
            <span className="text-[var(--fg-muted)]">Completion tokens: </span>
            <span>{outTok.toLocaleString()}</span>
          </div>
          <div>
            <span className="text-[var(--fg-muted)]">Web MCP: </span>
            <span>{message.usedMcpSearch ? 'Triggered' : 'Idle'}</span>
          </div>
          <div>
            <span className="text-[var(--fg-muted)]">Timestamp: </span>
            <span>{new Date(message.createdAt).toLocaleTimeString()}</span>
          </div>
        </div>
      )}
    </div>
  )
}
