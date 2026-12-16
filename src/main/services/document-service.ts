import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type {
  AgentToolTraceDTO,
  MessageAttachmentInput,
  WorkspaceDocumentDetailDTO,
  WorkspaceDocumentItemDTO
} from '@shared/types'
import type { Db } from '../db/database'
import { ProviderError } from '../providers/errors'
import { resolveScopedWorkspacePath } from './agent-tools-service'

interface UserDocRow {
  id: string
  name: string
  mime_type: string
  kind: 'text' | 'image'
  size_bytes: number
  data: string
  notes: string
  created_at: number
  updated_at: number
}

interface ChatAttachmentJoinRow {
  att_id: string
  name: string
  mime_type: string
  kind: 'text' | 'image'
  size_bytes: number
  created_at: number
  conversation_id: string
  conversation_title: string
}

interface ArenaAttachmentRow {
  run_id: string
  prompt: string
  attachments: string
  created_at: number
}

interface AgentTurnJoinRow {
  turn_id: string
  run_id: string
  run_title: string
  run_folders: string
  agent_id: string
  agent_name: string
  agent_folders: string
  model_id: string | null
  tool_traces: string
  created_at: number
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.svg'])
const BINARY_EXTS = new Set([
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

function inferMimeAndKindFromPath(filePath: string): {
  mimeType: string
  kind: 'text' | 'image' | 'binary'
} {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.svg') return { mimeType: 'image/svg+xml', kind: 'text' }
  if (IMAGE_EXTS.has(ext)) {
    const sub = ext === '.jpg' ? 'jpeg' : ext.slice(1)
    return { mimeType: `image/${sub}`, kind: 'image' }
  }
  if (BINARY_EXTS.has(ext)) {
    return { mimeType: 'application/octet-stream', kind: 'binary' }
  }
  const mimeMap: Record<string, string> = {
    '.html': 'text/html',
    '.htm': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.ts': 'text/typescript',
    '.tsx': 'text/tsx',
    '.jsx': 'text/jsx',
    '.json': 'application/json',
    '.md': 'text/markdown',
    '.markdown': 'text/markdown',
    '.csv': 'text/csv',
    '.py': 'text/x-python',
    '.xml': 'application/xml',
    '.yaml': 'text/yaml',
    '.yml': 'text/yaml',
    '.sql': 'application/sql',
    '.sh': 'text/x-shellscript',
    '.ps1': 'text/x-powershell',
    '.txt': 'text/plain'
  }
  return { mimeType: mimeMap[ext] ?? 'text/plain', kind: 'text' }
}

function hashAgentFileKey(fullPath: string): string {
  const norm = process.platform === 'win32' ? fullPath.toLowerCase() : fullPath
  return createHash('sha256').update(norm).digest('hex').slice(0, 24)
}

export interface DocumentDesktopOpener {
  openPath: (targetPath: string) => Promise<string>
  showItemInFolder: (targetPath: string) => void
}

export class DocumentService {
  constructor(
    private readonly db: Db,
    private readonly protectedDataDir: string,
    private readonly opener: DocumentDesktopOpener
  ) {}

  listAll(): WorkspaceDocumentItemDTO[] {
    const items: WorkspaceDocumentItemDTO[] = []

    // 1. Direct user documents uploaded/saved in the Documents workspace
    const libRows = this.db
      .prepare(
        `SELECT id, name, mime_type, kind, size_bytes, notes, created_at, updated_at
         FROM user_documents
         ORDER BY updated_at DESC`
      )
      .all() as unknown as Omit<UserDocRow, 'data'>[]

    for (const r of libRows) {
      const wasEdited = r.updated_at > r.created_at + 50
      items.push({
        id: `lib:${r.id}`,
        category: wasEdited ? 'modified' : 'uploaded',
        sourceKind: 'library',
        name: r.name,
        mimeType: r.mime_type,
        kind: r.kind,
        sizeBytes: r.size_bytes,
        filePath: null,
        workspaceFolder: null,
        existsOnDisk: true,
        lastAction: wasEdited ? 'written' : 'uploaded',
        editCount: wasEdited ? 1 : 0,
        linkedContainerId: null,
        linkedAgentId: null,
        originTitle: 'Documents Library',
        modifiedByLabel: wasEdited ? 'Edited in Documents' : null,
        createdAt: r.created_at,
        updatedAt: r.updated_at
      })
    }

    // 2. Attachments uploaded by the user in AI Chat conversations
    const chatRows = this.db
      .prepare(
        `SELECT a.id AS att_id, a.name, a.mime_type, a.kind, a.size_bytes,
                m.created_at, c.id AS conversation_id, c.title AS conversation_title
         FROM message_attachments a
         INNER JOIN messages m ON m.id = a.message_id
         INNER JOIN conversations c ON c.id = m.conversation_id
         ORDER BY m.created_at DESC`
      )
      .all() as unknown as ChatAttachmentJoinRow[]

    for (const r of chatRows) {
      items.push({
        id: `chat:${r.att_id}`,
        category: 'uploaded',
        sourceKind: 'chat',
        name: r.name,
        mimeType: r.mime_type,
        kind: r.kind,
        sizeBytes: r.size_bytes,
        filePath: null,
        workspaceFolder: null,
        existsOnDisk: true,
        lastAction: 'uploaded',
        editCount: 0,
        linkedContainerId: r.conversation_id,
        linkedAgentId: null,
        originTitle: r.conversation_title || 'AI Chat',
        modifiedByLabel: null,
        createdAt: r.created_at,
        updatedAt: r.created_at
      })
    }

    // 3. Attachments uploaded by the user in Model Arena comparison runs
    const arenaRows = this.db
      .prepare(
        `SELECT id AS run_id, prompt, attachments, created_at
         FROM comparison_runs
         WHERE attachments != '[]'
         ORDER BY created_at DESC`
      )
      .all() as unknown as ArenaAttachmentRow[]

    for (const r of arenaRows) {
      let parsed: MessageAttachmentInput[] = []
      try {
        parsed = JSON.parse(r.attachments) as MessageAttachmentInput[]
      } catch {
        parsed = []
      }
      parsed.forEach((att, idx) => {
        items.push({
          id: `arena:${r.run_id}:${idx}`,
          category: 'uploaded',
          sourceKind: 'arena',
          name: att.name,
          mimeType: att.mimeType,
          kind: att.kind,
          sizeBytes: att.sizeBytes,
          filePath: null,
          workspaceFolder: null,
          existsOnDisk: true,
          lastAction: 'uploaded',
          editCount: 0,
          linkedContainerId: r.run_id,
          linkedAgentId: null,
          originTitle: r.prompt.trim().slice(0, 64) || 'Model Arena Run',
          modifiedByLabel: null,
          createdAt: r.created_at,
          updatedAt: r.created_at
        })
      })
    }

    // 4. Workspace files created or modified by Agents (write_workspace_file tool traces)
    const agentRows = this.db
      .prepare(
        `SELECT t.id AS turn_id, t.run_id, r.title AS run_title, r.workspace_folders AS run_folders,
                r.agent_id, ag.name AS agent_name, ag.workspace_folders AS agent_folders,
                t.model_id, t.tool_traces, t.created_at
         FROM agent_turns t
         INNER JOIN agent_runs r ON r.id = t.run_id
         INNER JOIN agents ag ON ag.id = r.agent_id
         WHERE t.role = 'assistant' AND t.tool_traces != '[]'
         ORDER BY t.created_at ASC`
      )
      .all() as unknown as AgentTurnJoinRow[]

    const modifiedByKey = new Map<string, WorkspaceDocumentItemDTO>()

    for (const row of agentRows) {
      let traces: AgentToolTraceDTO[] = []
      try {
        traces = JSON.parse(row.tool_traces) as AgentToolTraceDTO[]
      } catch {
        traces = []
      }
      if (traces.length === 0) continue

      let folders: string[] = []
      try {
        folders = JSON.parse(row.run_folders || '[]') as string[]
      } catch {
        folders = []
      }
      if (folders.length === 0) {
        try {
          folders = JSON.parse(row.agent_folders || '[]') as string[]
        } catch {
          folders = []
        }
      }

      for (const tr of traces) {
        if (tr.toolId !== 'write_workspace_file' || tr.status !== 'ok') continue
        const rawPath = String(
          tr.args.path ??
            tr.args.file ??
            tr.args.filename ??
            tr.args.filePath ??
            tr.args.file_path ??
            tr.args.target ??
            ''
        ).trim()
        if (!rawPath) continue

        let fullPath = rawPath
        let rootFolder: string | null = folders[0] ?? null
        if (folders.length > 0) {
          try {
            const scoped = resolveScopedWorkspacePath(folders, rawPath, this.protectedDataDir)
            fullPath = scoped.fullPath
            rootFolder = scoped.rootFolder
          } catch {
            if (folders[0]) {
              fullPath = join(folders[0], rawPath)
              rootFolder = folders[0]
            }
          }
        }

        const key = hashAgentFileKey(fullPath)
        const isPatch =
          typeof tr.args.oldText === 'string' && typeof tr.args.newText === 'string'
        const exists = existsSync(fullPath)
        let sizeBytes =
          typeof tr.args.content === 'string' ? Buffer.byteLength(tr.args.content, 'utf8') : 0
        let updatedAt = row.created_at

        if (exists) {
          try {
            const st = statSync(fullPath)
            if (st.isFile()) {
              sizeBytes = st.size
              updatedAt = Math.max(row.created_at, Math.floor(st.mtimeMs))
            }
          } catch {
            // keep trace metadata
          }
        }

        const { mimeType, kind } = inferMimeAndKindFromPath(fullPath)
        const existing = modifiedByKey.get(key)
        const attribution = row.model_id
          ? `${row.agent_name} · ${row.model_id}`
          : row.agent_name

        if (existing) {
          existing.editCount += 1
          existing.lastAction = isPatch ? 'patched' : 'written'
          existing.sizeBytes = sizeBytes
          existing.existsOnDisk = exists
          existing.linkedContainerId = row.run_id
          existing.linkedAgentId = row.agent_id
          existing.originTitle = row.run_title || 'Agent Session'
          existing.modifiedByLabel = attribution
          existing.updatedAt = Math.max(existing.updatedAt, updatedAt)
        } else {
          modifiedByKey.set(key, {
            id: `agent:${key}`,
            category: 'modified',
            sourceKind: 'agent',
            name: basename(fullPath) || rawPath,
            mimeType,
            kind,
            sizeBytes,
            filePath: fullPath,
            workspaceFolder: rootFolder,
            existsOnDisk: exists,
            lastAction: isPatch ? 'patched' : 'written',
            editCount: 1,
            linkedContainerId: row.run_id,
            linkedAgentId: row.agent_id,
            originTitle: row.run_title || 'Agent Session',
            modifiedByLabel: attribution,
            createdAt: row.created_at,
            updatedAt
          })
        }
      }
    }

    for (const item of modifiedByKey.values()) {
      items.push(item)
    }

    items.sort((a, b) => b.updatedAt - a.updatedAt)
    return items
  }

  getDetail(id: string): WorkspaceDocumentDetailDTO {
    if (id.startsWith('lib:')) {
      const rawId = id.slice('lib:'.length)
      const r = this.db
        .prepare('SELECT * FROM user_documents WHERE id = ?')
        .get(rawId) as UserDocRow | undefined
      if (!r) throw new ProviderError('not_found', 'Document not found.')
      const wasEdited = r.updated_at > r.created_at + 50
      return {
        id: `lib:${r.id}`,
        category: wasEdited ? 'modified' : 'uploaded',
        sourceKind: 'library',
        name: r.name,
        mimeType: r.mime_type,
        kind: r.kind,
        sizeBytes: r.size_bytes,
        filePath: null,
        workspaceFolder: null,
        existsOnDisk: true,
        lastAction: wasEdited ? 'written' : 'uploaded',
        editCount: wasEdited ? 1 : 0,
        linkedContainerId: null,
        linkedAgentId: null,
        originTitle: 'Documents Library',
        modifiedByLabel: wasEdited ? 'Edited in Documents' : null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        data: r.data,
        truncated: false,
        notes: r.notes
      }
    }

    if (id.startsWith('chat:')) {
      const attId = id.slice('chat:'.length)
      const r = this.db
        .prepare(
          `SELECT a.id AS att_id, a.name, a.mime_type, a.kind, a.size_bytes, a.data,
                  m.created_at, c.id AS conversation_id, c.title AS conversation_title
           FROM message_attachments a
           INNER JOIN messages m ON m.id = a.message_id
           INNER JOIN conversations c ON c.id = m.conversation_id
           WHERE a.id = ?`
        )
        .get(attId) as (ChatAttachmentJoinRow & { data: string }) | undefined
      if (!r) throw new ProviderError('not_found', 'Chat attachment not found.')
      return {
        id: `chat:${r.att_id}`,
        category: 'uploaded',
        sourceKind: 'chat',
        name: r.name,
        mimeType: r.mime_type,
        kind: r.kind,
        sizeBytes: r.size_bytes,
        filePath: null,
        workspaceFolder: null,
        existsOnDisk: true,
        lastAction: 'uploaded',
        editCount: 0,
        linkedContainerId: r.conversation_id,
        linkedAgentId: null,
        originTitle: r.conversation_title || 'AI Chat',
        modifiedByLabel: null,
        createdAt: r.created_at,
        updatedAt: r.created_at,
        data: r.data,
        truncated: false,
        notes: ''
      }
    }

    if (id.startsWith('arena:')) {
      const parts = id.split(':')
      const runId = parts[1] ?? ''
      const idx = Number(parts[2] ?? -1)
      const r = this.db
        .prepare('SELECT id AS run_id, prompt, attachments, created_at FROM comparison_runs WHERE id = ?')
        .get(runId) as ArenaAttachmentRow | undefined
      if (!r) throw new ProviderError('not_found', 'Model Arena run not found.')
      let parsed: MessageAttachmentInput[] = []
      try {
        parsed = JSON.parse(r.attachments) as MessageAttachmentInput[]
      } catch {
        parsed = []
      }
      const att = parsed[idx]
      if (!att) throw new ProviderError('not_found', 'Model Arena attachment not found.')
      return {
        id,
        category: 'uploaded',
        sourceKind: 'arena',
        name: att.name,
        mimeType: att.mimeType,
        kind: att.kind,
        sizeBytes: att.sizeBytes,
        filePath: null,
        workspaceFolder: null,
        existsOnDisk: true,
        lastAction: 'uploaded',
        editCount: 0,
        linkedContainerId: r.run_id,
        linkedAgentId: null,
        originTitle: r.prompt.trim().slice(0, 64) || 'Model Arena Run',
        modifiedByLabel: null,
        createdAt: r.created_at,
        updatedAt: r.created_at,
        data: att.data,
        truncated: false,
        notes: ''
      }
    }

    if (id.startsWith('agent:')) {
      const matched = this.listAll().find((x) => x.id === id)
      if (!matched || !matched.filePath) {
        throw new ProviderError('not_found', 'Modified workspace document not found.')
      }
      if (!matched.existsOnDisk || !existsSync(matched.filePath)) {
        return {
          ...matched,
          existsOnDisk: false,
          data: null,
          truncated: false,
          notes: 'This file was moved or deleted on disk.'
        }
      }

      if (matched.workspaceFolder) {
        resolveScopedWorkspacePath(
          [matched.workspaceFolder],
          matched.filePath,
          this.protectedDataDir
        )
      }

      const st = statSync(matched.filePath)
      if (matched.kind === 'binary') {
        return {
          ...matched,
          sizeBytes: st.size,
          data: null,
          truncated: false,
          notes: ''
        }
      }
      if (matched.kind === 'image') {
        if (st.size > 8 * 1024 * 1024) {
          return {
            ...matched,
            sizeBytes: st.size,
            data: null,
            truncated: true,
            notes: 'Image exceeds 8 MB inline preview limit.'
          }
        }
        const b64 = readFileSync(matched.filePath).toString('base64')
        return {
          ...matched,
          sizeBytes: st.size,
          data: b64,
          truncated: false,
          notes: ''
        }
      }

      const maxBytes = 512 * 1024
      const buf = readFileSync(matched.filePath)
      const truncated = buf.length > maxBytes
      const text = buf.subarray(0, maxBytes).toString('utf8')
      return {
        ...matched,
        sizeBytes: st.size,
        data: text,
        truncated,
        notes: ''
      }
    }

    throw new ProviderError('bad_request', `Unsupported document ID: ${id}`)
  }

  upload(input: {
    name: string
    mimeType: string
    kind: 'text' | 'image'
    sizeBytes: number
    data: string
    notes?: string
  }): WorkspaceDocumentDetailDTO {
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO user_documents (id, name, mime_type, kind, size_bytes, data, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name.trim(),
        input.mimeType.trim(),
        input.kind,
        input.sizeBytes,
        input.data,
        (input.notes ?? '').trim(),
        now,
        now
      )
    return this.getDetail(`lib:${id}`)
  }

  saveContent(input: {
    id: string
    content: string
    notes?: string
  }): WorkspaceDocumentDetailDTO {
    if (input.id.startsWith('lib:')) {
      const rawId = input.id.slice('lib:'.length)
      const existing = this.db
        .prepare('SELECT * FROM user_documents WHERE id = ?')
        .get(rawId) as UserDocRow | undefined
      if (!existing) throw new ProviderError('not_found', 'Document not found.')
      if (existing.kind !== 'text') {
        throw new ProviderError('bad_request', 'Only text documents can be edited inline.')
      }
      const now = Date.now()
      const sizeBytes = Buffer.byteLength(input.content, 'utf8')
      const nextNotes = input.notes !== undefined ? input.notes.trim() : existing.notes
      this.db
        .prepare(
          `UPDATE user_documents
           SET data = ?, size_bytes = ?, notes = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(input.content, sizeBytes, nextNotes, now, rawId)
      return this.getDetail(input.id)
    }

    if (input.id.startsWith('agent:')) {
      const matched = this.listAll().find((x) => x.id === input.id)
      if (!matched || !matched.filePath || !matched.workspaceFolder) {
        throw new ProviderError('not_found', 'Workspace document not found.')
      }
      if (matched.kind !== 'text') {
        throw new ProviderError('bad_request', 'Only text workspace files can be edited inline.')
      }
      const scoped = resolveScopedWorkspacePath(
        [matched.workspaceFolder],
        matched.filePath,
        this.protectedDataDir
      )
      writeFileSync(scoped.fullPath, input.content, 'utf8')
      return this.getDetail(input.id)
    }

    throw new ProviderError(
      'bad_request',
      'Chat and Arena historical attachments are read-only snapshots. Upload to Library or edit workspace files.'
    )
  }

  deleteLibraryDocument(id: string): void {
    if (!id.startsWith('lib:')) {
      throw new ProviderError('bad_request', 'Only standalone Documents Library items can be deleted here.')
    }
    const rawId = id.slice('lib:'.length)
    this.db.prepare('DELETE FROM user_documents WHERE id = ?').run(rawId)
  }

  async openOnComputer(input: {
    id: string
    revealInFolder?: boolean
  }): Promise<{ ok: boolean; message: string }> {
    const detail = this.getDetail(input.id)

    let targetPath = detail.filePath
    if (targetPath) {
      if (!existsSync(targetPath)) {
        return { ok: false, message: `File no longer exists on disk: ${targetPath}` }
      }
      if (detail.workspaceFolder) {
        resolveScopedWorkspacePath([detail.workspaceFolder], targetPath, this.protectedDataDir)
      }
    } else if (detail.data !== null) {
      const previewDir = join(this.protectedDataDir, 'document-previews')
      mkdirSync(previewDir, { recursive: true })
      const safeName = detail.name.replace(/[^A-Za-z0-9._-]/g, '_') || 'document.txt'
      targetPath = join(previewDir, safeName)
      if (detail.kind === 'image') {
        writeFileSync(targetPath, Buffer.from(detail.data, 'base64'))
      } else {
        writeFileSync(targetPath, detail.data, 'utf8')
      }
    }

    if (!targetPath) {
      return { ok: false, message: 'No openable file path available.' }
    }

    if (input.revealInFolder) {
      this.opener.showItemInFolder(targetPath)
      return { ok: true, message: `Revealed in folder: ${targetPath}` }
    }

    const err = await this.opener.openPath(targetPath)
    if (err) {
      return { ok: false, message: `Could not open file: ${err}` }
    }
    return { ok: true, message: `Opened: ${targetPath}` }
  }
}
