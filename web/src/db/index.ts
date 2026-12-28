import { drizzle } from 'drizzle-orm/node-postgres'
import type { PgDatabase } from 'drizzle-orm/pg-core'
import { Pool } from 'pg'
import * as schema from './schema'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = PgDatabase<any, typeof schema>

let cached: Db | null = null

/** Production DB (Neon/Vercel Postgres via pooled connection string). */
export function getDb(): Db {
  if (cached) return cached
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set.')
  const pool = new Pool({ connectionString: url, max: 5, ssl: url.includes('localhost') ? false : { rejectUnauthorized: true } })
  cached = drizzle(pool, { schema }) as unknown as Db
  return cached
}

/** Tests inject an in-memory pglite database. */
export function setDbForTests(db: Db | null): void {
  cached = db
}

export { schema }
