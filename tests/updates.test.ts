import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { SettingsService } from '../src/main/services/settings-service'
import { compareSemver, GITHUB_RELEASES_URL, UpdateService } from '../src/main/services/update-service'

describe('GitHub Release UpdateService (Unknownio/Lokos)', () => {
  let server: ReturnType<typeof createServer>
  let apiOrigin = ''
  let mode: 'update' | 'empty' = 'update'
  let hitCount = 0

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      hitCount++
      const url = req.url ?? '/'
      if (mode === 'update' && url === '/repos/Unknownio/Lokos/releases/latest') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            tag_name: 'v0.4.0',
            name: 'Lokos v0.4.0 — Agents Release',
            body: '- Added sandboxed tool registry\n- Improved streaming latency',
            html_url: 'https://github.com/Unknownio/Lokos/releases/tag/v0.4.0',
            published_at: '2026-12-08T12:00:00Z'
          })
        )
        return
      }

      if (mode === 'empty') {
        if (url === '/repos/Unknownio/Lokos/releases/latest') {
          res.writeHead(404, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ message: 'Not Found' }))
          return
        }
        if (url.startsWith('/repos/Unknownio/Lokos/releases?') || url.startsWith('/repos/Unknownio/Lokos/tags?')) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify([]))
          return
        }
      }

      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    apiOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('compares semantic versions accurately', () => {
    expect(compareSemver('0.4.0', '0.3.0')).toBe(1)
    expect(compareSemver('v0.3.0', '0.3.0')).toBe(0)
    expect(compareSemver('0.3.0', 'v0.3.1')).toBe(-1)
    expect(compareSemver('0.4.0', '0.4.0-beta.1')).toBe(1)
    expect(compareSemver('0.4.0-beta.2', '0.4.0-beta.1')).toBe(1)
  })

  it('detects available updates, up-to-date versions, empty release repos, and respects Local-only Mode', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const http = new HttpClient(() => settings.get())

    // 1. Update available (0.3.0 < v0.4.0)
    mode = 'update'
    const svc = new UpdateService('0.3.0', http, settings, createLogger('upd-test'), apiOrigin)
    const res1 = await svc.checkForUpdates()
    expect(res1.state).toBe('update-available')
    expect(res1.latestVersion).toBe('0.4.0')
    expect(res1.releaseUrl).toBe('https://github.com/Unknownio/Lokos/releases/tag/v0.4.0')
    expect(res1.releaseNotes).toContain('Added sandboxed tool registry')

    // 2. Up to date (0.4.0 === v0.4.0)
    const svcCurrent = new UpdateService('0.4.0', http, settings, createLogger('upd-test'), apiOrigin)
    const res2 = await svcCurrent.checkForUpdates()
    expect(res2.state).toBe('up-to-date')

    // 3. No releases published yet on Unknownio/Lokos
    mode = 'empty'
    const svcEmpty = new UpdateService('0.3.0', http, settings, createLogger('upd-test'), apiOrigin)
    const res3 = await svcEmpty.checkForUpdates()
    expect(res3.state).toBe('no-releases')
    expect(res3.releaseUrl).toBe(GITHUB_RELEASES_URL)

    // 4. Startup check skipped strictly when Local-only Mode is enabled
    settings.update({ localOnlyMode: true })
    hitCount = 0
    const svcLocal = new UpdateService('0.3.0', http, settings, createLogger('upd-test'), apiOrigin)
    const res4 = await svcLocal.checkOnStartupIfAllowed()
    expect(res4.state).toBe('idle')
    expect(hitCount).toBe(0)

    db.close()
  })
})
