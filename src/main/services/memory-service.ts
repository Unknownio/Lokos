import { randomUUID } from 'node:crypto'
import type { MemoryItemDTO, MemoryItemInput } from '@shared/types'
import type { Db } from '../db/database'
import { ProviderError } from '../providers/errors'

interface MemoryRow {
  id: string
  key: string
  content: string
  enabled: number
  created_at: number
  updated_at: number
}

/**
 * User-controlled long-term Application Memory.
 * Stored in `memory_items`, completely separate from conversation history.
 * Users can inspect, edit, toggle, or clear every entry at any time.
 */
export class MemoryService {
  constructor(private readonly db: Db) {}

  private toDTO(r: MemoryRow): MemoryItemDTO {
    return {
      id: r.id,
      key: r.key,
      content: r.content,
      enabled: r.enabled === 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  list(): MemoryItemDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM memory_items ORDER BY updated_at DESC')
      .all() as unknown as MemoryRow[]
    return rows.map((r) => this.toDTO(r))
  }

  listEnabled(): MemoryItemDTO[] {
    return this.list().filter((m) => m.enabled)
  }

  get(id: string): MemoryItemDTO {
    const r = this.db.prepare('SELECT * FROM memory_items WHERE id = ?').get(id) as MemoryRow | undefined
    if (!r) throw new ProviderError('not_found', 'Memory item not found.')
    return this.toDTO(r)
  }

  create(input: MemoryItemInput): MemoryItemDTO {
    const key = input.key.trim()
    const content = input.content.trim()
    if (!key) throw new ProviderError('bad_request', 'Memory label is required.')
    if (!content) throw new ProviderError('bad_request', 'Memory content is required.')
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO memory_items (id, key, content, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, key, content, input.enabled ? 1 : 0, now, now)
    return this.get(id)
  }

  update(id: string, input: MemoryItemInput): MemoryItemDTO {
    this.get(id)
    const key = input.key.trim()
    const content = input.content.trim()
    if (!key) throw new ProviderError('bad_request', 'Memory label is required.')
    if (!content) throw new ProviderError('bad_request', 'Memory content is required.')
    this.db
      .prepare(
        `UPDATE memory_items SET key = ?, content = ?, enabled = ?, updated_at = ? WHERE id = ?`
      )
      .run(key, content, input.enabled ? 1 : 0, Date.now(), id)
    return this.get(id)
  }

  delete(id: string): void {
    this.get(id)
    this.db.prepare('DELETE FROM memory_items WHERE id = ?').run(id)
  }

  clearAll(): void {
    this.db.prepare('DELETE FROM memory_items').run()
  }
}
