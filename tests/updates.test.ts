import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/database'
import { createLogger } from '../src/main/logger'
import { HttpClient } from '../src/main/net/http'
import { SettingsService } from '../src/main/services/settings-service'
import {
  compareSemver,
  GITHUB_RELEASES_URL,
  selectPlatformReleaseAsset,
  UpdateService
} from '../src/main/services/update-service'

describe('Lokos Update System v2 (GitHub Releases + Git Workspace Self-Updater)', () => {
  let server: ReturnType<typeof createServer>
  let apiOrigin = ''
  let tempRoot = ''
  let mode: 'release-with-asset' | 'branch-only' | 'local-ahead' | 'empty' = 'release-with-asset'
  let hitCount = 0

  const fakeExePayload = Buffer.from('MZ-LOKOS-INSTALLER-BINARY-PAYLOAD-0.4.0-VERIFIED')
  const fakeExeSha256 = createHash('sha256').update(fakeExePayload).digest('hex')

  beforeAll(async () => {
    tempRoot = mkdtempSync(join(tmpdir(), 'lokos-upd-v2-'))

    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      hitCount++
      const url = req.url ?? '/'

      // Redirected binary download simulation (like GitHub -> objects.githubusercontent.com)
      if (url === '/download/redirect/Lokos-Setup-0.4.0-x64.exe') {
        res.writeHead(302, {
          location: `${apiOrigin}/cdn/objects/Lokos-Setup-0.4.0-x64.exe`
        })
        res.end()
        return
      }
      if (url === '/cdn/objects/Lokos-Setup-0.4.0-x64.exe') {
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': String(fakeExePayload.byteLength)
        })
        res.end(fakeExePayload)
        return
      }
      if (url === '/download/Lokos-Setup-0.4.0-x64.exe.sha256') {
        res.writeHead(200, { 'content-type': 'text/plain' })
        res.end(`${fakeExeSha256}  Lokos-Setup-0.4.0-x64.exe\n`)
        return
      }

      if (mode === 'release-with-asset') {
        if (url === '/repos/Unknownio/Lokos/releases/latest') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              tag_name: 'v0.4.0',
              name: 'Lokos v0.4.0 — Full Auto-Updater Release',
              body: '- Added 1-click Update System v2\n- Added Qwen4 XML tool parser',
              html_url: 'https://github.com/Unknownio/Lokos/releases/tag/v0.4.0',
              published_at: '2026-12-22T09:00:00Z',
              assets: [
                {
                  name: 'latest.yml',
                  browser_download_url: `${apiOrigin}/download/latest.yml`,
                  size: 210
                },
                {
                  name: 'Lokos-Setup-0.4.0-x64.exe',
                  browser_download_url: `${apiOrigin}/download/redirect/Lokos-Setup-0.4.0-x64.exe`,
                  size: fakeExePayload.byteLength
                },
                {
                  name: 'Lokos-Setup-0.4.0-x64.exe.sha256',
                  browser_download_url: `${apiOrigin}/download/Lokos-Setup-0.4.0-x64.exe.sha256`,
                  size: 96
                },
                {
                  name: 'Lokos-0.4.0-arm64.dmg',
                  browser_download_url: `${apiOrigin}/download/Lokos-0.4.0-arm64.dmg`,
                  size: 1024
                }
              ]
            })
          )
          return
        }
        if (url === '/repos/Unknownio/Lokos/commits/main') {
          res.writeHead(404, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ message: 'Not Found' }))
          return
        }
      }

      if (mode === 'branch-only' || mode === 'local-ahead') {
        // Simulates Unknownio/Lokos when no GitHub Releases or git tags exist yet, only commits on main
        if (url === '/repos/Unknownio/Lokos/releases/latest') {
          res.writeHead(404, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ message: 'Not Found' }))
          return
        }
        if (
          url.startsWith('/repos/Unknownio/Lokos/releases?') ||
          url.startsWith('/repos/Unknownio/Lokos/tags?')
        ) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify([]))
          return
        }
        if (url === '/repos/Unknownio/Lokos/commits/main') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              sha: '9999999abcdef1234567890abcdef1234567890a',
              html_url: 'https://github.com/Unknownio/Lokos/commit/9999999abcdef',
              commit: {
                message: 'Rebuild update system with 1-click git & installer updates\n\nDetails...',
                author: { name: 'Luni', date: '2026-12-22T09:30:00Z' },
                committer: { name: 'Luni', date: '2026-12-22T09:30:00Z' }
              }
            })
          )
          return
        }
        if (url === '/repos/Unknownio/Lokos/contents/package.json?ref=main') {
          const remotePkg = JSON.stringify({
            name: 'lokos',
            version: mode === 'local-ahead' ? '0.3.2' : '0.3.5'
          })
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              encoding: 'base64',
              content: Buffer.from(remotePkg, 'utf8').toString('base64')
            })
          )
          return
        }
        if (url.startsWith('/repos/Unknownio/Lokos/compare/')) {
          res.writeHead(200, { 'content-type': 'application/json' })
          if (mode === 'local-ahead') {
            res.end(
              JSON.stringify({
                status: 'behind',
                ahead_by: 0,
                behind_by: 2,
                commits: []
              })
            )
            return
          }
          res.end(
            JSON.stringify({
              status: 'ahead',
              ahead_by: 2,
              behind_by: 0,
              html_url: 'https://github.com/Unknownio/Lokos/compare/1111111...9999999',
              commits: [
                {
                  sha: '8888888abcdef1234567890abcdef1234567890a',
                  html_url: 'https://github.com/Unknownio/Lokos/commit/8888888abcdef',
                  commit: {
                    message: 'Add Qwen4 XML tool call parser',
                    author: { name: 'Luni', date: '2026-12-22T08:15:00Z' }
                  }
                },
                {
                  sha: '9999999abcdef1234567890abcdef1234567890a',
                  html_url: 'https://github.com/Unknownio/Lokos/commit/9999999abcdef',
                  commit: {
                    message: 'Rebuild update system with 1-click git & installer updates',
                    author: { name: 'Luni', date: '2026-12-22T09:30:00Z' }
                  }
                }
              ]
            })
          )
          return
        }
      }

      if (mode === 'empty') {
        if (
          url === '/repos/Unknownio/Lokos/releases/latest' ||
          url === '/repos/Unknownio/Lokos/commits/main'
        ) {
          res.writeHead(404, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ message: 'Not Found' }))
          return
        }
        if (
          url.startsWith('/repos/Unknownio/Lokos/releases?') ||
          url.startsWith('/repos/Unknownio/Lokos/tags?')
        ) {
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
    rmSync(tempRoot, { recursive: true, force: true })
  })

  it('compares semantic versions and selects platform-specific installer assets accurately', () => {
    expect(compareSemver('0.4.0', '0.3.0')).toBe(1)
    expect(compareSemver('v0.3.0', '0.3.0')).toBe(0)
    expect(compareSemver('0.3.0', 'v0.3.1')).toBe(-1)
    expect(compareSemver('0.4.0', '0.4.0-beta.1')).toBe(1)
    expect(compareSemver('0.4.0-beta.2', '0.4.0-beta.1')).toBe(1)

    const sampleAssets = [
      {
        name: 'latest.yml',
        browser_download_url: 'https://github.com/Unknownio/Lokos/releases/download/v0.4.0/latest.yml',
        size: 200
      },
      {
        name: 'Lokos-Setup-0.4.0-x64.exe',
        browser_download_url:
          'https://github.com/Unknownio/Lokos/releases/download/v0.4.0/Lokos-Setup-0.4.0-x64.exe',
        size: 85_000_000
      },
      {
        name: 'Lokos-0.4.0-arm64.dmg',
        browser_download_url:
          'https://github.com/Unknownio/Lokos/releases/download/v0.4.0/Lokos-0.4.0-arm64.dmg',
        size: 92_000_000
      },
      {
        name: 'Lokos-0.4.0-x86_64.AppImage',
        browser_download_url:
          'https://github.com/Unknownio/Lokos/releases/download/v0.4.0/Lokos-0.4.0-x86_64.AppImage',
        size: 98_000_000
      }
    ]

    expect(selectPlatformReleaseAsset(sampleAssets, 'win32', 'x64')?.name).toBe(
      'Lokos-Setup-0.4.0-x64.exe'
    )
    expect(selectPlatformReleaseAsset(sampleAssets, 'darwin', 'arm64')?.name).toBe(
      'Lokos-0.4.0-arm64.dmg'
    )
    expect(selectPlatformReleaseAsset(sampleAssets, 'linux', 'x64')?.name).toBe(
      'Lokos-0.4.0-x86_64.AppImage'
    )
  })

  it('downloads release installer across 302 redirects, verifies SHA-256 checksum, and triggers 1-click relaunch', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const http = new HttpClient(() => settings.get())

    mode = 'release-with-asset'
    let relaunchedWithPath: string | null = 'not-called'
    const downloadTmp = join(tempRoot, 'pkg-dl')
    mkdirSync(downloadTmp, { recursive: true })

    const svc = new UpdateService('0.3.2', http, settings, createLogger('upd-test'), {
      apiBaseUrl: apiOrigin,
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      tempDir: downloadTmp,
      onRelaunch: (installerPath) => {
        relaunchedWithPath = installerPath
      }
    })

    const checked = await svc.checkForUpdates()
    expect(checked.state).toBe('update-available')
    expect(checked.source).toBe('release')
    expect(checked.latestVersion).toBe('0.4.0')
    expect(checked.canAutoInstall).toBe(true)
    expect(checked.installerAsset?.name).toBe('Lokos-Setup-0.4.0-x64.exe')

    const applied = await svc.applyUpdate()
    expect(applied.state).toBe('ready-to-restart')
    expect(applied.progressPercent).toBe(100)
    expect(applied.downloadedInstallerPath).toBeTruthy()
    expect(existsSync(applied.downloadedInstallerPath!)).toBe(true)
    expect(readFileSync(applied.downloadedInstallerPath!)).toEqual(fakeExePayload)

    const relRes = await svc.relaunchToApply()
    expect(relRes.ok).toBe(true)
    expect(relaunchedWithPath).toBe(applied.downloadedInstallerPath)

    // Up-to-date check
    const svcCurrent = new UpdateService('0.4.0', http, settings, createLogger('upd-test'), apiOrigin)
    expect((await svcCurrent.checkForUpdates()).state).toBe('up-to-date')

    db.close()
  })

  it('detects Git main-branch commit updates when no GitHub Releases exist, pulls + builds in-app, and respects Local-only Mode', async () => {
    const db = openDatabase(':memory:')
    const settings = new SettingsService(db)
    const http = new HttpClient(() => settings.get())

    // Create a simulated Git workspace folder
    const fakeGitDir = join(tempRoot, 'git-workspace')
    mkdirSync(join(fakeGitDir, '.git'), { recursive: true })
    writeFileSync(
      join(fakeGitDir, 'package.json'),
      JSON.stringify({ name: 'lokos', version: '0.3.2' }),
      'utf8'
    )

    let localHead = '1111111abcdef1234567890abcdef1234567890a'
    const executedCommands: string[] = []
    let relaunchedCount = 0

    const mockRunCommand = async (cmd: string, args: string[], cwd: string) => {
      executedCommands.push(`${cmd} ${args.join(' ')}`)
      if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === 'HEAD') {
        return { stdout: `${localHead}\n`, stderr: '' }
      }
      if (cmd === 'git' && args[0] === 'pull') {
        localHead = '9999999abcdef1234567890abcdef1234567890a'
        writeFileSync(
          join(cwd, 'package.json'),
          JSON.stringify({ name: 'lokos', version: '0.3.5', dependencies: { addedPkg: '1.0.0' } }),
          'utf8'
        )
        return { stdout: 'Fast-forwarded\n', stderr: '' }
      }
      return { stdout: 'ok\n', stderr: '' }
    }

    mode = 'branch-only'
    const gitSvc = new UpdateService('0.3.2', http, settings, createLogger('upd-git'), {
      apiBaseUrl: apiOrigin,
      workspaceDir: fakeGitDir,
      isPackaged: false,
      runCommand: mockRunCommand,
      onRelaunch: () => {
        relaunchedCount++
      }
    })

    const status1 = await gitSvc.checkForUpdates()
    expect(status1.installKind).toBe('git')
    expect(status1.state).toBe('update-available')
    expect(status1.source).toBe('git-branch')
    expect(status1.latestVersion).toBe('0.3.5')
    expect(status1.commitsBehind).toBe(2)
    expect(status1.commits).toHaveLength(2)
    expect(status1.commits[0]?.title).toContain('Rebuild update system')
    expect(status1.canAutoInstall).toBe(true)

    // Execute 1-click Git pull + npm install (since package.json changed) + npm run build
    const applied = await gitSvc.applyUpdate()
    expect(applied.state).toBe('ready-to-restart')
    expect(applied.currentVersion).toBe('0.3.5')
    expect(applied.currentCommit).toBe('9999999abcdef1234567890abcdef1234567890a')
    expect(executedCommands).toContain('git fetch origin main')
    expect(executedCommands).toContain('git pull --rebase --autostash origin main')
    expect(executedCommands).toContain('npm install --no-audit --no-fund')
    expect(executedCommands).toContain('npm run build')

    expect((await gitSvc.relaunchToApply()).ok).toBe(true)
    expect(relaunchedCount).toBe(1)

    // Local unpushed commits ahead of origin/main must report 'up-to-date', never downgrade
    mode = 'local-ahead'
    localHead = 'aaaaaaaabcdef1234567890abcdef1234567890a'
    writeFileSync(
      join(fakeGitDir, 'package.json'),
      JSON.stringify({ name: 'lokos', version: '0.3.2' }),
      'utf8'
    )
    const aheadSvc = new UpdateService('0.3.2', http, settings, createLogger('upd-ahead'), {
      apiBaseUrl: apiOrigin,
      workspaceDir: fakeGitDir,
      isPackaged: false,
      runCommand: mockRunCommand
    })
    const aheadStatus = await aheadSvc.checkForUpdates()
    expect(aheadStatus.state).toBe('up-to-date')
    expect(aheadStatus.commitsBehind).toBe(0)

    // Empty repo fallback
    mode = 'empty'
    const svcEmpty = new UpdateService('0.3.2', http, settings, createLogger('upd-empty'), apiOrigin)
    const resEmpty = await svcEmpty.checkForUpdates()
    expect(resEmpty.state).toBe('no-releases')
    expect(resEmpty.releaseUrl).toBe(GITHUB_RELEASES_URL)

    // Strict Local-only Mode blocks startup & manual update network traffic
    settings.update({ localOnlyMode: true })
    hitCount = 0
    const svcLocal = new UpdateService('0.3.2', http, settings, createLogger('upd-local'), apiOrigin)
    const resStartup = await svcLocal.checkOnStartupIfAllowed()
    expect(resStartup.state).toBe('idle')
    expect(hitCount).toBe(0)

    const resManual = await svcLocal.checkForUpdates()
    expect(resManual.state).toBe('error')
    expect(resManual.message).toContain('Local-Only Mode')
    expect(hitCount).toBe(0)

    db.close()
  })
})
