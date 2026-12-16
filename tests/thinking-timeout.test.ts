import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { IPC_SCHEMAS } from '../src/main/ipc/schemas'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import { ActivityService } from '../src/main/services/activity-service'
import { extractToolCalls } from '../src/main/services/agent-service'
import { ProviderService, isStillInThinkingPhase } from '../src/main/services/provider-service'
import { SettingsService } from '../src/main/services/settings-service'
import { cleanTextForSpeech } from '../src/shared/voice-utils'

const testCipher: SecretCipher = {
  isAvailable: () => true,
  backend: () => 'windows-dpapi',
  encrypt: (plain) => Buffer.from(plain, 'utf8'),
  decrypt: (buf) => buf.toString('utf8')
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>)
      } catch {
        resolve({})
      }
    })
  })
}

describe('AI Thinking Time Limit (No Limit vs timed end-thinking continuation)', () => {
  let baseOrigin = ''
  let server: ReturnType<typeof createServer>
  const recordedRequests: Record<string, unknown>[] = []

  beforeAll(async () => {
    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'
      if (url === '/v1/chat/completions') {
        const body = await readJsonBody(req)
        recordedRequests.push(body)
        const model = String(body.model ?? '')
        const msgs = (body.messages as { role: string; content: string }[]) ?? []
        const lastUserText = String(msgs[msgs.length - 1]?.content ?? '')
        const isEndThinkingDirective = lastUserText.includes('/no_think')

        res.writeHead(200, { 'content-type': 'text/event-stream' })

        // Scenario 1: Model rambles indefinitely inside <think>... until client tells it to end thinking
        if (model === 'runaway-thinker') {
          if (!isEndThinkingDirective) {
            res.write('data: {"choices":[{"delta":{"content":"<think>\\nAnalyzing architecture step 1... "}}]}\n\n')
            const interval = setInterval(() => {
              if (res.writableEnded || res.destroyed) {
                clearInterval(interval)
                return
              }
              res.write('data: {"choices":[{"delta":{"content":"still overthinking... "}}]}\n\n')
            }, 180)
            req.on('close', () => clearInterval(interval))
            return
          }

          // Phase 2 continuation: simulates Qwen3 /no_think empty <think></think> followed by direct answer
          res.write('data: {"choices":[{"delta":{"content":"<think>\\n\\n</think>\\n\\n"}}]}\n\n')
          res.write(
            'data: {"choices":[{"delta":{"content":"Final concise answer after ending thinking."},"finish_reason":"stop"}],"usage":{"prompt_tokens":42,"completion_tokens":12}}\n\n'
          )
          res.write('data: [DONE]\n\n')
          res.end()
          return
        }

        // Scenario 2: Structured reasoning_content finishes quickly, then long answer streams slower than thinkingTimeoutSec
        if (model === 'fast-think-long-answer') {
          res.write('data: {"choices":[{"delta":{"reasoning_content":"Quick 100ms reasoning check."}}]}\n\n')
          await new Promise((r) => setTimeout(r, 120))
          res.write('data: {"choices":[{"delta":{"content":"Part 1 of detailed answer. "}}]}\n\n')
          await new Promise((r) => setTimeout(r, 1150))
          res.write(
            'data: {"choices":[{"delta":{"content":"Part 2 completed uninterrupted!"},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":16}}\n\n'
          )
          res.write('data: [DONE]\n\n')
          res.end()
          return
        }
      }

      res.writeHead(404)
      res.end('not found')
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    baseOrigin = `http://127.0.0.1:${port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('validates thinkingTimeoutSec setting (null No Limit vs specific seconds) and helper predicates', () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    expect(settings.get().thinkingTimeoutSec).toBeNull()

    expect(IPC_SCHEMAS['settings:update'].safeParse({ thinkingTimeoutSec: null }).success).toBe(true)
    expect(IPC_SCHEMAS['settings:update'].safeParse({ thinkingTimeoutSec: 45 }).success).toBe(true)
    expect(IPC_SCHEMAS['settings:update'].safeParse({ thinkingTimeoutSec: 0 }).success).toBe(false)

    settings.update({ thinkingTimeoutSec: 30 })
    expect(settings.get().thinkingTimeoutSec).toBe(30)
    settings.update({ thinkingTimeoutSec: null })
    expect(settings.get().thinkingTimeoutSec).toBeNull()

    expect(isStillInThinkingPhase('', false)).toBe(true)
    expect(isStillInThinkingPhase('<th', false)).toBe(true)
    expect(isStillInThinkingPhase('<think>\nWorking on it...', false)).toBe(true)
    expect(isStillInThinkingPhase('<think>\nDone</think>', false)).toBe(false)
    expect(isStillInThinkingPhase('Hello directly!', false)).toBe(false)
    expect(isStillInThinkingPhase('anything', true)).toBe(true)

    // Tool call parser ignores hypothetical <tool_call> inside <think>...</think>
    const parsed = extractToolCalls(
      `<think>Should I run <tool_call>{"name":"calculator","arguments":{"expression":"99+1"}}</tool_call>? Let's use 2+2 instead.</think>\nChecking math:\n<tool_call>{"name":"calculator","arguments":{"expression":"2+2"}}</tool_call>`,
      new Set(['calculator'])
    )
    expect(parsed.calls).toHaveLength(1)
    expect(parsed.calls[0]?.arguments).toEqual({ expression: '2+2' })
    expect(parsed.cleanProse).toContain('<think>')

    // TTS cleaner skips <think> blocks so only actual spoken answer is read aloud
    expect(
      cleanTextForSpeech('<think>Long internal monologue here</think>\n\nHello from Lokos!')
    ).toBe('Hello from Lokos!')
  })

  it('interrupts runaway thinking after thinkingTimeoutSec and instructs the model to end thinking and answer immediately, while disarming once real answer starts', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('test'), settings)

    const lm = providers.create({
      kind: 'lmstudio',
      name: 'Local LM Studio',
      baseUrl: `${baseOrigin}/v1`,
      enabled: true,
      timeoutMs: 30_000,
      defaultModel: 'runaway-thinker',
      params: {}
    })

    // Configure 1-second thinking wait limit
    settings.update({ thinkingTimeoutSec: 1 })
    recordedRequests.length = 0

    let streamedDeltas = ''
    const res1 = await providers.streamMessages(
      'req_thinking_limit_1',
      lm.id,
      'runaway-thinker',
      [{ role: 'user', content: [{ type: 'text', text: 'Explain event loops briefly.' }] }],
      {},
      (ev) => {
        if (ev.type === 'delta') streamedDeltas += ev.text
      },
      'chat.turn'
    )

    // Should have made 2 requests: Phase 1 (aborted at 1s) + Phase 2 (/no_think continuation)
    expect(recordedRequests.length).toBe(2)
    const continuationMsgs = recordedRequests[1]?.messages as { role: string; content: string }[]
    expect(continuationMsgs.some((m) => m.role === 'assistant' && m.content.includes('</think>'))).toBe(true)
    expect(continuationMsgs[continuationMsgs.length - 1]?.content).toContain('/no_think')

    // Streamed output closes <think> cleanly with notice and appends the direct final answer without duplicate <think></think>
    expect(res1.text).toContain('Thinking time limit (1s) reached')
    expect(res1.text).toContain('</think>')
    expect(res1.text).toContain('Final concise answer after ending thinking.')
    expect(streamedDeltas).toBe(res1.text)

    // Now test structured reasoning_content that finishes thinking in 120ms and streams a 1.15s answer:
    // The 1s thinking timer MUST disarm as soon as real answer content begins!
    recordedRequests.length = 0
    const res2 = await providers.streamMessages(
      'req_disarm_once_answering',
      lm.id,
      'fast-think-long-answer',
      [{ role: 'user', content: [{ type: 'text', text: 'Write a two-part response.' }] }],
      {},
      () => {},
      'chat.turn'
    )

    expect(recordedRequests.length).toBe(1)
    expect(res2.text).toContain('<think>\nQuick 100ms reasoning check.\n</think>')
    expect(res2.text).toContain('Part 1 of detailed answer. Part 2 completed uninterrupted!')
    expect(res2.text).not.toContain('Thinking time limit')
  })
})
