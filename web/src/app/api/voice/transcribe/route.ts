import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getDb } from '@/db'
import { errorResponse, HttpError, json, rateLimit, readJson, requireUser } from '@/lib/http'
import { getDecryptedProvider, listProviders } from '@/lib/provider-service'
import { assertSafeUpstreamUrl, redactSecrets } from '@/lib/ssrf'

const body = z.object({
  audioBase64: z.string().min(16).max(12 * 1024 * 1024),
  mimeType: z.string().min(3).max(80),
  providerId: z.string().max(100).optional()
})

export async function POST(req: NextRequest) {
  try {
    rateLimit(req, 'voice_stt', 30, 60_000)
    const { user } = await requireUser(req)
    const input = await readJson(req, body)
    const db = getDb()

    const all = (await listProviders(db, user.id)).filter((p) => p.enabled && p.hasKey)
    const chosen =
      (input.providerId ? all.find((p) => p.id === input.providerId) : undefined) ??
      all.find((p) => p.kind === 'gemini') ??
      all.find((p) => p.kind === 'openai') ??
      all.find((p) => p.kind === 'openai-compatible')

    if (!chosen) {
      throw new HttpError(
        400,
        'no_stt_provider',
        'Add an enabled Gemini or OpenAI provider in Settings to transcribe voice audio.'
      )
    }

    const { row, apiKey } = await getDecryptedProvider(db, user.id, chosen.id)
    const base = row.baseUrl.replace(/\/+$/, '')
    await assertSafeUpstreamUrl(base)

    try {
      if (row.kind === 'gemini') {
        const u = new URL(`${base}/models/gemini-2.5-flash:generateContent`)
        if (apiKey) u.searchParams.set('key', apiKey)
        const res = await fetch(u, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: 'Transcribe this spoken audio verbatim. Output ONLY the spoken words with no extra commentary.'
                  },
                  { inlineData: { mimeType: input.mimeType, data: input.audioBase64 } }
                ]
              }
            ]
          }),
          signal: AbortSignal.timeout(25_000)
        })
        if (!res.ok) throw new Error(`Gemini STT HTTP ${res.status}`)
        const parsed = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[]
        }
        const text = (parsed.candidates?.[0]?.content?.parts ?? [])
          .map((p) => p.text ?? '')
          .join('')
          .trim()
        return json({ text })
      }

      // OpenAI / Whisper-compatible /audio/transcriptions
      const bytes = Buffer.from(input.audioBase64, 'base64')
      const ext = input.mimeType.includes('mp4') ? 'm4a' : input.mimeType.includes('ogg') ? 'ogg' : 'webm'
      const form = new FormData()
      form.append('file', new Blob([bytes], { type: input.mimeType }), `voice.${ext}`)
      form.append('model', 'whisper-1')

      const res = await fetch(`${base}/audio/transcriptions`, {
        method: 'POST',
        headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
        body: form,
        signal: AbortSignal.timeout(25_000)
      })
      if (!res.ok) throw new Error(`${row.name} STT HTTP ${res.status}`)
      const parsed = (await res.json()) as { text?: string }
      return json({ text: (parsed.text ?? '').trim() })
    } catch (e) {
      throw new HttpError(
        502,
        'stt_failed',
        redactSecrets((e as Error).message || 'Voice transcription failed.', [apiKey])
      )
    }
  } catch (e) {
    return errorResponse(e)
  }
}
