import clsx from 'clsx'
import {
  Archive,
  ArrowUpCircle,
  BarChart3,
  BookOpen,
  Bot,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  Columns2,
  Cpu,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  GitBranch,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Pin,
  RefreshCw,
  RotateCw,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  X
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ipcInvoke } from '../lib/ipc-client'
import { useAppStore, type NavSection } from '../store/app-store'
import { ModelSelector } from './ModelSelector'
import { McpServersModal } from './McpServersModal'
import { ContextMenu, Modal, type ContextMenuItem } from './Overlays'
import { RightContextPanel } from './RightContextPanel'
import {
  Badge,
  Button,
  IconButton,
  Input,
  Kbd,
  StatusDot,
  Tooltip
} from './ui'

interface WorkspaceNavItem {
  id: NavSection
  label: string
  shortcut: string
  icon: typeof MessageSquare
  matchSections?: NavSection[]
}

const WORKSPACE_NAV: WorkspaceNavItem[] = [
  { id: 'chat', label: 'AI Chat', shortcut: '1', icon: MessageSquare },
  { id: 'compare', label: 'Model Arena', shortcut: '2', icon: Columns2 },
  { id: 'agents', label: 'Agents', shortcut: '3', icon: Bot },
  { id: 'documents', label: 'Documents', shortcut: '4', icon: FileText },
  { id: 'prompts', label: 'Prompt Library', shortcut: '5', icon: BookOpen },
  { id: 'analytics', label: 'Analytics', shortcut: '6', icon: BarChart3, matchSections: ['analytics', 'dashboard'] },
  { id: 'models', label: 'Models & Providers', shortcut: '7', icon: Cpu, matchSections: ['models', 'providers'] },
  { id: 'settings', label: 'Settings', shortcut: '0', icon: Settings }
]

const WORKSPACE_TITLES: Record<NavSection, string> = {
  chat: 'AI Chat',
  compare: 'Model Arena',
  agents: 'Agents & Workflows',
  documents: 'Documents & Knowledge',
  prompts: 'Prompt Library',
  analytics: 'Analytics & Telemetry',
  dashboard: 'Analytics & Overview',
  models: 'Models & Providers',
  providers: 'Models & Providers',
  settings: 'Settings'
}

export function AppShell({ children }: { children: ReactNode }) {
  const section = useAppStore((s) => s.section)
  const setSection = useAppStore((s) => s.setSection)
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const providers = useAppStore((s) => s.providers)
  const registryModels = useAppStore((s) => s.registryModels)
  const conversations = useAppStore((s) => s.conversations)
  const activeConversation = useAppStore((s) => s.activeConversation)
  const activeStreams = useAppStore((s) => s.activeStreams)
  const chatTarget = useAppStore((s) => s.chatTarget)
  const setChatTarget = useAppStore((s) => s.setChatTarget)
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed)
  const toggleSidebar = useAppStore((s) => s.toggleSidebar)
  const contextPanelOpen = useAppStore((s) => s.contextPanelOpen)
  const toggleContextPanel = useAppStore((s) => s.toggleContextPanel)
  const searchPaletteOpen = useAppStore((s) => s.searchPaletteOpen)
  const setSearchPaletteOpen = useAppStore((s) => s.setSearchPaletteOpen)
  const beginBlankChat = useAppStore((s) => s.beginBlankChat)
  const openConversation = useAppStore((s) => s.openConversation)
  const updateConversation = useAppStore((s) => s.updateConversation)
  const deleteConversation = useAppStore((s) => s.deleteConversation)
  const updateStatus = useAppStore((s) => s.updateStatus)
  const updateModalOpen = useAppStore((s) => s.updateModalOpen)
  const setUpdateModalOpen = useAppStore((s) => s.setUpdateModalOpen)
  const checkForUpdates = useAppStore((s) => s.checkForUpdates)
  const applyUpdate = useAppStore((s) => s.applyUpdate)
  const cancelUpdate = useAppStore((s) => s.cancelUpdate)
  const relaunchForUpdate = useAppStore((s) => s.relaunchForUpdate)
  const toasts = useAppStore((s) => s.toasts)
  const dismissToast = useAppStore((s) => s.dismissToast)

  // Expandable sidebar groups
  const [workspacesOpen, setWorkspacesOpen] = useState(true)
  const [pinnedOpen, setPinnedOpen] = useState(true)
  const [recentOpen, setRecentOpen] = useState(true)
  const [sidebarFilter, setSidebarFilter] = useState('')

  // Inline title rename in top bar
  const [renamingTitle, setRenamingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')

  // Rename modal triggered from sidebar context menu
  const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null)

  // Right-click / menu context state for conversations
  const [ctxMenu, setCtxMenu] = useState<{
    pos: { x: number; y: number }
    convId: string
  } | null>(null)

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod || e.altKey) return

      if (!e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        toggleSidebar()
        return
      }
      if (!e.shiftKey && e.key.toLowerCase() === 'i') {
        e.preventDefault()
        toggleContextPanel()
        return
      }
      if (!e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchPaletteOpen(true)
        return
      }
      if (!e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        beginBlankChat()
        return
      }
      if (!e.shiftKey && e.key === ',') {
        e.preventDefault()
        setSection('settings')
        return
      }
      if (!e.shiftKey) {
        const hit = WORKSPACE_NAV.find((n) => n.shortcut === e.key)
        if (hit) {
          e.preventDefault()
          setSection(hit.id)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggleSidebar, toggleContextPanel, setSearchPaletteOpen, beginBlankChat, setSection])

  const filteredConvs = useMemo(() => {
    const q = sidebarFilter.trim().toLowerCase()
    return conversations.filter((c) => {
      if (c.archived) return false
      if (!q) return true
      return (
        c.title.toLowerCase().includes(q) ||
        (c.lastMessagePreview ?? '').toLowerCase().includes(q)
      )
    })
  }, [conversations, sidebarFilter])

  const pinnedConvs = useMemo(() => filteredConvs.filter((c) => c.pinned), [filteredConvs])
  const recentConvs = useMemo(() => filteredConvs.filter((c) => !c.pinned), [filteredConvs])

  const buildConvMenuItems = (convId: string): ContextMenuItem[] => {
    const c = conversations.find((x) => x.id === convId)
    if (!c) return []
    const exportAs = async (format: 'markdown' | 'json') => {
      const { filename, content } = await ipcInvoke('conversations:export', { id: c.id, format })
      const blob = new Blob([content], {
        type: format === 'json' ? 'application/json' : 'text/markdown'
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.click()
      URL.revokeObjectURL(url)
    }
    return [
      {
        id: 'pin',
        label: c.pinned ? 'Unpin conversation' : 'Pin conversation',
        icon: <Pin className="h-3.5 w-3.5" />,
        onSelect: () => void updateConversation(c.id, { pinned: !c.pinned })
      },
      {
        id: 'rename',
        label: 'Rename…',
        icon: <Edit3 className="h-3.5 w-3.5" />,
        onSelect: () => setRenameTarget({ id: c.id, title: c.title })
      },
      {
        id: 'export-md',
        label: 'Export Markdown',
        icon: <Download className="h-3.5 w-3.5" />,
        dividerBefore: true,
        onSelect: () => void exportAs('markdown')
      },
      {
        id: 'export-json',
        label: 'Export JSON',
        icon: <Download className="h-3.5 w-3.5" />,
        onSelect: () => void exportAs('json')
      },
      {
        id: 'archive',
        label: c.archived ? 'Unarchive' : 'Archive',
        icon: <Archive className="h-3.5 w-3.5" />,
        dividerBefore: true,
        onSelect: () => void updateConversation(c.id, { archived: !c.archived })
      },
      {
        id: 'delete',
        label: 'Delete conversation',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        danger: true,
        onSelect: () => void deleteConversation(c.id)
      }
    ]
  }

  const isMac = window.lokos?.platform === 'darwin'
  const enabledProviderCount = providers.filter((p) => p.enabled).length
  const healthyProviderCount = providers.filter((p) => p.enabled && p.status === 'ok').length

  return (
    <div className="flex h-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--fg-primary)]">
      {/* ====================================================================
          REGION 1: COLLAPSIBLE QUIET LEFT SIDEBAR
          ==================================================================== */}
      <aside
        aria-label="Primary sidebar"
        className={clsx(
          'flex shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] transition-[width] duration-180 ease-out select-none',
          sidebarCollapsed ? 'w-13' : 'w-60'
        )}
      >
        {/* Brand & Collapse Header (aligned with 40px topbar) */}
        <div
          className={clsx(
            'titlebar-drag flex h-10 shrink-0 items-center border-b border-[var(--border-hairline)] px-2.5',
            sidebarCollapsed ? 'justify-center' : 'justify-between',
            isMac && 'pl-18'
          )}
        >
          {!sidebarCollapsed && (
            <div className="flex items-center overflow-hidden pl-1">
              <span className="truncate text-[13.5px] font-semibold tracking-tight text-[var(--fg-primary)]">
                Lokos
              </span>
            </div>
          )}
          <div className="titlebar-no-drag">
            <Tooltip
              label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              shortcut="^B"
              disabled={!sidebarCollapsed}
            >
              <IconButton
                size="sm"
                onClick={toggleSidebar}
                aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {sidebarCollapsed ? (
                  <PanelLeftOpen className="h-3.75 w-3.75" />
                ) : (
                  <PanelLeftClose className="h-3.75 w-3.75" />
                )}
              </IconButton>
            </Tooltip>
          </div>
        </div>

        {/* Primary Quick Actions: New Conversation + Search */}
        <div className={clsx('shrink-0 space-y-1.5 p-2', sidebarCollapsed && 'flex flex-col items-center')}>
          {sidebarCollapsed ? (
            <>
              <Tooltip label="New conversation" shortcut="^N">
                <IconButton
                  onClick={beginBlankChat}
                  aria-label="New conversation"
                  className="bg-[var(--bg-elevated)] border-[var(--border-subtle)]"
                >
                  <MessageSquarePlus className="h-3.75 w-3.75 text-[var(--accent)]" />
                </IconButton>
              </Tooltip>
              <Tooltip label="Search & commands" shortcut="^K">
                <IconButton
                  onClick={() => setSearchPaletteOpen(true)}
                  aria-label="Search conversations and workspaces"
                >
                  <Search className="h-3.75 w-3.75" />
                </IconButton>
              </Tooltip>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={beginBlankChat}
                className="flex h-8 w-full items-center justify-between rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--fg-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-active)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <MessageSquarePlus className="h-3.5 w-3.5 text-[var(--accent)]" />
                  <span>New conversation</span>
                </span>
                <Kbd>^N</Kbd>
              </button>

              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--fg-muted)]" />
                <input
                  value={sidebarFilter}
                  onChange={(e) => setSidebarFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setSidebarFilter('')
                  }}
                  placeholder="Filter or press ^K…"
                  className="h-7.5 w-full rounded-[6px] border border-transparent bg-[var(--bg-hover)] pr-7 pl-8 text-[11.5px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] focus:border-[var(--border-subtle)] focus:bg-[var(--bg-input)] focus:outline-none"
                />
                {sidebarFilter ? (
                  <button
                    type="button"
                    onClick={() => setSidebarFilter('')}
                    className="absolute top-1.75 right-2 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSearchPaletteOpen(true)}
                    title="Open command & search palette"
                    className="absolute top-1.5 right-1.5 cursor-pointer"
                  >
                    <Kbd>^K</Kbd>
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Scrollable Navigation & Conversations */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2 py-1">
          {/* Workspaces Group */}
          <div>
            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={() => setWorkspacesOpen((v) => !v)}
                className="mb-1 flex w-full items-center justify-between px-1.5 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase hover:text-[var(--fg-secondary)] cursor-pointer"
              >
                <span>Workspaces</span>
                {workspacesOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
            )}

            {(sidebarCollapsed || workspacesOpen) && (
              <nav
                aria-label="Workspaces"
                className={clsx('space-y-0.5', sidebarCollapsed && 'flex flex-col items-center')}
              >
                {WORKSPACE_NAV.filter((w) => w.id !== 'settings').map((item) => {
                  const Icon = item.icon
                  const active = item.matchSections
                    ? item.matchSections.includes(section)
                    : section === item.id
                  const btn = (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSection(item.id)}
                      className={clsx(
                        'group flex items-center rounded-[6px] text-[12.5px] transition-colors duration-120 cursor-pointer',
                        sidebarCollapsed
                          ? 'h-8 w-8 justify-center'
                          : 'h-7.5 w-full justify-between px-2',
                        active
                          ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
                          : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
                      )}
                    >
                      <span className="flex items-center gap-2.25 truncate">
                        <Icon
                          className={clsx(
                            'h-3.75 w-3.75 shrink-0',
                            active
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--fg-muted)] group-hover:text-[var(--fg-secondary)]'
                          )}
                        />
                        {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                      </span>
                      {!sidebarCollapsed && (
                        <span className="text-[10px] font-mono text-[var(--fg-faint)] opacity-0 group-hover:opacity-100">
                          ^{item.shortcut}
                        </span>
                      )}
                    </button>
                  )
                  return sidebarCollapsed ? (
                    <Tooltip
                      key={item.id}
                      label={item.label}
                      shortcut={`^${item.shortcut}`}
                    >
                      {btn}
                    </Tooltip>
                  ) : (
                    btn
                  )
                })}
              </nav>
            )}
          </div>

          {/* Pinned Conversations Group (Expanded mode) */}
          {!sidebarCollapsed && pinnedConvs.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setPinnedOpen((v) => !v)}
                className="mb-1 flex w-full items-center justify-between px-1.5 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase hover:text-[var(--fg-secondary)] cursor-pointer"
              >
                <span>Pinned</span>
                {pinnedOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
              {pinnedOpen && (
                <div className="space-y-0.5">
                  {pinnedConvs.map((c) => (
                    <SidebarConversationRow
                      key={c.id}
                      title={c.title}
                      pinned
                      active={section === 'chat' && activeConversation?.id === c.id}
                      streaming={Boolean(activeStreams[c.id])}
                      onOpen={() => {
                        void openConversation(c.id)
                        setSection('chat')
                      }}
                      onMenu={(pos) => setCtxMenu({ pos, convId: c.id })}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Recent Conversations Group (Expanded mode) */}
          {!sidebarCollapsed && (
            <div>
              <button
                type="button"
                onClick={() => setRecentOpen((v) => !v)}
                className="mb-1 flex w-full items-center justify-between px-1.5 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase hover:text-[var(--fg-secondary)] cursor-pointer"
              >
                <span>Recent</span>
                {recentOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
              {recentOpen && (
                <div className="space-y-0.5">
                  {recentConvs.length === 0 ? (
                    <p className="px-2 py-2 text-[11px] text-[var(--fg-faint)]">
                      {sidebarFilter ? 'No matching threads' : 'No recent threads'}
                    </p>
                  ) : (
                    recentConvs.slice(0, 28).map((c) => (
                      <SidebarConversationRow
                        key={c.id}
                        title={c.title}
                        pinned={false}
                        active={section === 'chat' && activeConversation?.id === c.id}
                        streaming={Boolean(activeStreams[c.id])}
                        onOpen={() => {
                          void openConversation(c.id)
                          setSection('chat')
                        }}
                        onMenu={(pos) => setCtxMenu({ pos, convId: c.id })}
                      />
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Quiet Footer: Settings & Provider Health */}
        <div
          className={clsx(
            'shrink-0 border-t border-[var(--border-hairline)] p-2',
            sidebarCollapsed && 'flex flex-col items-center gap-1'
          )}
        >
          {sidebarCollapsed ? (
            <Tooltip label="Settings" shortcut="^,">
              <IconButton
                active={section === 'settings'}
                onClick={() => setSection('settings')}
                aria-label="Settings"
              >
                <Settings className="h-3.75 w-3.75" />
              </IconButton>
            </Tooltip>
          ) : (
            <div className="flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => setSection('settings')}
                className={clsx(
                  'flex flex-1 items-center gap-2 rounded-[6px] px-2 py-1.5 text-[12px] transition-colors cursor-pointer',
                  section === 'settings'
                    ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
                    : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
                )}
              >
                <Settings className="h-3.75 w-3.75 text-[var(--fg-muted)]" />
                <span>Settings</span>
              </button>

              <button
                type="button"
                onClick={() => setSection('models')}
                title="Active provider connections"
                className="inline-flex items-center gap-1.5 rounded-[6px] px-2 py-1 text-[11px] text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-secondary)] cursor-pointer"
              >
                <StatusDot
                  tone={
                    healthyProviderCount > 0
                      ? 'ok'
                      : enabledProviderCount > 0
                        ? 'warn'
                        : 'muted'
                  }
                />
                <span className="font-mono tabular-nums">
                  {healthyProviderCount}/{providers.length}
                </span>
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* ====================================================================
          REGION 2: MINIMAL TOP NAVIGATION BAR + PRIMARY WORKSPACE
          ==================================================================== */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header
          className={clsx(
            'titlebar-drag flex h-10 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-topbar)] px-3.5 select-none',
            !isMac && 'pr-36'
          )}
        >
          {/* Left: Current Workspace or Editable Conversation Title */}
          <div className="titlebar-no-drag flex min-w-0 items-center gap-2">
            {section === 'chat' && activeConversation ? (
              renamingTitle ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (titleDraft.trim()) {
                      void updateConversation(activeConversation.id, {
                        title: titleDraft.trim()
                      })
                    }
                    setRenamingTitle(false)
                  }}
                  className="flex items-center gap-1.5"
                >
                  <Input
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={() => setRenamingTitle(false)}
                    className="h-6.5 w-60 text-[12px]"
                    autoFocus
                  />
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setTitleDraft(activeConversation.title)
                    setRenamingTitle(true)
                  }}
                  title="Click to rename conversation"
                  className="group flex min-w-0 items-center gap-1.5 rounded-[5px] px-1.5 py-0.5 text-[13px] font-medium text-[var(--fg-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <span className="truncate">{activeConversation.title}</span>
                  <Edit3 className="h-3 w-3 shrink-0 text-[var(--fg-muted)] opacity-0 group-hover:opacity-100" />
                </button>
              )
            ) : (
              <span className="px-1 text-[13px] font-medium tracking-tight text-[var(--fg-primary)]">
                {WORKSPACE_TITLES[section]}
              </span>
            )}

            {settings.localOnlyMode && (
              <button
                type="button"
                onClick={() => setSection('settings')}
                title="Local-only mode active: public internet blocked"
                className="cursor-pointer"
              >
                <Badge tone="ok">
                  <ShieldCheck className="h-2.75 w-2.75" />
                  Local-only
                </Badge>
              </button>
            )}
          </div>

          {/* Right: Searchable Model Selector + Status + Workspace Controls */}
          <div className="titlebar-no-drag flex shrink-0 items-center gap-1.5">
            {(updateStatus.state === 'update-available' ||
              updateStatus.state === 'downloading' ||
              updateStatus.state === 'installing' ||
              updateStatus.state === 'ready-to-restart') && (
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                title={updateStatus.message ?? 'Open Lokos Update Center'}
                className="cursor-pointer"
              >
                {updateStatus.state === 'ready-to-restart' ? (
                  <Badge tone="ok" className="hover:opacity-90">
                    <RotateCw className="h-3 w-3" />
                    Restart to Update
                  </Badge>
                ) : updateStatus.state === 'downloading' || updateStatus.state === 'installing' ? (
                  <Badge tone="accent" className="hover:opacity-90">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {updateStatus.state === 'downloading'
                      ? `Downloading${updateStatus.progressPercent !== null ? ` ${updateStatus.progressPercent}%` : '…'}`
                      : `Updating${updateStatus.progressPercent !== null ? ` ${updateStatus.progressPercent}%` : '…'}`}
                  </Badge>
                ) : (
                  <Badge tone="accent" className="hover:opacity-90">
                    <ArrowUpCircle className="h-3 w-3" />
                    {updateStatus.latestVersion &&
                    updateStatus.latestVersion !== updateStatus.currentVersion
                      ? `Update v${updateStatus.latestVersion}`
                      : updateStatus.commitsBehind > 0
                        ? `Update · ${updateStatus.commitsBehind} commit${updateStatus.commitsBehind === 1 ? '' : 's'}`
                        : `Update v${updateStatus.latestVersion ?? ''}`}
                  </Badge>
                )}
              </button>
            )}

            <ModelSelector
              value={chatTarget}
              onChange={setChatTarget}
              providers={providers}
              registryModels={registryModels}
              autoSubLabel={settings.routerLocalityPreference}
              onOpenModelsWorkspace={() => setSection('models')}
              compact
            />

            <IconButton
              size="sm"
              onClick={beginBlankChat}
              title="New conversation (Ctrl+N)"
              aria-label="New conversation"
            >
              <MessageSquarePlus className="h-3.75 w-3.75" />
            </IconButton>

            {/* Quick Font Size Buttons: Small / Normal / Big */}
            <div
              role="group"
              aria-label="Font size"
              className="inline-flex items-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]"
            >
              {(
                [
                  { id: 'small', short: 'A-', title: 'Font size: Small' },
                  { id: 'normal', short: 'A', title: 'Font size: Normal' },
                  { id: 'large', short: 'A+', title: 'Font size: Big' }
                ] as const
              ).map((opt) => {
                const active = (settings.fontSize || 'normal') === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.title}
                    aria-label={opt.title}
                    onClick={() => void updateSettings({ fontSize: opt.id })}
                    className={clsx(
                      'rounded-[4px] px-1.5 py-0.5 font-medium transition-colors cursor-pointer',
                      active
                        ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                        : 'text-[var(--fg-muted)] hover:text-[var(--fg-secondary)]'
                    )}
                  >
                    {opt.short}
                  </button>
                )
              })}
            </div>

            <IconButton
              size="sm"
              onClick={() =>
                void updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
              }
              title="Switch dark / light theme"
              aria-label="Toggle color theme"
            >
              {settings.theme === 'light' ? (
                <Moon className="h-3.5 w-3.5" />
              ) : (
                <Sun className="h-3.5 w-3.5" />
              )}
            </IconButton>

            <IconButton
              size="sm"
              active={contextPanelOpen}
              onClick={() => toggleContextPanel()}
              title="Toggle context inspector (Ctrl+I)"
              aria-label="Toggle right context panel"
            >
              <PanelRight className="h-3.75 w-3.75" />
            </IconButton>
          </div>
        </header>

        {/* Center Main Workspace + Optional Right Context Panel */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
          <RightContextPanel />
        </div>
      </div>

      {/* Conversation Context Menu */}
      <ContextMenu
        position={ctxMenu?.pos ?? null}
        items={ctxMenu ? buildConvMenuItems(ctxMenu.convId) : []}
        onClose={() => setCtxMenu(null)}
      />

      {/* Conversation Rename Modal */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="Rename Conversation"
        width="md"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setRenameTarget(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                if (renameTarget && renameTarget.title.trim()) {
                  void updateConversation(renameTarget.id, {
                    title: renameTarget.title.trim()
                  })
                }
                setRenameTarget(null)
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <Input
          value={renameTarget?.title ?? ''}
          onChange={(e) =>
            setRenameTarget((prev) => (prev ? { ...prev, title: e.target.value } : null))
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' && renameTarget?.title.trim()) {
              void updateConversation(renameTarget.id, {
                title: renameTarget.title.trim()
              })
              setRenameTarget(null)
            }
          }}
          autoFocus
        />
      </Modal>

      {/* Command & Search Palette (Ctrl+K) */}
      <CommandSearchModal
        open={searchPaletteOpen}
        onClose={() => setSearchPaletteOpen(false)}
      />

      {/* Lokos Update Center Modal */}
      <Modal
        open={updateModalOpen}
        onClose={() => setUpdateModalOpen(false)}
        title={
          updateStatus.state === 'ready-to-restart'
            ? `Update Ready — Lokos v${updateStatus.latestVersion ?? updateStatus.currentVersion}`
            : updateStatus.state === 'downloading' || updateStatus.state === 'installing'
              ? 'Installing Lokos Update…'
              : updateStatus.state === 'update-available'
                ? `Update Available — ${updateStatus.releaseName ?? `Lokos v${updateStatus.latestVersion ?? ''}`}`
                : `Lokos Update Center — v${updateStatus.currentVersion}`
        }
        subtitle={`Installed: v${updateStatus.currentVersion}${updateStatus.currentCommit ? ` (${updateStatus.currentCommit.slice(0, 7)})` : ''} · Mode: ${updateStatus.installKind === 'git' ? 'Git Workspace Auto-Updater' : 'Desktop Package'} · github.com/Unknownio/Lokos`}
        width="lg"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void ipcInvoke('app:openExternal', { url: updateStatus.releaseUrl || updateStatus.repoUrl })}
              >
                Open on GitHub
                <ExternalLink className="h-3.25 w-3.25" />
              </Button>
              {updateStatus.state !== 'downloading' && updateStatus.state !== 'installing' && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={updateStatus.state === 'checking'}
                  onClick={() => void checkForUpdates(true)}
                >
                  <RefreshCw
                    className={clsx(
                      'h-3.25 w-3.25',
                      updateStatus.state === 'checking' && 'animate-spin'
                    )}
                  />
                  {updateStatus.state === 'checking' ? 'Checking…' : 'Check Again'}
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {updateStatus.state === 'downloading' ? (
                <Button size="sm" variant="danger" onClick={() => void cancelUpdate()}>
                  Cancel Download
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={updateStatus.state === 'installing'}
                  onClick={() => setUpdateModalOpen(false)}
                >
                  Close
                </Button>
              )}

              {updateStatus.state === 'ready-to-restart' && (
                <Button size="sm" variant="primary" onClick={() => void relaunchForUpdate()}>
                  <RotateCw className="h-3.5 w-3.5" />
                  {updateStatus.downloadedInstallerPath
                    ? 'Launch Installer & Quit'
                    : 'Restart Lokos Now'}
                </Button>
              )}

              {(updateStatus.state === 'update-available' || updateStatus.state === 'error') &&
                updateStatus.canAutoInstall && (
                  <Button size="sm" variant="primary" onClick={() => void applyUpdate()}>
                    <Download className="h-3.5 w-3.5" />
                    {updateStatus.installKind === 'git'
                      ? 'Pull, Build & Update Now'
                      : updateStatus.installerAsset && updateStatus.installerAsset.sizeBytes > 0
                        ? `Download & Install (${(updateStatus.installerAsset.sizeBytes / (1024 * 1024)).toFixed(1)} MB)`
                        : 'Download & Install'}
                  </Button>
                )}

              {updateStatus.state === 'update-available' && !updateStatus.canAutoInstall && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    void ipcInvoke('app:openExternal', { url: updateStatus.releaseUrl })
                    setUpdateModalOpen(false)
                  }}
                >
                  Download on GitHub
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-3 text-[12.5px]">
          {/* Version & Channel Comparison Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[12px] text-[var(--fg-secondary)]">
                v{updateStatus.currentVersion}
                {updateStatus.currentCommit ? ` (${updateStatus.currentCommit.slice(0, 7)})` : ''}
              </span>
              {updateStatus.latestVersion && (
                <>
                  <span className="text-[var(--fg-muted)]">→</span>
                  <span className="font-mono text-[12px] font-semibold text-[var(--fg-primary)]">
                    v{updateStatus.latestVersion}
                    {updateStatus.latestCommit ? ` (${updateStatus.latestCommit.slice(0, 7)})` : ''}
                  </span>
                </>
              )}
              {updateStatus.commitsBehind > 0 && (
                <Badge tone="accent">
                  <GitBranch className="h-2.75 w-2.75" />
                  {updateStatus.commitsBehind} new commit{updateStatus.commitsBehind === 1 ? '' : 's'}
                </Badge>
              )}
              {updateStatus.state === 'up-to-date' && (
                <Badge tone="ok">
                  <CheckCircle2 className="h-2.75 w-2.75" />
                  Up to date
                </Badge>
              )}
            </div>

            {updateStatus.publishedAt && (
              <span className="font-mono text-[11px] text-[var(--fg-muted)]">
                Updated {updateStatus.publishedAt.slice(0, 10)}
              </span>
            )}
          </div>

          {/* Live Download / Git Build Progress Bar */}
          {(updateStatus.state === 'downloading' ||
            updateStatus.state === 'installing' ||
            updateStatus.state === 'ready-to-restart') && (
            <div className="space-y-1.5 rounded-[8px] border border-[var(--accent)]/35 bg-[var(--accent-soft)]/40 p-3">
              <div className="flex items-center justify-between gap-2 text-[11.5px]">
                <span className="font-medium text-[var(--fg-primary)]">
                  {updateStatus.stageLabel ?? updateStatus.message ?? 'Updating…'}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-[var(--fg-secondary)]">
                  {updateStatus.downloadedBytes !== null && updateStatus.totalBytes
                    ? `${(updateStatus.downloadedBytes / (1024 * 1024)).toFixed(1)} / ${(updateStatus.totalBytes / (1024 * 1024)).toFixed(1)} MB`
                    : updateStatus.progressPercent !== null
                      ? `${updateStatus.progressPercent}%`
                      : ''}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]">
                <div
                  className={clsx(
                    'h-full rounded-full transition-all duration-200',
                    updateStatus.state === 'ready-to-restart'
                      ? 'bg-[var(--ok)]'
                      : 'bg-[var(--accent)]'
                  )}
                  style={{ width: `${Math.max(6, updateStatus.progressPercent ?? 25)}%` }}
                />
              </div>
            </div>
          )}

          {/* Error Notice */}
          {updateStatus.state === 'error' && updateStatus.message && (
            <div className="rounded-[8px] border border-[var(--danger)]/40 bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
              {updateStatus.message}
            </div>
          )}

          {/* Commit Changelog Cards (when fetched from Git branch) */}
          {updateStatus.commits.length > 0 ? (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                Incoming Commits ({updateStatus.commits.length})
              </div>
              <div className="max-h-64 space-y-1 overflow-y-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-code)] p-2">
                {updateStatus.commits.map((c) => (
                  <div
                    key={c.sha}
                    className="flex items-start justify-between gap-2 rounded-[6px] px-2 py-1.5 hover:bg-[var(--bg-hover)]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void ipcInvoke('app:openExternal', { url: c.url })}
                          className="shrink-0 font-mono text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                        >
                          {c.shortSha}
                        </button>
                        <span className="truncate text-[12px] font-medium text-[var(--fg-primary)]">
                          {c.title}
                        </span>
                      </div>
                      {(c.author || c.date) && (
                        <div className="mt-0.5 text-[10.5px] text-[var(--fg-muted)]">
                          {[c.author, c.date ? c.date.slice(0, 10) : null]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : updateStatus.releaseNotes ? (
            <div className="max-h-64 overflow-y-auto rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-code)] p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-[var(--fg-secondary)]">
              {updateStatus.releaseNotes}
            </div>
          ) : (
            <p className="text-[12px] text-[var(--fg-muted)]">
              {updateStatus.message ??
                'Checks both official GitHub Releases and main branch commits on Unknownio/Lokos.'}
            </p>
          )}
        </div>
      </Modal>

      {/* Global MCP Servers & mcp.json Manager Modal */}
      <McpServersModal />

      {/* Minimal Toast Stack */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col gap-1.5">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={clsx(
                'animate-popover pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-[8px] border bg-[var(--bg-popover)] px-3 py-2 text-[12px] shadow-[var(--shadow-popover)]',
                t.kind === 'ok' && 'border-[var(--ok)]/35 text-[var(--fg-primary)]',
                t.kind === 'error' && 'border-[var(--danger)]/45 text-[var(--danger)]',
                t.kind === 'info' && 'border-[var(--border-strong)] text-[var(--fg-primary)]'
              )}
            >
              <span className="flex-1 leading-snug">{t.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                aria-label="Dismiss"
                className="text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/* ==================== Quiet Sidebar Conversation Row ==================== */

function SidebarConversationRow({
  title,
  pinned,
  active,
  streaming,
  onOpen,
  onMenu
}: {
  title: string
  pinned: boolean
  active: boolean
  streaming: boolean
  onOpen: () => void
  onMenu: (pos: { x: number; y: number }) => void
}) {
  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu({ x: e.clientX, y: e.clientY })
      }}
      className={clsx(
        'group flex h-7 items-center justify-between gap-1 rounded-[6px] px-2 text-[12px] transition-colors',
        active
          ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
          : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-1.75 text-left cursor-pointer"
      >
        {streaming ? (
          <StatusDot tone="accent" pulse />
        ) : pinned ? (
          <Pin className="h-2.75 w-2.75 shrink-0 text-[var(--fg-muted)]" />
        ) : null}
        <span className="truncate">{title}</span>
      </button>

      <button
        type="button"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          onMenu({ x: rect.right, y: rect.bottom + 2 })
        }}
        aria-label="Conversation actions"
        className="hidden rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--bg-active)] hover:text-[var(--fg-primary)] group-hover:inline-flex cursor-pointer"
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

/* ==================== Command & Conversation Search (^K) ==================== */

function CommandSearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const conversations = useAppStore((s) => s.conversations)
  const setSection = useAppStore((s) => s.setSection)
  const openConversation = useAppStore((s) => s.openConversation)
  const beginBlankChat = useAppStore((s) => s.beginBlankChat)
  const [q, setQ] = useState('')

  useEffect(() => {
    if (open) setQ('')
  }, [open])

  const matchingWorkspaces = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return WORKSPACE_NAV
    return WORKSPACE_NAV.filter((w) => w.label.toLowerCase().includes(s))
  }, [q])

  const matchingConvs = useMemo(() => {
    const s = q.trim().toLowerCase()
    return conversations
      .filter((c) =>
        !s
          ? true
          : c.title.toLowerCase().includes(s) ||
            (c.lastMessagePreview ?? '').toLowerCase().includes(s)
      )
      .slice(0, 10)
  }, [conversations, q])

  return (
    <Modal open={open} onClose={onClose} title="Quick Jump & Conversation Search" width="md">
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-3.75 w-3.75 text-[var(--fg-muted)]" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Jump to workspace or conversation…"
            className="pl-9"
            autoFocus
          />
        </div>

        <div className="max-h-72 space-y-3 overflow-y-auto">
          <div>
            <div className="mb-1 px-1 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
              Actions &amp; Workspaces
            </div>
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  onClose()
                  beginBlankChat()
                }}
                className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-[12px] text-[var(--fg-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <MessageSquarePlus className="h-3.5 w-3.5 text-[var(--accent)]" />
                  New conversation
                </span>
                <Kbd>^N</Kbd>
              </button>
              {matchingWorkspaces.map((w) => {
                const Icon = w.icon
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => {
                      onClose()
                      setSection(w.id)
                    }}
                    className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-[12px] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Icon className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                      {w.label}
                    </span>
                    <Kbd>^{w.shortcut}</Kbd>
                  </button>
                )
              })}
            </div>
          </div>

          {matchingConvs.length > 0 && (
            <div>
              <div className="mb-1 px-1 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                Conversations
              </div>
              <div className="space-y-0.5">
                {matchingConvs.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onClose()
                      void openConversation(c.id)
                      setSection('chat')
                    }}
                    className="flex w-full flex-col rounded-[6px] px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <span className="truncate text-[12px] font-medium text-[var(--fg-primary)]">
                      {c.title}
                    </span>
                    {c.lastMessagePreview && (
                      <span className="truncate text-[11px] text-[var(--fg-muted)]">
                        {c.lastMessagePreview}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
