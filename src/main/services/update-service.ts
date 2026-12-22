import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import type {
  UpdateAssetDTO,
  UpdateCommitItemDTO,
  UpdateInstallKind,
  UpdateStatusDTO
} from '@shared/types'
import type { Logger } from '../logger'
import type { HttpClient } from '../net/http'
import { ProviderError, toProviderError } from '../providers/errors'
import type { SettingsService } from './settings-service'

const execFileAsync = promisify(execFile)

export const GITHUB_OWNER = 'Unknownio'
export const GITHUB_REPO = 'Lokos'
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`

const GITHUB_DOWNLOAD_HOSTS: ReadonlySet<string> = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'raw.githubusercontent.com',
  'codeload.github.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  '127.0.0.1',
  'localhost'
])

interface GithubReleaseAssetPayload {
  name?: string
  browser_download_url?: string
  size?: number
  content_type?: string
}

interface GithubReleasePayload {
  tag_name?: string
  name?: string
  body?: string
  html_url?: string
  published_at?: string
  draft?: boolean
  prerelease?: boolean
  assets?: GithubReleaseAssetPayload[]
}

interface GithubTagPayload {
  name?: string
}

interface GithubCommitPayload {
  sha?: string
  html_url?: string
  commit?: {
    message?: string
    author?: { name?: string; date?: string }
    committer?: { name?: string; date?: string }
  }
}

interface GithubComparePayload {
  status?: 'ahead' | 'behind' | 'diverged' | 'identical' | string
  ahead_by?: number
  behind_by?: number
  html_url?: string
  commits?: GithubCommitPayload[]
}

interface GithubContentsPayload {
  content?: string
  encoding?: string
}

export interface UpdateServiceOptions {
  apiBaseUrl?: string
  workspaceDir?: string | null
  isPackaged?: boolean
  platform?: NodeJS.Platform
  arch?: string
  tempDir?: string
  defaultBranch?: string
  runCommand?: (
    cmd: string,
    args: string[],
    cwd: string
  ) => Promise<{ stdout: string; stderr: string }>
  onRelaunch?: (installerPath: string | null) => Promise<void> | void
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^[vV]/, '')
}

/**
 * Compares two semantic version strings (e.g. "0.3.0" vs "v0.4.0" or "0.4.0-beta.1").
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(aRaw: string, bRaw: string): number {
  const parse = (v: string) => {
    const clean = normalizeVersion(v).split('+')[0] ?? ''
    const dashIdx = clean.indexOf('-')
    const coreStr = dashIdx >= 0 ? clean.slice(0, dashIdx) : clean
    const preStr = dashIdx >= 0 ? clean.slice(dashIdx + 1) : null
    const nums = coreStr.split('.').map((n) => {
      const parsed = Number.parseInt(n, 10)
      return Number.isFinite(parsed) ? parsed : 0
    })
    return {
      major: nums[0] ?? 0,
      minor: nums[1] ?? 0,
      patch: nums[2] ?? 0,
      pre: preStr ? preStr.split('.') : null
    }
  }

  const a = parse(aRaw)
  const b = parse(bRaw)

  if (a.major !== b.major) return a.major > b.major ? 1 : -1
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1

  if (!a.pre && !b.pre) return 0
  if (!a.pre && b.pre) return 1
  if (a.pre && !b.pre) return -1

  const len = Math.max(a.pre!.length, b.pre!.length)
  for (let i = 0; i < len; i++) {
    const pa = a.pre![i]
    const pb = b.pre![i]
    if (pa === undefined) return -1
    if (pb === undefined) return 1
    if (pa === pb) continue
    const na = /^\d+$/.test(pa) ? Number(pa) : null
    const nb = /^\d+$/.test(pb) ? Number(pb) : null
    if (na !== null && nb !== null) return na > nb ? 1 : -1
    if (na !== null) return -1
    if (nb !== null) return 1
    return pa > pb ? 1 : -1
  }
  return 0
}

function safeGithubUrl(candidate: string | undefined, allowOrigin?: string): string {
  if (
    candidate &&
    (candidate === GITHUB_REPO_URL ||
      candidate.startsWith(`${GITHUB_REPO_URL}/`) ||
      (allowOrigin && candidate.startsWith(allowOrigin)))
  ) {
    return candidate
  }
  return GITHUB_RELEASES_URL
}

function isSafeDownloadUrl(candidate: string | undefined, allowOrigin?: string): boolean {
  if (!candidate) return false
  try {
    const u = new URL(candidate)
    if (allowOrigin && candidate.startsWith(allowOrigin)) return true
    return u.protocol === 'https:' && GITHUB_DOWNLOAD_HOSTS.has(u.hostname.toLowerCase())
  } catch {
    return false
  }
}

/**
 * Selects the best matching installer asset from a GitHub Release for the active OS & CPU architecture.
 */
export function selectPlatformReleaseAsset(
  assets: GithubReleaseAssetPayload[] | undefined,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  allowOrigin?: string
): UpdateAssetDTO | null {
  if (!Array.isArray(assets) || assets.length === 0) return null

  const valid = assets.filter(
    (a): a is Required<Pick<GithubReleaseAssetPayload, 'name' | 'browser_download_url'>> &
      GithubReleaseAssetPayload =>
      typeof a.name === 'string' &&
      a.name.trim().length > 0 &&
      isSafeDownloadUrl(a.browser_download_url, allowOrigin) &&
      !/\.(blockmap|yml|yaml|sha256|sha512|sig|asc|txt|json)$/i.test(a.name)
  )
  if (valid.length === 0) return null

  const archMatches = (name: string): number => {
    const lower = name.toLowerCase()
    if (arch === 'arm64') {
      if (/\b(arm64|aarch64)\b/.test(lower)) return 3
      if (/\b(x64|x86_64|amd64|ia32)\b/.test(lower)) return -5
      return 1
    }
    if (arch === 'x64') {
      if (/\b(x64|x86_64|amd64|win64)\b/.test(lower)) return 3
      if (/\b(arm64|aarch64)\b/.test(lower)) return -5
      return 1
    }
    return 1
  }

  let best: { asset: (typeof valid)[number]; score: number } | null = null
  for (const a of valid) {
    const lower = a.name.toLowerCase()
    let extScore = -10
    if (platform === 'win32') {
      if (lower.endsWith('.exe')) extScore = /setup|install/i.test(lower) ? 12 : 10
      else if (lower.endsWith('.msi')) extScore = 8
    } else if (platform === 'darwin') {
      if (lower.endsWith('.dmg')) extScore = 12
      else if (lower.endsWith('.pkg')) extScore = 9
      else if (lower.endsWith('.zip') && /mac|darwin|osx/.test(lower)) extScore = 7
    } else if (platform === 'linux') {
      if (lower.endsWith('.appimage')) extScore = 12
      else if (lower.endsWith('.deb')) extScore = 8
      else if (lower.endsWith('.rpm')) extScore = 6
    }

    if (extScore < 0) continue
    const totalScore = extScore + archMatches(a.name)
    if (totalScore > 0 && (!best || totalScore > best.score)) {
      best = { asset: a, score: totalScore }
    }
  }

  if (!best) return null
  return {
    name: basename(best.asset.name),
    downloadUrl: best.asset.browser_download_url,
    sizeBytes: typeof best.asset.size === 'number' && best.asset.size > 0 ? best.asset.size : 0
  }
}

async function defaultRunCommand(
  cmd: string,
  args: string[],
  cwd: string
): Promise<{ stdout: string; stderr: string }> {
  if (process.platform === 'win32' && (cmd === 'npm' || cmd === 'npx')) {
    const res = await execFileAsync('cmd.exe', ['/d', '/s', '/c', `${cmd}.cmd`, ...args], {
      cwd,
      timeout: 300_000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true
    })
    return { stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') }
  }
  const res = await execFileAsync(cmd, args, {
    cwd,
    timeout: 300_000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true
  })
  return { stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') }
}

function toCommitDTO(c: GithubCommitPayload): UpdateCommitItemDTO | null {
  const sha = c.sha?.trim()
  if (!sha) return null
  const rawMsg = c.commit?.message?.trim() || sha.slice(0, 7)
  const title = rawMsg.split(/\r?\n/)[0]?.trim() || sha.slice(0, 7)
  return {
    sha,
    shortSha: sha.slice(0, 7),
    title,
    author: c.commit?.author?.name ?? c.commit?.committer?.name ?? null,
    date: c.commit?.committer?.date ?? c.commit?.author?.date ?? null,
    url: safeGithubUrl(c.html_url)
  }
}

function hashDependencyManifests(dir: string): string {
  const h = createHash('sha256')
  for (const file of ['package.json', 'package-lock.json']) {
    const p = join(dir, file)
    if (existsSync(p)) {
      h.update(file)
      h.update(readFileSync(p))
    }
  }
  return h.digest('hex')
}

export class UpdateService {
  private status: UpdateStatusDTO
  private inFlightCheck: Promise<UpdateStatusDTO> | null = null
  private inFlightApply: Promise<UpdateStatusDTO> | null = null
  private downloadAbort: AbortController | null = null
  private listeners: ((s: UpdateStatusDTO) => void)[] = []

  private readonly apiBaseUrl: string
  private readonly workspaceDir: string | null
  private readonly isPackaged: boolean
  private readonly platform: NodeJS.Platform
  private readonly arch: string
  private readonly tempDir: string
  private readonly defaultBranch: string
  private readonly runCmd: NonNullable<UpdateServiceOptions['runCommand']>
  private readonly onRelaunch?: UpdateServiceOptions['onRelaunch']
  private currentVer: string

  constructor(
    currentVersion: string,
    private readonly http: HttpClient,
    private readonly settings: SettingsService,
    private readonly log: Logger,
    apiBaseUrlOrOptions: string | UpdateServiceOptions = 'https://api.github.com'
  ) {
    const opts: UpdateServiceOptions =
      typeof apiBaseUrlOrOptions === 'string'
        ? { apiBaseUrl: apiBaseUrlOrOptions }
        : apiBaseUrlOrOptions

    this.apiBaseUrl = (opts.apiBaseUrl ?? 'https://api.github.com').replace(/\/+$/, '')
    this.workspaceDir = opts.workspaceDir ?? null
    this.isPackaged = opts.isPackaged ?? false
    this.platform = opts.platform ?? process.platform
    this.arch = opts.arch ?? process.arch
    this.tempDir = opts.tempDir ?? tmpdir()
    this.defaultBranch = opts.defaultBranch ?? 'main'
    this.runCmd = opts.runCommand ?? defaultRunCommand
    this.onRelaunch = opts.onRelaunch
    this.currentVer = normalizeVersion(currentVersion)

    const installKind = this.detectInstallKind()
    this.status = {
      state: 'idle',
      installKind,
      source: null,
      currentVersion: this.currentVer,
      latestVersion: null,
      currentCommit: null,
      latestCommit: null,
      commitsBehind: 0,
      commits: [],
      releaseName: null,
      releaseNotes: null,
      releaseUrl: GITHUB_RELEASES_URL,
      repoUrl: GITHUB_REPO_URL,
      publishedAt: null,
      checkedAt: null,
      message: null,
      canAutoInstall: false,
      installerAsset: null,
      downloadedInstallerPath: null,
      progressPercent: null,
      downloadedBytes: null,
      totalBytes: null,
      stageLabel: null
    }

    if (installKind === 'git') {
      void this.refreshLocalGitMetadata()
    }
  }

  private detectInstallKind(): UpdateInstallKind {
    if (!this.isPackaged && this.workspaceDir && existsSync(join(this.workspaceDir, '.git'))) {
      return 'git'
    }
    return 'packaged'
  }

  private async refreshLocalGitMetadata(): Promise<{ version: string; commit: string | null }> {
    if (this.workspaceDir) {
      const pkgPath = join(this.workspaceDir, 'package.json')
      if (existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string }
          if (typeof pkg.version === 'string' && pkg.version.trim()) {
            this.currentVer = normalizeVersion(pkg.version)
          }
        } catch {
          // ignore malformed local package.json
        }
      }

      if (existsSync(join(this.workspaceDir, '.git'))) {
        try {
          const { stdout } = await this.runCmd('git', ['rev-parse', 'HEAD'], this.workspaceDir)
          const sha = stdout.trim()
          if (/^[0-9a-f]{7,40}$/i.test(sha)) {
            this.status = {
              ...this.status,
              currentVersion: this.currentVer,
              currentCommit: sha
            }
            return { version: this.currentVer, commit: sha }
          }
        } catch {
          // git binary unavailable
        }
      }
    }
    return { version: this.currentVer, commit: this.status.currentCommit }
  }

  getStatus(): UpdateStatusDTO {
    return this.status
  }

  onChange(fn: (s: UpdateStatusDTO) => void): void {
    this.listeners.push(fn)
  }

  private publish(next: UpdateStatusDTO): UpdateStatusDTO {
    this.status = next
    for (const fn of this.listeners) fn(next)
    return next
  }

  /** Triggered automatically after app boot if enabled and not in Local-only Mode. */
  async checkOnStartupIfAllowed(): Promise<UpdateStatusDTO> {
    const s = this.settings.get()
    if (!s.checkUpdatesOnStartup || s.localOnlyMode) {
      return this.status
    }
    return this.checkForUpdates()
  }

  async checkForUpdates(): Promise<UpdateStatusDTO> {
    if (this.inFlightApply) return this.status
    if (this.inFlightCheck) return this.inFlightCheck
    this.inFlightCheck = this.performCheck().finally(() => {
      this.inFlightCheck = null
    })
    return this.inFlightCheck
  }

  private apiHeaders(): Record<string, string> {
    return {
      accept: 'application/vnd.github+json',
      'user-agent': `Lokos-Desktop/${this.currentVer}`,
      'x-github-api-version': '2022-11-28'
    }
  }

  private allowTestOrigin(): string | undefined {
    try {
      const u = new URL(this.apiBaseUrl)
      if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') {
        return u.origin
      }
    } catch {
      // ignore
    }
    return undefined
  }

  private async fetchLatestReleaseCandidate(): Promise<{
    version: string
    name: string | null
    body: string | null
    url: string
    publishedAt: string | null
    asset: UpdateAssetDTO | null
    expectedSha256: string | null
  } | null> {
    const headers = this.apiHeaders()
    const base = this.apiBaseUrl
    const testOrigin = this.allowTestOrigin()

    const parseRelease = async (rel: GithubReleasePayload) => {
      if (!rel?.tag_name) return null
      const asset = selectPlatformReleaseAsset(rel.assets, this.platform, this.arch, testOrigin)
      let expectedSha256: string | null = null
      if (asset && Array.isArray(rel.assets)) {
        const shaAsset = rel.assets.find(
          (a) =>
            typeof a.name === 'string' &&
            a.name.toLowerCase() === `${asset.name.toLowerCase()}.sha256` &&
            isSafeDownloadUrl(a.browser_download_url, testOrigin)
        )
        if (shaAsset?.browser_download_url) {
          try {
            const shaRes = await this.http.request({
              url: shaAsset.browser_download_url,
              headers: { 'user-agent': `Lokos-Desktop/${this.currentVer}`, accept: 'text/plain' },
              timeoutMs: 8_000,
              label: 'GitHub Release Checksum',
              allowRedirectsToHosts: GITHUB_DOWNLOAD_HOSTS
            })
            const txt = (await shaRes.text()).trim()
            const m = /^([a-fA-F0-9]{64})\b/.exec(txt)
            if (m?.[1]) expectedSha256 = m[1].toLowerCase()
          } catch {
            // optional checksum sidecar
          }
        }
      }
      return {
        version: normalizeVersion(rel.tag_name),
        name: rel.name?.trim() || rel.tag_name,
        body: rel.body?.trim() || null,
        url: safeGithubUrl(rel.html_url, testOrigin),
        publishedAt: rel.published_at ?? null,
        asset,
        expectedSha256
      }
    }

    // 1. Latest published non-prerelease GitHub Release
    try {
      const res = await this.http.request({
        url: `${base}/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`,
        headers,
        timeoutMs: 12_000,
        label: 'GitHub Releases (Unknownio/Lokos)'
      })
      const parsed = await parseRelease(await res.json<GithubReleasePayload>())
      if (parsed) return parsed
    } catch (e) {
      if (!(e instanceof ProviderError && e.code === 'not_found')) {
        throw e
      }
    }

    // 2. Fallback: check releases list (covers pre-releases)
    try {
      const res = await this.http.request({
        url: `${base}/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases?per_page=5`,
        headers,
        timeoutMs: 12_000,
        label: 'GitHub Releases (Unknownio/Lokos)'
      })
      const list = await res.json<GithubReleasePayload[]>()
      const first = Array.isArray(list) ? list.find((r) => !r.draft && r.tag_name) : undefined
      if (first) {
        const parsed = await parseRelease(first)
        if (parsed) return parsed
      }
    } catch (e) {
      if (!(e instanceof ProviderError && e.code === 'not_found')) {
        throw e
      }
    }

    // 3. Fallback: check git tags
    try {
      const res = await this.http.request({
        url: `${base}/repos/${GITHUB_OWNER}/${GITHUB_REPO}/tags?per_page=5`,
        headers,
        timeoutMs: 12_000,
        label: 'GitHub Tags (Unknownio/Lokos)'
      })
      const tags = await res.json<GithubTagPayload[]>()
      const semverTag = Array.isArray(tags)
        ? tags.find((t) => t.name && /^v?\d+\.\d+\.\d+/i.test(t.name.trim()))
        : undefined
      if (semverTag?.name) {
        return {
          version: normalizeVersion(semverTag.name),
          name: semverTag.name,
          body: null,
          url: `${GITHUB_REPO_URL}/releases/tag/${encodeURIComponent(semverTag.name)}`,
          publishedAt: null,
          asset: null,
          expectedSha256: null
        }
      }
    } catch (e) {
      if (!(e instanceof ProviderError && e.code === 'not_found')) {
        throw e
      }
    }

    return null
  }

  private async fetchBranchCandidate(localCommit: string | null): Promise<{
    sha: string
    version: string | null
    publishedAt: string | null
    commitsBehind: number
    commits: UpdateCommitItemDTO[]
    compareUrl: string
  } | null> {
    const headers = this.apiHeaders()
    const base = this.apiBaseUrl
    const branch = encodeURIComponent(this.defaultBranch)

    try {
      const commitRes = await this.http.request({
        url: `${base}/repos/${GITHUB_OWNER}/${GITHUB_REPO}/commits/${branch}`,
        headers,
        timeoutMs: 12_000,
        label: `GitHub Commits (${GITHUB_OWNER}/${GITHUB_REPO})`
      })
      const headCommit = await commitRes.json<GithubCommitPayload>()
      const remoteSha = headCommit?.sha?.trim()
      if (!remoteSha) return null

      let remoteVersion: string | null = null
      try {
        const pkgRes = await this.http.request({
          url: `${base}/repos/${GITHUB_OWNER}/${GITHUB_REPO}/contents/package.json?ref=${branch}`,
          headers,
          timeoutMs: 10_000,
          label: `GitHub package.json (${GITHUB_OWNER}/${GITHUB_REPO})`
        })
        const pkgPayload = await pkgRes.json<GithubContentsPayload>()
        if (pkgPayload?.content) {
          const rawJson = Buffer.from(pkgPayload.content.replace(/\s+/g, ''), 'base64').toString(
            'utf8'
          )
          const parsedPkg = JSON.parse(rawJson) as { version?: string }
          if (typeof parsedPkg.version === 'string' && parsedPkg.version.trim()) {
            remoteVersion = normalizeVersion(parsedPkg.version)
          }
        }
      } catch {
        // optional package.json version lookup
      }

      const headDto = toCommitDTO(headCommit)
      let commitsBehind = 0
      let commits: UpdateCommitItemDTO[] = headDto ? [headDto] : []
      let compareUrl = headDto?.url ?? `${GITHUB_REPO_URL}/commits/${this.defaultBranch}`

      if (localCommit && localCommit.toLowerCase() !== remoteSha.toLowerCase()) {
        try {
          const cmpRes = await this.http.request({
            url: `${base}/repos/${GITHUB_OWNER}/${GITHUB_REPO}/compare/${encodeURIComponent(localCommit)}...${encodeURIComponent(remoteSha)}`,
            headers,
            timeoutMs: 12_000,
            label: `GitHub Compare (${GITHUB_OWNER}/${GITHUB_REPO})`
          })
          const cmp = await cmpRes.json<GithubComparePayload>()
          if (cmp.status === 'behind') {
            // Local workspace has unpushed commits ahead of origin/main
            commitsBehind = 0
            commits = []
          } else {
            commitsBehind =
              typeof cmp.ahead_by === 'number' && cmp.ahead_by >= 0 ? cmp.ahead_by : 1
            if (Array.isArray(cmp.commits) && cmp.commits.length > 0) {
              commits = cmp.commits
                .map(toCommitDTO)
                .filter((x): x is UpdateCommitItemDTO => x !== null)
                .reverse()
                .slice(0, 15)
            }
            if (cmp.html_url) {
              compareUrl = safeGithubUrl(cmp.html_url)
            }
          }
        } catch {
          // If localCommit does not exist on remote (e.g. local commit), fall back to local git rev-list when available
          const localGitCheck = await this.fetchBranchViaLocalGit()
          if (localGitCheck) return localGitCheck
        }
      }

      return {
        sha: remoteSha,
        version: remoteVersion,
        publishedAt:
          headCommit.commit?.committer?.date ?? headCommit.commit?.author?.date ?? null,
        commitsBehind,
        commits,
        compareUrl
      }
    } catch (e) {
      if (e instanceof ProviderError && e.code === 'policy') {
        throw e
      }
      // If GitHub API returns 404 (e.g. test mock without /commits endpoint) or 403 rate-limit, try local git if in git workspace
      if (
        this.detectInstallKind() === 'git' &&
        !this.settings.get().localOnlyMode &&
        !this.allowTestOrigin()
      ) {
        const fallback = await this.fetchBranchViaLocalGit()
        if (fallback) return fallback
      }
      if (e instanceof ProviderError && e.code === 'not_found') {
        return null
      }
      throw e
    }
  }

  private async fetchBranchViaLocalGit(): Promise<{
    sha: string
    version: string | null
    publishedAt: string | null
    commitsBehind: number
    commits: UpdateCommitItemDTO[]
    compareUrl: string
  } | null> {
    if (!this.workspaceDir || !existsSync(join(this.workspaceDir, '.git'))) return null
    try {
      await this.runCmd('git', ['fetch', 'origin', this.defaultBranch, '--quiet'], this.workspaceDir)
      const remoteRef = `origin/${this.defaultBranch}`
      const { stdout: shaOut } = await this.runCmd('git', ['rev-parse', remoteRef], this.workspaceDir)
      const remoteSha = shaOut.trim()
      if (!remoteSha) return null

      let remoteVersion: string | null = null
      try {
        const { stdout: pkgOut } = await this.runCmd(
          'git',
          ['show', `${remoteRef}:package.json`],
          this.workspaceDir
        )
        const pkg = JSON.parse(pkgOut) as { version?: string }
        if (pkg.version) remoteVersion = normalizeVersion(pkg.version)
      } catch {
        // ignore
      }

      const { stdout: countOut } = await this.runCmd(
        'git',
        ['rev-list', '--count', `HEAD..${remoteRef}`],
        this.workspaceDir
      )
      const commitsBehind = Math.max(0, Number.parseInt(countOut.trim(), 10) || 0)

      const commits: UpdateCommitItemDTO[] = []
      if (commitsBehind > 0) {
        const { stdout: logOut } = await this.runCmd(
          'git',
          ['log', `HEAD..${remoteRef}`, '--pretty=format:%H%x09%an%x09%aI%x09%s', '-n', '15'],
          this.workspaceDir
        )
        for (const line of logOut.split(/\r?\n/).filter(Boolean)) {
          const [sha, author, date, title] = line.split('\t')
          if (sha) {
            commits.push({
              sha,
              shortSha: sha.slice(0, 7),
              title: title || sha.slice(0, 7),
              author: author || null,
              date: date || null,
              url: `${GITHUB_REPO_URL}/commit/${sha}`
            })
          }
        }
      }

      return {
        sha: remoteSha,
        version: remoteVersion,
        publishedAt: commits[0]?.date ?? null,
        commitsBehind,
        commits,
        compareUrl: `${GITHUB_REPO_URL}/commits/${this.defaultBranch}`
      }
    } catch {
      return null
    }
  }

  private lastExpectedSha256: string | null = null

  private async performCheck(): Promise<UpdateStatusDTO> {
    const installKind = this.detectInstallKind()
    const meta =
      installKind === 'git'
        ? await this.refreshLocalGitMetadata()
        : { version: this.currentVer, commit: this.status.currentCommit }
    const current = meta.version
    const localCommit = meta.commit

    if (this.settings.get().localOnlyMode) {
      return this.publish({
        ...this.status,
        installKind,
        state: 'error',
        currentVersion: current,
        currentCommit: localCommit,
        checkedAt: Date.now(),
        stageLabel: null,
        message:
          'Strict Local-Only Mode is active — disable Local-Only Mode in Settings → Privacy to check GitHub for updates.'
      })
    }

    this.publish({
      ...this.status,
      installKind,
      state: 'checking',
      currentVersion: current,
      currentCommit: localCommit,
      progressPercent: null,
      downloadedBytes: null,
      totalBytes: null,
      stageLabel: 'Checking Unknownio/Lokos for updates…',
      message: 'Checking Unknownio/Lokos for updates…'
    })

    try {
      const [releaseCandidate, branchCandidate] = await Promise.all([
        this.fetchLatestReleaseCandidate(),
        this.fetchBranchCandidate(localCommit)
      ])
      const now = Date.now()

      if (!releaseCandidate && !branchCandidate) {
        this.lastExpectedSha256 = null
        return this.publish({
          ...this.status,
          installKind,
          source: null,
          state: 'no-releases',
          currentVersion: current,
          latestVersion: null,
          currentCommit: localCommit,
          latestCommit: null,
          commitsBehind: 0,
          commits: [],
          releaseName: null,
          releaseNotes: null,
          releaseUrl: GITHUB_RELEASES_URL,
          repoUrl: GITHUB_REPO_URL,
          publishedAt: null,
          checkedAt: now,
          canAutoInstall: false,
          installerAsset: null,
          stageLabel: null,
          message: `Running v${current} — no releases published on Unknownio/Lokos yet.`
        })
      }

      const releaseIsNewer =
        releaseCandidate !== null && compareSemver(releaseCandidate.version, current) > 0
      const branchVerIsNewer =
        branchCandidate?.version !== null &&
        branchCandidate?.version !== undefined &&
        compareSemver(branchCandidate.version, current) > 0
      const gitHasNewCommits =
        installKind === 'git' && Boolean(branchCandidate && branchCandidate.commitsBehind > 0)

      // Prefer GitHub Release when a newer versioned release exists (especially for packaged binaries)
      if (
        releaseCandidate &&
        releaseIsNewer &&
        (installKind === 'packaged' || !gitHasNewCommits)
      ) {
        this.lastExpectedSha256 = releaseCandidate.expectedSha256
        const canAutoInstall = installKind === 'git' || Boolean(releaseCandidate.asset)
        this.log.info('release update available', {
          current,
          latest: releaseCandidate.version,
          installKind,
          hasAsset: Boolean(releaseCandidate.asset)
        })
        return this.publish({
          ...this.status,
          installKind,
          source: 'release',
          state: 'update-available',
          currentVersion: current,
          latestVersion: releaseCandidate.version,
          currentCommit: localCommit,
          latestCommit: branchCandidate?.sha ?? null,
          commitsBehind: branchCandidate?.commitsBehind ?? 0,
          commits: branchCandidate?.commits ?? [],
          releaseName: releaseCandidate.name,
          releaseNotes: releaseCandidate.body,
          releaseUrl: releaseCandidate.url,
          repoUrl: GITHUB_REPO_URL,
          publishedAt: releaseCandidate.publishedAt,
          checkedAt: now,
          canAutoInstall,
          installerAsset: releaseCandidate.asset,
          downloadedInstallerPath: null,
          progressPercent: null,
          downloadedBytes: null,
          totalBytes: null,
          stageLabel: null,
          message: `Lokos v${releaseCandidate.version} is available (you have v${current}).`
        })
      }

      // Check Git branch (main) updates — covers repos that push directly to main without GitHub Releases
      if (branchCandidate && (branchVerIsNewer || gitHasNewCommits)) {
        this.lastExpectedSha256 = releaseCandidate?.expectedSha256 ?? null
        const targetVer = branchCandidate.version ?? releaseCandidate?.version ?? current
        const behind = branchCandidate.commitsBehind
        const formattedCommitNotes =
          branchCandidate.commits.length > 0
            ? branchCandidate.commits
                .map(
                  (c) =>
                    `• [${c.shortSha}] ${c.title}${c.author ? ` — ${c.author}` : ''}${c.date ? ` (${c.date.slice(0, 10)})` : ''}`
                )
                .join('\n')
            : null
        const canAutoInstall = installKind === 'git' || Boolean(releaseCandidate?.asset)
        const headline =
          branchVerIsNewer && behind > 0
            ? `Lokos v${targetVer} is available on GitHub (${behind} new commit${behind === 1 ? '' : 's'}).`
            : branchVerIsNewer
              ? `Lokos v${targetVer} is available on GitHub (you have v${current}).`
              : `${behind} new update commit${behind === 1 ? '' : 's'} available on Unknownio/Lokos (${branchCandidate.sha.slice(0, 7)}).`

        this.log.info('branch update available', {
          current,
          targetVer,
          behind,
          remoteSha: branchCandidate.sha.slice(0, 7)
        })
        return this.publish({
          ...this.status,
          installKind,
          source: 'git-branch',
          state: 'update-available',
          currentVersion: current,
          latestVersion: targetVer,
          currentCommit: localCommit,
          latestCommit: branchCandidate.sha,
          commitsBehind: behind,
          commits: branchCandidate.commits,
          releaseName: branchVerIsNewer
            ? `Lokos v${targetVer} (${branchCandidate.sha.slice(0, 7)})`
            : `${behind} new commit${behind === 1 ? '' : 's'} on ${this.defaultBranch} (${branchCandidate.sha.slice(0, 7)})`,
          releaseNotes: formattedCommitNotes ?? releaseCandidate?.body ?? null,
          releaseUrl: branchCandidate.compareUrl,
          repoUrl: GITHUB_REPO_URL,
          publishedAt: branchCandidate.publishedAt,
          checkedAt: now,
          canAutoInstall,
          installerAsset: releaseCandidate?.asset ?? null,
          downloadedInstallerPath: null,
          progressPercent: null,
          downloadedBytes: null,
          totalBytes: null,
          stageLabel: null,
          message: headline
        })
      }

      this.lastExpectedSha256 = null
      const latestVer = releaseCandidate?.version ?? branchCandidate?.version ?? current
      const commitTag = localCommit ? ` (${localCommit.slice(0, 7)})` : ''
      return this.publish({
        ...this.status,
        installKind,
        source: releaseCandidate ? 'release' : 'git-branch',
        state: 'up-to-date',
        currentVersion: current,
        latestVersion: latestVer,
        currentCommit: localCommit,
        latestCommit: branchCandidate?.sha ?? localCommit,
        commitsBehind: 0,
        commits: [],
        releaseName: releaseCandidate?.name ?? `v${current}${commitTag}`,
        releaseNotes: releaseCandidate?.body ?? null,
        releaseUrl: releaseCandidate?.url ?? GITHUB_REPO_URL,
        repoUrl: GITHUB_REPO_URL,
        publishedAt: releaseCandidate?.publishedAt ?? branchCandidate?.publishedAt ?? null,
        checkedAt: now,
        canAutoInstall: false,
        installerAsset: null,
        downloadedInstallerPath: null,
        progressPercent: null,
        downloadedBytes: null,
        totalBytes: null,
        stageLabel: null,
        message: `Lokos v${current}${commitTag} is up to date.`
      })
    } catch (e) {
      const pe = toProviderError(e)
      this.log.warn('update check failed', { code: pe.code, message: pe.message })
      return this.publish({
        ...this.status,
        installKind,
        state: 'error',
        currentVersion: current,
        currentCommit: localCommit,
        checkedAt: Date.now(),
        stageLabel: null,
        message: pe.message
      })
    }
  }

  /**
   * Downloads & prepares the update right inside Lokos:
   * - In a Git workspace (`installKind === 'git'`): fetches `origin/main`, pulls with `--autostash`
   *   (safely aborting if any conflict occurs), updates npm dependencies if changed, and builds `out/`.
   * - In a packaged build (`installKind === 'packaged'`): streams the platform installer binary
   *   with live byte progress, verifies size/SHA-256, and prepares 1-click launch & quit.
   */
  async applyUpdate(): Promise<UpdateStatusDTO> {
    if (this.inFlightApply) return this.inFlightApply
    if (this.settings.get().localOnlyMode) {
      return this.publish({
        ...this.status,
        state: 'error',
        stageLabel: null,
        message:
          'Strict Local-Only Mode is active — disable Local-Only Mode before downloading updates.'
      })
    }
    this.inFlightApply = this.performApply().finally(() => {
      this.inFlightApply = null
      this.downloadAbort = null
    })
    return this.inFlightApply
  }

  cancelUpdate(): UpdateStatusDTO {
    if (this.downloadAbort) {
      this.downloadAbort.abort()
      this.downloadAbort = null
    }
    if (this.status.state === 'downloading') {
      return this.publish({
        ...this.status,
        state: 'update-available',
        progressPercent: null,
        downloadedBytes: null,
        totalBytes: null,
        stageLabel: null,
        message: 'Update download cancelled.'
      })
    }
    return this.status
  }

  private async performApply(): Promise<UpdateStatusDTO> {
    if (this.status.state !== 'update-available' && this.status.state !== 'error') {
      await this.checkForUpdates()
    }
    if (this.status.state !== 'update-available') {
      return this.status
    }

    if (this.detectInstallKind() === 'git' && this.workspaceDir) {
      return this.applyGitWorkspaceUpdate(this.workspaceDir)
    }

    if (this.status.installerAsset) {
      return this.downloadReleaseInstaller(this.status.installerAsset)
    }

    return this.publish({
      ...this.status,
      state: 'error',
      stageLabel: null,
      message:
        'No prebuilt installer binary is attached to this release yet — click "Open on GitHub" to download or pull from source.'
    })
  }

  private async applyGitWorkspaceUpdate(dir: string): Promise<UpdateStatusDTO> {
    const updateStage = (pct: number, stageLabel: string) => {
      this.publish({
        ...this.status,
        state: 'installing',
        progressPercent: pct,
        stageLabel,
        message: stageLabel
      })
    }

    try {
      const beforeManifestHash = hashDependencyManifests(dir)

      updateStage(15, `Fetching latest commits from origin/${this.defaultBranch}…`)
      await this.runCmd('git', ['fetch', 'origin', this.defaultBranch], dir)

      updateStage(40, 'Applying new commits (auto-preserving local workspace changes)…')
      try {
        await this.runCmd(
          'git',
          ['pull', '--rebase', '--autostash', 'origin', this.defaultBranch],
          dir
        )
      } catch (pullErr) {
        // Safely abort any partial rebase so the user's working tree is never left conflicted
        await this.runCmd('git', ['rebase', '--abort'], dir).catch(() => undefined)
        throw new Error(
          `Git pull hit a local file conflict and was safely rolled back: ${(pullErr as Error).message}`
        )
      }

      const afterManifestHash = hashDependencyManifests(dir)
      if (beforeManifestHash !== afterManifestHash) {
        updateStage(65, 'Dependencies changed — running npm install…')
        await this.runCmd('npm', ['install', '--no-audit', '--no-fund'], dir)
      } else {
        updateStage(65, 'Dependencies unchanged — skipping npm install…')
      }

      updateStage(82, 'Building updated Lokos desktop bundles (npm run build)…')
      await this.runCmd('npm', ['run', 'build'], dir)

      const updatedMeta = await this.refreshLocalGitMetadata()
      const shortSha = updatedMeta.commit ? ` (${updatedMeta.commit.slice(0, 7)})` : ''
      this.log.info('git workspace update complete', {
        version: updatedMeta.version,
        commit: updatedMeta.commit
      })

      return this.publish({
        ...this.status,
        state: 'ready-to-restart',
        currentVersion: updatedMeta.version,
        latestVersion: updatedMeta.version,
        currentCommit: updatedMeta.commit,
        latestCommit: updatedMeta.commit,
        commitsBehind: 0,
        progressPercent: 100,
        stageLabel: 'Update compiled and ready — restart Lokos to launch the new build.',
        message: `Updated to Lokos v${updatedMeta.version}${shortSha}. Restart Lokos to apply.`
      })
    } catch (e) {
      const msg = (e as Error).message || 'Failed to update Git workspace.'
      this.log.warn('git workspace update failed', { message: msg })
      return this.publish({
        ...this.status,
        state: 'error',
        progressPercent: null,
        stageLabel: null,
        message: msg
      })
    }
  }

  private async downloadReleaseInstaller(asset: UpdateAssetDTO): Promise<UpdateStatusDTO> {
    const outDir = join(this.tempDir, 'lokos-updates')
    mkdirSync(outDir, { recursive: true })
    const safeFileName = basename(asset.name).replace(/[^A-Za-z0-9._-]/g, '_')
    const partPath = join(outDir, `${safeFileName}.part`)
    const finalPath = join(outDir, safeFileName)

    rmSync(partPath, { force: true })
    const controller = new AbortController()
    this.downloadAbort = controller

    this.publish({
      ...this.status,
      state: 'downloading',
      progressPercent: 0,
      downloadedBytes: 0,
      totalBytes: asset.sizeBytes > 0 ? asset.sizeBytes : null,
      stageLabel: `Downloading ${safeFileName}…`,
      message: `Downloading ${safeFileName}…`
    })

    try {
      const res = await this.http.request({
        url: asset.downloadUrl,
        headers: {
          accept: 'application/octet-stream',
          'user-agent': `Lokos-Desktop/${this.currentVer}`
        },
        timeoutMs: 120_000,
        signal: controller.signal,
        label: `GitHub Release Installer (${safeFileName})`,
        allowRedirectsToHosts: GITHUB_DOWNLOAD_HOSTS
      })

      const headerLen = Number(res.headers.get('content-length') ?? 0)
      const totalBytes =
        headerLen > 0 ? headerLen : asset.sizeBytes > 0 ? asset.sizeBytes : null

      const hasher = createHash('sha256')
      const outStream = createWriteStream(partPath)
      let downloaded = 0
      let lastEmit = 0

      try {
        for await (const chunk of res.chunks()) {
          hasher.update(chunk)
          downloaded += chunk.byteLength
          const ok = outStream.write(chunk)
          if (!ok) {
            await new Promise<void>((resolve) => outStream.once('drain', resolve))
          }
          const now = Date.now()
          if (now - lastEmit >= 90) {
            lastEmit = now
            const pct =
              totalBytes && totalBytes > 0
                ? Math.min(99, Math.round((downloaded / totalBytes) * 100))
                : null
            this.publish({
              ...this.status,
              state: 'downloading',
              progressPercent: pct,
              downloadedBytes: downloaded,
              totalBytes,
              stageLabel: `Downloading ${safeFileName}${pct !== null ? ` (${pct}%)` : ''}…`,
              message: `Downloading ${safeFileName}…`
            })
          }
        }
        await new Promise<void>((resolve, reject) => {
          outStream.end((err?: Error | null) => (err ? reject(err) : resolve()))
        })
      } catch (streamErr) {
        outStream.destroy()
        throw streamErr
      }

      if (downloaded === 0) {
        throw new ProviderError('bad_response', 'Downloaded installer file was empty.')
      }
      if (asset.sizeBytes > 0 && downloaded !== asset.sizeBytes) {
        throw new ProviderError(
          'bad_response',
          `Installer size mismatch (expected ${asset.sizeBytes} bytes, received ${downloaded} bytes).`
        )
      }
      if (this.lastExpectedSha256) {
        const actualSha256 = hasher.digest('hex').toLowerCase()
        if (actualSha256 !== this.lastExpectedSha256) {
          throw new ProviderError(
            'bad_response',
            `Installer SHA-256 checksum verification failed (expected ${this.lastExpectedSha256.slice(0, 12)}…, got ${actualSha256.slice(0, 12)}…).`
          )
        }
      }

      rmSync(finalPath, { force: true })
      renameSync(partPath, finalPath)
      if (this.platform === 'linux' && finalPath.toLowerCase().endsWith('.appimage')) {
        try {
          chmodSync(finalPath, 0o755)
        } catch {
          // ignore
        }
      }

      this.log.info('release installer downloaded', { path: finalPath, bytes: downloaded })
      return this.publish({
        ...this.status,
        state: 'ready-to-restart',
        downloadedInstallerPath: finalPath,
        progressPercent: 100,
        downloadedBytes: downloaded,
        totalBytes: downloaded,
        stageLabel: `Downloaded ${safeFileName} — ready to launch installer and restart.`,
        message: `Lokos v${this.status.latestVersion ?? ''} installer is ready. Click "Install & Restart" to finish updating.`
      })
    } catch (e) {
      rmSync(partPath, { force: true })
      if (controller.signal.aborted) {
        return this.publish({
          ...this.status,
          state: 'update-available',
          progressPercent: null,
          downloadedBytes: null,
          totalBytes: null,
          stageLabel: null,
          message: 'Update download cancelled.'
        })
      }
      const pe = toProviderError(e)
      this.log.warn('installer download failed', { code: pe.code, message: pe.message })
      return this.publish({
        ...this.status,
        state: 'error',
        progressPercent: null,
        stageLabel: null,
        message: pe.message
      })
    }
  }

  async relaunchToApply(): Promise<{ ok: boolean; message: string }> {
    if (this.status.state !== 'ready-to-restart') {
      return {
        ok: false,
        message: 'No completed update is waiting to be applied yet.'
      }
    }
    if (this.onRelaunch) {
      await this.onRelaunch(this.status.downloadedInstallerPath)
      return { ok: true, message: 'Restarting Lokos to complete update…' }
    }
    return {
      ok: false,
      message: 'Relaunch handler is unavailable in this environment.'
    }
  }
}
