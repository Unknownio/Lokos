'use client'

import clsx from 'clsx'
import { BarChart3 } from 'lucide-react'
import { useState } from 'react'
import type { DashboardDateRange } from '@/lib/client-vault'
import {
  formatCompactTokens,
  formatEstimatedUsd,
  type WorkspaceAnalyticsSummary
} from '@/lib/workspace-analytics'
import { ProviderLogo } from './ProviderLogo'

const DATE_RANGE_OPTIONS: { id: DashboardDateRange; label: string }[] = [
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: 'all', label: 'All' }
]

export function DateRangeSegmentedControl({
  value,
  onChange
}: {
  value: DashboardDateRange
  onChange: (next: DashboardDateRange) => void
}) {
  return (
    <div
      role="group"
      aria-label="Analytics date range"
      className="inline-flex items-center border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5"
      style={{ borderRadius: 'var(--radius-sm)' }}
    >
      {DATE_RANGE_OPTIONS.map((opt) => {
        const active = value === opt.id
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            className={clsx(
              'px-2 py-0.75 text-[11px] font-medium transition-colors cursor-pointer',
              active
                ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                : 'text-[var(--fg-muted)] hover:text-[var(--fg-secondary)]'
            )}
            style={{ borderRadius: 'calc(var(--radius-sm) - 2px)' }}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function InteractiveUsageCharts({
  analytics,
  nerdMode,
  compact = false
}: {
  analytics: WorkspaceAnalyticsSummary
  nerdMode: boolean
  compact?: boolean
}) {
  const [hoverMsgIdx, setHoverMsgIdx] = useState<number | null>(null)
  const [hoverTokIdx, setHoverTokIdx] = useState<number | null>(null)
  const [hoverLatIdx, setHoverLatIdx] = useState<number | null>(null)

  const series = analytics.dailySeries
  const maxDailyMessages = Math.max(
    1,
    ...series.map((d) => d.userMessages + d.assistantMessages)
  )
  const maxDailyTokens = Math.max(1, ...series.map((d) => d.totalTokens))
  const latencyPoints = series
    .map((d, idx) => ({ idx, ...d }))
    .filter((d): d is typeof d & { avgLatencyMs: number } => d.avgLatencyMs !== null)
  const maxLatencyMs = Math.max(100, ...latencyPoints.map((p) => p.avgLatencyMs))

  const hasMessagesSeries = series.some((d) => d.userMessages > 0 || d.assistantMessages > 0)
  const hasTokenSeries = series.some((d) => d.totalTokens > 0)
  const totalModelRequests = Math.max(
    1,
    analytics.modelBreakdown.reduce((acc, m) => acc + m.requests, 0)
  )
  const maxProviderSpendOrTokens = Math.max(
    0.0001,
    ...analytics.providerSpending.map((p) =>
      analytics.totalEstimatedCostUsd > 0 ? p.estimatedCostUsd : p.totalTokens
    )
  )

  return (
    <div className={clsx('grid grid-cols-1 gap-3.5', compact ? 'lg:grid-cols-2' : 'lg:grid-cols-3')}>
      {/* 1. Messages Per Day */}
      <div
        className="flex flex-col justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4"
        style={{ borderRadius: 'var(--radius-lg)' }}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-semibold text-[var(--fg-primary)]">
              Messages per Day
            </div>
            <div className="text-[11px] text-[var(--fg-muted)]">
              {analytics.userMessagesSent.toLocaleString()} sent ·{' '}
              {analytics.assistantResponses.toLocaleString()} AI replies
            </div>
          </div>
          {hoverMsgIdx !== null && series[hoverMsgIdx] && (
            <div className="rounded border border-[var(--border-strong)] bg-[var(--bg-popover)] px-2 py-0.75 font-mono text-[10.5px] text-[var(--fg-primary)]">
              {series[hoverMsgIdx]!.label}: {series[hoverMsgIdx]!.userMessages} sent /{' '}
              {series[hoverMsgIdx]!.assistantMessages} AI
            </div>
          )}
        </div>

        {!hasMessagesSeries ? (
          <EmptyChartState label="Send a message to start recording daily activity." />
        ) : (
          <div>
            <div className="flex h-32 items-end gap-1 pt-2">
              {series.map((bucket, idx) => {
                const total = bucket.userMessages + bucket.assistantMessages
                const pct = Math.max(total > 0 ? 7 : 2, Math.round((total / maxDailyMessages) * 100))
                const userPct =
                  total > 0 ? Math.round((bucket.userMessages / total) * 100) : 0
                const isHover = hoverMsgIdx === idx
                return (
                  <div
                    key={bucket.dateKey}
                    onMouseEnter={() => setHoverMsgIdx(idx)}
                    onMouseLeave={() => setHoverMsgIdx(null)}
                    className="group relative flex h-full flex-1 flex-col justify-end cursor-pointer"
                  >
                    <div
                      style={{ height: `${pct}%` }}
                      className={clsx(
                        'flex w-full flex-col justify-end overflow-hidden rounded-t transition-opacity',
                        total === 0
                          ? 'bg-[var(--border-hairline)]'
                          : isHover
                            ? 'bg-[var(--accent)] opacity-100'
                            : 'bg-[var(--accent)]/65 opacity-90'
                      )}
                    >
                      {total > 0 && (
                        <div
                          style={{ height: `${userPct}%` }}
                          className="w-full bg-[var(--fg-primary)]/35"
                        />
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--fg-muted)]">
              <span>{series[0]?.label}</span>
              <span>{series[Math.floor(series.length / 2)]?.label}</span>
              <span>{series[series.length - 1]?.label}</span>
            </div>
          </div>
        )}
      </div>

      {/* 2. Token Consumption Over Time (Input vs Output) */}
      <div
        className="flex flex-col justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4"
        style={{ borderRadius: 'var(--radius-lg)' }}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-semibold text-[var(--fg-primary)]">
              Token Consumption (Input vs Output)
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[var(--fg-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-[var(--accent)]" />
                In: {formatCompactTokens(analytics.inputTokens)}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-emerald-400" />
                Out: {formatCompactTokens(analytics.outputTokens)}
              </span>
            </div>
          </div>
          {hoverTokIdx !== null && series[hoverTokIdx] && (
            <div className="rounded border border-[var(--border-strong)] bg-[var(--bg-popover)] px-2 py-0.75 font-mono text-[10.5px] text-[var(--fg-primary)]">
              {series[hoverTokIdx]!.label}: {formatCompactTokens(series[hoverTokIdx]!.inputTokens)}→
              {formatCompactTokens(series[hoverTokIdx]!.outputTokens)}
            </div>
          )}
        </div>

        {!hasTokenSeries ? (
          <EmptyChartState label="No token consumption recorded in this window." />
        ) : (
          <div>
            <div className="flex h-32 items-end gap-1 pt-2">
              {series.map((bucket, idx) => {
                const pct = Math.max(
                  bucket.totalTokens > 0 ? 7 : 2,
                  Math.round((bucket.totalTokens / maxDailyTokens) * 100)
                )
                const outShare =
                  bucket.totalTokens > 0
                    ? Math.round((bucket.outputTokens / bucket.totalTokens) * 100)
                    : 0
                const isHover = hoverTokIdx === idx
                return (
                  <div
                    key={bucket.dateKey}
                    onMouseEnter={() => setHoverTokIdx(idx)}
                    onMouseLeave={() => setHoverTokIdx(null)}
                    className="flex h-full flex-1 flex-col justify-end cursor-pointer"
                  >
                    <div
                      style={{ height: `${pct}%` }}
                      className={clsx(
                        'flex w-full flex-col justify-between overflow-hidden rounded-t transition-transform',
                        bucket.totalTokens === 0
                          ? 'bg-[var(--border-hairline)]'
                          : 'bg-[var(--accent)]/75',
                        isHover && 'ring-1 ring-[var(--fg-primary)]/50'
                      )}
                    >
                      {bucket.totalTokens > 0 && (
                        <div
                          style={{ height: `${outShare}%` }}
                          className="w-full bg-emerald-400/85"
                        />
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--fg-muted)]">
              <span>{series[0]?.label}</span>
              <span>{series[Math.floor(series.length / 2)]?.label}</span>
              <span>{series[series.length - 1]?.label}</span>
            </div>
          </div>
        )}
      </div>

      {/* 3. Response-Time Trends (SVG Line + Hover Nodes) */}
      <div
        className="flex flex-col justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4"
        style={{ borderRadius: 'var(--radius-lg)' }}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-semibold text-[var(--fg-primary)]">
              Response-Time Trends
            </div>
            <div className="text-[11px] text-[var(--fg-muted)]">
              {analytics.avgLatencyMs !== null ? (
                <>
                  Avg {analytics.avgLatencyMs.toLocaleString()} ms
                  {nerdMode && analytics.avgFirstTokenMs !== null
                    ? ` · TTFT ${analytics.avgFirstTokenMs} ms`
                    : ''}
                </>
              ) : (
                'Measured generation latency'
              )}
            </div>
          </div>
          {hoverLatIdx !== null && series[hoverLatIdx]?.avgLatencyMs != null && (
            <div className="rounded border border-[var(--border-strong)] bg-[var(--bg-popover)] px-2 py-0.75 font-mono text-[10.5px] text-[var(--fg-primary)]">
              {series[hoverLatIdx]!.label}: {series[hoverLatIdx]!.avgLatencyMs} ms
              {nerdMode && series[hoverLatIdx]!.avgFirstTokenMs != null
                ? ` (TTFT ${series[hoverLatIdx]!.avgFirstTokenMs}ms)`
                : ''}
            </div>
          )}
        </div>

        {latencyPoints.length === 0 ? (
          <EmptyChartState label="Latency trends appear after your first AI response." />
        ) : (
          <div>
            <svg
              viewBox="0 0 300 110"
              className="h-32 w-full overflow-visible"
              aria-label="Response time trend chart"
            >
              <line
                x1="0"
                y1="100"
                x2="300"
                y2="100"
                stroke="var(--border-hairline)"
                strokeWidth="1"
              />
              <line
                x1="0"
                y1="52"
                x2="300"
                y2="52"
                stroke="var(--border-hairline)"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              {latencyPoints.length > 1 && (
                <polyline
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={latencyPoints
                    .map((p) => {
                      const x =
                        series.length > 1
                          ? (p.idx / (series.length - 1)) * 290 + 5
                          : 150
                      const y = 96 - (p.avgLatencyMs / maxLatencyMs) * 82
                      return `${x.toFixed(1)},${y.toFixed(1)}`
                    })
                    .join(' ')}
                />
              )}
              {latencyPoints.map((p) => {
                const x =
                  series.length > 1 ? (p.idx / (series.length - 1)) * 290 + 5 : 150
                const y = 96 - (p.avgLatencyMs / maxLatencyMs) * 82
                const active = hoverLatIdx === p.idx
                return (
                  <g
                    key={p.dateKey}
                    onMouseEnter={() => setHoverLatIdx(p.idx)}
                    onMouseLeave={() => setHoverLatIdx(null)}
                    className="cursor-pointer"
                  >
                    <circle cx={x} cy={y} r={11} fill="transparent" />
                    <circle
                      cx={x}
                      cy={y}
                      r={active ? 4.5 : 3}
                      fill="var(--accent)"
                      stroke="var(--bg-canvas)"
                      strokeWidth="1.5"
                    />
                  </g>
                )
              })}
            </svg>
            <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--fg-muted)]">
              <span>{series[0]?.label}</span>
              <span>Peak: {maxLatencyMs.toLocaleString()} ms</span>
              <span>{series[series.length - 1]?.label}</span>
            </div>
          </div>
        )}
      </div>

      {/* 4. Estimated API Spending by Provider */}
      <div
        className="flex flex-col justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4"
        style={{ borderRadius: 'var(--radius-lg)' }}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-semibold text-[var(--fg-primary)]">
              Estimated Spending by Provider
            </div>
            <div className="text-[11px] text-[var(--fg-muted)]">
              Est. token pricing · Local models strictly $0.00
            </div>
          </div>
          <span className="font-mono text-[12px] font-semibold text-[var(--fg-primary)]">
            {formatEstimatedUsd(analytics.totalEstimatedCostUsd)}
          </span>
        </div>

        {analytics.providerSpending.length === 0 ? (
          <EmptyChartState label="No provider usage recorded yet." />
        ) : (
          <div className="space-y-2.5">
            {analytics.providerSpending.slice(0, 5).map((p) => {
              const metric =
                analytics.totalEstimatedCostUsd > 0 ? p.estimatedCostUsd : p.totalTokens
              const barPct = Math.max(4, Math.round((metric / maxProviderSpendOrTokens) * 100))
              return (
                <div key={p.providerKey} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--fg-primary)]">
                      <ProviderLogo kind={p.providerKind} className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{p.providerName}</span>
                      {p.locality === 'local' && (
                        <span className="rounded bg-emerald-500/15 px-1.25 py-0.25 font-mono text-[9.5px] text-emerald-400">
                          LOCAL · $0
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-[var(--fg-secondary)]">
                      {p.locality === 'local'
                        ? `$0.00 (${formatCompactTokens(p.totalTokens)} tok)`
                        : `${formatEstimatedUsd(p.estimatedCostUsd)} · ${formatCompactTokens(
                            p.totalTokens
                          )} tok`}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      style={{ width: `${barPct}%` }}
                      className={clsx(
                        'h-full rounded-full',
                        p.locality === 'local' ? 'bg-emerald-400/80' : 'bg-[var(--accent)]'
                      )}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* 5. Model Usage Distribution */}
      <div
        className={clsx(
          'flex flex-col justify-between border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 p-4',
          !compact && 'lg:col-span-2'
        )}
        style={{ borderRadius: 'var(--radius-lg)' }}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-semibold text-[var(--fg-primary)]">
              Model Usage Distribution
            </div>
            <div className="text-[11px] text-[var(--fg-muted)]">
              Share of responses across {analytics.distinctModelsUsed} active{' '}
              {analytics.distinctModelsUsed === 1 ? 'model' : 'models'}
            </div>
          </div>
        </div>

        {analytics.modelBreakdown.length === 0 ? (
          <EmptyChartState label="Model distribution populates as you chat or compare models." />
        ) : (
          <div className="space-y-2.5">
            {analytics.modelBreakdown.slice(0, 5).map((m) => {
              const sharePct = Math.round((m.requests / totalModelRequests) * 100)
              return (
                <div key={m.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <ProviderLogo kind={m.providerKind} className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate font-medium text-[var(--fg-primary)]">
                        {m.modelId}
                      </span>
                      <span className="hidden truncate text-[10.5px] text-[var(--fg-muted)] sm:inline">
                        ({m.providerName})
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-[var(--fg-secondary)]">
                      {m.requests} {m.requests === 1 ? 'reply' : 'replies'} ({sharePct}%)
                      {nerdMode && m.avgTokensPerSec
                        ? ` · ${m.avgTokensPerSec} tok/s`
                        : ''}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      style={{ width: `${Math.max(4, sharePct)}%` }}
                      className="h-full rounded-full bg-[var(--accent)]"
                    />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function EmptyChartState({ label }: { label: string }) {
  return (
    <div className="flex h-32 flex-col items-center justify-center rounded border border-dashed border-[var(--border-hairline)] px-3 text-center text-[11.5px] text-[var(--fg-muted)]">
      <BarChart3 className="mb-1.5 h-4 w-4 opacity-45" />
      <span>{label}</span>
    </div>
  )
}
