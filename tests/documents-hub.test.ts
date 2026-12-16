import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase, schemaVersion } from '../src/main/db/database'
import { IPC_SCHEMAS } from '../src/main/ipc/schemas'
import { DocumentService } from '../src/main/services/document-service'

describe('Phase 5: Uploaded & Agent-Modified Documents Hub', () => {
  let tmpDir = ''
  let workspaceDir = ''
  let protectedDir = ''

  beforeAll(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'lokos-docs-'))
    workspaceDir = mkdtempSync(join(tmpDir, 'project-'))
    protectedDir = mkdtempSync(join(tmpDir, 'appdata-'))
  })

  afterAll(() => {
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  })

  it('aggregates uploaded library/chat files and agent-created/modified workspace files with live disk inspection, inline editing, and external opening', async () => {
    const db = openDatabase(join(tmpDir, 'docs.db'))
    expect(schemaVersion(db)).toBeGreaterThanOrEqual(11)
    expect(
      IPC_SCHEMAS['documents:upload'].safeParse({
        name: 'spec.md',
        mimeType: 'text/markdown',
        kind: 'text',
        sizeBytes: 12,
        data: '# Spec v1\nOk'
      }).success
    ).toBe(true)

    const openedPaths: string[] = []
    const revealedPaths: string[] = []
    const docs = new DocumentService(db, protectedDir, {
      openPath: async (p) => {
        openedPaths.push(p)
        return ''
      },
      showItemInFolder: (p) => {
        revealedPaths.push(p)
      }
    })

    // 1. Direct upload into Documents Library
    const uploadedLib = docs.upload({
      name: 'notes.md',
      mimeType: 'text/markdown',
      kind: 'text',
      sizeBytes: 18,
      data: '# Project Notes\nHi'
    })
    expect(uploadedLib.category).toBe('uploaded')
    expect(uploadedLib.sourceKind).toBe('library')
    expect(uploadedLib.data).toBe('# Project Notes\nHi')

    // 2. Chat-uploaded attachment in SQLite
    const now = Date.now()
    db.prepare(
      `INSERT INTO conversations (id, title, system_prompt, params, workspace_folders, created_at, updated_at)
       VALUES ('conv-1', 'Architecture Review', '', '{}', '[]', ?, ?)`
    ).run(now, now)
    db.prepare(
      `INSERT INTO messages (id, conversation_id, seq, role, content, status, params, created_at)
       VALUES ('msg-1', 'conv-1', 1, 'user', 'Check config.json', 'complete', '{}', ?)`
    ).run(now)
    db.prepare(
      `INSERT INTO message_attachments (id, message_id, name, mime_type, kind, size_bytes, data)
       VALUES ('att-1', 'msg-1', 'config.json', 'application/json', 'text', 15, '{"port": 8080}')`
    ).run()

    // 3. Agent-created and agent-patched workspace file (index.html on disk)
    const htmlPath = join(workspaceDir, 'index.html')
    writeFileSync(htmlPath, '<!DOCTYPE html><html><body><h1>New Year v2</h1></body></html>', 'utf8')

    db.prepare(
      `INSERT INTO agent_runs (id, agent_id, title, workspace_folders, created_at, updated_at)
       VALUES ('run-1', 'builtin-agent-coder', 'Build New Year Website', ?, ?, ?)`
    ).run(JSON.stringify([workspaceDir]), now, now)

    const tracesStep1 = JSON.stringify([
      {
        id: 'tr_1',
        step: 1,
        toolId: 'write_workspace_file',
        args: { path: 'index.html', content: '<h1>New Year v1</h1>' },
        status: 'ok',
        output: 'Wrote index.html',
        durationMs: 5
      }
    ])
    const tracesStep2 = JSON.stringify([
      {
        id: 'tr_2',
        step: 2,
        toolId: 'write_workspace_file',
        args: { path: 'index.html', oldText: 'v1', newText: 'v2' },
        status: 'ok',
        output: 'Patched index.html',
        durationMs: 4
      }
    ])

    db.prepare(
      `INSERT INTO agent_turns (id, run_id, seq, role, content, tool_traces, model_id, status, created_at)
       VALUES ('turn-1', 'run-1', 1, 'assistant', 'Created page', ?, 'google/gemma-3-4b', 'complete', ?)`
    ).run(tracesStep1, now + 10)
    db.prepare(
      `INSERT INTO agent_turns (id, run_id, seq, role, content, tool_traces, model_id, status, created_at)
       VALUES ('turn-2', 'run-1', 2, 'assistant', 'Updated page', ?, 'google/gemma-3-4b', 'complete', ?)`
    ).run(tracesStep2, now + 20)

    const all = docs.listAll()
    expect(all.length).toBe(3)

    const chatDoc = all.find((d) => d.sourceKind === 'chat')!
    expect(chatDoc.category).toBe('uploaded')
    expect(chatDoc.name).toBe('config.json')
    expect(chatDoc.linkedContainerId).toBe('conv-1')
    expect(docs.getDetail(chatDoc.id).data).toBe('{"port": 8080}')

    const agentDoc = all.find((d) => d.sourceKind === 'agent')!
    expect(agentDoc.category).toBe('modified')
    expect(agentDoc.name).toBe('index.html')
    expect(agentDoc.editCount).toBe(2)
    expect(agentDoc.lastAction).toBe('patched')
    expect(agentDoc.existsOnDisk).toBe(true)
    expect(agentDoc.modifiedByLabel).toContain('Codebase Engineer')
    expect(agentDoc.modifiedByLabel).toContain('google/gemma-3-4b')

    const agentDetail = docs.getDetail(agentDoc.id)
    expect(agentDetail.data).toContain('New Year v2')

    // Inline edit & save back to disk from DocumentsView
    const updatedDiskDoc = docs.saveContent({
      id: agentDoc.id,
      content: '<!DOCTYPE html><html><body><h1>Edited in Documents Hub!</h1></body></html>'
    })
    expect(updatedDiskDoc.data).toContain('Edited in Documents Hub!')
    expect(readFileSync(htmlPath, 'utf8')).toContain('Edited in Documents Hub!')

    // Open & reveal on computer
    const openRes = await docs.openOnComputer({ id: agentDoc.id })
    expect(openRes.ok).toBe(true)
    expect(openedPaths.some((p) => p.endsWith('index.html'))).toBe(true)

    const revealRes = await docs.openOnComputer({ id: agentDoc.id, revealInFolder: true })
    expect(revealRes.ok).toBe(true)
    expect(revealedPaths.some((p) => p.endsWith('index.html'))).toBe(true)

    // Delete standalone library doc
    docs.deleteLibraryDocument(uploadedLib.id)
    expect(docs.listAll().some((d) => d.id === uploadedLib.id)).toBe(false)

    db.close()
  })
})
