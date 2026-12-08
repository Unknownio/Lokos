import type { UpdateStatusDTO } from '@shared/types'
import type { Logger } from '../logger'
import type { HttpClient } from '../net/http'
import { ProviderError, toProviderError } from '../providers/errors'
import type { SettingsService } from './settings-service'

export const GITHUB_OWNER = 'Unknownio'
export const GITHUB_REPO = 'Lokos'
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`

interface GithubReleasePayload {
  tag_name?: string
  name?: string
  body?: string
  html_url?: string
  published_at?: string
  draft?: boolean
  prerelease?: boolean
}

interface GithubTagPayload {
  name?: string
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

  // Stable release > pre-release with same major.minor.patch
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

function safeGithubUrl(candidate: string | undefined): string {
  if (
    candidate &&
    (candidate === GITHUB_REPO_URL || candidate.startsWith(`${GITHUB_REPO_URL}/`))
  ) {
    return candidate
  }
  return GITHUB_RELEASES_URL
}

export class UpdateService {
  private status: UpdateStatusDTO
  private inFlight: Promise<UpdateStatusDTO> | null = null
  private listeners: ((s: UpdateStatusDTO) => void)[] = []

  constructor(
    private readonly currentVersion: string,
    private readonly http: HttpClient,
    private readonly settings: SettingsService,
    private readonly log: Logger,
    private readonly apiBaseUrl = 'https://api.github.com'
  ) {
    this.status = {
      state: 'idle',
      currentVersion: normalizeVersion(currentVersion),
      latestVersion: null,
      releaseName: null,
      releaseNotes: null,
      releaseUrl: GITHUB_RELEASES_URL,
      repoUrl: GITHUB_REPO_URL,
      publishedAt: null,
      checkedAt: null,
      message: null
    }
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
    if (this.inFlight) return this.inFlight
    this.inFlight = this.performCheck().finally(() => {
      this.inFlight = null
    })
    return this.inFlight
  }

  private async fetchLatestCandidate(): Promise<{
    version: string
    name: string | null
    body: string | null
    url: string
    publishedAt: string | null
  } | null> {
    const headers = {
      accept: 'application/vnd.github+json',
      'user-agent': `Lokos-Desktop/${this.currentVersion}`,
      'x-github-api-version': '2022-11-28'
    }
    const base = this.apiBaseUrl.replace(/\/+$/, '')

    // 1. Try latest published non-prerelease GitHub Release
    try {
      const res = await this.http.request({
        url: `${base}/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`,
        headers,
        timeoutMs: 12_000,
        label: 'GitHub Releases (Unknownio/Lokos)'
      })
      const rel = await res.json<GithubReleasePayload>()
      if (rel?.tag_name) {
        return {
          version: normalizeVersion(rel.tag_name),
          name: rel.name?.trim() || rel.tag_name,
          body: rel.body?.trim() || null,
          url: safeGithubUrl(rel.html_url),
          publishedAt: rel.published_at ?? null
        }
      }
    } catch (e) {
      if (!(e instanceof ProviderError && e.code === 'not_found')) {
        throw e
      }
    }

    // 2. Fallback: check releases list (covers pre-releases when no stable release exists yet)
    try {
      const res = await this.http.request({
        url: `${base}/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases?per_page=5`,
        headers,
        timeoutMs: 12_000,
        label: 'GitHub Releases (Unknownio/Lokos)'
      })
      const list = await res.json<GithubReleasePayload[]>()
      const first = Array.isArray(list) ? list.find((r) => !r.draft && r.tag_name) : undefined
      if (first?.tag_name) {
        return {
          version: normalizeVersion(first.tag_name),
          name: first.name?.trim() || first.tag_name,
          body: first.body?.trim() || null,
          url: safeGithubUrl(first.html_url),
          publishedAt: first.published_at ?? null
        }
      }
    } catch (e) {
      if (!(e instanceof ProviderError && e.code === 'not_found')) {
        throw e
      }
    }

    // 3. Fallback: check git tags (if maintainer pushed a version tag without creating a Release)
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
        const ver = normalizeVersion(semverTag.name)
        return {
          version: ver,
          name: semverTag.name,
          body: null,
          url: `${GITHUB_REPO_URL}/releases/tag/${encodeURIComponent(semverTag.name)}`,
          publishedAt: null
        }
      }
    } catch (e) {
      if (!(e instanceof ProviderError && e.code === 'not_found')) {
        throw e
      }
    }

    return null
  }

  private async performCheck(): Promise<UpdateStatusDTO> {
    const current = normalizeVersion(this.currentVersion)
    this.publish({
      ...this.status,
      state: 'checking',
      currentVersion: current,
      message: 'Checking Unknownio/Lokos for updates…'
    })

    try {
      const latest = await this.fetchLatestCandidate()
      const now = Date.now()

      if (!latest) {
        return this.publish({
          state: 'no-releases',
          currentVersion: current,
          latestVersion: null,
          releaseName: null,
          releaseNotes: null,
          releaseUrl: GITHUB_RELEASES_URL,
          repoUrl: GITHUB_REPO_URL,
          publishedAt: null,
          checkedAt: now,
          message: `Running v${current} — no releases published on Unknownio/Lokos yet.`
        })
      }

      const cmp = compareSemver(latest.version, current)
      if (cmp > 0) {
        this.log.info('update available', { current, latest: latest.version })
        return this.publish({
          state: 'update-available',
          currentVersion: current,
          latestVersion: latest.version,
          releaseName: latest.name,
          releaseNotes: latest.body,
          releaseUrl: latest.url,
          repoUrl: GITHUB_REPO_URL,
          publishedAt: latest.publishedAt,
          checkedAt: now,
          message: `Lokos v${latest.version} is available (you have v${current}).`
        })
      }

      return this.publish({
        state: 'up-to-date',
        currentVersion: current,
        latestVersion: latest.version,
        releaseName: latest.name,
        releaseNotes: latest.body,
        releaseUrl: latest.url,
        repoUrl: GITHUB_REPO_URL,
        publishedAt: latest.publishedAt,
        checkedAt: now,
        message: `Lokos v${current} is up to date.`
      })
    } catch (e) {
      const pe = toProviderError(e)
      this.log.warn('update check failed', { code: pe.code, message: pe.message })
      return this.publish({
        ...this.status,
        state: 'error',
        currentVersion: current,
        checkedAt: Date.now(),
        message: pe.message
      })
    }
  }
}
