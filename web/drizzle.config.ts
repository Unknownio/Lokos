import { existsSync, readFileSync } from 'node:fs'
import { defineConfig } from 'drizzle-kit'

for (const file of ['.env.local', '.env']) {
  if (!process.env.DATABASE_URL && existsSync(file)) {
    try {
      process.loadEnvFile?.(file)
    } catch {
      for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eq = trimmed.indexOf('=')
        if (eq <= 0) continue
        const k = trimmed.slice(0, eq).trim()
        const v = trimmed
          .slice(eq + 1)
          .trim()
          .replace(/^['"]|['"]$/g, '')
        if (k && process.env[k] === undefined) process.env[k] = v
      }
    }
  }
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' }
})
