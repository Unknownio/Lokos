import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { CredentialStore, type SecretCipher } from '../src/main/security/credentials'
import { ActivityService } from '../src/main/services/activity-service'
import { AgentService } from '../src/main/services/agent-service'
import {
  AgentToolsService,
  type DesktopPlatformBridge
} from '../src/main/services/agent-tools-service'
import { DocumentService } from '../src/main/services/document-service'
import { McpService } from '../src/main/services/mcp-service'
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

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => resolve(raw))
  })
}

describe('Native MCP (stdio + HTTP + mcp.json) & Built-In Lokos Documents Hub Agent Tools', () => {
  let server: ReturnType<typeof createServer>
  let origin = ''
  let tempDir = ''
  let stdioScriptPath = ''
  let llmStep = 0
  const capturedSystemPrompts: string[] = []

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'lokos-mcp-docs-test-'))
    stdioScriptPath = join(tempDir, 'mock-stdio-mcp.cjs')

    // Real standalone Node.js stdio JSON-RPC 2.0 MCP server
    writeFileSync(
      stdioScriptPath,
      [
        "const readline = require('node:readline');",
        'const rl = readline.createInterface({ input: process.stdin, terminal: false });',
        "rl.on('line', (line) => {",
        '  const trimmed = line.trim();',
        '  if (!trimmed) return;',
        '  const msg = JSON.parse(trimmed);',
        '  if (msg.id === undefined || msg.id === null) return;',
        "  if (msg.method === 'initialize') {",
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'local-docs-mcp', version: '1.2.0' } } }) + '\\n');",
        '    return;',
        '  }',
        "  if (msg.method === 'tools/list') {",
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'lookup_manual_section', description: 'Search technical manual sections by topic', inputSchema: { type: 'object', properties: { topic: { type: 'string' } }, required: ['topic'] }, annotations: { readOnlyHint: true } }] } }) + '\\n');",
        '    return;',
        '  }',
        "  if (msg.method === 'resources/list') {",
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { resources: [{ uri: 'doc://handbook/architecture.md', name: 'Architecture Handbook', mimeType: 'text/markdown' }] } }) + '\\n');",
        '    return;',
        '  }',
        "  if (msg.method === 'tools/call') {",
        '    const topic = (msg.params && msg.params.arguments && msg.params.arguments.topic) || "general";',
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'Manual section for ' + topic + ': Use port 7443 with mTLS.' }] } }) + '\\n');",
        '    return;',
        '  }',
        "  if (msg.method === 'resources/read') {",
        "    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { contents: [{ uri: msg.params.uri, mimeType: 'text/markdown', text: '# Lokos Architecture\\nAll MCP servers run locally via JSON-RPC 2.0.' }] } }) + '\\n');",
        '    return;',
        '  }',
        "  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\\n');",
        '});'
      ].join('\n'),
      'utf8'
    )

    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url ?? '/'

      // Streamable HTTP MCP Server endpoint
      if (url === '/mcp-http') {
        const raw = await readBody(req)
        const rpc = JSON.parse(raw) as { id?: number; method: string; params?: Record<string, unknown> }
        if (rpc.id === undefined) {
          res.writeHead(202)
          res.end()
          return
        }
        res.writeHead(200, {
          'content-type': 'application/json',
          'mcp-session-id': 'sess-lokos-http-1'
        })
        if (rpc.method === 'initialize') {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: {
                protocolVersion: '2024-11-05',
                capabilities: { tools: {} },
                serverInfo: { name: 'http-notes-mcp', version: '2.0.0' }
              }
            })
          )
          return
        }
        if (rpc.method === 'tools/list') {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: {
                tools: [
                  {
                    name: 'get_release_checklist',
                    description: 'Fetch release checklist items',
                    inputSchema: { type: 'object', properties: {} },
                    annotations: { readOnlyHint: true }
                  }
                ]
              }
            })
          )
          return
        }
        if (rpc.method === 'resources/list') {
          res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { resources: [] } }))
          return
        }
        if (rpc.method === 'tools/call') {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: {
                content: [{ type: 'text', text: 'Checklist: 1) Run vitest 2) Build Electron bundle.' }]
              }
            })
          )
          return
        }
        res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: {} }))
        return
      }

      // Mock Local LM Studio Provider
      if (url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'qwen-mcp-agent', context_length: 32768 }] }))
        return
      }

      if (url === '/v1/chat/completions') {
        const body = JSON.parse(await readBody(req))
        const allJson = JSON.stringify(body.messages ?? [])
        if (allJson.includes('silent background memory curator')) {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.write('data: {"choices":[{"delta":{"content":"{\\"operations\\":[]}"},"finish_reason":"stop"}]}\n\n')
          res.write('data: [DONE]\n\n')
          res.end()
          return
        }

        capturedSystemPrompts.push(String(body.messages?.[0]?.content ?? ''))
        llmStep++
        res.writeHead(200, { 'content-type': 'text/event-stream' })

        if (llmStep === 1) {
          // Step 1: Agent reads uploaded Lokos Document AND queries Stdio MCP tool + MCP resource!
          const step1Calls = [
            '<tool_call>{"name":"read_document","arguments":{"name":"roadmap.md"}}</tool_call>',
            '<tool_call>{"name":"mcp__docs_stdio__lookup_manual_section","arguments":{"topic":"tls"}}</tool_call>',
            '<tool_call>{"name":"mcp__docs_stdio__read_resource","arguments":{"uri":"doc://handbook/architecture.md"}}</tool_call>'
          ].join('\n')
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: step1Calls }, finish_reason: 'stop' }] })}\n\n`
          )
        } else {
          // Step 2: Agent synthesizes findings from Documents Hub + MCP Server
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: 'Roadmap says Q1 launch, manual specifies port 7443 with mTLS, and handbook confirms JSON-RPC 2.0.' }, finish_reason: 'stop' }] })}\n\n`
          )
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
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('gives Agents built-in Documents Hub access + connects stdio & HTTP MCP servers via mcp.json', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const creds = new CredentialStore(db, testCipher)
    const http = new HttpClient(() => settings.get())
    const activity = new ActivityService(db)
    const providers = new ProviderService(db, creds, http, activity, createLogger('mcp-prov-test'))
    const registry = new ModelRegistryService(db, providers)
    const memory = new MemoryService(db)
    const router = new RouterService(db, providers, registry, settings, activity)
    const documents = new DocumentService(db, tempDir, {
      openPath: async () => '',
      showItemInFolder: () => undefined
    })
    const mcp = new McpService(db, http, settings, createLogger('mcp-test'))
    const agentTools = new AgentToolsService(http, noopDesktop, memory, documents)
    const agents = new AgentService(
      db,
      providers,
      registry,
      router,
      settings,
      memory,
      activity,
      agentTools,
      noopDesktop,
      creds,
      http,
      tempDir,
      documents,
      mcp
    )

    // 1. Built-in agents have list_documents, read_document, save_document enabled automatically via migration v13,
    // and Parallel Search MCP (https://search.parallel.ai/mcp) is seeded as the default MCP server via migration v14!
    const defaultMcpList = mcp.list()
    expect(defaultMcpList).toHaveLength(1)
    expect(defaultMcpList[0]?.name).toBe('Parallel Search MCP')
    expect(defaultMcpList[0]?.transport).toBe('http')
    expect(defaultMcpList[0]?.url).toBe('https://search.parallel.ai/mcp')
    expect(defaultMcpList[0]?.enabled).toBe(true)
    expect(JSON.parse(mcp.getMcpJsonConfig())).toEqual({
      mcpServers: {
        'Parallel Search MCP': {
          url: 'https://search.parallel.ai/mcp'
        }
      }
    })

    const coderAgent = agents.listAgents()[0]!
    expect(coderAgent.enabledTools).toContain('list_documents')
    expect(coderAgent.enabledTools).toContain('read_document')
    expect(coderAgent.enabledTools).toContain('save_document')

    // 2. Upload a user document to Lokos Documents Hub & test list_documents / save_document directly
    documents.upload({
      name: 'roadmap.md',
      mimeType: 'text/markdown',
      kind: 'text',
      sizeBytes: 42,
      data: '# Product Roadmap\nLaunch v1.0 in Q1 with MCP.'
    })

    const listRes = await agentTools.execute(
      'list_documents',
      { query: 'roadmap' },
      { workspaceFolders: [], protectedDataDir: tempDir, screenSourceId: null, documents }
    )
    expect(listRes.ok).toBe(true)
    expect(listRes.output).toContain('roadmap.md')

    const saveRes = await agentTools.execute(
      'save_document',
      { name: 'agent-summary.md', content: 'Generated summary from Agent.', notes: 'Auto-saved' },
      { workspaceFolders: [], protectedDataDir: tempDir, screenSourceId: null, documents }
    )
    expect(saveRes.ok).toBe(true)
    expect(documents.listAll().some((d) => d.name === 'agent-summary.md')).toBe(true)

    // 3. Import LM Studio-compatible mcp.json configuring BOTH a stdio server AND an HTTP server!
    const mcpJson = JSON.stringify({
      mcpServers: {
        'docs-stdio': {
          command: process.execPath,
          args: [stdioScriptPath]
        },
        'notes-http': {
          url: `${origin}/mcp-http`
        }
      }
    })
    const configured = await mcp.saveMcpJsonConfig(mcpJson)
    expect(configured).toHaveLength(2)
    expect(configured.every((s) => s.status === 'connected')).toBe(true)

    const activeMcpTools = mcp.listActiveAgentTools()
    const qualifiedNames = activeMcpTools.map((t) => t.qualifiedName)
    expect(qualifiedNames).toContain('mcp__docs_stdio__lookup_manual_section')
    expect(qualifiedNames).toContain('mcp__docs_stdio__read_resource')
    expect(qualifiedNames).toContain('mcp__notes_http__get_release_checklist')

    // 4. Execute full AgentService multi-step run using BOTH Lokos Documents Hub & live MCP server!
    const prov = providers.create({
      kind: 'openai-compatible',
      name: 'Local Test LLM',
      baseUrl: `${origin}/v1`,
      enabled: true,
      timeoutMs: 10_000,
      defaultModel: 'qwen-mcp-agent',
      params: {},
      apiKey: null
    })
    await providers.refreshModels(prov.id)

    const updatedAgent = agents.updateAgent(coderAgent.id, {
      ...coderAgent,
      configId: prov.id,
      modelId: 'qwen-mcp-agent',
      approvalMode: 'confirm-sensitive'
    })
    const run = agents.createRun(updatedAgent.id, 'MCP + Documents Test')
    const finished = await agents.executeRun(
      {
        runRequestId: 'req_mcp_docs_e2e_1',
        agentId: updatedAgent.id,
        runId: run.id,
        prompt: 'Check roadmap.md in Documents and look up TLS in our MCP manual + architecture handbook.'
      },
      () => {}
    )

    // System prompt injected both built-in Documents tools and connected MCP tools
    expect(capturedSystemPrompts[0]).toContain('read_document')
    expect(capturedSystemPrompts[0]).toContain('mcp__docs_stdio__lookup_manual_section')
    expect(capturedSystemPrompts[0]).toContain('mcp__notes_http__get_release_checklist')

    const assistantTurn = finished.turns.find((t) => t.role === 'assistant')!
    expect(assistantTurn.status).toBe('complete')
    expect(assistantTurn.toolTraces).toHaveLength(3)
    expect(assistantTurn.toolTraces.every((tr) => tr.status === 'ok')).toBe(true)
    expect(assistantTurn.toolTraces[0]!.output).toContain('Launch v1.0 in Q1 with MCP')
    expect(assistantTurn.toolTraces[1]!.output).toContain('Use port 7443 with mTLS')
    expect(assistantTurn.toolTraces[2]!.output).toContain('All MCP servers run locally via JSON-RPC 2.0')
    expect(assistantTurn.content).toContain('port 7443 with mTLS')

    mcp.closeAll()
    db.close()
  })
})
