import type {
  FileMapScopeType,
  WorkspaceFileIndexStatusDTO,
  WorkspaceFileMapEntryDTO
} from '@shared/types'
import clsx from 'clsx'
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Modal } from './Overlays'
import { Badge, Button, Input, Switch } from './ui'

interface DirectoryGroup {
  dirPath: string
  files: { fileName: string; entry: WorkspaceFileMapEntryDTO }[]
}

function groupEntriesByDirectory(entries: WorkspaceFileMapEntryDTO[]): DirectoryGroup[] {
  const map = new Map<string, { fileName: string; entry: WorkspaceFileMapEntryDTO }[]>()
  for (const entry of entries) {
    const norm = entry.relPath.replace(/\\/g, '/')
    const slashIdx = norm.lastIndexOf('/')
    const dirPath = slashIdx >= 0 ? norm.slice(0, slashIdx) : '.'
    const fileName = slashIdx >= 0 ? norm.slice(slashIdx + 1) : norm
    const list = map.get(dirPath) ?? []
    list.push({ fileName, entry })
    map.set(dirPath, list)
  }
  return [...map.entries()]
    .sort(([a], [b]) => {
      if (a === '.') return -1
      if (b === '.') return 1
      return a.localeCompare(b)
    })
    .map(([dirPath, files]) => ({
      dirPath,
      files: files.sort((x, y) => x.fileName.localeCompare(y.fileName))
    }))
}

export function WorkspaceFileMapModal({
  open,
  onClose,
  scopeType,
  scopeTitle,
  fileMaps,
  building,
  progressText,
  injectEnabled,
  onToggleInject,
  onRebuild,
  onClear
}: {
  open: boolean
  onClose: () => void
  scopeType: FileMapScopeType
  scopeTitle: string
  fileMaps: WorkspaceFileIndexStatusDTO[]
  building: boolean
  progressText: string | null
  injectEnabled?: boolean
  onToggleInject?: (next: boolean) => void
  onRebuild: (force: boolean) => void
  onClear: (folderPath?: string) => void
}) {
  const [query, setQuery] = useState('')
  const [selectedFolder, setSelectedFolder] = useState<string>('all')
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({})

  const totals = useMemo(() => {
    const indexed = fileMaps.reduce((s, m) => s + m.indexedCount, 0)
    const eligible = fileMaps.reduce((s, m) => s + m.totalEligibleCount, 0)
    const mapped = fileMaps.reduce((s, m) => s + m.entries.length, 0)
    return { indexed, eligible, mapped }
  }, [fileMaps])

  const pct =
    totals.eligible > 0 ? Math.min(100, Math.round((totals.indexed / totals.eligible) * 100)) : 0

  const visibleFolders = useMemo(
    () =>
      selectedFolder === 'all'
        ? fileMaps
        : fileMaps.filter((m) => m.folderPath === selectedFolder),
    [fileMaps, selectedFolder]
  )

  const toggleDir = (key: string) => {
    setCollapsedDirs((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="xl"
      title={`Isolated File Map — ${scopeTitle}`}
      subtitle={`Scoped exclusively to this ${scopeType === 'conversation' ? 'chat conversation' : 'agent session'}. Pre-indexed at $0 so models jump straight to relevant files without wasting tokens.`}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            {onToggleInject !== undefined && injectEnabled !== undefined && (
              <label className="flex items-center gap-2 text-[11.5px] text-[var(--fg-secondary)] cursor-pointer">
                <Switch
                  checked={injectEnabled}
                  onChange={onToggleInject}
                  label="Inject $0 File Map into prompt"
                />
                <span>Inject into prompt</span>
              </label>
            )}
            {totals.mapped > 0 && (
              <Button
                size="xs"
                variant="ghost"
                disabled={building}
                onClick={() =>
                  onClear(selectedFolder !== 'all' ? selectedFolder : undefined)
                }
              >
                <Trash2 className="h-3.25 w-3.25 text-[var(--danger)]" />
                Clear Map
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={building || fileMaps.length === 0}
              onClick={() => onRebuild(false)}
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--ok)]" />
              Sync Changes ($0)
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={building || fileMaps.length === 0}
              onClick={() => onRebuild(true)}
            >
              <RefreshCw className={clsx('h-3.5 w-3.5', building && 'animate-spin')} />
              {building ? 'Indexing…' : 'Re-Index All ($0)'}
            </Button>
            <Button size="sm" variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3.5 text-[12px]">
        {/* Status & Isolation Summary Banner */}
        <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">
                <Layers className="h-2.75 w-2.75" />
                {scopeType === 'conversation' ? 'Chat-Isolated Map' : 'Session-Isolated Map'}
              </Badge>
              <span className="font-mono text-[11.5px] font-medium text-[var(--fg-primary)] tabular-nums">
                {totals.indexed}/{totals.eligible} files fresh ({pct}%)
              </span>
              {fileMaps[0]?.entries[0]?.indexedByModel && (
                <Badge tone="ok">{fileMaps[0].entries[0].indexedByModel}</Badge>
              )}
            </div>
            {building && (
              <span className="font-mono text-[11px] text-[var(--accent)]">
                {progressText ?? 'Indexing workspace files at $0…'}
              </span>
            )}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-canvas)]">
            <div
              style={{ width: `${building ? Math.max(12, pct) : pct}%` }}
              className={clsx(
                'h-full transition-all duration-300',
                building ? 'animate-pulse bg-[var(--accent)]' : 'bg-[var(--ok)]'
              )}
            />
          </div>
        </div>

        {/* Folder Filter Tabs + Search Input */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {fileMaps.length > 1 && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setSelectedFolder('all')}
                className={clsx(
                  'rounded-[6px] px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer',
                  selectedFolder === 'all'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'bg-[var(--bg-surface)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                )}
              >
                All Folders ({fileMaps.length})
              </button>
              {fileMaps.map((fm) => (
                <button
                  key={fm.folderPath}
                  type="button"
                  onClick={() => setSelectedFolder(fm.folderPath)}
                  className={clsx(
                    'inline-flex items-center gap-1 rounded-[6px] px-2.5 py-1 font-mono text-[11px] transition-colors cursor-pointer',
                    selectedFolder === fm.folderPath
                      ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                      : 'bg-[var(--bg-surface)] text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                  )}
                >
                  <Folder className="h-3 w-3" />
                  {fm.folderName}
                </button>
              ))}
            </div>
          )}

          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--fg-muted)]" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search file path, folder, or purpose…"
              className="pl-8 pr-7"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* IDE-Style Grouped Directory Tree */}
        <div className="max-h-[52vh] space-y-3 overflow-y-auto pr-1">
          {visibleFolders.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-[var(--border-subtle)] py-10 text-center text-[12px] text-[var(--fg-muted)]">
              No working folder attached to this {scopeType === 'conversation' ? 'chat' : 'session'} yet.
            </div>
          ) : (
            visibleFolders.map((fm) => {
              const q = query.trim().toLowerCase()
              const filtered = q
                ? fm.entries.filter(
                    (e) =>
                      e.relPath.toLowerCase().includes(q) ||
                      e.purpose.toLowerCase().includes(q)
                  )
                : fm.entries
              const groups = groupEntriesByDirectory(filtered)

              return (
                <div
                  key={fm.folderPath}
                  className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                >
                  {/* Root Folder Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/55 px-3.5 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <FolderOpen className="h-3.75 w-3.75 shrink-0 text-[var(--accent)]" />
                      <span className="font-mono text-[12px] font-semibold text-[var(--fg-primary)]">
                        {fm.folderName}
                      </span>
                      <span className="truncate font-mono text-[10.5px] text-[var(--fg-muted)]">
                        {fm.folderPath}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[10.5px] text-[var(--fg-muted)] tabular-nums">
                      {filtered.length} / {fm.totalEligibleCount} files
                    </span>
                  </div>

                  {groups.length === 0 ? (
                    <div className="px-4 py-6 text-center text-[11.5px] text-[var(--fg-muted)]">
                      {fm.entries.length === 0
                        ? 'Not indexed for this session yet — click "Sync Changes ($0)" or "Re-Index All ($0)" below.'
                        : 'No mapped files match your search filter.'}
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--border-hairline)]">
                      {groups.map((grp) => {
                        const dirKey = `${fm.folderPath}::${grp.dirPath}`
                        const isCollapsed = Boolean(collapsedDirs[dirKey]) && !q
                        return (
                          <div key={dirKey}>
                            <button
                              type="button"
                              onClick={() => toggleDir(dirKey)}
                              className="flex w-full items-center justify-between gap-2 bg-[var(--bg-canvas)]/35 px-3.5 py-1.5 text-left hover:bg-[var(--bg-hover)] cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5 font-mono text-[11px] font-medium text-[var(--fg-secondary)]">
                                {isCollapsed ? (
                                  <ChevronRight className="h-3.25 w-3.25 text-[var(--fg-muted)]" />
                                ) : (
                                  <ChevronDown className="h-3.25 w-3.25 text-[var(--fg-muted)]" />
                                )}
                                <Folder className="h-3 w-3 text-[var(--accent)]/80" />
                                <span>{grp.dirPath === '.' ? '(project root)' : grp.dirPath}</span>
                              </div>
                              <span className="font-mono text-[10px] text-[var(--fg-muted)] tabular-nums">
                                {grp.files.length} {grp.files.length === 1 ? 'file' : 'files'}
                              </span>
                            </button>

                            {!isCollapsed && (
                              <div className="divide-y divide-[var(--border-hairline)]/60">
                                {grp.files.map(({ fileName, entry }) => (
                                  <div
                                    key={entry.relPath}
                                    className="grid grid-cols-1 gap-1 px-4 py-1.75 hover:bg-[var(--bg-hover)]/45 sm:grid-cols-12 sm:items-baseline sm:gap-3"
                                  >
                                    <div className="flex items-center gap-1.5 sm:col-span-4">
                                      <FileCode2 className="h-3.25 w-3.25 shrink-0 text-[var(--ok)]" />
                                      <span
                                        title={entry.relPath}
                                        className="truncate font-mono text-[11.5px] font-medium text-[var(--fg-primary)]"
                                      >
                                        {fileName}
                                      </span>
                                    </div>
                                    <div className="text-[11.5px] leading-snug text-[var(--fg-secondary)] sm:col-span-8">
                                      {entry.purpose}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>
    </Modal>
  )
}
