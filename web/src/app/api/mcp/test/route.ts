import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { errorResponse, HttpError, json, rateLimit, readJson, requireUser } from '@/lib/http'
import { DEFAULT_PARALLEL_SEARCH_MCP_URL, discoverHttpMcpTools } from '@/lib/mcp-http'

const body = z.object({
  url: z.string().max(500).optional()
})

export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'mcp_test', 20, 60_000)
    await requireUser(req)
    const input = await readJson(req, body)
    const target = input.url?.trim() || DEFAULT_PARALLEL_SEARCH_MCP_URL
    try {
      const tools = await discoverHttpMcpTools(target)
      return json({ url: target, tools })
    } catch (e) {
      throw new HttpError(502, 'mcp_error', (e as Error).message || 'MCP handshake failed.')
    }
  } catch (e) {
    return errorResponse(e)
  }
}
