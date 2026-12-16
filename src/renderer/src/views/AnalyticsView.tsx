import { formatUsd } from '@shared/model-pricing'
import type { AnalyticsSummaryDTO } from '@shared/types'
import clsx from 'clsx'
import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, StatusDot, formatRelativeTime } from '../components/ui'
import { ipcInvoke } from '../lib/ipc-client'
import { useAppStore } from '../store/app-store'

const EMPTY_SUMMARY: AnalyticsSummaryDTO = {
  totalRequests: 0,
  failedRequests: 0,
  localRequests: 0,
  cloudRequests: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  avgLatencyMs: null,
  localTrackedCostUsd: 0,
  providerBilledUsd: null,
  effectiveTotalCostUsd: 0,
  providerBilling: [],
  bySource: {
    chatCostUsd: 0,
    chatCalls: 0,
    agentsCostUsd: 0,
    agentsCalls: 0,
    arenaCostUsd: 0,
    arenaCalls: 0,
    backgroundCostUsd: 0,
    backgroundCalls: 0
  },
  modelRows: []
}

export function AnalyticsView() {
  const providers = useAppStore((s) => s.providers)
  const conversations = useAppStore((s) => s.conversations)
  const comparisonRuns = useAppStore((s) => s.comparisonRuns)
  const agentRuns = useAppStore((s) => s.agentRuns)
  const activity = useAppStore((s) => s.activity)

  const [summary, setSummary] = useState<AnalyticsSummaryDTO>(EMPTY_SUMMARY)
  const [refreshing, setRefreshing] = useState(false)

  const loadSummary = useCallback(async (refreshBilling = false) => {
    if (refreshBilling) setRefreshing(true)
    try {
      const res = await ipcInvoke('analytics:summary', { refreshBilling })
      setSummary(res)
    } catch {
      // keep previous summary on transient error
    } finally {
      if (refreshBilling) setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadSummary(false)
  }, [loadSummary, conversations.length, comparisonRuns.length, agentRuns.length, activity.length])

  const localPct =
    summary.totalRequests > 0
      ? Math.round((summary.localRequests / summary.totalRequests) * 100)
      : 0
  const maxModelCount = Math.max(1, ...summary.modelRows.map((r) => r.count))

  return (
    <div className="mx-auto max-w-[1160px] space-y-6 p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[16px] font-semibold tracking-tight">
            Usage, Billing &amp; Performance Telemetry
          </h1>
          <p className="text-[12.5px] text-[var(--fg-muted)]">
            Aggregates every AI Chat turn, multi-step Agent run, Model Arena comparison, and background job — plus live verified provider billing where supported.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="font-mono text-[11px] text-[var(--fg-muted)]">
            {providers.length} configured provider{providers.length === 1 ? '' : 's'}
          </span>
          <Button
            size="xs"
            variant="secondary"
            disabled={refreshing}
            onClick={() => void loadSummary(true)}
          >
            <RefreshCw className={clsx('h-3 w-3', refreshing && 'animate-spin')} />
            Sync Cost &amp; Billing
          </Button>
        </div>
      </div>

      {/* Top Numerical Strip */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[9px] border border-[var(--border-subtle)] bg-[var(--border-hairline)] sm:grid-cols-5">
        <MetricCell
          label="Total Generations"
          value={String(summary.totalRequests)}
          sub={`${summary.failedRequests} failed`}
        />
        <MetricCell
          label="Tokens (In / Out)"
          value={(summary.totalInputTokens + summary.totalOutputTokens).toLocaleString()}
          sub={`${summary.totalInputTokens.toLocaleString()} → ${summary.totalOutputTokens.toLocaleString()}`}
        />
        <MetricCell
          label="Avg Response Time"
          value={summary.avgLatencyMs !== null ? `${summary.avgLatencyMs} ms` : '—'}
          sub="completed calls"
        />
        <MetricCell
          label="Estimated API Cost"
          value={formatUsd(summary.effectiveTotalCostUsd)}
          sub={
            summary.providerBilledUsd !== null
              ? `verified key spend (${formatUsd(summary.localTrackedCostUsd)} local)`
              : 'chat + agents + arena'
          }
        />
        <MetricCell
          label="Local vs. Cloud"
          value={summary.totalRequests > 0 ? `${localPct}% Local` : '—'}
          sub={`${summary.localRequests} local · ${summary.cloudRequests} cloud`}
        />
      </div>

      {/* Verified Provider Key Billing (e.g. OpenRouter real account spend) */}
      {summary.providerBilling.length > 0 && (
        <div className="space-y-2.5 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-[var(--fg-primary)]">
              Verified Provider Account Spend
            </span>
            <Badge tone="accent">Live API Key Balance</Badge>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {summary.providerBilling.map((b) => (
              <div
                key={b.configId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3.5 py-2.5 text-[12px]"
              >
                <div>
                  <div className="font-medium text-[var(--fg-primary)]">{b.providerName}</div>
                  <div className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                    {b.usageDailyUsd !== null ? `Today ${formatUsd(b.usageDailyUsd)}` : ''}
                    {b.usageMonthlyUsd !== null ? ` · Month ${formatUsd(b.usageMonthlyUsd)}` : ''}
                    {b.limitRemainingUsd !== null
                      ? ` · Remaining ${formatUsd(b.limitRemainingUsd)}`
                      : b.limitUsd === null
                        ? ' · No credit cap'
                        : ''}
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="text-[15px] font-semibold text-[var(--fg-primary)] tabular-nums">
                    {formatUsd(b.usageUsd)}
                  </div>
                  <div className="text-[10px] text-[var(--fg-muted)]">total billed</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Workspace Cost Breakdown */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <WorkspaceCostCard
          title="AI Chat"
          calls={summary.bySource.chatCalls}
          costUsd={summary.bySource.chatCostUsd}
        />
        <WorkspaceCostCard
          title="Autonomous Agents"
          calls={summary.bySource.agentsCalls}
          costUsd={summary.bySource.agentsCostUsd}
        />
        <WorkspaceCostCard
          title="Model Arena"
          calls={summary.bySource.arenaCalls}
          costUsd={summary.bySource.arenaCostUsd}
        />
        <WorkspaceCostCard
          title="Background (Map / Memory)"
          calls={summary.bySource.backgroundCalls}
          costUsd={summary.bySource.backgroundCostUsd}
        />
      </div>

      {/* Local vs Cloud Split Bar */}
      {summary.totalRequests > 0 && (
        <div className="space-y-2 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-medium">Execution Locality Distribution</span>
            <span className="font-mono text-[11px] text-[var(--fg-muted)] tabular-nums">
              {summary.localRequests} local / {summary.cloudRequests} cloud
            </span>
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
            <div
              style={{ width: `${localPct}%` }}
              className="bg-[var(--ok)] transition-all"
            />
            <div
              style={{ width: `${100 - localPct}%` }}
              className="bg-[var(--accent)] transition-all"
            />
          </div>
        </div>
      )}

      {/* Two-column breakdown: Model Usage + Request Audit History */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
        <div className="overflow-hidden rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:col-span-3">
          <div className="border-b border-[var(--border-hairline)] px-4 py-2.5 text-[12.5px] font-medium">
            Model Usage, Cost &amp; Latency Distribution
          </div>
          {summary.modelRows.length === 0 ? (
            <p className="px-4 py-8 text-center text-[12px] text-[var(--fg-muted)]">
              No model generations recorded yet. Start a conversation, Agent task, or Model Arena run to populate telemetry.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {summary.modelRows.map((row) => {
                const totalTok = row.inputTokens + row.outputTokens
                return (
                  <div
                    key={`${row.providerName}::${row.modelId}`}
                    className="space-y-1.5 px-4 py-2.5 text-[12px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-mono font-medium text-[var(--fg-primary)]">
                          {row.modelId}
                        </span>
                        <span className="truncate text-[11px] text-[var(--fg-muted)]">
                          {row.providerName}
                        </span>
                        <Badge tone={row.locality === 'local' ? 'ok' : 'accent'}>
                          {row.locality}
                        </Badge>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-[var(--fg-secondary)] tabular-nums">
                        {row.count} req · {totalTok.toLocaleString()} tok ·{' '}
                        <strong className="text-[var(--fg-primary)]">
                          {formatUsd(row.estimatedCostUsd)}
                        </strong>
                        {row.avgLatencyMs !== null ? ` · ${row.avgLatencyMs}ms` : ''}
                      </span>
                    </div>
                    <div className="h-1.25 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                      <div
                        style={{
                          width: `${Math.max(4, Math.round((row.count / maxModelCount) * 100))}%`
                        }}
                        className={
                          row.locality === 'local'
                            ? 'h-full bg-[var(--ok)]'
                            : 'h-full bg-[var(--accent)]'
                        }
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] lg:col-span-2">
          <div className="border-b border-[var(--border-hairline)] px-4 py-2.5 text-[12.5px] font-medium">
            Request &amp; Event Log
          </div>
          {activity.length === 0 ? (
            <p className="px-4 py-8 text-center text-[12px] text-[var(--fg-muted)]">
              No activity recorded yet.
            </p>
          ) : (
            <div className="max-h-96 divide-y divide-[var(--border-hairline)] overflow-y-auto">
              {activity.slice(0, 30).map((a) => (
                <div key={a.id} className="space-y-0.5 px-4 py-2.25 text-[11.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--fg-primary)]">
                      <StatusDot tone={a.ok ? 'ok' : 'danger'} />
                      {a.kind}
                    </span>
                    <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                      {formatRelativeTime(a.ts)}
                    </span>
                  </div>
                  <p className="text-[var(--fg-secondary)] break-words">{a.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function MetricCell({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="bg-[var(--bg-surface)] p-4">
      <div className="text-[11px] text-[var(--fg-muted)]">{label}</div>
      <div className="mt-1 font-mono text-[18px] font-semibold tracking-tight text-[var(--fg-primary)] tabular-nums">
        {value}
      </div>
      <div className="mt-0.5 font-mono text-[10.5px] text-[var(--fg-muted)] tabular-nums">
        {sub}
      </div>
    </div>
  )
}

function WorkspaceCostCard({
  title,
  calls,
  costUsd
}: {
  title: string
  calls: number
  costUsd: number
}) {
  return (
    <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
      <div className="text-[11px] text-[var(--fg-muted)]">{title}</div>
      <div className="mt-0.5 flex items-baseline justify-between gap-2 font-mono tabular-nums">
        <span className="text-[14px] font-semibold text-[var(--fg-primary)]">
          {formatUsd(costUsd)}
        </span>
        <span className="text-[10.5px] text-[var(--fg-muted)]">
          {calls} call{calls === 1 ? '' : 's'}
        </span>
      </div>
    </div>
  )
}
