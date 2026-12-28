import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import type { Db } from '@/db'
import * as schema from '@/db/schema'

/** Fresh in-memory Postgres with the real generated migrations applied. */
export async function createTestDb(): Promise<Db> {
  const client = new PGlite()
  const dir = join(process.cwd(), 'drizzle')
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  for (const f of files) {
    const sqlText = readFileSync(join(dir, f), 'utf8')
    for (const stmt of sqlText.split('--> statement-breakpoint')) {
      if (stmt.trim()) await client.exec(stmt)
    }
  }
  return drizzle(client, { schema }) as unknown as Db
}

export const TEST_MASTER_KEY = Buffer.alloc(32, 7).toString('base64')
