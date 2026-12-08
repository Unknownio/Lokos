import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { redact, redactValue } from './security/redact'

type Level = 'debug' | 'info' | 'warn' | 'error'

const MAX_LOG_BYTES = 5 * 1024 * 1024

let logFile: string | null = null

export function initLogger(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  logFile = join(dir, 'lokos.log')
  try {
    if (existsSync(logFile) && statSync(logFile).size > MAX_LOG_BYTES) {
      renameSync(logFile, join(dir, 'lokos.1.log'))
    }
  } catch {
    // Rotation failure is non-fatal; continue appending.
  }
}

export function getLogFile(): string | null {
  return logFile
}

function write(level: Level, scope: string, message: string, fields?: Record<string, unknown>): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    scope,
    msg: redact(message),
    ...(fields ? { fields: redactValue(fields) } : {})
  })
  if (level === 'error' || level === 'warn') console.error(line)
  else if (process.env.LOKOS_DEBUG) console.log(line)
  if (logFile) {
    try {
      appendFileSync(logFile, line + '\n')
    } catch {
      // If the log file cannot be written we still have stderr.
    }
  }
}

export function createLogger(scope: string) {
  return {
    debug: (m: string, f?: Record<string, unknown>) => write('debug', scope, m, f),
    info: (m: string, f?: Record<string, unknown>) => write('info', scope, m, f),
    warn: (m: string, f?: Record<string, unknown>) => write('warn', scope, m, f),
    error: (m: string, f?: Record<string, unknown>) => write('error', scope, m, f)
  }
}

export type Logger = ReturnType<typeof createLogger>
