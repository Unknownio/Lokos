import type { ActivityEntry } from '@shared/ipc'
import type { Db } from '../db/database'
import { redact } from '../security/redact'

export class ActivityService {
  constructor(private readonly db: Db) {}

  record(kind: string, configId: string | null, ok: boolean, message: string): void {
    this.db
      .prepare('INSERT INTO activity_log (ts, kind, config_id, ok, message) VALUES (?, ?, ?, ?, ?)')
      .run(Date.now(), kind, configId, ok ? 1 : 0, redact(message).slice(0, 500))
    // Keep the table bounded.
    this.db.prepare('DELETE FROM activity_log WHERE id <= (SELECT MAX(id) - 2000 FROM activity_log)').run()
  }

  recent(limit: number): ActivityEntry[] {
    const rows = this.db
      .prepare('SELECT id, ts, kind, config_id, ok, message FROM activity_log ORDER BY id DESC LIMIT ?')
      .all(Math.min(Math.max(limit, 1), 200)) as { id: number; ts: number; kind: string; config_id: string | null; ok: number; message: string }[]
    return rows.map((r) => ({ id: r.id, ts: r.ts, kind: r.kind, configId: r.config_id, ok: r.ok === 1, message: r.message }))
  }
}
