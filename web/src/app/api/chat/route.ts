import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { streamProviderChat } from '@/lib/chat-proxy'
import { errorResponse, rateLimit, readJson, requireUser } from '@/lib/http'
import { getDecryptedProvider } from '@/lib/provider-service'
import { assertModelAllowedOnWeb, getWebModelPolicy } from '@/lib/web-model-policy'

// Vercel Fluid Compute supports 300s SSE streaming (Hobby plan without Fluid caps lower)
export const maxDuration = 300

const chatBody = z.object({
  providerId: z.string().min(1).max(100),
  modelId: z.string().min(1).max(240),
  messages: z
    .array(
      z.object({
        role: z.enum(['system', 'user', 'assistant']),
        content: z.string().max(400_000),
        attachments: z
          .array(
            z.object({
              name: z.string().max(200),
              mimeType: z.string().max(120),
              kind: z.enum(['text', 'image']),
              data: z.string().max(6 * 1024 * 1024)
            })
          )
          .max(6)
          .optional()
      })
    )
    .min(1)
    .max(200),
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().min(16).max(32_768).optional(),
  enableMcpSearch: z.boolean().optional(),
  forceMcpSearch: z.boolean().optional(),
  mcpUrl: z.string().max(500).optional()
})

export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'chat', 60, 60_000)
    const { user } = await requireUser(req)
    const input = await readJson(req, chatBody)
    const db = getDb()

    // Enforce Web Model Policy (coding models = Desktop App only; large/specific per Admin policy)
    const [{ row: provRow }, policy] = await Promise.all([
      getDecryptedProvider(db, user.id, input.providerId),
      getWebModelPolicy(db)
    ])
    assertModelAllowedOnWeb(policy, {
      providerId: provRow.id,
      providerKind: provRow.kind,
      modelId: input.modelId
    })

    const encoder = new TextEncoder()

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        await streamProviderChat(
          db,
          user.id,
          input,
          (ev) => {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`))
          },
          req.signal
        )
        controller.close()
      }
    })

    return new Response(stream, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive'
      }
    })
  } catch (e) {
    return errorResponse(e)
  }
}
