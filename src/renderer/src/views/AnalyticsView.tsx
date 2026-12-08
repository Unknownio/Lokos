import type { MessageDTO } from '@shared/types'
import { useEffect, useMemo, useState } from 'react'
import { Badge, StatusDot, formatRelativeTime } from '../components/ui'
import { ipcInvoke } from '../lib/ipc-client'
import { useAppStore } from '../store/app-store'

/**
 * Analytics & Telemetry Workspace (Section 9)
 * Computes honest, strictly un-fabricated usage, token, latency, cost and
 * local-vs-cloud metrics from persisted conversations, comparison runs and audit events.
 */
export function AnalyticsView() {
  const providers = useAppStore((s) => s.providers)
  const conversations = useAppStore((s) => s.conversations)
  const comparisonRuns = useAppStore((s) => s.comparisonRuns)
  const activity = useAppStore((s) => s.activity)

  const [assistantTurns, setAssistantTurns] = useState<MessageDTO[]>([])

  useEffect(() => {
    let cancelled = false
    const loadTurns = async () => {
      const details = await Promise.all(
        conversations.slice(0, 50).map((c) =>
          ipcInvoke('conversations:get', { id: c.id }).catch(() => null)
        )
      )
      if (cancelled) return
      const turns = details
        .filter((d): d is NonNullable<typeof d> => d !== null)
        .flatMap((d) => d.messages.filter((m) => m.role === 'assistant'))
      setAssistantTurns(turns)
    }
    void loadTurns()
    return () => {
      cancelled = true
    }
  }, [conversations])

  const stats = useMemo(() => {
    const cmpResults = comparisonRuns.flatMap((r) => r.results)
    const allSamples = [
      ...assistantTurns.map((m) => ({
        providerName: m.providerName ?? 'Unknown',
        modelId: m.modelId ?? 'unknown',
        locality: m.locality ?? 'local',
        status: m.status,
        inTok: m.inputTokens ?? 0,
        outTok: m.outputTokens ?? 0,
        cost: m.estimatedCostUsd,
        latency: m.latencyMs
      })),
      ...cmpResults.map((r) => ({
        providerName: r.providerName,
        modelId: r.modelId,
        locality: r.locality,
        status: r.status,
        inTok: r.inputTokens ?? 0,
        outTok: r.outputTokens ?? 0,
        cost: r.estimatedCostUsd,
        latency: r.latencyMs
      }))
    ]

    const totalRequests = allSamples.length
    const failedRequests = allSamples.filter((s) => s.status === 'error').length
    const localRequests = allSamples.filter((s) => s.locality === 'local').length
    const cloudRequests = allSamples.filter((s) => s.locality === 'cloud').length
    const totalInTokens = allSamples.reduce((a, s) => a + s.inTok, 0)
    const totalOutTokens = allSamples.reduce((a, s) => a + s.outTok, 0)
    const pricedSamples = allSamples.filter((s) => s.cost !== null)
    const estimatedUsd = pricedSamples.reduce((a, s) => a + (s.cost ?? 0), 0)

    const latencies = allSamples
      .map((s) => s.latency)
      .filter((l): l is number => l !== null && l > 0)
    const avgLatencyMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : null

    const byModel = new Map<
      string,
      { modelId: string; providerName: string; locality: 'local' | 'cloud'; count: number; tokens: number; avgMs: number | null }
    >()
    for (const s of allSamples) {
      const key = `${s.providerName}::${s.modelId}`
      const cur = byModel.get(key) ?? {
        modelId: s.modelId,
        providerName: s.providerName,
        locality: s.locality,
        count: 0,
        tokens: 0,
        avgMs: null
      }
      cur.count += 1
      cur.tokens += s.inTok + s.outTok
      if (s.latency !== null) {
        cur.avgMs = cur.avgMs === null ? s.latency : Math.round((cur.avgMs + s.latency) / 2)
      }
      byModel.set(key, cur)
    }

    const modelRows = [...byModel.values()].sort((a, b) => b.count - a.count)

    return {
      totalRequests,
      failedRequests,
      localRequests,
      cloudRequests,
      totalInTokens,
      totalOutTokens,
      estimatedUsd,
      hasPricedCloud: pricedSamples.length > 0,
      avgLatencyMs,
      modelRows
    }
  }, [assistantTurns, comparisonRuns])

  const localPct =
    stats.totalRequests > 0 ? Math.round((stats.localRequests / stats.totalRequests) * 100) : 0
  const maxModelCount = stats.modelRows[0]?.count ?? 1

  return (
    <div className="mx-auto max-w-[1160px] space-y-6 p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[16px] font-semibold tracking-tight">Usage &amp; Performance Telemetry</h1>
          <p className="text-[12.5px] text-[var(--fg-muted)]">
            Strictly derived from local SQLite records. Costs reflect provider-reported token pricing (never estimated when unreported).
          </p>
        </div>
        <span className="font-mono text-[11px] text-[var(--fg-muted)]">
          {providers.length} configured provider{providers.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Restrained Numerical Strip */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[9px] border border-[var(--border-subtle)] bg-[var(--border-hairline)] sm:grid-cols-5">
        <MetricCell
          label="Total Generations"
          value={String(stats.totalRequests)}
          sub={`${stats.failedRequests} failed`}
        />
        <MetricCell
          label="Tokens (In / Out)"
          value={(stats.totalInTokens + stats.totalOutTokens).toLocaleString()}
          sub={`${stats.totalInTokens.toLocaleString()} → ${stats.totalOutTokens.toLocaleString()}`}
        />
        <MetricCell
          label="Avg Response Time"
          value={stats.avgLatencyMs !== null ? `${stats.avgLatencyMs} ms` : '—'}
          sub="completed turns"
        />
        <MetricCell
          label="Estimated API Cost"
          value={stats.hasPricedCloud ? `$${stats.estimatedUsd.toFixed(5)}` : '$0.00'}
          sub="provider-reported only"
        />
        <MetricCell
          label="Local vs. Cloud"
          value={stats.totalRequests > 0 ? `${localPct}% Local` : '—'}
          sub={`${stats.localRequests} local · ${stats.cloudRequests} cloud`}
        />
      </div>

      {/* Local vs Cloud Split Bar */}
      {stats.totalRequests > 0 && (
        <div className="space-y-2 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-medium">Execution Locality Distribution</span>
            <span className="font-mono text-[11px] text-[var(--fg-muted)] tabular-nums">
              {stats.localRequests} local / {stats.cloudRequests} cloud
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
            Model Usage &amp; Latency Distribution
          </div>
          {stats.modelRows.length === 0 ? (
            <p className="px-4 py-8 text-center text-[12px] text-[var(--fg-muted)]">
              No model generations recorded yet. Start a conversation or Model Arena run to populate telemetry.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {stats.modelRows.map((row) => (
                <div key={`${row.providerName}::${row.modelId}`} className="space-y-1.5 px-4 py-2.5 text-[12px]">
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
                      {row.count} req · {row.tokens.toLocaleString()} tok
                      {row.avgMs !== null ? ` · ${row.avgMs}ms` : ''}
                    </span>
                  </div>
                  <div className="h-1.25 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      style={{ width: `${Math.max(4, Math.round((row.count / maxModelCount) * 100))}%` }}
                      className={
                        row.locality === 'local' ? 'h-full bg-[var(--ok)]' : 'h-full bg-[var(--accent)]'
                      }
                    />
                  </div>
                </div>
              ))}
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
