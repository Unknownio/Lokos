import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { IPC_SCHEMAS } from '../src/main/ipc/schemas'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import { ActivityService } from '../src/main/services/activity-service'
import {
  AgentService,
  detectUnfinishedAgentPreamble,
  extractToolCalls,
  isWorkspaceChangeRequest
} from '../src/main/services/agent-service'
import { AgentToolsService, type DesktopPlatformBridge } from '../src/main/services/agent-tools-service'
import { MemoryService } from '../src/main/services/memory-service'
import { ModelRegistryService } from '../src/main/services/model-registry-service'
import { ProviderService, computeLocality } from '../src/main/services/provider-service'
import { RouterService } from '../src/main/services/router-service'
import { SettingsService } from '../src/main/services/settings-service'

const testCipher: SecretCipher = {
  isAvailable: () => true,
  backend: () => 'windows-dpapi',
  encrypt: (plain) => Buffer.from(plain, 'utf8'),
  decrypt: (buf) => buf.toString('utf8')
}

const noopDesktop: DesktopPlatformBridge = {
  listScreenSources: async () => [],
  captureScreen: async (sourceId) => ({
    sourceId: sourceId ?? 'screen:0:0',
    sourceName: 'Entire screen',
    mimeType: 'image/jpeg',
    dataBase64: 'AA==',
    width: 1920,
    height: 1080,
    capturedAt: Date.now()
  }),
  getDisplayBounds: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
  openPath: async () => '',
  openExternalUrl: async () => undefined,
  readClipboard: () => '',
  writeClipboard: () => undefined
}

describe('Local Auto Router over Tunnel, Agent Continue-Until-Done & Queueing', () => {
  let server: ReturnType<typeof createServer>
  let baseOrigin = ''
  let tempWorkspace = ''
  let birthdayWorkspace = ''
  let protectedDir = ''
  let agentStepCounter = 0
  let qwenBirthdayScenario = false
  const recordedLastMessages: string[] = []

  beforeAll(async () => {
    tempWorkspace = mkdtempSync(join(tmpdir(), 'lokos-cont-ws-'))
    birthdayWorkspace = mkdtempSync(join(tmpdir(), 'lokos-bday-ws-'))
    protectedDir = mkdtempSync(join(tmpdir(), 'lokos-cont-prot-'))
    writeFileSync(
      join(tempWorkspace, 'index.html'),
      '<!doctype html><html><body><canvas id="tree" width="400" height="400"></canvas><script>const ctx = tree.getContext("2d");</script></body></html>',
      'utf8'
    )

    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'

      if (url === '/lmstudio/api/v0/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              {
                id: 'google/gemma-3-4b',
                type: 'llm',
                state: 'loaded',
                max_context_length: 32768,
                capabilities: ['tool_use']
              }
            ]
          })
        )
        return
      }

      if (url === '/lmstudio/v1/chat/completions') {
        const chunks: Buffer[] = []
        for await (const c of req) chunks.push(c as Buffer)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          messages: { role: string; content: unknown }[]
        }
        const allMessagesJson = JSON.stringify(body.messages ?? [])
        const lastMsg = String(
          typeof body.messages[body.messages.length - 1]?.content === 'string'
            ? body.messages[body.messages.length - 1]?.content
            : JSON.stringify(body.messages[body.messages.length - 1]?.content ?? '')
        )

        // File map or background memory extraction call
        if (
          allMessagesJson.includes('summarize the concrete purpose') ||
          allMessagesJson.includes('Existing Saved Memories')
        ) {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.write(
            'data: {"choices":[{"delta":{"content":"[]"},"finish_reason":"stop"}],"usage":{"prompt_tokens":20,"completion_tokens":2}}\n\n'
          )
          res.write('data: [DONE]\n\n')
          res.end()
          return
        }

        agentStepCounter++
        recordedLastMessages.push(lastMsg)

        if (qwenBirthdayScenario) {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          if (agentStepCounter === 1) {
            // Step 1: LM Studio stops right after reasoning + structured delta.tool_calls ("Finished streaming response")
            res.write(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      reasoning_content:
                        'The user is asking for a birthday website. Let me list the files first.'
                    }
                  }
                ]
              })}\n\n`
            )
            res.write(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: 'call_qwen_1',
                          type: 'function',
                          function: { name: 'list_workspace_files', arguments: '{"pa' }
                        }
                      ]
                    }
                  }
                ]
              })}\n\n`
            )
            res.write(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          function: {
                            arguments: `th": ${JSON.stringify(birthdayWorkspace)}}`
                          }
                        }
                      ]
                    },
                    finish_reason: 'tool_calls'
                  }
                ],
                usage: { prompt_tokens: 120, completion_tokens: 80 }
              })}\n\n`
            )
            res.write('data: [DONE]\n\n')
            res.end()
            return
          }

          if (agentStepCounter === 2) {
            // Step 2: Model outputs transitional prose ("building it now...") without writing file yet
            res.write(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      reasoning_content: 'The folder is empty. I will create index.html now.'
                    }
                  }
                ]
              })}\n\n`
            )
            res.write(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      content:
                        "You're right, my bad — building it now. Let me check the workspace first, then create the site."
                    },
                    finish_reason: 'stop'
                  }
                ],
                usage: { prompt_tokens: 150, completion_tokens: 45 }
              })}\n\n`
            )
            res.write('data: [DONE]\n\n')
            res.end()
            return
          }

          if (agentStepCounter === 3) {
            // Step 3: Qwen4 emits native XML <tool_call><function=write_workspace_file><parameter=...>
            const qwenXmlWrite = [
              '<tool_call>',
              '<function=write_workspace_file>',
              '<parameter=path>',
              'index.html',
              '</parameter>',
              '<parameter=content>',
              '<!DOCTYPE html>',
              '<html><body><h1>Happy Birthday!</h1><canvas id="confetti"></canvas></body></html>',
              '</parameter>',
              '</function>',
              '</tool_call>'
            ].join('\n')
            res.write(
              `data: ${JSON.stringify({
                choices: [{ delta: { content: qwenXmlWrite }, finish_reason: 'stop' }],
                usage: { prompt_tokens: 210, completion_tokens: 95 }
              })}\n\n`
            )
            res.write('data: [DONE]\n\n')
            res.end()
            return
          }

          // Step 4: Final summary after index.html is written
          res.write(
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    content:
                      'Created `index.html` with a Happy Birthday celebration page and confetti canvas!'
                  },
                  finish_reason: 'stop'
                }
              ],
              usage: { prompt_tokens: 250, completion_tokens: 24 }
            })}\n\n`
          )
          res.write('data: [DONE]\n\n')
          res.end()
          return
        }

        let replyText = ''
        if (agentStepCounter === 1) {
          // Exact premature planning stop from user screenshot what-im-speaking-of.png
          replyText =
            "Okay, I will analyze the `index.html` file to identify potential improvements for its Christmas tree rendering. Given the user's context of debugging rendering issues and providing a screenshot, I'll focus on making minimal changes that could address common canvas-related problems."
        } else if (agentStepCounter === 2) {
          // After Continue-Until-Done nudge, model emits read_workspace_file
          replyText =
            '<tool_call>{"name":"read_workspace_file","arguments":{"path":"index.html"}}</tool_call>'
        } else {
          // Step 3: model delivers actual findings after reading index.html
          replyText =
            '- Scale `<canvas id="tree">` by `window.devicePixelRatio` so branches render crisply.\n- Clear the canvas frame before redrawing ornaments.\n- Guard `document.getElementById("tree")` instead of relying on implicit global `tree`.'
        }

        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: replyText }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 45, completion_tokens: 30 }
          })}\n\n`
        )
        res.write('data: [DONE]\n\n')
        res.end()
        return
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
    rmSync(tempWorkspace, { recursive: true, force: true })
    rmSync(birthdayWorkspace, { recursive: true, force: true })
    rmSync(protectedDir, { recursive: true, force: true })
  })

  it('keeps LM Studio & Ollama as local models over public tunnels while preserving strict Local-only Mode air-gap and filtering STT/TTS servers', async () => {
    expect(computeLocality('lmstudio', {}, 'public')).toBe('local')
    expect(computeLocality('ollama', {}, 'public')).toBe('local')
    expect(computeLocality('lmstudio', { treatAsCloud: true }, 'public')).toBe('cloud')
    expect(computeLocality('openai-compatible', {}, 'public')).toBe('cloud')
    expect(computeLocality('openai-compatible', { treatAsLocal: true }, 'public')).toBe('local')

    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('test'))
    const registry = new ModelRegistryService(db, providers)
    const router = new RouterService(db, providers, registry, settings, activity)

    const lmstudio = providers.create({
      kind: 'lmstudio',
      name: 'LM Studio Tunnel',
      baseUrl: `${baseOrigin}/lmstudio/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'google/gemma-3-4b',
      params: {}
    })
    await providers.refreshModels(lmstudio.id)

    // Simulate LM Studio reached over an ngrok public tunnel (network_locality = 'public')
    db.prepare(`UPDATE provider_configs SET network_locality = 'public' WHERE id = ?`).run(
      lmstudio.id
    )

    // Also add enabled local Speaches STT & Kokoro TTS servers (with no cached chat models)
    providers.create({
      kind: 'openai-compatible',
      name: 'Speaches Whisper STT (Docker)',
      baseUrl: 'http://127.0.0.1:8000/v1',
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'Systran/faster-whisper-small',
      params: {}
    })
    providers.create({
      kind: 'openai-compatible',
      name: 'Kokoro Local TTS',
      baseUrl: 'http://127.0.0.1:8880/v1',
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'kokoro',
      params: {}
    })

    // User setting: routerLocalityPreference = 'local-only', localOnlyMode = false
    settings.update({ routerLocalityPreference: 'local-only', localOnlyMode: false })

    expect(providers.get(lmstudio.id).locality).toBe('local')
    const decision = router.decide({ prompt: 'Hello, explain closures in JavaScript.' })
    expect(decision.selected.configId).toBe(lmstudio.id)
    expect(decision.selected.modelId).toBe('google/gemma-3-4b')
    expect(decision.selected.locality).toBe('local')

    // Strict air-gap localOnlyMode = true still blocks public network addresses
    settings.update({ localOnlyMode: true })
    expect(() => router.decide({ prompt: 'Offline air-gapped test' })).toThrow(
      /No eligible local model/
    )

    db.close()
  })

  it('automatically continues when an agent outputs an unfinished planning preamble ("Okay, I will analyze index.html...") until the task is done', async () => {
    // Unit checks on detectUnfinishedAgentPreamble
    const allowed = new Set(['list_workspace_files', 'read_workspace_file', 'write_workspace_file'] as const)
    const hit = detectUnfinishedAgentPreamble({
      userPrompt: 'What can I improve in index.html to make this Christmas tree better?',
      visibleText:
        "Okay, I will analyze the `index.html` file to identify potential improvements for its Christmas tree rendering. Given the user's context of debugging rendering issues and providing a screenshot, I'll focus on making minimal changes that could address common canvas-related problems.",
      workspaceFolders: [tempWorkspace],
      allowedTools: allowed,
      executedTraces: []
    })
    expect(hit.unfinished).toBe(true)
    expect(hit.directive).toContain('read_workspace_file')
    expect(hit.directive).toContain('index.html')

    // Clarifying question ending in '?' must NOT trigger forced continuation
    const questionCheck = detectUnfinishedAgentPreamble({
      userPrompt: 'Help me improve my app',
      visibleText: 'I will help you with that — which file or component would you like me to focus on first?',
      workspaceFolders: [tempWorkspace],
      allowedTools: allowed,
      executedTraces: []
    })
    expect(questionCheck.unfinished).toBe(false)

    // Full end-to-end AgentService execution loop test
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('test'))
    const registry = new ModelRegistryService(db, providers)
    const router = new RouterService(db, providers, registry, settings, activity)
    const memory = new MemoryService(db)
    const tools = new AgentToolsService(http, noopDesktop)
    const agents = new AgentService(
      db,
      providers,
      registry,
      router,
      settings,
      memory,
      activity,
      tools,
      noopDesktop,
      creds,
      http,
      protectedDir
    )

    const lms = providers.create({
      kind: 'lmstudio',
      name: 'LM Studio Local',
      baseUrl: `${baseOrigin}/lmstudio/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'google/gemma-3-4b',
      params: {}
    })
    await providers.refreshModels(lms.id)

    const coder = agents.listAgents().find((a) => a.id === 'builtin-agent-coder')!
    expect(coder.continueUntilDone).toBe(true)

    // Validate IPC schema accepts continueUntilDone and maxSteps up to 30
    const parsedInput = IPC_SCHEMAS['agents:create'].parse({
      name: coder.name,
      description: coder.description,
      rolePrompt: coder.rolePrompt,
      configId: lms.id,
      modelId: 'google/gemma-3-4b',
      workspaceFolders: [],
      enabledTools: coder.enabledTools,
      approvalMode: 'confirm-sensitive',
      maxSteps: 15,
      voiceAutoSpeak: false,
      screenWatchEnabled: false,
      screenSourceId: null,
      useFreeFileMap: false,
      promptCloudEscalation: true,
      continueUntilDone: true
    })
    agents.updateAgent(coder.id, parsedInput as Parameters<typeof agents.updateAgent>[1])

    const run = agents.createRun(coder.id, 'Tree canvas review', [tempWorkspace])
    agentStepCounter = 0
    recordedLastMessages.length = 0

    const finished = await agents.executeRun(
      {
        runRequestId: 'agrun_continue_until_done_1',
        agentId: coder.id,
        runId: run.id,
        prompt: 'What can I improve in index.html to make this tree better?'
      },
      () => undefined
    )

    expect(agentStepCounter).toBe(3)
    expect(recordedLastMessages[1]).toContain('Continue Until Done')
    expect(recordedLastMessages[1]).toContain('read_workspace_file')
    expect(recordedLastMessages[2]).toContain('<tool_result name="read_workspace_file" status="ok">')
    const assistantTurn = finished.turns.find((t) => t.role === 'assistant')!
    expect(assistantTurn.status).toBe('complete')
    expect(assistantTurn.toolTraces).toHaveLength(1)
    expect(assistantTurn.toolTraces[0]?.toolId).toBe('read_workspace_file')
    expect(assistantTurn.content).toContain('devicePixelRatio')

    // Now test exact Qwen4 + LM Studio Happy Birthday website scenario:
    // 1) "make me a website for happy birthday?" is recognized as a workspace change request
    expect(isWorkspaceChangeRequest('make me a website for happy birthday?')).toBe(true)

    // 2) Exact Qwen4 XML <tool_call><function=list_workspace_files><parameter=path>...</parameter></function></tool_call> parses cleanly
    const exactScreenshotXml = `<tool_call>\n<function=list_workspace_files>\n<parameter=path>\nC:\\Users\\Luni\\Downloads\\birthday\n</parameter>\n</function>\n</tool_call>`
    const parsedQwenXml = extractToolCalls(exactScreenshotXml, new Set(coder.enabledTools))
    expect(parsedQwenXml.cleanProse).toBe('')
    expect(parsedQwenXml.calls).toEqual([
      {
        name: 'list_workspace_files',
        arguments: { path: 'C:\\Users\\Luni\\Downloads\\birthday' }
      }
    ])

    // 3) Full 4-step LM Studio Qwen4 execution: SSE delta.tool_calls -> transitional stop recovery -> Qwen4 XML write_workspace_file -> file written to disk!
    agents.updateAgent(coder.id, {
      ...(parsedInput as Parameters<typeof agents.updateAgent>[1]),
      approvalMode: 'autonomous'
    })
    const bdayRun = agents.createRun(coder.id, 'Happy Birthday site', [birthdayWorkspace])
    qwenBirthdayScenario = true
    agentStepCounter = 0
    recordedLastMessages.length = 0

    const bdayFinished = await agents.executeRun(
      {
        runRequestId: 'agrun_qwen4_birthday_1',
        agentId: coder.id,
        runId: bdayRun.id,
        prompt: 'make me a website for happy birthday?'
      },
      () => undefined
    )
    qwenBirthdayScenario = false

    expect(agentStepCounter).toBe(4)
    const bdayTurn = bdayFinished.turns.find((t) => t.role === 'assistant')!
    expect(bdayTurn.status).toBe('complete')
    expect(bdayTurn.toolTraces.map((t) => t.toolId)).toEqual([
      'list_workspace_files',
      'write_workspace_file'
    ])
    const createdHtmlPath = join(birthdayWorkspace, 'index.html')
    expect(existsSync(createdHtmlPath)).toBe(true)
    expect(readFileSync(createdHtmlPath, 'utf8')).toContain('<h1>Happy Birthday!</h1>')
    expect(bdayTurn.content).toContain('Created `index.html`')

    db.close()
  })
})
