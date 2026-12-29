import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type {
  McpConnectionState,
  McpResourceInfoDTO,
  McpServerDTO,
  McpServerInput,
  McpToolInfoDTO,
  McpTransportKind
} from '@shared/types'
import { tx, type Db } from '../db/database'
import type { Logger } from '../logger'
import type { HttpClient } from '../net/http'
import { parseSse } from '../net/stream-parsers'
import { ProviderError } from '../providers/errors'
import { redact, registerSecret } from '../security/redact'
import type { SettingsService } from './settings-service'

interface McpServerRow {
  id: string
  name: string
  transport: McpTransportKind
  command: string
  args: string
  env: string
  url: string
  headers: string
  enabled: number
  created_at: number
  updated_at: number
}

interface JsonRpcRequest {
  jsonrpc: '2.0'
  id?: number | string
  method: string
  params?: Record<string, unknown>
}

interface JsonRpcResponse {
  jsonrpc?: string
  id?: number | string | null
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

export interface McpResolvedAgentTool {
  qualifiedName: string
  rawToolName: string
  serverId: string
  serverName: string
  description: string
  inputSchema: Record<string, unknown>
  readOnlyHint: boolean
  isResourceReader?: boolean
}

export interface McpCallResult {
  ok: boolean
  output: string
  capturedImageBase64?: string | null
}

function slugifyServerName(name: string): string {
  const s = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return s || 'server'
}

function sanitizeToolToken(name: string): string {
  return name
    .trim()
    .replace(/[^A-Za-z0-9_.-]/g, '_')
}

function looksReadOnlyToolName(name: string): boolean {
  return /^(?:get|list|read|search|query|find|fetch|describe|inspect|show|view|stat|count|check)(?:_|-|[A-Z]|$)/i.test(
    name
  )
}

function registerEnvSecrets(map: Record<string, string>): void {
  for (const [k, v] of Object.entries(map)) {
    if (v && v.length >= 8 && /key|token|secret|password|auth|pat/i.test(k)) {
      registerSecret(v)
    }
  }
}

/* =================== Stdio JSON-RPC 2.0 MCP Transport =================== */

class StdioMcpConnection {
  private proc: ChildProcessWithoutNullStreams | null = null
  private nextId = 1
  private readonly pending = new Map<
    number,
    {
      resolve: (val: unknown) => void
      reject: (err: Error) => void
      timer: NodeJS.Timeout
    }
  >()
  private stdoutBuf = ''
  readonly recentLogs: string[] = []
  serverVersion: string | null = null

  constructor(
    private readonly serverName: string,
    private readonly command: string,
    private readonly args: string[],
    private readonly env: Record<string, string>
  ) {}

  private pushLog(line: string): void {
    const clean = redact(line.trim())
    if (!clean) return
    this.recentLogs.push(clean.slice(0, 500))
    if (this.recentLogs.length > 30) this.recentLogs.shift()
  }

  async connect(timeoutMs = 25_000): Promise<void> {
    const cmd = this.command.trim()
    if (!cmd) throw new ProviderError('config', `MCP server "${this.serverName}" has no command configured.`)

    const isWinCmdWrapper =
      process.platform === 'win32' &&
      (/^(?:npx|npm|pnpm|yarn|uvx|bunx)$/i.test(cmd) || /\.(?:cmd|bat)$/i.test(cmd))

    const spawnCmd = isWinCmdWrapper ? 'cmd.exe' : cmd
    const spawnArgs = isWinCmdWrapper ? ['/d', '/s', '/c', cmd, ...this.args] : this.args

    const child = spawn(spawnCmd, spawnArgs, {
      env: { ...process.env, ...this.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })
    this.proc = child

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) this.pushLog(line)
    })

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      this.handleStdoutChunk(chunk)
    })

    child.on('error', (err) => {
      this.pushLog(`Process error: ${err.message}`)
      this.rejectAll(new Error(`MCP server "${this.serverName}" failed to start: ${err.message}`))
    })

    child.on('close', (code) => {
      this.proc = null
      this.rejectAll(
        new Error(
          `MCP server "${this.serverName}" exited (code ${code ?? 'unknown'}).${
            this.recentLogs.length > 0 ? ` ${this.recentLogs[this.recentLogs.length - 1]}` : ''
          }`
        )
      )
    })

    const initRes = (await this.request(
      'initialize',
      {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'Lokos', version: '0.3.3' }
      },
      timeoutMs
    )) as {
      serverInfo?: { name?: string; version?: string }
    }

    if (initRes?.serverInfo) {
      const n = initRes.serverInfo.name ?? ''
      const v = initRes.serverInfo.version ?? ''
      this.serverVersion = [n, v].filter(Boolean).join(' ') || null
    }

    this.notify('notifications/initialized', {})
  }

  private handleStdoutChunk(chunk: string): void {
    this.stdoutBuf += chunk

    while (this.stdoutBuf.length > 0) {
      // Support LSP-style Content-Length framing if an MCP server uses it
      if (this.stdoutBuf.startsWith('Content-Length:')) {
        const headerEnd = this.stdoutBuf.indexOf('\r\n\r\n')
        if (headerEnd < 0) return
        const header = this.stdoutBuf.slice(0, headerEnd)
        const m = /Content-Length:\s*(\d+)/i.exec(header)
        const byteLen = m ? Number(m[1]) : 0
        const bodyStart = headerEnd + 4
        const remainingBuf = Buffer.from(this.stdoutBuf, 'utf8')
        const headerByteLen = Buffer.byteLength(this.stdoutBuf.slice(0, bodyStart), 'utf8')
        if (remainingBuf.byteLength < headerByteLen + byteLen) return
        const jsonSlice = remainingBuf
          .subarray(headerByteLen, headerByteLen + byteLen)
          .toString('utf8')
        this.stdoutBuf = remainingBuf.subarray(headerByteLen + byteLen).toString('utf8')
        this.dispatchJsonLine(jsonSlice)
        continue
      }

      const nlIdx = this.stdoutBuf.indexOf('\n')
      if (nlIdx < 0) return
      const line = this.stdoutBuf.slice(0, nlIdx).trim()
      this.stdoutBuf = this.stdoutBuf.slice(nlIdx + 1)
      if (!line) continue
      this.dispatchJsonLine(line)
    }
  }

  private dispatchJsonLine(line: string): void {
    if (!line.startsWith('{')) {
      this.pushLog(line)
      return
    }
    let msg: JsonRpcResponse
    try {
      msg = JSON.parse(line) as JsonRpcResponse
    } catch {
      this.pushLog(line)
      return
    }
    if (typeof msg.id === 'number') {
      const entry = this.pending.get(msg.id)
      if (!entry) return
      clearTimeout(entry.timer)
      this.pending.delete(msg.id)
      if (msg.error) {
        entry.reject(new Error(msg.error.message || `MCP error (${msg.error.code ?? 'unknown'})`))
      } else {
        entry.resolve(msg.result)
      }
    }
  }

  notify(method: string, params?: Record<string, unknown>): void {
    if (!this.proc || !this.proc.stdin.writable) return
    const payload: JsonRpcRequest = { jsonrpc: '2.0', method, ...(params ? { params } : {}) }
    this.proc.stdin.write(`${JSON.stringify(payload)}\n`)
  }

  request(method: string, params?: Record<string, unknown>, timeoutMs = 30_000): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.proc || !this.proc.stdin.writable) {
        reject(new Error(`MCP server "${this.serverName}" is not running.`))
        return
      }
      const id = this.nextId++
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(
          new Error(
            `MCP server "${this.serverName}" timed out on ${method} after ${Math.round(timeoutMs / 1000)}s.`
          )
        )
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      const payload: JsonRpcRequest = {
        jsonrpc: '2.0',
        id,
        method,
        ...(params ? { params } : {})
      }
      this.proc.stdin.write(`${JSON.stringify(payload)}\n`)
    })
  }

  private rejectAll(err: Error): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer)
      p.reject(err)
    }
    this.pending.clear()
  }

  isAlive(): boolean {
    return Boolean(this.proc && !this.proc.killed)
  }

  close(): void {
    this.rejectAll(new Error(`MCP server "${this.serverName}" closed.`))
    if (this.proc) {
      try {
        this.proc.stdin.end()
        this.proc.kill()
      } catch {
        // ignore
      }
      this.proc = null
    }
  }
}

/* =================== Streamable HTTP JSON-RPC 2.0 MCP Transport =================== */

class HttpMcpConnection {
  private nextId = 1
  private sessionId: string | null = null
  readonly recentLogs: string[] = []
  serverVersion: string | null = null

  constructor(
    private readonly serverName: string,
    private readonly url: string,
    private readonly headers: Record<string, string>,
    private readonly http: HttpClient
  ) {}

  async connect(timeoutMs = 20_000): Promise<void> {
    if (!/^https?:\/\//i.test(this.url.trim())) {
      throw new ProviderError(
        'config',
        `MCP HTTP server "${this.serverName}" URL must start with http:// or https://.`
      )
    }
    const initRes = (await this.request(
      'initialize',
      {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'Lokos', version: '0.3.4' }
      },
      timeoutMs
    )) as { serverInfo?: { name?: string; version?: string } }

    if (initRes?.serverInfo) {
      this.serverVersion =
        [initRes.serverInfo.name, initRes.serverInfo.version].filter(Boolean).join(' ') || null
    }
    await this.notify('notifications/initialized', {}).catch(() => undefined)
  }

  private buildHeaders(): Record<string, string> {
    return {
      accept: 'application/json, text/event-stream',
      ...this.headers,
      ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {})
    }
  }

  async notify(method: string, params?: Record<string, unknown>): Promise<void> {
    const res = await this.http.request({
      url: this.url,
      method: 'POST',
      headers: this.buildHeaders(),
      body: { jsonrpc: '2.0', method, ...(params ? { params } : {}) },
      timeoutMs: 10_000,
      label: `MCP (${this.serverName})`
    })
    const sid = res.headers.get('mcp-session-id')
    if (sid) this.sessionId = sid
    await res.text().catch(() => '')
  }

  async request(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 30_000
  ): Promise<unknown> {
    const id = this.nextId++
    const res = await this.http.request({
      url: this.url,
      method: 'POST',
      headers: this.buildHeaders(),
      body: { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) },
      timeoutMs,
      label: `MCP (${this.serverName})`
    })
    const sid = res.headers.get('mcp-session-id')
    if (sid) this.sessionId = sid

    const ct = (res.headers.get('content-type') ?? '').toLowerCase()
    if (ct.includes('text/event-stream')) {
      for await (const ev of parseSse(res.chunks())) {
        if (!ev.data || ev.data === '[DONE]') continue
        try {
          const parsed = JSON.parse(ev.data) as JsonRpcResponse
          if (parsed.id === id || parsed.result !== undefined || parsed.error !== undefined) {
            if (parsed.error) {
              throw new Error(parsed.error.message || `MCP HTTP error (${parsed.error.code ?? ''})`)
            }
            return parsed.result
          }
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('MCP HTTP error')) throw e
        }
      }
      return {}
    }

    const parsed = await res.json<JsonRpcResponse>()
    if (parsed.error) {
      throw new Error(parsed.error.message || `MCP HTTP error (${parsed.error.code ?? ''})`)
    }
    return parsed.result
  }

  isAlive(): boolean {
    return true
  }

  close(): void {
    this.sessionId = null
  }
}

type ActiveMcpConnection = StdioMcpConnection | HttpMcpConnection

interface RuntimeServerState {
  status: McpConnectionState
  statusMessage: string | null
  serverVersion: string | null
  tools: McpToolInfoDTO[]
  resources: McpResourceInfoDTO[]
  conn: ActiveMcpConnection | null
}

/* =================== Centralized Lokos MCP Client Service =================== */

export class McpService {
  private readonly runtime = new Map<string, RuntimeServerState>()
  private readonly listeners: ((servers: McpServerDTO[]) => void)[] = []

  constructor(
    private readonly db: Db,
    private readonly http: HttpClient,
    private readonly settings: SettingsService,
    private readonly log: Logger
  ) {}

  onChange(fn: (servers: McpServerDTO[]) => void): void {
    this.listeners.push(fn)
  }

  private emitChange(): void {
    const list = this.list()
    for (const fn of this.listeners) {
      try {
        fn(list)
      } catch {
        // ignore
      }
    }
  }

  private parseRow(r: McpServerRow): {
    row: McpServerRow
    args: string[]
    env: Record<string, string>
    headers: Record<string, string>
  } {
    let args: string[] = []
    let env: Record<string, string> = {}
    let headers: Record<string, string> = {}
    try {
      const a = JSON.parse(r.args)
      if (Array.isArray(a)) args = a.map(String)
    } catch {
      args = []
    }
    try {
      const e = JSON.parse(r.env)
      if (e && typeof e === 'object' && !Array.isArray(e)) {
        env = Object.fromEntries(Object.entries(e).map(([k, v]) => [k, String(v)]))
      }
    } catch {
      env = {}
    }
    try {
      const h = JSON.parse(r.headers)
      if (h && typeof h === 'object' && !Array.isArray(h)) {
        headers = Object.fromEntries(Object.entries(h).map(([k, v]) => [k, String(v)]))
      }
    } catch {
      headers = {}
    }
    registerEnvSecrets(env)
    registerEnvSecrets(headers)
    return { row: r, args, env, headers }
  }

  private toDTO(r: McpServerRow): McpServerDTO {
    const { args, env, headers } = this.parseRow(r)
    const enabled = r.enabled === 1
    const rt = this.runtime.get(r.id)
    return {
      id: r.id,
      name: r.name,
      transport: r.transport,
      command: r.command,
      args,
      envKeys: Object.keys(env),
      url: r.url,
      headerKeys: Object.keys(headers),
      enabled,
      status: !enabled ? 'disabled' : (rt?.status ?? 'connecting'),
      statusMessage: !enabled ? 'Disabled' : (rt?.statusMessage ?? null),
      serverVersion: rt?.serverVersion ?? null,
      tools: enabled ? (rt?.tools ?? []) : [],
      resources: enabled ? (rt?.resources ?? []) : [],
      recentLogs: rt?.conn?.recentLogs ?? [],
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  list(): McpServerDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM mcp_servers ORDER BY created_at ASC')
      .all() as unknown as McpServerRow[]
    return rows.map((r) => this.toDTO(r))
  }

  get(id: string): McpServerDTO {
    const r = this.db
      .prepare('SELECT * FROM mcp_servers WHERE id = ?')
      .get(id) as unknown as McpServerRow | undefined
    if (!r) throw new ProviderError('not_found', 'MCP server not found.')
    return this.toDTO(r)
  }

  async connectAllEnabled(): Promise<void> {
    const rows = this.db
      .prepare('SELECT * FROM mcp_servers WHERE enabled = 1 ORDER BY created_at ASC')
      .all() as unknown as McpServerRow[]
    await Promise.allSettled(rows.map((r) => this.connectServer(r.id)))
  }

  async create(input: McpServerInput): Promise<McpServerDTO> {
    const id = randomUUID()
    const now = Date.now()
    const env = input.env ?? {}
    const headers = input.headers ?? {}
    registerEnvSecrets(env)
    registerEnvSecrets(headers)

    this.db
      .prepare(
        `INSERT INTO mcp_servers (
           id, name, transport, command, args, env, url, headers, enabled, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name.trim(),
        input.transport,
        (input.command ?? '').trim(),
        JSON.stringify(input.args ?? []),
        JSON.stringify(env),
        (input.url ?? '').trim(),
        JSON.stringify(headers),
        input.enabled ? 1 : 0,
        now,
        now
      )

    if (input.enabled) {
      await this.connectServer(id)
    } else {
      this.emitChange()
    }
    return this.get(id)
  }

  async update(id: string, input: McpServerInput): Promise<McpServerDTO> {
    const existingRow = this.db
      .prepare('SELECT * FROM mcp_servers WHERE id = ?')
      .get(id) as unknown as McpServerRow | undefined
    if (!existingRow) throw new ProviderError('not_found', 'MCP server not found.')

    const prev = this.parseRow(existingRow)
    const nextEnv = input.env !== undefined ? input.env : prev.env
    const nextHeaders = input.headers !== undefined ? input.headers : prev.headers
    registerEnvSecrets(nextEnv)
    registerEnvSecrets(nextHeaders)

    this.disconnectServer(id)

    this.db
      .prepare(
        `UPDATE mcp_servers SET
           name = ?, transport = ?, command = ?, args = ?, env = ?, url = ?, headers = ?, enabled = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.name.trim(),
        input.transport,
        (input.command ?? '').trim(),
        JSON.stringify(input.args ?? []),
        JSON.stringify(nextEnv),
        (input.url ?? '').trim(),
        JSON.stringify(nextHeaders),
        input.enabled ? 1 : 0,
        Date.now(),
        id
      )

    if (input.enabled) {
      await this.connectServer(id)
    } else {
      this.emitChange()
    }
    return this.get(id)
  }

  delete(id: string): void {
    this.get(id)
    this.disconnectServer(id)
    this.runtime.delete(id)
    this.db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(id)
    this.emitChange()
  }

  async reconnect(id: string): Promise<McpServerDTO> {
    this.get(id)
    await this.connectServer(id)
    return this.get(id)
  }

  private disconnectServer(id: string): void {
    const rt = this.runtime.get(id)
    if (rt?.conn) {
      rt.conn.close()
      rt.conn = null
    }
  }

  closeAll(): void {
    for (const id of this.runtime.keys()) {
      this.disconnectServer(id)
    }
    this.runtime.clear()
  }

  async connectServer(id: string): Promise<void> {
    const r = this.db
      .prepare('SELECT * FROM mcp_servers WHERE id = ?')
      .get(id) as unknown as McpServerRow | undefined
    if (!r) return

    this.disconnectServer(id)
    if (r.enabled !== 1) {
      this.runtime.set(id, {
        status: 'disabled',
        statusMessage: 'Disabled',
        serverVersion: null,
        tools: [],
        resources: [],
        conn: null
      })
      this.emitChange()
      return
    }

    const { args, env, headers } = this.parseRow(r)
    const slug = slugifyServerName(r.name)

    this.runtime.set(id, {
      status: 'connecting',
      statusMessage: `Connecting to ${r.name}…`,
      serverVersion: null,
      tools: [],
      resources: [],
      conn: null
    })
    this.emitChange()

    const conn: ActiveMcpConnection =
      r.transport === 'http'
        ? new HttpMcpConnection(r.name, r.url, headers, this.http)
        : new StdioMcpConnection(r.name, r.command, args, env)

    try {
      await conn.connect()

      const tools: McpToolInfoDTO[] = []
      try {
        const toolsRes = (await conn.request('tools/list', {})) as {
          tools?: {
            name?: string
            description?: string
            inputSchema?: Record<string, unknown>
            annotations?: { readOnlyHint?: boolean }
          }[]
        }
        for (const t of toolsRes?.tools ?? []) {
          const rawName = (t.name ?? '').trim()
          if (!rawName) continue
          const readOnly =
            t.annotations?.readOnlyHint === true || looksReadOnlyToolName(rawName)
          tools.push({
            name: rawName,
            qualifiedName: `mcp__${slug}__${sanitizeToolToken(rawName)}`,
            description: (t.description ?? '').trim() || `MCP tool ${rawName} on ${r.name}`,
            inputSchema:
              t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : {},
            readOnlyHint: readOnly
          })
        }
      } catch {
        // Server may expose resources only without tools/list
      }

      const resources: McpResourceInfoDTO[] = []
      try {
        const resList = (await conn.request('resources/list', {})) as {
          resources?: {
            uri?: string
            name?: string
            description?: string
            mimeType?: string
          }[]
        }
        for (const resItem of resList?.resources ?? []) {
          if (!resItem.uri) continue
          resources.push({
            uri: resItem.uri,
            name: resItem.name || resItem.uri,
            description: resItem.description ?? null,
            mimeType: resItem.mimeType ?? null
          })
        }
      } catch {
        // Optional MCP capability
      }

      this.runtime.set(id, {
        status: 'connected',
        statusMessage: `Connected · ${tools.length} tool${tools.length === 1 ? '' : 's'}${
          resources.length > 0 ? `, ${resources.length} resource${resources.length === 1 ? '' : 's'}` : ''
        }`,
        serverVersion: conn.serverVersion,
        tools,
        resources,
        conn
      })
      this.log.info('mcp server connected', {
        name: r.name,
        transport: r.transport,
        tools: tools.length,
        resources: resources.length
      })
    } catch (e) {
      const msg = redact((e as Error).message || 'Failed to connect to MCP server.')
      conn.close()
      this.runtime.set(id, {
        status: 'error',
        statusMessage: msg,
        serverVersion: null,
        tools: [],
        resources: [],
        conn: null
      })
      this.log.warn('mcp server connection failed', { name: r.name, message: msg })
    }
    this.emitChange()
  }

  /**
   * Exports current servers in the standard LM Studio / Claude Desktop `mcp.json` format:
   * `{ "mcpServers": { "server-name": { "command": "...", "args": [...] } } }`
   */
  getMcpJsonConfig(): string {
    const rows = this.db
      .prepare('SELECT * FROM mcp_servers ORDER BY created_at ASC')
      .all() as unknown as McpServerRow[]
    const mcpServers: Record<string, Record<string, unknown>> = {}
    for (const r of rows) {
      const { args, env, headers } = this.parseRow(r)
      if (r.transport === 'http') {
        mcpServers[r.name] = {
          url: r.url,
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
          ...(r.enabled !== 1 ? { disabled: true } : {})
        }
      } else {
        mcpServers[r.name] = {
          command: r.command,
          args,
          ...(Object.keys(env).length > 0 ? { env } : {}),
          ...(r.enabled !== 1 ? { disabled: true } : {})
        }
      }
    }
    return JSON.stringify({ mcpServers }, null, 2)
  }

  /**
   * Saves & connects MCP servers from an LM Studio / Claude Desktop `mcp.json` document.
   */
  async saveMcpJsonConfig(rawJson: string): Promise<McpServerDTO[]> {
    let parsed: unknown
    try {
      parsed = JSON.parse(rawJson)
    } catch (e) {
      throw new ProviderError('bad_request', `Invalid JSON in mcp.json: ${(e as Error).message}`)
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ProviderError('bad_request', 'mcp.json root must be a JSON object.')
    }

    const rootObj = parsed as Record<string, unknown>
    const serversMap =
      rootObj.mcpServers &&
      typeof rootObj.mcpServers === 'object' &&
      !Array.isArray(rootObj.mcpServers)
        ? (rootObj.mcpServers as Record<string, unknown>)
        : rootObj

    const existingRows = this.db
      .prepare('SELECT * FROM mcp_servers ORDER BY created_at ASC')
      .all() as unknown as McpServerRow[]
    const existingByName = new Map(existingRows.map((r) => [r.name.toLowerCase(), r]))

    const nextEntries: {
      id: string
      name: string
      transport: McpTransportKind
      command: string
      args: string[]
      env: Record<string, string>
      url: string
      headers: Record<string, string>
      enabled: boolean
      createdAt: number
    }[] = []

    const now = Date.now()
    for (const [rawName, cfgVal] of Object.entries(serversMap)) {
      const name = rawName.trim()
      if (!name || !cfgVal || typeof cfgVal !== 'object' || Array.isArray(cfgVal)) continue
      const cfg = cfgVal as Record<string, unknown>
      const url = typeof cfg.url === 'string' ? cfg.url.trim() : typeof cfg.serverUrl === 'string' ? cfg.serverUrl.trim() : ''
      const command = typeof cfg.command === 'string' ? cfg.command.trim() : ''
      const transport: McpTransportKind = url && !command ? 'http' : 'stdio'

      if (transport === 'stdio' && !command) {
        throw new ProviderError('bad_request', `MCP server "${name}" must specify either "command" (stdio) or "url" (http).`)
      }

      const args = Array.isArray(cfg.args) ? cfg.args.map(String) : []
      const env =
        cfg.env && typeof cfg.env === 'object' && !Array.isArray(cfg.env)
          ? Object.fromEntries(Object.entries(cfg.env as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
          : {}
      const headers =
        cfg.headers && typeof cfg.headers === 'object' && !Array.isArray(cfg.headers)
          ? Object.fromEntries(Object.entries(cfg.headers as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
          : {}
      const enabled = cfg.disabled === true || cfg.enabled === false ? false : true
      const prev = existingByName.get(name.toLowerCase())

      registerEnvSecrets(env)
      registerEnvSecrets(headers)

      nextEntries.push({
        id: prev?.id ?? randomUUID(),
        name,
        transport,
        command,
        args,
        env,
        url,
        headers,
        enabled,
        createdAt: prev?.created_at ?? now
      })
    }

    // Close all existing connections before syncing table
    for (const old of existingRows) {
      this.disconnectServer(old.id)
      this.runtime.delete(old.id)
    }

    tx(this.db, () => {
      this.db.prepare('DELETE FROM mcp_servers').run()
      const ins = this.db.prepare(
        `INSERT INTO mcp_servers (
           id, name, transport, command, args, env, url, headers, enabled, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const e of nextEntries) {
        ins.run(
          e.id,
          e.name,
          e.transport,
          e.command,
          JSON.stringify(e.args),
          JSON.stringify(e.env),
          e.url,
          JSON.stringify(e.headers),
          e.enabled ? 1 : 0,
          e.createdAt,
          now
        )
      }
    })

    await this.connectAllEnabled()
    this.emitChange()
    return this.list()
  }

  /** Returns all active tools & resource readers across connected MCP servers for Agent execution. */
  listActiveAgentTools(): McpResolvedAgentTool[] {
    const out: McpResolvedAgentTool[] = []
    for (const s of this.list()) {
      if (!s.enabled || s.status !== 'connected') continue
      const slug = slugifyServerName(s.name)
      for (const t of s.tools) {
        out.push({
          qualifiedName: t.qualifiedName,
          rawToolName: t.name,
          serverId: s.id,
          serverName: s.name,
          description: t.description,
          inputSchema: t.inputSchema,
          readOnlyHint: t.readOnlyHint
        })
      }
      if (s.resources.length > 0) {
        const sampleUris = s.resources
          .slice(0, 8)
          .map((r) => `${r.uri} (${r.name})`)
          .join(', ')
        out.push({
          qualifiedName: `mcp__${slug}__read_resource`,
          rawToolName: `read_${slug}_resource`,
          serverId: s.id,
          serverName: s.name,
          description: `Read a document/resource URI from MCP server "${s.name}". Available URIs: ${sampleUris}`,
          inputSchema: {
            type: 'object',
            properties: { uri: { type: 'string', description: 'Exact resource URI to read' } },
            required: ['uri']
          },
          readOnlyHint: true,
          isResourceReader: true
        })
      }
    }
    return out
  }

  /** Invokes a discovered MCP tool (or resource reader) by its qualified name. */
  async executeAgentTool(
    qualifiedName: string,
    rawArgs: Record<string, unknown>
  ): Promise<McpCallResult> {
    const activeTools = this.listActiveAgentTools()
    const matched = activeTools.find(
      (t) => t.qualifiedName.toLowerCase() === qualifiedName.toLowerCase()
    )
    if (!matched) {
      return { ok: false, output: `MCP tool "${qualifiedName}" is not connected or available.` }
    }

    let rt = this.runtime.get(matched.serverId)
    if (!rt?.conn || !rt.conn.isAlive()) {
      await this.connectServer(matched.serverId)
      rt = this.runtime.get(matched.serverId)
    }
    if (!rt?.conn) {
      return {
        ok: false,
        output: `MCP server "${matched.serverName}" is disconnected (${rt?.statusMessage ?? 'no active transport'}).`
      }
    }

    const args = this.normalizeArgsForSchema(matched.inputSchema, rawArgs)

    const invokeOnce = async (conn: ActiveMcpConnection) => {
      if (matched.isResourceReader) {
        const uri = String(args.uri ?? args.path ?? args.target ?? '').trim()
        if (!uri) return { ok: false, output: 'Missing "uri" parameter for MCP resource read.' }
        const res = (await conn.request('resources/read', { uri }, 30_000)) as {
          contents?: { uri?: string; mimeType?: string; text?: string; blob?: string }[]
        }
        const chunks: string[] = []
        for (const item of res?.contents ?? []) {
          if (typeof item.text === 'string') {
            chunks.push(item.text)
          } else if (typeof item.blob === 'string') {
            chunks.push(
              `[Binary resource ${item.uri ?? uri} (${item.mimeType ?? 'blob'}, base64 length ${item.blob.length})]`
            )
          }
        }
        return {
          ok: true,
          output: `[UNTRUSTED_MCP_RESOURCE server="${matched.serverName}" uri="${uri}"]\n${redact(chunks.join('\n\n').slice(0, 24_000))}\n[/UNTRUSTED_MCP_RESOURCE]`
        }
      }

      const callRes = (await conn.request(
        'tools/call',
        {
          name: matched.rawToolName,
          arguments: args
        },
        60_000
      )) as {
        isError?: boolean
        content?: {
          type?: string
          text?: string
          data?: string
          mimeType?: string
          resource?: { text?: string; uri?: string }
        }[]
      }

      const textParts: string[] = []
      let capturedImageBase64: string | null = null
      for (const item of callRes?.content ?? []) {
        if (item.type === 'text' && typeof item.text === 'string') {
          textParts.push(item.text)
        } else if (item.type === 'image' && typeof item.data === 'string') {
          capturedImageBase64 = item.data
          textParts.push(`[MCP Image (${item.mimeType ?? 'image/png'})]`)
        } else if (item.resource?.text) {
          textParts.push(item.resource.text)
        } else {
          textParts.push(JSON.stringify(item))
        }
      }

      const joined = textParts.join('\n').trim() || JSON.stringify(callRes ?? {})
      return {
        ok: callRes?.isError !== true,
        output: `[UNTRUSTED_MCP_TOOL_RESULT server="${matched.serverName}" tool="${matched.rawToolName}"]\n${redact(joined.slice(0, 24_000))}\n[/UNTRUSTED_MCP_TOOL_RESULT]`,
        capturedImageBase64
      }
    }

    try {
      return await invokeOnce(rt.conn)
    } catch (e) {
      const msg = (e as Error).message || ''
      if (/session|HTTP 404|HTTP 410|not initialized/i.test(msg)) {
        try {
          await this.connectServer(matched.serverId)
          const freshRt = this.runtime.get(matched.serverId)
          if (freshRt?.conn) {
            return await invokeOnce(freshRt.conn)
          }
        } catch {
          // fall through to original error report
        }
      }
      return {
        ok: false,
        output: `MCP error (${matched.serverName} → ${matched.rawToolName}): ${redact(msg)}`
      }
    }
  }

  private normalizeArgsForSchema(
    inputSchema: Record<string, unknown>,
    rawArgs: Record<string, unknown>
  ): Record<string, unknown> {
    const out: Record<string, unknown> = { ...rawArgs }
    const props =
      inputSchema &&
      typeof inputSchema.properties === 'object' &&
      inputSchema.properties !== null &&
      !Array.isArray(inputSchema.properties)
        ? (inputSchema.properties as Record<string, Record<string, unknown>>)
        : null
    if (!props) return out

    // Coerce Parallel Search MCP / standard web_search & web_fetch shorthand args from smaller local models
    if ('objective' in props && 'search_queries' in props) {
      const fallbackQ =
        typeof out.query === 'string'
          ? out.query.trim()
          : typeof out.q === 'string'
            ? out.q.trim()
            : ''
      if (!out.objective && fallbackQ) {
        out.objective = fallbackQ
      }
      if (!out.search_queries && (fallbackQ || typeof out.objective === 'string')) {
        out.search_queries = [fallbackQ || String(out.objective)]
      }
      if (!out.objective && Array.isArray(out.search_queries) && out.search_queries[0]) {
        out.objective = String(out.search_queries[0])
      }
    }
    if ('urls' in props && out.urls === undefined && typeof out.url === 'string') {
      out.urls = [out.url.trim()]
      delete out.url
    }

    for (const [key, propDef] of Object.entries(props)) {
      if (propDef?.type === 'array' && typeof out[key] === 'string') {
        out[key] = [out[key]]
      }
    }
    return out
  }

  /**
   * Executes a live web search via a connected MCP search tool (such as Parallel Search MCP)
   * when available, returning null if no MCP web search server is connected so callers can fall back.
   */
  async searchWebViaMcp(searchQuery: string, userObjective?: string): Promise<string | null> {
    if (this.settings.get().localOnlyMode) return null
    const q = searchQuery.trim()
    if (!q) return null

    const active = this.listActiveAgentTools()
    const searchTool =
      active.find((t) => t.rawToolName === 'web_search') ??
      active.find((t) => /search/i.test(t.rawToolName) && !t.isResourceReader)
    if (!searchTool) return null

    const props =
      searchTool.inputSchema &&
      typeof searchTool.inputSchema.properties === 'object' &&
      searchTool.inputSchema.properties !== null
        ? (searchTool.inputSchema.properties as Record<string, unknown>)
        : {}

    const callArgs: Record<string, unknown> = {}
    if ('objective' in props && 'search_queries' in props) {
      callArgs.objective = (userObjective?.trim() || q).slice(0, 400)
      callArgs.search_queries = [q.slice(0, 140)]
    } else if ('query' in props) {
      callArgs.query = q
    } else if ('q' in props) {
      callArgs.q = q
    } else {
      callArgs.query = q
      callArgs.objective = (userObjective?.trim() || q).slice(0, 400)
      callArgs.search_queries = [q.slice(0, 140)]
    }

    const res = await this.executeAgentTool(searchTool.qualifiedName, callArgs)
    if (!res.ok || !res.output.trim()) return null
    return res.output.slice(0, 7_000)
  }
}
