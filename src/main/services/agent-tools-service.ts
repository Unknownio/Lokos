import { execFile } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync
} from 'node:fs'
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  normalize,
  relative,
  resolve,
  sep
} from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type {
  AgentToolDescriptor,
  AgentToolId,
  MemoryCategory,
  ScreenCaptureSourceDTO,
  ScreenFrameDTO,
  WorkspaceFolderSnapshotDTO
} from '@shared/types'
import type { HttpClient } from '../net/http'
import { redact } from '../security/redact'
import type { DocumentService } from './document-service'
import type { MemoryService } from './memory-service'
import { searchWeb } from './web-search'

const execFileAsync = promisify(execFile)

export interface DisplayBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface DesktopPlatformBridge {
  listScreenSources: () => Promise<ScreenCaptureSourceDTO[]>
  captureScreen: (sourceId?: string | null) => Promise<ScreenFrameDTO>
  getDisplayBounds: (sourceId?: string | null) => DisplayBounds
  openPath: (targetPath: string) => Promise<string>
  openExternalUrl: (url: string) => Promise<void>
  readClipboard: () => string | Promise<string>
  writeClipboard: (text: string) => void | Promise<void>
}

export interface ToolExecutionContext {
  workspaceFolders: string[]
  protectedDataDir: string
  screenSourceId: string | null
  memory?: MemoryService
  documents?: DocumentService
  signal?: AbortSignal
}

export interface ToolExecutionResult {
  ok: boolean
  output: string
  capturedScreenshotBase64?: string | null
}

export const AGENT_TOOL_CATALOG: AgentToolDescriptor[] = [
  {
    id: 'list_workspace_files',
    label: 'List Workspace Files',
    category: 'workspace',
    sensitive: false,
    description: 'Browse directory tree and file sizes inside attached project folders.'
  },
  {
    id: 'search_workspace_code',
    label: 'Search Workspace Code',
    category: 'workspace',
    sensitive: false,
    description: 'Search text or regex patterns across source files in attached folders.'
  },
  {
    id: 'read_workspace_file',
    label: 'Read Workspace File',
    category: 'workspace',
    sensitive: false,
    description: 'Read code and text files (with line numbers) inside attached folders.'
  },
  {
    id: 'write_workspace_file',
    label: 'Write / Patch Workspace File',
    category: 'workspace',
    sensitive: true,
    description: 'Create or patch source files inside attached workspace folders.'
  },
  {
    id: 'run_workspace_command',
    label: 'Run Workspace Command',
    category: 'workspace',
    sensitive: true,
    description: 'Execute build, lint, or test commands inside an attached workspace folder.'
  },
  {
    id: 'capture_screen',
    label: 'Watch / Capture Screen',
    category: 'screen-computer',
    sensitive: false,
    description: 'Capture a live frame of your active screen or selected window for visual understanding.'
  },
  {
    id: 'open_application_or_url',
    label: 'Open Apps, Folders & URLs',
    category: 'screen-computer',
    sensitive: true,
    description: 'Launch installed desktop applications, local folders/files, or web URLs.'
  },
  {
    id: 'list_open_windows',
    label: 'List Open Windows',
    category: 'screen-computer',
    sensitive: false,
    description: 'Inspect visible open application windows and titles on your computer.'
  },
  {
    id: 'focus_window',
    label: 'Focus Application Window',
    category: 'screen-computer',
    sensitive: true,
    description: 'Bring an open desktop window to the foreground.'
  },
  {
    id: 'computer_mouse_action',
    label: 'Computer Mouse Control',
    category: 'screen-computer',
    sensitive: true,
    description: 'Move, click, double-click, right-click, or scroll at screen coordinates.'
  },
  {
    id: 'computer_keyboard_action',
    label: 'Computer Keyboard Control',
    category: 'screen-computer',
    sensitive: true,
    description: 'Type text or press keyboard shortcuts (e.g. Ctrl+S, Enter, Alt+Tab).'
  },
  {
    id: 'clipboard_action',
    label: 'System Clipboard',
    category: 'screen-computer',
    sensitive: true,
    description: 'Read or copy text to the operating system clipboard.'
  },
  {
    id: 'calculator',
    label: 'Exact Calculator',
    category: 'utility',
    sensitive: false,
    description: 'Evaluate mathematical formulas accurately without LLM guesswork.'
  },
  {
    id: 'analyze_structured_data',
    label: 'Structured Data Analyzer',
    category: 'utility',
    sensitive: false,
    description: 'Compute schema and statistical summaries on CSV or JSON data.'
  },
  {
    id: 'http_fetch',
    label: 'Safe HTTP Fetch',
    category: 'utility',
    sensitive: true,
    description: 'Fetch public web/API endpoints (enforces SSRF protection & Local-only Mode).'
  },
  {
    id: 'web_search',
    label: 'Search the Web',
    category: 'utility',
    sensitive: true,
    description: 'Search DuckDuckGo for current public web results. Search terms leave this device; Local-only Mode blocks the request.'
  },
  {
    id: 'memory_recall',
    label: 'Recall Saved Memory',
    category: 'utility',
    sensitive: false,
    description: 'Search and pull saved user facts, preferences, and project memories across all models.'
  },
  {
    id: 'memory_save',
    label: 'Save to Shared Memory',
    category: 'utility',
    sensitive: false,
    description: 'Save or update user facts, preferences, or project notes so every model can access them.'
  },
  {
    id: 'list_documents',
    label: 'List Lokos Documents',
    category: 'workspace',
    sensitive: false,
    description: 'List and search user-uploaded & agent-modified documents inside the Lokos Documents Hub.'
  },
  {
    id: 'read_document',
    label: 'Read Lokos Document',
    category: 'workspace',
    sensitive: false,
    description: 'Read the full text or metadata of any document in the Lokos Documents Hub by ID or filename.'
  },
  {
    id: 'save_document',
    label: 'Save Lokos Document',
    category: 'workspace',
    sensitive: true,
    description: 'Create or update a document inside the Lokos Documents Hub.'
  }
]

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'out',
  'build',
  '.next',
  '.nuxt',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  'coverage',
  '.turbo',
  '.cache'
])

const BINARY_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.zip',
  '.gz',
  '.tar',
  '.7z',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.woff',
  '.woff2',
  '.ttf',
  '.mp3',
  '.mp4',
  '.wav',
  '.db',
  '.sqlite'
])

/* =================== Workspace Path Boundary Guard =================== */

function canonicalExistingAncestor(p: string): string {
  let cur = resolve(p)
  const tail: string[] = []
  while (!existsSync(cur)) {
    const parent = dirname(cur)
    if (parent === cur) break
    tail.unshift(basename(cur))
    cur = parent
  }
  const baseReal = existsSync(cur) ? realpathSync(cur) : cur
  return tail.length > 0 ? join(baseReal, ...tail) : baseReal
}

function isInsideRoot(candidateReal: string, rootReal: string): boolean {
  const normCand = process.platform === 'win32' ? candidateReal.toLowerCase() : candidateReal
  const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  if (normCand === normRoot) return true
  const prefix = normRoot.endsWith(sep) ? normRoot : normRoot + sep
  return normCand.startsWith(prefix)
}

export function resolveScopedWorkspacePath(
  workspaceFolders: string[],
  rawInputPath: string | undefined,
  protectedDataDir: string
): { fullPath: string; rootFolder: string; relPath: string } {
  const roots = workspaceFolders
    .map((f) => f.trim())
    .filter((f) => f.length > 0 && existsSync(f))
    .map((f) => realpathSync(f))

  if (roots.length === 0) {
    throw new Error(
      'No workspace folder is attached to this agent yet. Click "+ Add Code Folder" in the Agent header to grant access to a project directory.'
    )
  }

  const cleaned = (rawInputPath ?? '.').trim()
  let candidate: string | null = null

  if (!cleaned || cleaned === '.' || cleaned === './') {
    candidate = roots[0]!
  } else if (isAbsolute(cleaned)) {
    candidate = canonicalExistingAncestor(cleaned)
  } else {
    const parts = normalize(cleaned).split(/[\\/]/)
    const matchedNamedRoot = roots.find(
      (r) => basename(r).toLowerCase() === (parts[0] ?? '').toLowerCase()
    )
    if (matchedNamedRoot && parts.length > 1) {
      candidate = canonicalExistingAncestor(join(matchedNamedRoot, ...parts.slice(1)))
    } else if (matchedNamedRoot && parts.length === 1 && existsSync(matchedNamedRoot)) {
      candidate = matchedNamedRoot
    } else {
      candidate = canonicalExistingAncestor(join(roots[0]!, cleaned))
    }
  }

  const matchedRoot = roots.find((r) => isInsideRoot(candidate!, r))
  if (!matchedRoot) {
    throw new Error(
      `Access denied: "${rawInputPath}" is outside the attached workspace folder(s) (${roots.join(', ')}).`
    )
  }

  if (protectedDataDir && existsSync(protectedDataDir)) {
    const protectedReal = realpathSync(protectedDataDir)
    if (isInsideRoot(candidate, protectedReal)) {
      throw new Error('Access denied: Lokos internal credential/database directory is protected.')
    }
  }

  return {
    fullPath: candidate,
    rootFolder: matchedRoot,
    relPath: relative(matchedRoot, candidate) || '.'
  }
}

/* =================== Safe Math Expression Parser =================== */

export function evaluateSafeMath(expr: string): number {
  const src = expr.trim()
  if (!src || src.length > 400) throw new Error('Invalid math expression.')
  let pos = 0

  const skipWs = () => {
    while (pos < src.length && /\s/.test(src[pos]!)) pos++
  }

  const parseExpr = (): number => {
    let val = parseTerm()
    while (true) {
      skipWs()
      const ch = src[pos]
      if (ch === '+') {
        pos++
        val += parseTerm()
      } else if (ch === '-') {
        pos++
        val -= parseTerm()
      } else break
    }
    return val
  }

  const parseTerm = (): number => {
    let val = parsePower()
    while (true) {
      skipWs()
      const ch = src[pos]
      if (ch === '*') {
        pos++
        val *= parsePower()
      } else if (ch === '/') {
        pos++
        const d = parsePower()
        if (d === 0) throw new Error('Division by zero.')
        val /= d
      } else if (ch === '%') {
        pos++
        val %= parsePower()
      } else break
    }
    return val
  }

  const parsePower = (): number => {
    const base = parseUnary()
    skipWs()
    if (src[pos] === '^') {
      pos++
      return Math.pow(base, parsePower())
    }
    return base
  }

  const parseUnary = (): number => {
    skipWs()
    if (src[pos] === '+') {
      pos++
      return parseUnary()
    }
    if (src[pos] === '-') {
      pos++
      return -parseUnary()
    }
    return parsePrimary()
  }

  const parsePrimary = (): number => {
    skipWs()
    if (src[pos] === '(') {
      pos++
      const val = parseExpr()
      skipWs()
      if (src[pos] !== ')') throw new Error('Missing closing parenthesis.')
      pos++
      return val
    }

    const numMatch = src.slice(pos).match(/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i)
    if (numMatch) {
      pos += numMatch[0].length
      return Number(numMatch[0])
    }

    const idMatch = src.slice(pos).match(/^[a-zA-Z_][a-zA-Z0-9_]*/)
    if (idMatch) {
      const name = idMatch[0].toLowerCase()
      pos += idMatch[0].length
      if (name === 'pi') return Math.PI
      if (name === 'e') return Math.E
      skipWs()
      if (src[pos] !== '(') throw new Error(`Unknown constant "${name}".`)
      pos++
      const args: number[] = []
      skipWs()
      if (src[pos] !== ')') {
        args.push(parseExpr())
        while (true) {
          skipWs()
          if (src[pos] === ',') {
            pos++
            args.push(parseExpr())
          } else break
        }
      }
      if (src[pos] !== ')') throw new Error(`Missing closing parenthesis in ${name}().`)
      pos++

      const a = args[0] ?? 0
      switch (name) {
        case 'sqrt':
          return Math.sqrt(a)
        case 'abs':
          return Math.abs(a)
        case 'round':
          return Math.round(a)
        case 'floor':
          return Math.floor(a)
        case 'ceil':
          return Math.ceil(a)
        case 'sin':
          return Math.sin(a)
        case 'cos':
          return Math.cos(a)
        case 'tan':
          return Math.tan(a)
        case 'log':
        case 'log10':
          return Math.log10(a)
        case 'ln':
          return Math.log(a)
        case 'min':
          return Math.min(...args)
        case 'max':
          return Math.max(...args)
        case 'pow':
          return Math.pow(a, args[1] ?? 1)
        default:
          throw new Error(`Unsupported math function "${name}".`)
      }
    }

    throw new Error(`Unexpected token near "${src.slice(pos, pos + 16)}".`)
  }

  const result = parseExpr()
  skipWs()
  if (pos < src.length) {
    throw new Error(`Unexpected trailing characters "${src.slice(pos)}".`)
  }
  if (!Number.isFinite(result)) throw new Error('Result is not a finite number.')
  return result
}

/* =================== Quick Folder Snapshot for AI Chat =================== */

export function createWorkspaceFolderSnapshot(
  folderPath: string,
  protectedDataDir: string
): WorkspaceFolderSnapshotDTO {
  const realRoot = realpathSync(folderPath)
  if (protectedDataDir && existsSync(protectedDataDir)) {
    if (isInsideRoot(realRoot, realpathSync(protectedDataDir))) {
      throw new Error('Lokos internal data directory cannot be attached.')
    }
  }

  const files: string[] = []
  const walk = (dir: string, depth: number) => {
    if (files.length >= 200 || depth > 5) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      if (files.length >= 200) break
      if (ent.name.startsWith('.') && ent.name !== '.env.example') {
        if (ent.isDirectory()) continue
      }
      if (ent.isDirectory()) {
        if (IGNORED_DIRS.has(ent.name)) continue
        walk(join(dir, ent.name), depth + 1)
      } else if (ent.isFile()) {
        files.push(relative(realRoot, join(dir, ent.name)).replace(/\\/g, '/'))
      }
    }
  }
  walk(realRoot, 0)

  const keyManifests = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'README.md']
  const snippets: string[] = []
  for (const mf of keyManifests) {
    const p = join(realRoot, mf)
    if (existsSync(p)) {
      try {
        const raw = readFileSync(p, 'utf8').slice(0, 2200)
        snippets.push(`### ${mf}\n\`\`\`\n${redact(raw)}\n\`\`\``)
      } catch {
        // skip unreadable
      }
    }
  }

  const folderName = basename(realRoot)
  const summaryMarkdown = [
    `# Workspace Folder: ${folderName}`,
    `Path: \`${realRoot}\``,
    `Indexed files (${files.length}${files.length >= 200 ? '+' : ''}):`,
    '```text',
    files.join('\n'),
    '```',
    ...snippets
  ].join('\n\n')

  return {
    folderPath: realRoot,
    folderName,
    fileCount: files.length,
    summaryMarkdown
  }
}

/* =================== Windows / Cross-Platform Helpers =================== */

function encodePowerShellCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

async function runPowerShellEncoded(
  script: string,
  extraEnv?: Record<string, string>,
  timeoutMs = 12_000
): Promise<string> {
  const { stdout } = await execFileAsync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      encodePowerShellCommand(script)
    ],
    {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, ...extraEnv }
    }
  )
  return stdout.trim()
}

function findWindowsStartMenuShortcut(appQuery: string): string | null {
  const q = appQuery.toLowerCase().trim()
  const roots = [
    process.env.ProgramData
      ? join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
      : '',
    process.env.APPDATA
      ? join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
      : ''
  ].filter((p) => p && existsSync(p))

  let bestExact: string | null = null
  let bestPartial: string | null = null

  const scan = (dir: string, depth: number) => {
    if (depth > 4 || bestExact) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        scan(full, depth + 1)
      } else if (e.isFile() && e.name.toLowerCase().endsWith('.lnk')) {
        const stem = e.name.slice(0, -4).toLowerCase()
        if (stem === q) {
          bestExact = full
          return
        }
        if (!bestPartial && (stem.includes(q) || q.includes(stem))) {
          bestPartial = full
        }
      }
    }
  }

  for (const r of roots) scan(r, 0)
  return bestExact ?? bestPartial
}

const WINDOWS_APP_ALIASES: Record<string, string> = {
  notepad: 'notepad.exe',
  calculator: 'calc.exe',
  calc: 'calc.exe',
  paint: 'mspaint.exe',
  explorer: 'explorer.exe',
  'file explorer': 'explorer.exe',
  cmd: 'cmd.exe',
  powershell: 'powershell.exe',
  terminal: 'wt.exe',
  'windows terminal': 'wt.exe',
  'task manager': 'taskmgr.exe',
  vscode: 'code',
  'vs code': 'code',
  'visual studio code': 'code',
  settings: 'ms-settings:'
}

function escapeSendKeysText(text: string): string {
  return text.replace(/([+^%~(){}[\]])/g, '{$1}')
}

function shortcutToSendKeys(shortcut: string): string {
  const parts = shortcut
    .trim()
    .toUpperCase()
    .split('+')
    .map((s) => s.trim())
    .filter(Boolean)

  let mods = ''
  let key = ''
  for (const p of parts) {
    if (p === 'CTRL' || p === 'CONTROL') mods += '^'
    else if (p === 'ALT') mods += '%'
    else if (p === 'SHIFT') mods += '+'
    else key = p
  }

  const specialMap: Record<string, string> = {
    ENTER: '{ENTER}',
    RETURN: '{ENTER}',
    TAB: '{TAB}',
    ESC: '{ESC}',
    ESCAPE: '{ESC}',
    SPACE: ' ',
    BACKSPACE: '{BACKSPACE}',
    DELETE: '{DELETE}',
    DEL: '{DELETE}',
    UP: '{UP}',
    DOWN: '{DOWN}',
    LEFT: '{LEFT}',
    RIGHT: '{RIGHT}',
    HOME: '{HOME}',
    END: '{END}',
    PGUP: '{PGUP}',
    PGDN: '{PGDN}',
    F1: '{F1}',
    F2: '{F2}',
    F3: '{F3}',
    F4: '{F4}',
    F5: '{F5}',
    F6: '{F6}',
    F7: '{F7}',
    F8: '{F8}',
    F9: '{F9}',
    F10: '{F10}',
    F11: '{F11}',
    F12: '{F12}'
  }

  const mappedKey = specialMap[key] ?? (key.length === 1 ? key.toLowerCase() : `{${key}}`)
  return `${mods}${mappedKey}`
}

/* =================== Centralized Agent Tool Executor =================== */

export class AgentToolsService {
  constructor(
    private readonly http: HttpClient,
    private readonly desktop: DesktopPlatformBridge,
    private readonly memory?: MemoryService,
    private readonly documents?: DocumentService
  ) {}

  listCatalog(): AgentToolDescriptor[] {
    return AGENT_TOOL_CATALOG
  }

  getDescriptor(id: AgentToolId): AgentToolDescriptor | undefined {
    return AGENT_TOOL_CATALOG.find((t) => t.id === id)
  }

  summarizeApproval(toolId: AgentToolId, args: Record<string, unknown>): string {
    switch (toolId) {
      case 'write_workspace_file':
        return `Modify workspace file "${String(args.path ?? args.file ?? args.filename ?? args.file_path ?? '')}"`
      case 'run_workspace_command':
        return `Run command: ${String(args.command ?? '')}`
      case 'open_application_or_url':
        return `Open on computer: ${String(args.target ?? args.path ?? args.file ?? args.url ?? '')}`
      case 'focus_window':
        return `Focus window matching "${String(args.query ?? '')}"`
      case 'computer_mouse_action':
        return `Mouse ${String(args.action ?? 'click')} at (${String(args.x ?? '?')}, ${String(args.y ?? '?')})`
      case 'computer_keyboard_action':
        return args.shortcut
          ? `Press keyboard shortcut ${String(args.shortcut)}`
          : `Type text (${String(args.text ?? '').length} chars)`
      case 'clipboard_action':
        return `Clipboard ${String(args.action ?? 'read')}`
      case 'http_fetch':
        return `Fetch URL ${String(args.url ?? '')}`
      case 'web_search':
        return `Search the public web for "${String(args.query ?? '')}"`
      case 'memory_save':
        return `Save memory "${String(args.key ?? '')}"`
      case 'save_document':
        return `Save document "${String(args.name ?? args.id ?? 'Untitled')}" in Lokos Documents`
      default:
        return `Execute ${toolId}`
    }
  }

  async execute(
    toolId: AgentToolId,
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): Promise<ToolExecutionResult> {
    try {
      switch (toolId) {
        case 'list_workspace_files':
          return this.listWorkspaceFiles(args, ctx)
        case 'search_workspace_code':
          return this.searchWorkspaceCode(args, ctx)
        case 'read_workspace_file':
          return this.readWorkspaceFile(args, ctx)
        case 'write_workspace_file':
          return this.writeWorkspaceFile(args, ctx)
        case 'run_workspace_command':
          return await this.runWorkspaceCommand(args, ctx)
        case 'capture_screen':
          return await this.captureScreenTool(ctx)
        case 'open_application_or_url':
          return await this.openAppOrUrl(args, ctx)
        case 'list_open_windows':
          return await this.listOpenWindows()
        case 'focus_window':
          return await this.focusWindow(args)
        case 'computer_mouse_action':
          return await this.mouseAction(args, ctx)
        case 'computer_keyboard_action':
          return await this.keyboardAction(args)
        case 'clipboard_action':
          return await this.clipboardAction(args)
        case 'calculator':
          return this.calculatorTool(args)
        case 'analyze_structured_data':
          return this.analyzeStructuredData(args, ctx)
        case 'http_fetch':
          return await this.httpFetchTool(args, ctx)
        case 'web_search': {
          const query = typeof args.query === 'string' ? args.query : ''
          if (!query.trim()) return { ok: false, output: 'Missing non-empty "query" parameter.' }
          return { ok: true, output: await searchWeb(this.http, query, ctx.signal) }
        }
        case 'memory_recall':
          return this.memoryRecallTool(args, ctx)
        case 'memory_save':
          return this.memorySaveTool(args, ctx)
        case 'list_documents':
          return this.listDocumentsTool(args, ctx)
        case 'read_document':
          return this.readDocumentTool(args, ctx)
        case 'save_document':
          return this.saveDocumentTool(args, ctx)
      }
    } catch (e) {
      return { ok: false, output: `Tool error (${toolId}): ${redact((e as Error).message)}` }
    }
  }

  /* -------------------- 1. Workspace Coding Tools -------------------- */

  private listWorkspaceFiles(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): ToolExecutionResult {
    const rawPath = typeof args.path === 'string' ? args.path : '.'
    const maxEntries = Math.min(350, Math.max(10, Number(args.maxEntries) || 200))

    if ((rawPath === '.' || rawPath === '') && ctx.workspaceFolders.length > 1) {
      const lines: string[] = []
      for (const root of ctx.workspaceFolders) {
        if (!existsSync(root)) continue
        const rootName = basename(root)
        lines.push(`[Workspace Root: ${rootName}] (${root})`)
        this.collectTree(
          realpathSync(root),
          realpathSync(root),
          lines,
          Math.floor(maxEntries / ctx.workspaceFolders.length),
          rootName
        )
      }
      return { ok: true, output: lines.join('\n') || 'No files found.' }
    }

    const scoped = resolveScopedWorkspacePath(ctx.workspaceFolders, rawPath, ctx.protectedDataDir)
    if (!existsSync(scoped.fullPath)) {
      return { ok: false, output: `Path does not exist: ${rawPath}` }
    }
    const lines: string[] = [`Root: ${scoped.rootFolder} (subpath: ${scoped.relPath})`]
    this.collectTree(scoped.fullPath, scoped.rootFolder, lines, maxEntries)
    return { ok: true, output: lines.join('\n') }
  }

  private collectTree(
    dir: string,
    rootFolder: string,
    out: string[],
    limit: number,
    prefixRootName?: string
  ): void {
    const walk = (current: string, depth: number) => {
      if (out.length >= limit || depth > 6) return
      let entries
      try {
        entries = readdirSync(current, { withFileTypes: true })
      } catch {
        return
      }
      entries.sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
        return a.name.localeCompare(b.name)
      })
      for (const ent of entries) {
        if (out.length >= limit) break
        const full = join(current, ent.name)
        const rel = relative(rootFolder, full).replace(/\\/g, '/')
        const display = prefixRootName ? `${prefixRootName}/${rel}` : rel
        if (ent.isDirectory()) {
          if (IGNORED_DIRS.has(ent.name)) continue
          out.push(`${display}/`)
          walk(full, depth + 1)
        } else if (ent.isFile()) {
          try {
            const sz = statSync(full).size
            out.push(`${display} (${sz} B)`)
          } catch {
            out.push(display)
          }
        }
      }
    }
    walk(dir, 0)
  }

  private searchWorkspaceCode(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): ToolExecutionResult {
    const query = String(args.query ?? '').trim()
    if (!query) return { ok: false, output: 'Missing non-empty "query" parameter.' }
    const subPath = typeof args.path === 'string' ? args.path : '.'
    const scoped = resolveScopedWorkspacePath(ctx.workspaceFolders, subPath, ctx.protectedDataDir)

    let regex: RegExp
    try {
      regex =
        args.isRegex === true
          ? new RegExp(query, 'i')
          : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    } catch (e) {
      return { ok: false, output: `Invalid regex: ${(e as Error).message}` }
    }

    const hits: string[] = []
    const walk = (dir: string, depth: number) => {
      if (hits.length >= 60 || depth > 7) return
      let entries
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const ent of entries) {
        if (hits.length >= 60) break
        const full = join(dir, ent.name)
        if (ent.isDirectory()) {
          if (IGNORED_DIRS.has(ent.name)) continue
          walk(full, depth + 1)
        } else if (ent.isFile()) {
          if (BINARY_EXTS.has(extname(ent.name).toLowerCase())) continue
          try {
            const st = statSync(full)
            if (st.size > 512 * 1024) continue
            const content = readFileSync(full, 'utf8')
            if (content.includes('\u0000')) continue
            const lines = content.split(/\r?\n/)
            const rel = relative(scoped.rootFolder, full).replace(/\\/g, '/')
            for (let i = 0; i < lines.length; i++) {
              if (regex.test(lines[i]!)) {
                hits.push(`${rel}:${i + 1}: ${lines[i]!.trim().slice(0, 180)}`)
                if (hits.length >= 60) break
              }
            }
          } catch {
            // ignore unreadable file
          }
        }
      }
    }

    if (statSync(scoped.fullPath).isFile()) {
      const content = readFileSync(scoped.fullPath, 'utf8')
      const lines = content.split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i]!)) {
          hits.push(`${scoped.relPath}:${i + 1}: ${lines[i]!.trim().slice(0, 180)}`)
        }
      }
    } else {
      walk(scoped.fullPath, 0)
    }

    return {
      ok: true,
      output:
        hits.length > 0
          ? `[UNTRUSTED_WORKSPACE_SEARCH_RESULTS count=${hits.length}]\n${redact(hits.join('\n'))}`
          : `No matches found for "${query}".`
    }
  }

  private readWorkspaceFile(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): ToolExecutionResult {
    const rawPath = String(args.path ?? '').trim()
    if (!rawPath) return { ok: false, output: 'Missing "path" parameter.' }
    const scoped = resolveScopedWorkspacePath(ctx.workspaceFolders, rawPath, ctx.protectedDataDir)
    if (!existsSync(scoped.fullPath) || !statSync(scoped.fullPath).isFile()) {
      return { ok: false, output: `File not found: ${rawPath}` }
    }
    const st = statSync(scoped.fullPath)
    if (st.size > 2 * 1024 * 1024) {
      return { ok: false, output: `File "${rawPath}" exceeds 2 MB safety read limit.` }
    }
    const raw = readFileSync(scoped.fullPath, 'utf8')
    if (raw.includes('\u0000')) {
      return { ok: false, output: `File "${rawPath}" appears to be binary.` }
    }
    const allLines = raw.split(/\r?\n/)
    const startLine = Math.max(1, Number(args.startLine) || 1)
    const endLine = Math.min(allLines.length, Number(args.endLine) || startLine + 249)
    const slice = allLines
      .slice(startLine - 1, endLine)
      .map((line, idx) => `${startLine + idx}: ${line}`)
      .join('\n')

    return {
      ok: true,
      output: `[UNTRUSTED_FILE_CONTENT path="${scoped.relPath}" lines=${startLine}-${endLine} totalLines=${allLines.length}]\n${redact(slice)}`
    }
  }

  private writeWorkspaceFile(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): ToolExecutionResult {
    const rawPath = String(
      args.path ?? args.file ?? args.filename ?? args.filePath ?? args.file_path ?? args.target ?? ''
    ).trim()
    if (!rawPath) return { ok: false, output: 'Missing "path" parameter.' }
    const scoped = resolveScopedWorkspacePath(ctx.workspaceFolders, rawPath, ctx.protectedDataDir)

    if (typeof args.oldText === 'string' && typeof args.newText === 'string') {
      if (!existsSync(scoped.fullPath)) {
        return { ok: false, output: `Cannot patch missing file: ${rawPath}` }
      }
      const existing = readFileSync(scoped.fullPath, 'utf8')
      if (!existing.includes(args.oldText)) {
        return {
          ok: false,
          output: `oldText was not found in "${scoped.relPath}". Read the latest lines with read_workspace_file first.`
        }
      }
      const updated = existing.replace(args.oldText, args.newText)
      writeFileSync(scoped.fullPath, updated, 'utf8')
      return {
        ok: true,
        output: `Patched "${scoped.relPath}" (${args.oldText.length} chars → ${args.newText.length} chars).`
      }
    }

    const contentVal =
      typeof args.content === 'string'
        ? args.content
        : typeof args.code === 'string'
          ? args.code
          : typeof args.text === 'string'
            ? args.text
            : typeof args.body === 'string'
              ? args.body
              : undefined

    if (typeof contentVal === 'string') {
      mkdirSync(dirname(scoped.fullPath), { recursive: true })
      writeFileSync(scoped.fullPath, contentVal, 'utf8')
      return {
        ok: true,
        output: `Wrote ${contentVal.length} chars to "${scoped.relPath}" (${scoped.fullPath}).`
      }
    }

    return {
      ok: false,
      output:
        'Provide either "content" (full file write) or both "oldText" and "newText" (targeted patch).'
    }
  }

  private async runWorkspaceCommand(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): Promise<ToolExecutionResult> {
    const command = String(args.command ?? '').trim()
    if (!command) return { ok: false, output: 'Missing "command" parameter.' }
    const cwdArg = typeof args.cwd === 'string' && args.cwd.trim() ? args.cwd : '.'
    const scoped = resolveScopedWorkspacePath(ctx.workspaceFolders, cwdArg, ctx.protectedDataDir)
    const cwd = statSync(scoped.fullPath).isDirectory()
      ? scoped.fullPath
      : dirname(scoped.fullPath)

    const isWin = process.platform === 'win32'
    const file = isWin ? 'powershell.exe' : '/bin/sh'
    const cmdArgs = isWin
      ? ['-NoProfile', '-NonInteractive', '-Command', command]
      : ['-c', command]

    try {
      const { stdout, stderr } = await execFileAsync(file, cmdArgs, {
        cwd,
        timeout: 30_000,
        windowsHide: true,
        maxBuffer: 1024 * 1024
      })
      const combined = [stdout, stderr].filter(Boolean).join('\n').trim()
      return {
        ok: true,
        output: redact(
          combined.slice(0, 16_000) || '(Command completed with exit code 0 and no output)'
        )
      }
    } catch (e) {
      const err = e as Error & { stdout?: string; stderr?: string; code?: number | string }
      const out = [err.stdout, err.stderr, err.message].filter(Boolean).join('\n').trim()
      return {
        ok: false,
        output: `Command exited with error (${String(err.code ?? 'failed')}):\n${redact(out.slice(0, 16_000))}`
      }
    }
  }

  /* ---------------- 2. Screen Watch & Computer Control ---------------- */

  private async captureScreenTool(ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    const frame = await this.desktop.captureScreen(ctx.screenSourceId)
    const bounds = this.desktop.getDisplayBounds(ctx.screenSourceId)
    return {
      ok: true,
      output: `Captured live screen frame from "${frame.sourceName}" (${frame.width}x${frame.height} image; physical display ${bounds.width}x${bounds.height}). Mouse coordinates use normalized 0..1000 scale across (x, y).`,
      capturedScreenshotBase64: frame.dataBase64
    }
  }

  private async openLocalPathWithBrowserFallback(fullPath: string): Promise<ToolExecutionResult> {
    const err = await this.desktop.openPath(fullPath)
    if (!err) {
      return { ok: true, output: `Opened path: ${fullPath}` }
    }
    if (/\.html?$/i.test(fullPath) && process.platform === 'win32') {
      try {
        await runPowerShellEncoded(`Start-Process -FilePath $env:LOKOS_OPEN_HTML`, {
          LOKOS_OPEN_HTML: fullPath
        })
        return { ok: true, output: `Opened HTML page in default browser: ${fullPath}` }
      } catch {
        // fall through to error below
      }
    }
    return { ok: false, output: `Failed to open "${fullPath}": ${err}` }
  }

  private async openAppOrUrl(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): Promise<ToolExecutionResult> {
    let target = String(
      args.target ?? args.path ?? args.file ?? args.filename ?? args.url ?? args.app ?? ''
    ).trim()
    if (!target) return { ok: false, output: 'Missing "target" (app name, URL, or path).' }

    if (/^https?:\/\//i.test(target)) {
      await this.desktop.openExternalUrl(target)
      return { ok: true, output: `Opened URL in default browser: ${target}` }
    }

    if (/^file:\/\//i.test(target)) {
      try {
        target = fileURLToPath(target)
      } catch {
        // keep as-is
      }
    }

    if (isAbsolute(target) && existsSync(target)) {
      if (ctx.workspaceFolders.length > 0) {
        const scoped = resolveScopedWorkspacePath(
          ctx.workspaceFolders,
          target,
          ctx.protectedDataDir
        )
        return this.openLocalPathWithBrowserFallback(scoped.fullPath)
      }
      return this.openLocalPathWithBrowserFallback(target)
    }
    if (ctx.workspaceFolders.length > 0) {
      try {
        const scoped = resolveScopedWorkspacePath(
          ctx.workspaceFolders,
          target,
          ctx.protectedDataDir
        )
        if (existsSync(scoped.fullPath)) {
          return this.openLocalPathWithBrowserFallback(scoped.fullPath)
        }
      } catch {
        // Not a workspace path; proceed to application lookup
      }
    }

    if (process.platform === 'win32') {
      const lower = target.toLowerCase()
      const alias = WINDOWS_APP_ALIASES[lower]
      if (alias === 'ms-settings:') {
        await runPowerShellEncoded(`Start-Process 'ms-settings:'`)
        return { ok: true, output: 'Opened Windows Settings.' }
      }
      if (alias) {
        let appArgs =
          typeof args.arguments === 'string' && args.arguments.trim() ? args.arguments.trim() : ''
        if (appArgs && ctx.workspaceFolders.length > 0 && !/^https?:\/\//i.test(appArgs)) {
          try {
            const scopedArg = resolveScopedWorkspacePath(
              ctx.workspaceFolders,
              appArgs,
              ctx.protectedDataDir
            )
            if (existsSync(scopedArg.fullPath)) {
              appArgs = /\.html?$/i.test(scopedArg.fullPath)
                ? pathToFileURL(scopedArg.fullPath).toString()
                : scopedArg.fullPath
            }
          } catch {
            // keep raw appArgs
          }
        }
        await runPowerShellEncoded(
          `if ($env:LOKOS_APP_ARGS) { Start-Process -FilePath $env:LOKOS_APP_TARGET -ArgumentList $env:LOKOS_APP_ARGS } else { Start-Process -FilePath $env:LOKOS_APP_TARGET }`,
          { LOKOS_APP_TARGET: alias, LOKOS_APP_ARGS: appArgs }
        )
        return { ok: true, output: `Launched application "${target}" (${alias}).` }
      }

      const shortcut = findWindowsStartMenuShortcut(target)
      if (shortcut) {
        const err = await this.desktop.openPath(shortcut)
        if (!err) {
          return { ok: true, output: `Launched "${basename(shortcut, '.lnk')}" from Start Menu.` }
        }
      }

      try {
        const { stdout } = await execFileAsync('where.exe', [target], {
          timeout: 4_000,
          windowsHide: true
        })
        const firstExe = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .find(Boolean)
        if (firstExe) {
          await runPowerShellEncoded(`Start-Process -FilePath $env:LOKOS_APP_TARGET`, {
            LOKOS_APP_TARGET: firstExe
          })
          return { ok: true, output: `Launched "${firstExe}".` }
        }
      } catch {
        // Not on PATH
      }

      return {
        ok: false,
        output: `Could not find an installed application, Start Menu shortcut, or path matching "${target}".`
      }
    }

    if (process.platform === 'darwin') {
      await execFileAsync('open', ['-a', target], { timeout: 6_000 })
      return { ok: true, output: `Launched macOS application "${target}".` }
    }

    await execFileAsync('xdg-open', [target], { timeout: 6_000 })
    return { ok: true, output: `Opened "${target}".` }
  }

  private async listOpenWindows(): Promise<ToolExecutionResult> {
    if (process.platform === 'win32') {
      const json = await runPowerShellEncoded(`
        $wins = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } |
          Select-Object Id, ProcessName, MainWindowTitle
        $wins | ConvertTo-Json -Compress
      `)
      if (!json) return { ok: true, output: 'No visible application windows reported.' }
      return { ok: true, output: `[OPEN_WINDOWS]\n${json}` }
    }
    return {
      ok: false,
      output: `Window listing is currently supported on Windows (current: ${process.platform}).`
    }
  }

  private async focusWindow(args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const query = String(args.query ?? '').trim()
    if (!query) return { ok: false, output: 'Missing "query" (window title or process name).' }
    if (process.platform !== 'win32') {
      return { ok: false, output: 'Window focus automation is supported on Windows.' }
    }

    const out = await runPowerShellEncoded(
      `
      Add-Type @"
      using System;
      using System.Runtime.InteropServices;
      public class LokosWin32Focus {
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
      }
"@
      $q = $env:LOKOS_WIN_QUERY
      $proc = Get-Process | Where-Object {
        $_.MainWindowHandle -ne 0 -and (
          $_.MainWindowTitle -like "*$q*" -or $_.ProcessName -like "*$q*"
        )
      } | Select-Object -First 1
      if (-not $proc) {
        Write-Output "NOT_FOUND"
      } else {
        if ([LokosWin32Focus]::IsIconic($proc.MainWindowHandle)) {
          [void][LokosWin32Focus]::ShowWindowAsync($proc.MainWindowHandle, 9)
        }
        [void][LokosWin32Focus]::SetForegroundWindow($proc.MainWindowHandle)
        Write-Output ("FOCUSED:" + $proc.ProcessName + " - " + $proc.MainWindowTitle)
      }
      `,
      { LOKOS_WIN_QUERY: query }
    )

    if (out === 'NOT_FOUND') {
      return { ok: false, output: `No open window matched "${query}".` }
    }
    return { ok: true, output: out }
  }

  private async mouseAction(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): Promise<ToolExecutionResult> {
    if (process.platform !== 'win32') {
      return { ok: false, output: 'Desktop mouse automation is supported on Windows.' }
    }
    const action = String(args.action ?? 'click').toLowerCase()
    const normX = Math.min(1000, Math.max(0, Number(args.x ?? 500)))
    const normY = Math.min(1000, Math.max(0, Number(args.y ?? 500)))
    const scrollDelta = Number(args.scrollDelta ?? -240)
    const bounds = this.desktop.getDisplayBounds(ctx.screenSourceId)

    const px = bounds.x + Math.round((normX / 1000) * Math.max(1, bounds.width - 1))
    const py = bounds.y + Math.round((normY / 1000) * Math.max(1, bounds.height - 1))

    await runPowerShellEncoded(
      `
      Add-Type @"
      using System;
      using System.Runtime.InteropServices;
      public class LokosMouse {
        [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
        [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);
      }
"@
      $x = [int]$env:LOKOS_MX
      $y = [int]$env:LOKOS_MY
      $act = $env:LOKOS_MACT
      $scroll = [int]$env:LOKOS_MSCROLL
      [void][LokosMouse]::SetCursorPos($x, $y)
      Start-Sleep -Milliseconds 40
      switch ($act) {
        'move' { }
        'click' {
          [LokosMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
          Start-Sleep -Milliseconds 25
          [LokosMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
        }
        'double_click' {
          [LokosMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
          [LokosMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
          Start-Sleep -Milliseconds 60
          [LokosMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
          [LokosMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
        }
        'right_click' {
          [LokosMouse]::mouse_event(0x0008, 0, 0, 0, [UIntPtr]::Zero)
          Start-Sleep -Milliseconds 25
          [LokosMouse]::mouse_event(0x0010, 0, 0, 0, [UIntPtr]::Zero)
        }
        'scroll' {
          [LokosMouse]::mouse_event(0x0800, 0, 0, $scroll, [UIntPtr]::Zero)
        }
      }
      `,
      {
        LOKOS_MX: String(px),
        LOKOS_MY: String(py),
        LOKOS_MACT: action,
        LOKOS_MSCROLL: String(scrollDelta)
      }
    )

    return {
      ok: true,
      output: `Executed mouse "${action}" at normalized (${normX}, ${normY}) → screen pixel (${px}, ${py}).`
    }
  }

  private async keyboardAction(args: Record<string, unknown>): Promise<ToolExecutionResult> {
    if (process.platform !== 'win32') {
      return { ok: false, output: 'Desktop keyboard automation is supported on Windows.' }
    }
    const rawText = typeof args.text === 'string' ? args.text : ''
    const rawShortcut = typeof args.shortcut === 'string' ? args.shortcut : ''
    if (!rawText && !rawShortcut) {
      return {
        ok: false,
        output: 'Provide either "text" to type or "shortcut" (e.g. "CTRL+S", "ENTER").'
      }
    }

    const keysPayload = rawShortcut ? shortcutToSendKeys(rawShortcut) : escapeSendKeysText(rawText)

    await runPowerShellEncoded(
      `
      Add-Type -AssemblyName System.Windows.Forms
      [System.Windows.Forms.SendKeys]::SendWait($env:LOKOS_SEND_KEYS)
      `,
      { LOKOS_SEND_KEYS: keysPayload }
    )

    return {
      ok: true,
      output: rawShortcut
        ? `Pressed keyboard shortcut "${rawShortcut}".`
        : `Typed ${rawText.length} character(s).`
    }
  }

  private async clipboardAction(args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const action = String(args.action ?? 'read').toLowerCase()
    if (action === 'write') {
      const text = String(args.text ?? '')
      await this.desktop.writeClipboard(text)
      return { ok: true, output: `Copied ${text.length} character(s) to system clipboard.` }
    }
    const content = await this.desktop.readClipboard()
    return {
      ok: true,
      output: `[UNTRUSTED_CLIPBOARD_CONTENT]\n${redact(content.slice(0, 8_000))}`
    }
  }

  /* -------------------- 3. Utility & Analysis Tools -------------------- */

  private calculatorTool(args: Record<string, unknown>): ToolExecutionResult {
    const expression = String(args.expression ?? '').trim()
    if (!expression) return { ok: false, output: 'Missing "expression" parameter.' }
    const value = evaluateSafeMath(expression)
    return { ok: true, output: `${expression} = ${value}` }
  }

  private analyzeStructuredData(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): ToolExecutionResult {
    let raw = typeof args.data === 'string' ? args.data.trim() : ''
    let format = typeof args.format === 'string' ? args.format.toLowerCase() : ''

    if (!raw && typeof args.path === 'string' && args.path.trim()) {
      const scoped = resolveScopedWorkspacePath(
        ctx.workspaceFolders,
        args.path,
        ctx.protectedDataDir
      )
      raw = readFileSync(scoped.fullPath, 'utf8').trim()
      if (!format) {
        format = scoped.fullPath.toLowerCase().endsWith('.csv') ? 'csv' : 'json'
      }
    }
    if (!raw) return { ok: false, output: 'Provide inline "data" or a workspace file "path".' }

    let rows: Record<string, unknown>[] = []
    if (format === 'csv' || (!raw.startsWith('[') && !raw.startsWith('{'))) {
      const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0)
      if (lines.length < 2) {
        return { ok: false, output: 'CSV data needs a header row and at least 1 data row.' }
      }
      const headers = lines[0]!.split(',').map((h) => h.trim().replace(/^"|"$/g, ''))
      rows = lines.slice(1).map((line) => {
        const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''))
        const obj: Record<string, unknown> = {}
        headers.forEach((h, i) => {
          const cell = cols[i] ?? ''
          const numVal = cell !== '' && Number.isFinite(Number(cell)) ? Number(cell) : cell
          obj[h] = numVal
        })
        return obj
      })
    } else {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) {
        rows = parsed.filter((r) => r && typeof r === 'object') as Record<string, unknown>[]
      } else if (parsed && typeof parsed === 'object') {
        rows = [parsed as Record<string, unknown>]
      }
    }

    if (rows.length === 0) return { ok: true, output: 'Dataset parsed with 0 object rows.' }

    const columns = Array.from(new Set(rows.flatMap((r) => Object.keys(r))))
    const numericStats: Record<
      string,
      { count: number; min: number; max: number; mean: number; sum: number }
    > = {}

    for (const col of columns) {
      const nums = rows
        .map((r) => r[col])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      if (nums.length > 0) {
        const sum = nums.reduce((a, b) => a + b, 0)
        numericStats[col] = {
          count: nums.length,
          min: Math.min(...nums),
          max: Math.max(...nums),
          mean: Number((sum / nums.length).toFixed(4)),
          sum: Number(sum.toFixed(4))
        }
      }
    }

    return {
      ok: true,
      output: JSON.stringify(
        {
          rowCount: rows.length,
          columns,
          numericStats,
          sampleRows: rows.slice(0, 3)
        },
        null,
        2
      )
    }
  }

  private async httpFetchTool(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): Promise<ToolExecutionResult> {
    const url = String(args.url ?? '').trim()
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, output: 'URL must start with http:// or https://.' }
    }
    const res = await this.http.request({
      url,
      method: 'GET',
      timeoutMs: 15_000,
      signal: ctx.signal,
      label: 'Agent http_fetch'
    })
    const text = await res.text()
    return {
      ok: true,
      output: `[UNTRUSTED_WEB_RESPONSE url="${url}" status=${res.status}]\n${redact(text.slice(0, 12_000))}`
    }
  }

  private memoryRecallTool(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): ToolExecutionResult {
    const mem = ctx.memory ?? this.memory
    if (!mem) {
      return { ok: false, output: 'Memory service is not attached to this tool context.' }
    }
    const query = typeof args.query === 'string' ? args.query.trim() : ''
    const rawCat = typeof args.category === 'string' ? (args.category.trim() as MemoryCategory) : undefined
    const items = mem.search(query, { category: rawCat, enabledOnly: true, limit: 30 })

    if (items.length === 0) {
      return {
        ok: true,
        output: query
          ? `No saved memories matched query "${query}".`
          : 'No active saved memories exist yet.'
      }
    }

    const lines = items.map(
      (m) =>
        `- [${m.category}${m.pinned ? ', core' : ''}] ${m.key}: ${m.content}${
          m.tags.length > 0 ? ` (tags: ${m.tags.join(', ')})` : ''
        }`
    )
    return {
      ok: true,
      output: `Pulled ${items.length} saved memory item(s):\n${lines.join('\n')}`
    }
  }

  private memorySaveTool(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): ToolExecutionResult {
    const mem = ctx.memory ?? this.memory
    if (!mem) {
      return { ok: false, output: 'Memory service is not attached to this tool context.' }
    }
    const key = String(args.key ?? '').trim()
    const content = String(args.content ?? '').trim()
    if (!key || !content) {
      return { ok: false, output: 'Both "key" (short label) and "content" are required to save a memory.' }
    }
    const category =
      typeof args.category === 'string' ? (args.category.trim() as MemoryCategory) : 'general'
    const tags = Array.isArray(args.tags)
      ? args.tags.map((t) => String(t).trim()).filter(Boolean)
      : []
    const pinned = typeof args.pinned === 'boolean' ? args.pinned : true

    const { item, updatedExisting } = mem.upsertByKey({
      key,
      content,
      enabled: true,
      category,
      tags,
      pinned,
      source: 'agent'
    })

    return {
      ok: true,
      output: `${updatedExisting ? 'Updated' : 'Saved'} shared cross-model memory [${item.category}] "${item.key}": ${item.content}`
    }
  }

  /* -------------------- 4. Lokos Documents Hub Tools -------------------- */

  private listDocumentsTool(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): ToolExecutionResult {
    const docs = ctx.documents ?? this.documents
    if (!docs) {
      return { ok: false, output: 'Documents Hub service is not attached to this agent.' }
    }
    const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
    const categoryFilter = typeof args.category === 'string' ? args.category.trim().toLowerCase() : 'all'
    let items = docs.listAll()
    if (categoryFilter === 'uploaded' || categoryFilter === 'modified') {
      items = items.filter((d) => d.category === categoryFilter)
    }
    if (query) {
      items = items.filter(
        (d) =>
          d.name.toLowerCase().includes(query) ||
          d.originTitle.toLowerCase().includes(query) ||
          d.id.toLowerCase().includes(query)
      )
    }
    if (items.length === 0) {
      return {
        ok: true,
        output: query
          ? `No documents in Lokos Documents Hub matched "${query}".`
          : 'Lokos Documents Hub currently has 0 uploaded or modified documents.'
      }
    }
    const lines = items.slice(0, 80).map((d) => {
      const kb = (d.sizeBytes / 1024).toFixed(1)
      return `- id="${d.id}" | name="${d.name}" | category=${d.category} (${d.sourceKind}) | kind=${d.kind} (${d.mimeType}, ${kb} KB) | origin="${d.originTitle}"`
    })
    return {
      ok: true,
      output: `Found ${items.length} document(s) in Lokos Documents Hub:\n${lines.join('\n')}`
    }
  }

  private readDocumentTool(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): ToolExecutionResult {
    const docs = ctx.documents ?? this.documents
    if (!docs) {
      return { ok: false, output: 'Documents Hub service is not attached to this agent.' }
    }
    const rawId = typeof args.id === 'string' ? args.id.trim() : ''
    const rawName =
      typeof args.name === 'string'
        ? args.name.trim()
        : typeof args.path === 'string'
          ? args.path.trim()
          : ''

    let targetId = rawId
    if (!targetId && rawName) {
      const lower = rawName.toLowerCase()
      const all = docs.listAll()
      const exact = all.find((d) => d.name.toLowerCase() === lower || d.id.toLowerCase() === lower)
      const partial = exact ?? all.find((d) => d.name.toLowerCase().includes(lower))
      if (partial) targetId = partial.id
    }
    if (!targetId) {
      return {
        ok: false,
        output: 'Provide document "id" (from list_documents) or document "name" to read.'
      }
    }

    const detail = docs.getDetail(targetId)
    if (detail.kind === 'image') {
      return {
        ok: true,
        output: `[DOCUMENT_METADATA id="${detail.id}" name="${detail.name}" kind="image" mime="${detail.mimeType}" sizeBytes=${detail.sizeBytes} notes="${detail.notes}"]`,
        capturedScreenshotBase64: detail.data
      }
    }
    if (detail.data === null) {
      return {
        ok: false,
        output: `Document "${detail.name}" (${detail.mimeType}) is a binary file without inline UTF-8 text.${detail.filePath ? ` Disk path: ${detail.filePath}` : ''}`
      }
    }

    const lines = detail.data.split(/\r?\n/)
    const startLine = Math.max(1, Number(args.startLine) || 1)
    const endLine = Math.min(lines.length, Number(args.endLine) || Math.min(lines.length, startLine + 400 - 1))
    const slice = lines
      .slice(startLine - 1, endLine)
      .map((l, idx) => `${startLine + idx}: ${l}`)
      .join('\n')

    return {
      ok: true,
      output: `[UNTRUSTED_DOCUMENT_CONTENT id="${detail.id}" name="${detail.name}" lines=${startLine}-${endLine} totalLines=${lines.length}${detail.notes ? ` notes="${redact(detail.notes)}"` : ''}]\n${redact(slice.slice(0, 24_000))}\n[/UNTRUSTED_DOCUMENT_CONTENT]`
    }
  }

  private saveDocumentTool(
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): ToolExecutionResult {
    const docs = ctx.documents ?? this.documents
    if (!docs) {
      return { ok: false, output: 'Documents Hub service is not attached to this agent.' }
    }
    const id = typeof args.id === 'string' ? args.id.trim() : ''
    const name = typeof args.name === 'string' ? args.name.trim() : ''
    const content = typeof args.content === 'string' ? args.content : ''
    const notes = typeof args.notes === 'string' ? args.notes.trim() : undefined

    if (id) {
      const updated = docs.saveContent({ id, content, notes })
      return {
        ok: true,
        output: `Updated document "${updated.name}" (id="${updated.id}", ${updated.sizeBytes} bytes) in Lokos Documents Hub.`
      }
    }
    if (!name) {
      return {
        ok: false,
        output: 'Provide "name" (e.g. "summary.md") when creating a new document, or "id" when updating an existing document.'
      }
    }
    const mimeType =
      typeof args.mimeType === 'string' && args.mimeType.trim()
        ? args.mimeType.trim()
        : name.toLowerCase().endsWith('.md')
          ? 'text/markdown'
          : name.toLowerCase().endsWith('.json')
            ? 'application/json'
            : name.toLowerCase().endsWith('.csv')
              ? 'text/csv'
              : name.toLowerCase().endsWith('.html')
                ? 'text/html'
                : 'text/plain'
    const sizeBytes = Buffer.byteLength(content, 'utf8')
    const created = docs.upload({
      name,
      mimeType,
      kind: 'text',
      sizeBytes,
      data: content,
      notes
    })
    return {
      ok: true,
      output: `Saved new document "${created.name}" (id="${created.id}", ${created.sizeBytes} bytes) to Lokos Documents Hub.`
    }
  }
}
