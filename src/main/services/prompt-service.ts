import { randomUUID } from 'node:crypto'
import type {
  PromptCategory,
  PromptCollectionExport,
  PromptTemplateDTO,
  PromptTemplateInput
} from '@shared/types'
import { tx, type Db } from '../db/database'
import { ProviderError } from '../providers/errors'

interface PromptRow {
  id: string
  title: string
  description: string
  category: PromptCategory
  content: string
  is_builtin: number
  created_at: number
  updated_at: number
}

/** Extracts unique `{{variable_name}}` placeholders in order of appearance. */
export function extractPromptVariables(content: string): string[] {
  const seen = new Set<string>()
  const regex = /\{\{\s*([a-zA-Z0-9_.-]{1,64})\s*\}\}/g
  let m: RegExpExecArray | null
  while ((m = regex.exec(content)) !== null) {
    if (m[1]) seen.add(m[1])
  }
  return [...seen]
}

export class PromptService {
  constructor(private readonly db: Db) {}

  private toDTO(r: PromptRow): PromptTemplateDTO {
    return {
      id: r.id,
      title: r.title,
      description: r.description,
      category: r.category,
      content: r.content,
      variables: extractPromptVariables(r.content),
      isBuiltin: r.is_builtin === 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  list(): PromptTemplateDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM prompts ORDER BY is_builtin DESC, updated_at DESC')
      .all() as unknown as PromptRow[]
    return rows.map((r) => this.toDTO(r))
  }

  get(id: string): PromptTemplateDTO {
    const r = this.db.prepare('SELECT * FROM prompts WHERE id = ?').get(id) as PromptRow | undefined
    if (!r) throw new ProviderError('not_found', 'Prompt template not found.')
    return this.toDTO(r)
  }

  create(input: PromptTemplateInput): PromptTemplateDTO {
    const title = input.title.trim()
    const content = input.content.trim()
    if (!title) throw new ProviderError('bad_request', 'Prompt title is required.')
    if (!content) throw new ProviderError('bad_request', 'Prompt content is required.')
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO prompts (id, title, description, category, content, is_builtin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(id, title, input.description.trim(), input.category, content, now, now)
    return this.get(id)
  }

  update(id: string, input: PromptTemplateInput): PromptTemplateDTO {
    this.get(id)
    const title = input.title.trim()
    const content = input.content.trim()
    if (!title) throw new ProviderError('bad_request', 'Prompt title is required.')
    if (!content) throw new ProviderError('bad_request', 'Prompt content is required.')
    this.db
      .prepare(
        `UPDATE prompts SET title = ?, description = ?, category = ?, content = ?, updated_at = ? WHERE id = ?`
      )
      .run(title, input.description.trim(), input.category, content, Date.now(), id)
    return this.get(id)
  }

  delete(id: string): void {
    const prompt = this.get(id)
    if (prompt.isBuiltin) {
      throw new ProviderError('bad_request', 'Built-in prompt templates cannot be deleted.')
    }
    this.db.prepare('DELETE FROM prompts WHERE id = ?').run(id)
  }

  exportCollection(): PromptCollectionExport {
    const all = this.list()
    return {
      format: 'lokos-prompts-v1',
      exportedAt: Date.now(),
      prompts: all.map((p) => ({
        title: p.title,
        description: p.description,
        category: p.category,
        content: p.content
      }))
    }
  }

  importCollection(collection: PromptCollectionExport): { imported: number; skipped: number } {
    if (collection.format !== 'lokos-prompts-v1' || !Array.isArray(collection.prompts)) {
      throw new ProviderError('bad_request', 'Invalid prompt collection file format.')
    }
    let imported = 0
    let skipped = 0
    tx(this.db, () => {
      const now = Date.now()
      const existing = this.db
        .prepare('SELECT title, category, content FROM prompts')
        .all() as { title: string; category: PromptCategory; content: string }[]
      const seen = new Set(
        existing.map(
          (item) =>
            `${item.category}\u0000${item.title.trim().toLowerCase()}\u0000${item.content.trim()}`
        )
      )
      const stmt = this.db.prepare(
        `INSERT INTO prompts (id, title, description, category, content, is_builtin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
      )
      for (const item of collection.prompts) {
        const title = item.title?.trim()
        const content = item.content?.trim()
        if (!title || !content) {
          skipped++
          continue
        }
        const category = item.category ?? 'custom'
        const key = `${category}\u0000${title.toLowerCase()}\u0000${content}`
        if (seen.has(key)) {
          skipped++
          continue
        }
        seen.add(key)
        stmt.run(randomUUID(), title, (item.description ?? '').trim(), category, content, now, now)
        imported++
      }
    })
    return { imported, skipped }
  }
}
