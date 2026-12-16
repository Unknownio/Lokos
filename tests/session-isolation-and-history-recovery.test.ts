import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
import { AgentService } from '../src/main/services/agent-service'
import {
  AgentToolsService,
  type DesktopPlatformBridge
} from '../src/main/services/agent-tools-service'
import { AnalyticsService } from '../src/main/services/analytics-service'
import { ConversationService } from '../src/main/services/conversation-service'
import { MemoryService } from '../src/main/services/memory-service'
import { ModelRegistryService } from '../src/main/services/model-registry-service'
import { PromptService } from '../src/main/services/prompt-service'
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

describe('Session-Isolated Folders & File Maps, Frame-Diff Screen Watch, STT Routing & Historical Usage Recovery', () => {
  let tmpDir: string
  let projA: string
  let projB: string
  let server: ReturnType<typeof createServer>
  let baseOrigin: string
  const wirePayloads: any[] = []

  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'lokos-iso-'))
    projA = join(tmpDir, 'project-alpha')
    projB = join(tmpDir, 'project-beta')
    mkdirSync(projA, { recursive: true })
    mkdirSync(projB, { recursive: true })
    writeFileSync(join(projA, 'alpha.ts'), '// Alpha engine entry point\nexport const alpha = 1;\n')
    writeFileSync(join(projB, 'beta.ts'), '// Beta worker module\nexport const beta = 2;\n')

    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'gpt-4o', created: 1730000000 }] }))
        return
      }
      if (req.url === '/v1/chat/completions') {
        const body = JSON.parse(await readBody(req))
        wirePayloads.push(body)
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'Handled cleanly.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 15 } })}\n\n`
        )
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    baseOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()))
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  })

  it('isolates folders & file maps per session/chat, skips duplicate static screen frames, enforces webspeech STT, and recovers deleted usages from activity_log', async () => {
    const db = openDatabase(join(tmpDir, 'iso.db'))
    expect(schemaVersion(db)).toBeGreaterThanOrEqual(9)

    const credentials = new CredentialStore(db, testCipher)
    const settings = new SettingsService(db)
    settings.update({ memoryEnabled: false })
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(
      db,
      credentials,
      http,
      activity,
      createLogger('test-iso')
    )
    const registry = new ModelRegistryService(db, providers)
    const prompts = new PromptService(db)
    const memory = new MemoryService(db)
    const router = new RouterService(db, providers, registry, settings, activity)
    const conversations = new ConversationService(
      db,
      providers,
      registry,
      prompts,
      memory,
      settings,
      router
    )

    const staticDesktop: DesktopPlatformBridge = {
      async listScreenSources() {
        return []
      },
      async captureScreen() {
        return {
          sourceId: 'screen:0:0',
          sourceName: 'Entire screen',
          mimeType: 'image/jpeg',
          dataBase64: 'U1RBVElDX0ZSQVNFX0JZVEVTXzEyMzQ1', // static unchanged frame
          width: 1280,
          height: 720,
          capturedAt: Date.now()
        }
      },
      getDisplayBounds: () => ({ x: 0, y: 0, width: 1280, height: 720 }),
      openPath: async () => '',
      openExternalUrl: async () => {},
      readClipboard: () => '',
      writeClipboard: () => {}
    }

    const tools = new AgentToolsService(http, staticDesktop, memory)
    const agents = new AgentService(
      db,
      providers,
      registry,
      router,
      settings,
      memory,
      activity,
      tools,
      staticDesktop,
      credentials,
      http,
      join(tmpDir, 'protected-appdata')
    )
    const analytics = new AnalyticsService(db, providers, registry, credentials, settings, http)

    const openai = providers.create({
      kind: 'openai',
      name: 'OpenAI Cloud',
      baseUrl: `${baseOrigin}/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'gpt-4o',
      params: {},
      apiKey: 'sk-test-iso-1234567890'
    })
    await providers.refreshModels(openai.id)

    // 1. Pre-seed a historical deleted Gemini agent call in activity_log (timestamp 1 hour ago)
    const oneHourAgo = Date.now() - 3_600_000
    db.prepare(
      'INSERT INTO activity_log (ts, kind, config_id, ok, message) VALUES (?, ?, ?, 1, ?)'
    ).run(
      oneHourAgo,
      'agent.step',
      null,
      'Google Gemini · gemini-3-flash-preview: 18500 ms, 12000 output tokens'
    )

    // 2. Session A attaches projA; Session B starts clean with NO leaked folders!
    const coder = agents.listAgents().find((a) => a.id === 'builtin-agent-coder')!
    expect(coder.workspaceFolders).toEqual([])

    const runA = agents.createRun(coder.id, 'Session Alpha', [projA])
    const runB = agents.createRun(coder.id, 'Session Beta')
    expect(runA.workspaceFolders).toEqual([projA])
    expect(runB.workspaceFolders).toEqual([])

    await agents.buildWorkspaceFileMaps({
      requestId: 'fmap_runA',
      scopeType: 'agent_run',
      scopeId: runA.id
    })
    const mapsA = agents.getWorkspaceFileMaps({ scopeType: 'agent_run', scopeId: runA.id })
    const mapsB = agents.getWorkspaceFileMaps({ scopeType: 'agent_run', scopeId: runB.id })
    expect(mapsA[0]?.entries.some((e) => e.relPath === 'alpha.ts')).toBe(true)
    expect(mapsB).toEqual([])

    // 3. Chat A attaches projB with its own isolated File Map; Chat B has none!
    const chatA = conversations.createConversation({
      title: 'Chat Beta',
      configId: openai.id,
      modelId: 'gpt-4o',
      workspaceFolders: [projB]
    })
    const chatB = conversations.createConversation({
      title: 'Chat Clean',
      configId: openai.id,
      modelId: 'gpt-4o'
    })
    expect(chatA.workspaceFolders).toEqual([projB])
    expect(chatB.workspaceFolders).toEqual([])

    const chatMapsA = await agents.buildWorkspaceFileMaps({
      requestId: 'fmap_chatA',
      scopeType: 'conversation',
      scopeId: chatA.id
    })
    expect(chatMapsA[0]?.entries.some((e) => e.relPath === 'beta.ts')).toBe(true)

    // Deleting chatA automatically purges its isolated file_index rows without touching runA's map!
    conversations.deleteConversation(chatA.id)
    const remainingChatIndex = db
      .prepare(`SELECT COUNT(*) AS c FROM workspace_file_index WHERE scope_type = 'conversation' AND scope_id = ?`)
      .get(chatA.id) as { c: number }
    expect(remainingChatIndex.c).toBe(0)
    expect(
      agents.getWorkspaceFileMaps({ scopeType: 'agent_run', scopeId: runA.id })[0]?.entries.length
    ).toBe(1)

    // 4. Per-session Screen Watch + Static Frame-Diff Deduplication
    agents.updateRun(runA.id, { screenWatchEnabled: true })
    expect(agents.getRun(runB.id).screenWatchEnabled).toBe(false) // runB stays unaffected!

    wirePayloads.length = 0
    await agents.executeRun(
      {
        runRequestId: 'req_screen_t1',
        agentId: coder.id,
        runId: runA.id,
        prompt: 'What is on my screen?',
        overrideConfigId: openai.id,
        overrideModelId: 'gpt-4o'
      },
      () => undefined
    )
    // Turn 1 sends the image_url part
    const turn1UserMsg = wirePayloads[0].messages.find((m: any) => m.role === 'user')
    expect(Array.isArray(turn1UserMsg.content)).toBe(true)
    expect(turn1UserMsg.content.some((pt: any) => pt.type === 'image_url')).toBe(true)

    // Turn 2 with identical static screen skips duplicate image_url part via Frame-Diff!
    wirePayloads.length = 0
    await agents.executeRun(
      {
        runRequestId: 'req_screen_t2',
        agentId: coder.id,
        runId: runA.id,
        prompt: 'Still looking at the same screen.',
        overrideConfigId: openai.id,
        overrideModelId: 'gpt-4o'
      },
      () => undefined
    )
    const turn2LastUserMsg = [...wirePayloads[0].messages]
      .reverse()
      .find((m: any) => m.role === 'user')
    expect(typeof turn2LastUserMsg.content).toBe('string')
    expect(turn2LastUserMsg.content).toContain('Screen Watch Frame-Diff')

    // 5. Dedicated sttProviderId = 'webspeech' prevents cloud fallback
    settings.update({ sttProviderId: 'webspeech' })
    await expect(
      agents.transcribeAudio({ audioBase64: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEA', mimeType: 'audio/wav' })
    ).rejects.toThrow(/WebSpeech Only/i)

    // 6. Analytics recovers the deleted historical Gemini call from activity_log!
    const summary = await analytics.getSummary()
    const recoveredGemini = summary.modelRows.find(
      (r) => r.modelId === 'gemini-3-flash-preview'
    )
    expect(recoveredGemini).toBeDefined()
    expect(recoveredGemini?.outputTokens).toBe(12000)
    expect(recoveredGemini?.estimatedCostUsd).toBeGreaterThan(0.02)

    db.close()
  })
})
