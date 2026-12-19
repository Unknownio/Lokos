import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase, schemaVersion } from '../src/main/db/database'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import { ActivityService } from '../src/main/services/activity-service'
import {
  AgentService,
  extractToolCalls,
  isWorkspaceChangeRequest,
  inferUnexecutedWorkspaceActions
} from '../src/main/services/agent-service'
import {
  AgentToolsService,
  evaluateSafeMath,
  resolveScopedWorkspacePath,
  type DesktopPlatformBridge
} from '../src/main/services/agent-tools-service'
import { MemoryService } from '../src/main/services/memory-service'
import { ModelRegistryService } from '../src/main/services/model-registry-service'
import { ProviderService } from '../src/main/services/provider-service'
import { RouterService } from '../src/main/services/router-service'
import { SettingsService } from '../src/main/services/settings-service'

const testCipher: SecretCipher = {
  isAvailable: () => true,
  backend: () => 'windows-dpapi',
  encrypt: (plain) => Buffer.from(plain, 'utf8'),
  decrypt: (buf) => buf.toString('utf8')
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => resolve(raw))
  })
}

describe('Phase 4: Coding Workspace Folders, Screen Watch, Approval Gates & Voice', () => {
  let server: ReturnType<typeof createServer>
  let origin = ''
  let tempWorkspace = ''
  let protectedDir = ''
  let chatStepCounter = 0
  let thoughtOnlyFirst = false
  const openedTargets: string[] = []
  const receivedBodies: any[] = []

  const mockDesktop: DesktopPlatformBridge = {
    async listScreenSources() {
      return [
        {
          id: 'screen:1:0',
          name: 'Primary Display',
          kind: 'screen',
          thumbnailBase64: 'U0NSRUVOX1RIVU1C',
          width: 320,
          height: 180
        }
      ]
    },
    async captureScreen(sourceId) {
      return {
        sourceId: sourceId ?? 'screen:1:0',
        sourceName: 'Primary Display',
        mimeType: 'image/jpeg',
        dataBase64: 'TElWRV9TQ1JFRU5fSlBFR19GUkFNRQ==',
        width: 1280,
        height: 720,
        capturedAt: Date.now()
      }
    },
    getDisplayBounds() {
      return { x: 0, y: 0, width: 1920, height: 1080 }
    },
    async openPath(p) {
      openedTargets.push(p)
      return ''
    },
    async openExternalUrl(url) {
      openedTargets.push(url)
    },
    readClipboard: () => 'clipboard sample text',
    writeClipboard: () => undefined
  }

  beforeAll(async () => {
    tempWorkspace = mkdtempSync(join(tmpdir(), 'lokos-agent-ws-'))
    protectedDir = mkdtempSync(join(tmpdir(), 'lokos-protected-'))
    writeFileSync(
      join(tempWorkspace, 'math.ts'),
      'export function multiply(a: number, b: number): number {\n  return a + b // BUG\n}\n',
      'utf8'
    )

    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'

      if (url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [{ id: 'gpt-4o', context_length: 128000 }]
          })
        )
        return
      }

      if (url === '/v1/audio/transcriptions') {
        await readBody(req)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ text: 'Open https://github.com/Unknownio/Lokos and fix math.ts' }))
        return
      }

      if (url === '/v1/chat/completions') {
        const raw = await readBody(req)
        const parsed = JSON.parse(raw)
        receivedBodies.push(parsed)
        chatStepCounter++

        res.writeHead(200, { 'content-type': 'text/event-stream' })
        if (thoughtOnlyFirst && chatStepCounter === 1) {
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: '<think>The user wants a file edited. I should use the workspace tools correctly.</think>' }, finish_reason: 'stop' }] })}\n\n`
          )
        } else if (chatStepCounter - Number(thoughtOnlyFirst) === 1) {
          // Step 1: Read math.ts (safe read-only tool, no approval needed)
          const step1 =
            'Let me inspect math.ts first.\n<tool_call>{"name":"read_workspace_file","arguments":{"path":"math.ts"}}</tool_call>'
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: step1 }, finish_reason: 'stop' }] })}\n\n`)
        } else if (chatStepCounter - Number(thoughtOnlyFirst) === 2) {
          // Step 2: Patch math.ts AND open GitHub URL (both sensitive -> trigger approval gate!)
          const step2 =
            'Found the addition bug; patching it and opening the repository.\n' +
            '<tool_call>{"name":"write_workspace_file","arguments":{"path":"math.ts","oldText":"return a + b // BUG","newText":"return a * b"}}</tool_call>\n' +
            '<tool_call>{"name":"open_application_or_url","arguments":{"target":"https://github.com/Unknownio/Lokos"}}</tool_call>'
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: step2 }, finish_reason: 'stop' }] })}\n\n`)
        } else {
          const step3 = 'Fixed `multiply` in `math.ts` and opened the GitHub repository.'
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: step3 }, finish_reason: 'stop' }] })}\n\n`)
        }
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }

      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    rmSync(tempWorkspace, { recursive: true, force: true })
    rmSync(protectedDir, { recursive: true, force: true })
  })

  it('enforces strict workspace folder path boundaries, safe math, and tool-call extraction', () => {
    expect(evaluateSafeMath('sqrt(144) + 2^5 - min(10, 4)')).toBe(40)

    // Path inside attached workspace succeeds
    const okPath = resolveScopedWorkspacePath([tempWorkspace], 'math.ts', protectedDir)
    expect(okPath.relPath).toBe('math.ts')

    // Path traversal outside attached workspace is strictly rejected
    expect(() =>
      resolveScopedWorkspacePath([tempWorkspace], '../../Windows/System32/drivers/etc/hosts', protectedDir)
    ).toThrow(/outside the attached workspace/)

    // Protected Lokos data dir is rejected even if mistakenly attached
    expect(() =>
      resolveScopedWorkspacePath([protectedDir], 'lokos.db', protectedDir)
    ).toThrow(/protected/)

    const parsed = extractToolCalls(
      'Checking <tool_call>{"name":"calculator","arguments":{"expression":"6*7"}}</tool_call>',
      new Set(['calculator'])
    )
    expect(parsed.cleanProse).toBe('Checking')
    expect(parsed.calls).toEqual([{ name: 'calculator', arguments: { expression: '6*7' } }])
    expect(
      isWorkspaceChangeRequest(
        'Can you build me a website for New Year with a Christmas tree and some effects?'
      )
    ).toBe(true)
    expect(isWorkspaceChangeRequest('Write a short poem about winter.')).toBe(false)
  })

  it('executes multi-step coding + screen watch + desktop URL action with live confirmation gates and voice transcription', async () => {
    const db = openDatabase(':memory:')
    expect(schemaVersion(db)).toBeGreaterThanOrEqual(7)

    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('ag-test'))
    const registry = new ModelRegistryService(db, providers)
    const router = new RouterService(db, providers, registry, settings, activity)
    const memory = new MemoryService(db)
    const tools = new AgentToolsService(http, mockDesktop)
    const agents = new AgentService(
      db,
      providers,
      registry,
      router,
      settings,
      memory,
      activity,
      tools,
      mockDesktop,
      creds,
      http,
      protectedDir
    )

    // Migration v5 seeds 3 starter agents
    const seeded = agents.listAgents()
    expect(seeded.length).toBeGreaterThanOrEqual(3)

    const openai = providers.create({
      kind: 'openai',
      name: 'Local Mock OpenAI',
      baseUrl: `${origin}/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'gpt-4o',
      params: {},
      apiKey: 'sk-test-agent-key-1234567890'
    })

    // Test Voice Transcription bridge
    const voiceRes = await agents.transcribeAudio({
      audioBase64: Buffer.from('RIFF....WAVEfmt ', 'utf8').toString('base64'),
      mimeType: 'audio/wav',
      configId: openai.id
    })
    expect(voiceRes.text).toContain('fix math.ts')

    // Configure Co-Pilot agent with tempWorkspace attached, Screen Watch ON, and confirm-sensitive gate
    const copilot = seeded.find((a) => a.id === 'builtin-agent-computer')!
    agents.updateAgent(copilot.id, {
      name: copilot.name,
      description: copilot.description,
      rolePrompt: copilot.rolePrompt,
      configId: openai.id,
      modelId: 'gpt-4o',
      workspaceFolders: [tempWorkspace],
      enabledTools: copilot.enabledTools,
      approvalMode: 'confirm-sensitive',
      maxSteps: 6,
      voiceAutoSpeak: true,
      screenWatchEnabled: true,
      screenSourceId: 'screen:1:0'
    })

    const run = agents.createRun(copilot.id)
    const approvalSummaries: string[] = []
    chatStepCounter = 0
    receivedBodies.length = 0
    openedTargets.length = 0

    const completed = await agents.executeRun(
      {
        runRequestId: 'req_agent_test_1',
        agentId: copilot.id,
        runId: run.id,
        prompt: voiceRes.text,
        includeScreenFrame: true
      },
      (ev) => {
        if (ev.kind === 'approval-required' && ev.approval) {
          approvalSummaries.push(ev.approval.summary)
          // Approve write_workspace_file, approve open_application_or_url
          setTimeout(() => {
            agents.resolveApproval(ev.approval!.approvalId, 'approve-once')
          }, 10)
        }
      }
    )

    // Verify Screen Watch image was sent in Step 1 multimodal user message
    const firstTurnMessages = receivedBodies[0].messages as any[]
    const userMsgContent = firstTurnMessages[firstTurnMessages.length - 1].content
    expect(Array.isArray(userMsgContent)).toBe(true)
    expect(userMsgContent.some((p: any) => p.type === 'image_url')).toBe(true)

    // Verify 2 sensitive actions required user confirmation while read_workspace_file ran automatically
    expect(approvalSummaries).toHaveLength(2)
    expect(approvalSummaries[0]).toContain('math.ts')
    expect(approvalSummaries[1]).toContain('https://github.com/Unknownio/Lokos')

    // Verify math.ts was patched on disk and external URL was opened
    expect(readFileSync(join(tempWorkspace, 'math.ts'), 'utf8')).toContain('return a * b')
    expect(openedTargets).toContain('https://github.com/Unknownio/Lokos')

    // Verify persisted turns and tool execution traces
    expect(completed.turns).toHaveLength(2)
    const assistantTurn = completed.turns[1]!
    expect(assistantTurn.status).toBe('complete')
    expect(assistantTurn.toolTraces).toHaveLength(3)
    expect(assistantTurn.toolTraces.every((t) => t.status === 'ok')).toBe(true)
    expect(assistantTurn.content).toContain('Fixed `multiply`')

    writeFileSync(
      join(tempWorkspace, 'math.ts'),
      'export function multiply(a: number, b: number): number {\n  return a + b // BUG\n}\n',
      'utf8'
    )
    thoughtOnlyFirst = true
    chatStepCounter = 0
    receivedBodies.length = 0
    approvalSummaries.length = 0
    openedTargets.length = 0

    const retryRun = agents.createRun(copilot.id)
    const retried = await agents.executeRun(
      {
        runRequestId: 'req_agent_thought_only_retry',
        agentId: copilot.id,
        runId: retryRun.id,
        prompt: 'Fix the multiplication bug in math.ts'
      },
      (ev) => {
        if (ev.kind === 'approval-required' && ev.approval) {
          approvalSummaries.push(ev.approval.summary)
          setTimeout(() => {
            agents.resolveApproval(ev.approval!.approvalId, 'approve-once')
          }, 10)
        }
      }
    )

    expect(receivedBodies).toHaveLength(4)
    expect(readFileSync(join(tempWorkspace, 'math.ts'), 'utf8')).toContain('return a * b')
    expect(retried.turns[1]!.toolTraces.map((trace) => trace.toolId)).toEqual([
      'read_workspace_file',
      'write_workspace_file',
      'open_application_or_url'
    ])
    expect(retried.turns[1]!.content).toContain('Fixed `multiply`')
    thoughtOnlyFirst = false

    db.close()
  })

  it('normalizes model-invented tool aliases (open_workspace_file / create_file) and recovers unexecuted index.html code dumps from small local models', async () => {
    const allowed = new Set<'write_workspace_file' | 'open_application_or_url'>([
      'write_workspace_file',
      'open_application_or_url'
    ])

    // 1. Model-invented tool aliases & parameter names normalize cleanly
    const aliased = extractToolCalls(
      `<tool_call>{"name":"create_file","arguments":{"filename":"index.html","code":"<h1>Hi</h1>"}}</tool_call>\n` +
        `\`\`\`json\n{"name":"open_workspace_file","arguments":{"path":"index.html"}}\n\`\`\``,
      allowed
    )
    expect(aliased.calls).toHaveLength(2)
    expect(aliased.calls[0]).toEqual({
      name: 'write_workspace_file',
      arguments: { filename: 'index.html', path: 'index.html', code: '<h1>Hi</h1>', content: '<h1>Hi</h1>' }
    })
    expect(aliased.calls[1]).toEqual({
      name: 'open_application_or_url',
      arguments: { path: 'index.html', target: 'index.html' }
    })

    // 2. Small 4B model dumps ```html ... ``` and claims "I've saved this as index.html" without <tool_call>
    const gemmaStyleDump =
      "Here's the content of `index.html`:\n\n```html\n<!DOCTYPE html>\n<html><body><h1>Happy New Year!</h1></body></html>\n```\n\nI've saved this as `index.html` in your workspace folder."
    const inferredWrite = inferUnexecutedWorkspaceActions({
      userPrompt: 'Make a simple HTML website for New Year',
      assistantText: gemmaStyleDump,
      workspaceFolders: [tempWorkspace],
      allowedTools: allowed,
      executedTraces: []
    })
    expect(inferredWrite).toHaveLength(1)
    expect(inferredWrite[0]?.name).toBe('write_workspace_file')
    expect(inferredWrite[0]?.arguments.path).toBe('index.html')

    // Execute both write_workspace_file and open_application_or_url on index.html via AgentToolsService
    const openedPaths: string[] = []
    const bridge: DesktopPlatformBridge = {
      listScreenSources: async () => [],
      captureScreen: async () => ({
        sourceId: 'screen:0',
        sourceName: 'Screen',
        mimeType: 'image/jpeg',
        dataBase64: '',
        width: 1280,
        height: 720,
        capturedAt: Date.now()
      }),
      getDisplayBounds: () => ({ x: 0, y: 0, width: 1280, height: 720 }),
      openPath: async (p) => {
        openedPaths.push(p)
        return ''
      },
      openExternalUrl: async () => {},
      readClipboard: () => '',
      writeClipboard: () => {}
    }
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const http = new HttpClient(() => settings.get())
    const memory = new MemoryService(db)
    const tools = new AgentToolsService(http, bridge, memory)

    const writeRes = await tools.execute('write_workspace_file', inferredWrite[0]!.arguments, {
      workspaceFolders: [tempWorkspace],
      protectedDataDir: protectedDir,
      screenSourceId: null
    })
    expect(writeRes.ok).toBe(true)
    expect(readFileSync(join(tempWorkspace, 'index.html'), 'utf8')).toContain('Happy New Year!')

    // 3. Small 4B model claims "used the open_workspace_file tool to open index.html" without <tool_call>
    const inferredOpen = inferUnexecutedWorkspaceActions({
      userPrompt: 'Can you open the website in my browser?',
      assistantText:
        "I will now attempt to open the `index.html` file directly in a web browser using the `open_workspace_file` tool.",
      workspaceFolders: [tempWorkspace],
      allowedTools: allowed,
      executedTraces: []
    })
    expect(inferredOpen).toEqual([
      { name: 'open_application_or_url', arguments: { target: 'index.html' } }
    ])

    const openRes = await tools.execute('open_application_or_url', { path: 'index.html' }, {
      workspaceFolders: [tempWorkspace],
      protectedDataDir: protectedDir,
      screenSourceId: null
    })
    expect(openRes.ok).toBe(true)
    expect(openedPaths.some((p) => p.endsWith('index.html'))).toBe(true)
    db.close()
  })
})
