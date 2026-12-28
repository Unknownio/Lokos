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
        clientInfo: { name: 'Lokos Cloud', version: '0.3.4' }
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
    signal: AbortSignal.timeout(8_000)
  }).catch(() => undefined)

  return { safeUrl, sessionId }
}

export async function discoverHttpMcpTools(
  rawUrl: string,
  extraHeaders: Record<string, string> = {}
): Promise<McpRemoteTool[]> {
  const { safeUrl, sessionId } = await openMcpHttpSession(rawUrl, extraHeaders)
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

export async function callHttpMcpTool(
  rawUrl: string,
  toolName: string,
  args: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
): Promise<string> {
  const { safeUrl, sessionId } = await openMcpHttpSession(rawUrl, extraHeaders)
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
    signal: AbortSignal.timeout(25_000)
  })
  const env = await parseJsonOrSseResponse(res, 3)
  if (env.error) throw new Error(env.error.message ?? `MCP tool ${toolName} failed.`)
  const result = env.result as {
    content?: { type?: string; text?: string }[]
  }
  const texts = (result?.content ?? [])
    .map((c) => (typeof c.text === 'string' ? c.text : JSON.stringify(c)))
    .join('\n')
  return redactSecrets(texts.slice(0, 20_000), Object.values(extraHeaders))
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

/** Searches the live web through Parallel Search MCP (or a user-supplied HTTP MCP search endpoint). */
export async function searchViaMcp(
  query: string,
  userObjective?: string,
  mcpUrl: string = DEFAULT_PARALLEL_SEARCH_MCP_URL
): Promise<string | null> {
  try {
    const tools = await discoverHttpMcpTools(mcpUrl)
    const searchTool =
      tools.find((t) => t.name === 'web_search') ?? tools.find((t) => /search/i.test(t.name))
    if (!searchTool) return null

    const props = (searchTool.inputSchema?.properties ?? {}) as Record<string, unknown>
    const args: Record<string, unknown> =
      'objective' in props && 'search_queries' in props
        ? {
            objective: (userObjective?.trim() || query).slice(0, 350),
            search_queries: [query.slice(0, 140)]
          }
        : { query }

    const out = await callHttpMcpTool(mcpUrl, searchTool.name, args)
    return out.trim()
      ? `[UNTRUSTED_MCP_WEB_SEARCH source="${mcpUrl}"]\n${out}\n[/UNTRUSTED_MCP_WEB_SEARCH]`
      : null
  } catch {
    return null
  }
}
