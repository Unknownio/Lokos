import { assertSafeUpstreamUrl, redactSecrets } from './ssrf'

export const DEFAULT_PARALLEL_SEARCH_MCP_URL = 'https://search.parallel.ai/mcp'

export interface McpRemoteTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  readOnlyHint: boolean
}

interface JsonRpcEnvelope {
  jsonrpc?: string
  id?: number | string | null
  result?: unknown
  error?: { code?: number; message?: string }
}

async function parseJsonOrSseResponse(res: Response, expectedId?: number): Promise<JsonRpcEnvelope> {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase()
  const raw = await res.text()
  if (!res.ok) {
    throw new Error(`MCP HTTP ${res.status}: ${raw.slice(0, 240)}`)
  }
  if (ct.includes('text/event-stream')) {
    for (const line of raw.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      try {
        const parsed = JSON.parse(payload) as JsonRpcEnvelope
        if (expectedId === undefined || parsed.id === expectedId || parsed.result || parsed.error) {
          return parsed
        }
      } catch {
        // continue scanning SSE stream
      }
    }
    return {}
  }
  return raw.trim() ? (JSON.parse(raw) as JsonRpcEnvelope) : {}
}

async function openMcpHttpSession(
  rawUrl: string,
  extraHeaders: Record<string, string> = {}
): Promise<{ safeUrl: string; sessionId: string | null }> {
  const parsed = await assertSafeUpstreamUrl(rawUrl)
  const safeUrl = parsed.toString()
  const initRes = await fetch(safeUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...extraHeaders
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'Lokos Cloud', version: '0.4.0' }
      }
    }),
    signal: AbortSignal.timeout(15_000)
  })
  const sessionId = initRes.headers.get('mcp-session-id')
  const env = await parseJsonOrSseResponse(initRes, 1)
  if (env.error) {
    throw new Error(env.error.message ?? 'MCP initialize failed.')
  }

  await fetch(safeUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...extraHeaders,
      ...(sessionId ? { 'mcp-session-id': sessionId } : {})
    },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    signal: AbortSignal.timeout(6_000)
  }).catch(() => undefined)

  return { safeUrl, sessionId }
}

async function listToolsInSession(
  safeUrl: string,
  sessionId: string | null,
  extraHeaders: Record<string, string> = {}
): Promise<McpRemoteTool[]> {
  const res = await fetch(safeUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...extraHeaders,
      ...(sessionId ? { 'mcp-session-id': sessionId } : {})
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    signal: AbortSignal.timeout(15_000)
  })
  const env = await parseJsonOrSseResponse(res, 2)
  if (env.error) throw new Error(env.error.message ?? 'MCP tools/list failed.')
  const tools = (
    env.result as {
      tools?: {
        name?: string
        description?: string
        inputSchema?: Record<string, unknown>
        annotations?: { readOnlyHint?: boolean }
      }[]
    }
  )?.tools
  return (tools ?? [])
    .filter((t) => Boolean(t.name))
    .map((t) => ({
      name: t.name!,
      description: t.description ?? '',
      inputSchema: t.inputSchema ?? {},
      readOnlyHint: t.annotations?.readOnlyHint !== false
    }))
}

async function callToolInSession(
  safeUrl: string,
  sessionId: string | null,
  toolName: string,
  args: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Promise<string> {
  const res = await fetch(safeUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...extraHeaders,
      ...(sessionId ? { 'mcp-session-id': sessionId } : {})
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: toolName, arguments: args }
    }),
    signal: AbortSignal.timeout(22_000)
  })
  const env = await parseJsonOrSseResponse(res, 3)
  if (env.error) throw new Error(env.error.message ?? `MCP tool ${toolName} failed.`)
  const result = env.result as {
    content?: { type?: string; text?: string }[]
  }
  const texts = (result?.content ?? [])
    .map((c) => (typeof c.text === 'string' ? c.text : JSON.stringify(c)))
    .join('\n')
  return redactSecrets(texts, Object.values(extraHeaders))
}

export async function discoverHttpMcpTools(
  rawUrl: string,
  extraHeaders: Record<string, string> = {}
): Promise<McpRemoteTool[]> {
  const { safeUrl, sessionId } = await openMcpHttpSession(rawUrl, extraHeaders)
  return listToolsInSession(safeUrl, sessionId, extraHeaders)
}

export async function callHttpMcpTool(
  rawUrl: string,
  toolName: string,
  args: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Promise<string> {
  const { safeUrl, sessionId } = await openMcpHttpSession(rawUrl, extraHeaders)
  return callToolInSession(safeUrl, sessionId, toolName, args, extraHeaders)
}

/** Condenses verbose Parallel Search MCP JSON (30KB+) into a compact, token-efficient ~4KB Markdown brief. */
export function condenseMcpSearchOutput(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  try {
    const parsed = JSON.parse(trimmed) as {
      results?: {
        title?: string | null
        url?: string
        publish_date?: string | null
        excerpts?: string[]
      }[]
    }
    if (Array.isArray(parsed.results) && parsed.results.length > 0) {
      const blocks = parsed.results.slice(0, 6).map((r, idx) => {
        const title = (r.title ?? 'Untitled').trim()
        const date = r.publish_date ? ` (${r.publish_date})` : ''
        const url = r.url ?? ''
        const snippet = (r.excerpts ?? [])
          .slice(0, 2)
          .map((ex) => ex.replace(/\s+/g, ' ').trim().slice(0, 420))
          .filter(Boolean)
          .join(' … ')
        return `[${idx + 1}] ${title}${date}\nURL: ${url}\nExcerpt: ${snippet}`
      })
      return blocks.join('\n\n').slice(0, 5_500)
    }
  } catch {
    // Plain text MCP search tool output
  }
  return trimmed.slice(0, 5_500)
}

/** Automatic current-info query detector (mirrors desktop Lokos). */
export function detectCurrentInfoQuery(prompt: string): string | null {
  const q = prompt.trim()
  if (q.length < 6) return null
  if (
    /\b(latest|current|today|yesterday|this week|this month|2025|2026|2027|news|price of|weather|score|release date|who won|search online|look up online|web search)\b/i.test(
      q
    )
  ) {
    return q.replace(/\s+/g, ' ').slice(0, 240)
  }
  return null
}

/** Searches the live web through Parallel Search MCP in a single HTTP session. */
export async function searchViaMcp(
  query: string,
  userObjective?: string,
  mcpUrl: string = DEFAULT_PARALLEL_SEARCH_MCP_URL
): Promise<string | null> {
  try {
    const { safeUrl, sessionId } = await openMcpHttpSession(mcpUrl)
    // Fast-path for Parallel Search MCP without an extra tools/list roundtrip
    const isParallelDefault = /parallel\.ai\/mcp/i.test(safeUrl)
    let toolName = 'web_search'
    let args: Record<string, unknown> = {
      objective: (userObjective?.trim() || query).slice(0, 350),
      search_queries: [query.slice(0, 140)]
    }

    if (!isParallelDefault) {
      const tools = await listToolsInSession(safeUrl, sessionId)
      const searchTool =
        tools.find((t) => t.name === 'web_search') ?? tools.find((t) => /search/i.test(t.name))
      if (!searchTool) return null
      toolName = searchTool.name
      const props = (searchTool.inputSchema?.properties ?? {}) as Record<string, unknown>
      if (!('objective' in props && 'search_queries' in props)) {
        args = { query }
      }
    }

    const out = await callToolInSession(safeUrl, sessionId, toolName, args)
    const condensed = condenseMcpSearchOutput(out)
    return condensed
      ? `[UNTRUSTED_MCP_WEB_SEARCH source="${mcpUrl}"]\n${condensed}\n[/UNTRUSTED_MCP_WEB_SEARCH]`
      : null
  } catch {
    return null
  }
}
