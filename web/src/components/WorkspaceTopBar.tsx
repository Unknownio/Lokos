'use client'

import clsx from 'clsx'
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  CheckCircle2,
  ChevronRight,
  Columns2,
  Cpu,
  FileText,
  FolderPlus,
  Gauge,
  Globe,
  LayoutDashboard,
  Library,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sun,
  User,
  X
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  ActivityEventItem,
  AgentProfileItem,
  ConversationItem,
  DocumentItem,
  FolderItem,
  ThemeMode
} from '@/lib/client-vault'
import type { CloudModelDTO } from '@/lib/provider-types'
import { formatRelativeTime, type ProviderFamilyOverviewCard } from '@/lib/workspace-analytics'
import { ProviderLogo } from './ProviderLogo'
import type { ActiveWorkspaceView } from './WorkspaceSidebar'

export interface WorkspaceNotificationAlert {
  id: string
  severity: 'warning' | 'error' | 'info'
  title: string
  detail: string
  actionLabel?: string
  onAction?: () => void
  ts: number
}

const VIEW_TITLES: Record<ActiveWorkspaceView, { section: string; title: string }> = {
  dashboard: { section: 'Workspace', title: 'Dashboard' },
  chat: { section: 'Conversations', title: 'Chat' },
  conversations: { section: 'Conversations', title: 'All Conversations' },
  pinned: { section: 'Conversations', title: 'Pinned Conversations' },
  projects: { section: 'Workspace', title: 'Projects & Workspaces' },
  compare: { section: 'Platform', title: 'Model Comparison' },
  agents: { section: 'Platform', title: 'AI Agents' },
  documents: { section: 'Platform', title: 'Documents' },
  memory: { section: 'Platform', title: 'Cross-Model Memory' },
  analytics: { section: 'Platform', title: 'Usage Analytics' },
  models: { section: 'Platform', title: 'Model Library' },
  settings: { section: 'Account', title: 'Settings' }
}

export function WorkspaceTopBar({
  activeView,
  subTitle,
  ephemeralBadge,
  livePerfText,
  nerdMode,
  syncing,
  theme,
  username,
  userEmail,
  avatarDataUrl,
  providerCards,
  recentActivity,
  onOpenMobileSidebar,
  onNavigateView,
  onOpenGlobalSearch,
  onNewChat,
  onNewComparison,
  onNewAgent,
  onUploadDocument,
  onNewProject,
  onAddProvider,
  onToggleTheme,
  onToggleNerdMode,
  onSyncWorkspace,
  onOpenAccountSettings,
  onOpenProvidersSettings,
  onLogout
}: {
  activeView: ActiveWorkspaceView
  subTitle?: string | null
  ephemeralBadge?: boolean
  livePerfText?: string | null
  nerdMode: boolean
  syncing: boolean
  theme: ThemeMode
  username: string
  userEmail?: string | null
  avatarDataUrl?: string | null
  providerCards: ProviderFamilyOverviewCard[]
  recentActivity: ActivityEventItem[]
  onOpenMobileSidebar: () => void
  onNavigateView: (view: ActiveWorkspaceView) => void
  onOpenGlobalSearch: () => void
  onNewChat: () => void
  onNewComparison: () => void
  onNewAgent: () => void
  onUploadDocument: () => void
  onNewProject: () => void
  onAddProvider: () => void
  onToggleTheme: () => void
  onToggleNerdMode: () => void
  onSyncWorkspace: () => void
  onOpenAccountSettings: () => void
  onOpenProvidersSettings: () => void
  onLogout: () => void
}) {
  const [quickCreateOpen, setQuickCreateOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [dismissedNotifTs, setDismissedNotifTs] = useState<number>(() => {
    if (typeof window === 'undefined') return 0
    return Number(window.localStorage.getItem('lokos_notif_read_ts') || '0')
  })

  const viewMeta = VIEW_TITLES[activeView] ?? VIEW_TITLES.dashboard

  const alerts = useMemo<WorkspaceNotificationAlert[]>(() => {
    const list: WorkspaceNotificationAlert[] = []
    for (const card of providerCards) {
      if (card.status === 'auth_required' && card.primaryProvider) {
        list.push({
          id: `prov_auth_${card.kind}`,
          severity: 'warning',
          title: `${card.label}: Authentication required`,
          detail: 'Add an API key in Models & Providers to enable model discovery.',
          actionLabel: 'Configure',
          onAction: onOpenProvidersSettings,
          ts: card.primaryProvider.updatedAt
        })
      } else if (card.status === 'error') {
        list.push({
          id: `prov_err_${card.kind}`,
          severity: 'error',
          title: `${card.label}: Connection error`,
          detail: card.errorDetail || 'Endpoint did not respond during the last check.',
          actionLabel: 'Inspect',
          onAction: onOpenProvidersSettings,
          ts: card.lastCheckedAt ?? Date.now()
        })
      }
    }
    for (const act of recentActivity.slice(0, 6)) {
      list.push({
        id: `act_${act.id}`,
        severity: 'info',
        title: act.title,
        detail: act.detail || 'Workspace activity recorded',
        ts: act.createdAt
      })
    }
    return list
  }, [onOpenProvidersSettings, providerCards, recentActivity])

  const unreadCount = useMemo(
    () =>
      alerts.filter(
        (a) => a.severity !== 'info' || a.ts > dismissedNotifTs
      ).length,
    [alerts, dismissedNotifTs]
  )

  const markAllRead = () => {
    const now = Date.now()
    setDismissedNotifTs(now)
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('lokos_notif_read_ts', String(now))
    }
  }

  const isDark =
    theme === 'dark' ||
    (theme === 'system' &&
      typeof document !== 'undefined' &&
      document.documentElement.dataset.theme !== 'light')

  return (
    <header className="safe-top relative z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/92 px-3 backdrop-blur-md sm:px-5">
      {/* Left: Mobile drawer trigger + Breadcrumbs & Current Page Title */}
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          aria-label="Open navigation"
          onClick={onOpenMobileSidebar}
          className="rounded p-1.5 text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] md:hidden cursor-pointer"
        >
          <Menu className="h-4.5 w-4.5" />
        </button>

        <nav
          aria-label="Breadcrumb"
          className="flex min-w-0 items-center gap-1.5 text-[12.5px]"
        >
          <button
            type="button"
            onClick={() => onNavigateView('dashboard')}
            className="hidden text-[var(--fg-muted)] transition-colors hover:text-[var(--fg-primary)] sm:inline cursor-pointer"
          >
            @{username}
          </button>
          <ChevronRight className="hidden h-3.25 w-3.25 shrink-0 text-[var(--fg-muted)] sm:inline" />
          <span className="hidden text-[var(--fg-muted)] lg:inline">{viewMeta.section}</span>
          <ChevronRight className="hidden h-3.25 w-3.25 shrink-0 text-[var(--fg-muted)] lg:inline" />
          <h1 className="truncate text-[13.5px] font-semibold tracking-tight text-[var(--fg-primary)]">
            {subTitle || viewMeta.title}
          </h1>
        </nav>

        {ephemeralBadge && (
          <span className="rounded border border-[var(--warn)]/35 bg-[var(--warn-soft)] px-1.5 py-0.25 text-[10.5px] text-[var(--warn)]">
            Ephemeral
          </span>
        )}
      </div>

      {/* Center / Right: Global Search, Quick Create, Notifications, Theme, User Menu */}
      <div className="flex items-center gap-1.5">
        {livePerfText && nerdMode && (
          <span className="hidden font-mono text-[11px] text-[var(--fg-muted)] xl:inline">
            {livePerfText}
          </span>
        )}

        {/* Global Search Trigger (⌘K) */}
        <button
          type="button"
          onClick={onOpenGlobalSearch}
          title="Global workspace search (⌘K)"
          className="flex h-7.5 items-center gap-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 px-2.5 text-[12px] text-[var(--fg-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)] sm:w-52 md:w-60 cursor-pointer"
          style={{ borderRadius: 'var(--radius-sm)' }}
        >
          <Search className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden flex-1 truncate text-left sm:inline">Search workspace…</span>
          <kbd className="hidden rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.25 py-0.25 font-mono text-[10px] text-[var(--fg-muted)] sm:inline">
            ⌘K
          </kbd>
        </button>

        {/* Quick-Create Dropdown (+) */}
        <div className="relative">
          <button
            type="button"
            title="Quick create"
            aria-label="Quick create"
            onClick={() => {
              setNotifOpen(false)
              setProfileOpen(false)
              setQuickCreateOpen((v) => !v)
            }}
            className="inline-flex h-7.5 items-center gap-1 bg-[var(--accent)] px-2.25 text-[12px] font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] cursor-pointer"
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Create</span>
          </button>

          {quickCreateOpen && (
            <div
              onMouseLeave={() => setQuickCreateOpen(false)}
              className="absolute top-full right-0 z-50 mt-1.5 w-52 border border-[var(--border-strong)] bg-[var(--bg-popover)] p-1.5 text-[12px]"
              style={{
                borderRadius: 'var(--radius-md)',
                boxShadow: 'var(--shadow-popover)'
              }}
            >
              <div className="px-2 py-1 text-[10px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                Quick Create
              </div>
              <button
                type="button"
                onClick={() => {
                  setQuickCreateOpen(false)
                  onNewChat()
                }}
                className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <MessageSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
                  New Conversation
                </span>
                <kbd className="font-mono text-[10px] text-[var(--fg-muted)]">⌘N</kbd>
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickCreateOpen(false)
                  onNewComparison()
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <Columns2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                Compare Models
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickCreateOpen(false)
                  onNewAgent()
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <Bot className="h-3.5 w-3.5 text-[var(--accent)]" />
                Create AI Agent
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickCreateOpen(false)
                  onUploadDocument()
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5 text-[var(--accent)]" />
                New Document
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickCreateOpen(false)
                  onNewProject()
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <FolderPlus className="h-3.5 w-3.5 text-[var(--accent)]" />
                New Project Folder
              </button>
              <div className="my-1 border-t border-[var(--border-hairline)]" />
              <button
                type="button"
                onClick={() => {
                  setQuickCreateOpen(false)
                  onAddProvider()
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <Cpu className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
                Connect AI Provider
              </button>
            </div>
          )}
        </div>

        {/* Nerd Mode Quick Toggle */}
        <button
          type="button"
          onClick={onToggleNerdMode}
          title="Toggle Nerd Mode engineering telemetry (⌘/)"
          className={clsx(
            'hidden h-7.5 items-center gap-1 border px-2 text-[11.5px] transition-colors sm:inline-flex cursor-pointer',
            nerdMode
              ? 'border-[var(--accent)]/45 bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
              : 'border-[var(--border-hairline)] text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-secondary)]'
          )}
          style={{ borderRadius: 'var(--radius-sm)' }}
        >
          <Gauge className="h-3.25 w-3.25" />
          <span className="hidden md:inline">Nerd</span>
        </button>

        {/* Notifications Popover */}
        <div className="relative">
          <button
            type="button"
            title="Notifications"
            aria-label="Notifications"
            onClick={() => {
              setQuickCreateOpen(false)
              setProfileOpen(false)
              setNotifOpen((v) => !v)
            }}
            className="relative flex h-7.5 w-7.5 items-center justify-center rounded text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <Bell className="h-3.75 w-3.75" />
            {unreadCount > 0 && (
              <span className="absolute top-1 right-1 h-1.75 w-1.75 rounded-full bg-[var(--accent)]" />
            )}
          </button>

          {notifOpen && (
            <div
              onMouseLeave={() => setNotifOpen(false)}
              className="absolute top-full right-0 z-50 mt-1.5 w-80 border border-[var(--border-strong)] bg-[var(--bg-popover)] p-2 text-[12px]"
              style={{
                borderRadius: 'var(--radius-md)',
                boxShadow: 'var(--shadow-popover)'
              }}
            >
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-2 pb-1.5">
                <span className="font-semibold text-[var(--fg-primary)]">Notifications</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onSyncWorkspace}
                    title="Sync workspace"
                    className="rounded p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    <RefreshCw className={clsx('h-3 w-3', syncing && 'animate-spin')} />
                  </button>
                  {alerts.length > 0 && (
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      Mark read
                    </button>
                  )}
                </div>
              </div>

              {alerts.length === 0 ? (
                <div className="px-3 py-6 text-center text-[12px] text-[var(--fg-muted)]">
                  <CheckCircle2 className="mx-auto mb-1.5 h-5 w-5 text-[var(--ok)] opacity-80" />
                  All systems healthy. No new alerts.
                </div>
              ) : (
                <div className="mt-1 max-h-72 space-y-1 overflow-y-auto">
                  {alerts.map((a) => (
                    <div
                      key={a.id}
                      className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]/65 px-2.5 py-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-medium text-[var(--fg-primary)]">
                          {a.severity !== 'info' && (
                            <AlertTriangle
                              className={clsx(
                                'h-3.25 w-3.25 shrink-0',
                                a.severity === 'error'
                                  ? 'text-[var(--danger)]'
                                  : 'text-[var(--warn)]'
                              )}
                            />
                          )}
                          <span className="line-clamp-1">{a.title}</span>
                        </div>
                        <span className="shrink-0 text-[10px] text-[var(--fg-muted)]">
                          {formatRelativeTime(a.ts)}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--fg-muted)]">
                        {a.detail}
                      </p>
                      {a.actionLabel && a.onAction && (
                        <button
                          type="button"
                          onClick={() => {
                            setNotifOpen(false)
                            a.onAction?.()
                          }}
                          className="mt-1.5 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                        >
                          {a.actionLabel} →
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Theme Toggle */}
        <button
          type="button"
          onClick={onToggleTheme}
          title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label="Toggle theme"
          className="flex h-7.5 w-7.5 items-center justify-center rounded text-[var(--fg-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
        >
          {isDark ? <Sun className="h-3.75 w-3.75" /> : <Moon className="h-3.75 w-3.75" />}
        </button>

        {/* User Profile Menu */}
        <div className="relative">
          <button
            type="button"
            title={`@${username}`}
            onClick={() => {
              setQuickCreateOpen(false)
              setNotifOpen(false)
              setProfileOpen((v) => !v)
            }}
            className="flex h-7.5 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] pr-2 pl-1 text-[12px] transition-colors hover:border-[var(--border-strong)] cursor-pointer"
          >
            {avatarDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={avatarDataUrl}
                alt={`@${username}`}
                className="h-5.5 w-5.5 rounded-full object-cover"
              />
            ) : (
              <span className="flex h-5.5 w-5.5 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[10.5px] font-semibold uppercase text-[var(--accent)]">
                {(username[0] ?? 'U').toUpperCase()}
              </span>
            )}
            <span className="hidden max-w-[100px] truncate font-medium text-[var(--fg-primary)] md:inline">
              @{username}
            </span>
          </button>

          {profileOpen && (
            <div
              onMouseLeave={() => setProfileOpen(false)}
              className="absolute top-full right-0 z-50 mt-1.5 w-56 border border-[var(--border-strong)] bg-[var(--bg-popover)] p-1.5 text-[12px]"
              style={{
                borderRadius: 'var(--radius-md)',
                boxShadow: 'var(--shadow-popover)'
              }}
            >
              <div className="border-b border-[var(--border-hairline)] px-2.5 py-2">
                <div className="truncate font-semibold text-[var(--fg-primary)]">@{username}</div>
                {userEmail && (
                  <div className="truncate text-[11px] text-[var(--fg-muted)]">{userEmail}</div>
                )}
              </div>

              <div className="mt-1 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false)
                    onNavigateView('dashboard')
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                >
                  <LayoutDashboard className="h-3.5 w-3.5" />
                  Dashboard
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false)
                    onOpenAccountSettings()
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                >
                  <User className="h-3.5 w-3.5" />
                  Account Profile
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false)
                    onOpenProvidersSettings()
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                >
                  <Cpu className="h-3.5 w-3.5" />
                  Models &amp; Providers
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false)
                    onNavigateView('analytics')
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                  Usage Analytics
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false)
                    onNavigateView('settings')
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Preferences
                </button>
                <Link
                  href="/?preview=1"
                  onClick={() => setProfileOpen(false)}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]"
                >
                  <Globe className="h-3.5 w-3.5" />
                  Product Home
                </Link>
              </div>

              <div className="mt-1 border-t border-[var(--border-hairline)] pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setProfileOpen(false)
                    onLogout()
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}

/* ==================== Raycast-Inspired Global Search & Command Palette (⌘K) ==================== */

export function GlobalSearchPalette({
  open,
  conversations,
  folders,
  models,
  agents,
  documents,
  onClose,
  onNavigateView,
  onNewChat,
  onSelectConversation,
  onStartChatWithModel,
  onStartChatWithAgent,
  onOpenDocument,
  onOpenProvidersSettings
}: {
  open: boolean
  conversations: ConversationItem[]
  folders: FolderItem[]
  models: CloudModelDTO[]
  agents: AgentProfileItem[]
  documents: DocumentItem[]
  onClose: () => void
  onNavigateView: (view: ActiveWorkspaceView) => void
  onNewChat: () => void
  onSelectConversation: (id: string) => void
  onStartChatWithModel: (providerId: string, modelId: string) => void
  onStartChatWithAgent: (agent: AgentProfileItem) => void
  onOpenDocument: (doc: DocumentItem) => void
  onOpenProvidersSettings: () => void
}) {
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setSelectedIndex(0)
    const t = window.setTimeout(() => inputRef.current?.focus(), 20)
    return () => window.clearTimeout(t)
  }, [open])

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase()
    const items: {
      id: string
      group: string
      title: string
      subtitle?: string
      icon: React.ReactNode
      onSelect: () => void
    }[] = []

    const navCommands: {
      id: string
      title: string
      subtitle: string
      icon: React.ReactNode
      run: () => void
    }[] = [
      {
        id: 'cmd_new_chat',
        title: 'Start a New Conversation',
        subtitle: 'Quick Action · ⌘N',
        icon: <Plus className="h-3.75 w-3.75 text-[var(--accent)]" />,
        run: onNewChat
      },
      {
        id: 'cmd_dashboard',
        title: 'Go to Dashboard',
        subtitle: 'Workspace Overview',
        icon: <LayoutDashboard className="h-3.75 w-3.75 text-[var(--fg-secondary)]" />,
        run: () => onNavigateView('dashboard')
      },
      {
        id: 'cmd_compare',
        title: 'Compare AI Models Side-by-Side',
        subtitle: 'Model Comparison Arena',
        icon: <Columns2 className="h-3.75 w-3.75 text-[var(--fg-secondary)]" />,
        run: () => onNavigateView('compare')
      },
      {
        id: 'cmd_agents',
        title: 'Open AI Agents',
        subtitle: 'Custom Assistants & Workflows',
        icon: <Bot className="h-3.75 w-3.75 text-[var(--fg-secondary)]" />,
        run: () => onNavigateView('agents')
      },
      {
        id: 'cmd_models',
        title: 'Browse Model Library',
        subtitle: 'Cloud & Local Models',
        icon: <Library className="h-3.75 w-3.75 text-[var(--fg-secondary)]" />,
        run: () => onNavigateView('models')
      },
      {
        id: 'cmd_analytics',
        title: 'Open Usage Analytics',
        subtitle: 'Tokens, Cost & Latency Trends',
        icon: <BarChart3 className="h-3.75 w-3.75 text-[var(--fg-secondary)]" />,
        run: () => onNavigateView('analytics')
      },
      {
        id: 'cmd_providers',
        title: 'Configure AI Providers',
        subtitle: 'OpenAI, Gemini, Anthropic, OpenRouter, Ollama, LM Studio',
        icon: <Cpu className="h-3.75 w-3.75 text-[var(--fg-secondary)]" />,
        run: onOpenProvidersSettings
      }
    ]

    for (const cmd of navCommands) {
      if (
        !q ||
        cmd.title.toLowerCase().includes(q) ||
        cmd.subtitle.toLowerCase().includes(q)
      ) {
        items.push({
          id: cmd.id,
          group: 'Commands & Navigation',
          title: cmd.title,
          subtitle: cmd.subtitle,
          icon: cmd.icon,
          onSelect: cmd.run
        })
      }
    }

    for (const c of conversations.filter((x) => !x.archived).slice(0, q ? 25 : 6)) {
      if (!q || c.title.toLowerCase().includes(q) || (c.modelId ?? '').toLowerCase().includes(q)) {
        items.push({
          id: `conv_${c.id}`,
          group: 'Conversations',
          title: c.title,
          subtitle: `${c.modelId || 'Chat'} · ${formatRelativeTime(c.updatedAt)}`,
          icon: <MessageSquare className="h-3.75 w-3.75 text-[var(--fg-muted)]" />,
          onSelect: () => onSelectConversation(c.id)
        })
      }
    }

    for (const a of agents) {
      if (!q || a.name.toLowerCase().includes(q) || a.role.toLowerCase().includes(q)) {
        items.push({
          id: `agent_${a.id}`,
          group: 'AI Agents',
          title: a.name,
          subtitle: a.role,
          icon: <Bot className="h-3.75 w-3.75 text-[var(--accent)]" />,
          onSelect: () => onStartChatWithAgent(a)
        })
      }
    }

    for (const m of models.slice(0, q ? 30 : 6)) {
      if (
        !q ||
        m.displayName.toLowerCase().includes(q) ||
        m.modelId.toLowerCase().includes(q) ||
        m.providerName.toLowerCase().includes(q)
      ) {
        items.push({
          id: `mdl_${m.providerId}_${m.modelId}`,
          group: 'Models',
          title: m.displayName,
          subtitle: `${m.providerName} · ${m.locality === 'local' ? 'Local' : 'Cloud'}`,
          icon: <ProviderLogo kind={m.providerKind} className="h-3.75 w-3.75" />,
          onSelect: () => onStartChatWithModel(m.providerId, m.modelId)
        })
      }
    }

    for (const d of documents.slice(0, q ? 15 : 4)) {
      if (!q || d.name.toLowerCase().includes(q)) {
        items.push({
          id: `doc_${d.id}`,
          group: 'Documents',
          title: d.name,
          subtitle: `${d.content.length.toLocaleString()} chars`,
          icon: <FileText className="h-3.75 w-3.75 text-[var(--fg-muted)]" />,
          onSelect: () => onOpenDocument(d)
        })
      }
    }

    for (const f of folders) {
      if (q && f.name.toLowerCase().includes(q)) {
        items.push({
          id: `fld_${f.id}`,
          group: 'Projects',
          title: f.name,
          subtitle: 'Project Workspace',
          icon: <FolderPlus className="h-3.75 w-3.75 text-[var(--accent)]" />,
          onSelect: () => onNavigateView('projects')
        })
      }
    }

    return items.slice(0, 24)
  }, [
    agents,
    conversations,
    documents,
    folders,
    models,
    onNavigateView,
    onNewChat,
    onOpenDocument,
    onOpenProvidersSettings,
    onSelectConversation,
    onStartChatWithAgent,
    onStartChatWithModel,
    query
  ])

  useEffect(() => {
    setSelectedIndex(0)
  }, [query])

  if (!open) return null

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh] backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            onClose()
          } else if (e.key === 'ArrowDown') {
            e.preventDefault()
            setSelectedIndex((i) => (entries.length ? (i + 1) % entries.length : 0))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setSelectedIndex((i) =>
              entries.length ? (i - 1 + entries.length) % entries.length : 0
            )
          } else if (e.key === 'Enter' && entries[selectedIndex]) {
            e.preventDefault()
            const chosen = entries[selectedIndex]!
            onClose()
            chosen.onSelect()
          }
        }}
        className="w-full max-w-xl overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-popover)]"
        style={{
          borderRadius: 'var(--radius-xl)',
          boxShadow: 'var(--shadow-popover)'
        }}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations, models, agents, documents, or run a command…"
            className="w-full bg-transparent text-[13.5px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-1.5">
          {entries.length === 0 ? (
            <div className="py-10 text-center text-[12.5px] text-[var(--fg-muted)]">
              No matching commands, conversations, or models for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            entries.map((entry, idx) => {
              const prevGroup = idx > 0 ? entries[idx - 1]?.group : null
              const showGroup = entry.group !== prevGroup
              const active = idx === selectedIndex
              return (
                <div key={entry.id}>
                  {showGroup && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                      {entry.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => {
                      onClose()
                      entry.onSelect()
                    }}
                    className={clsx(
                      'flex w-full items-center justify-between gap-3 px-2.5 py-2 text-left text-[12.5px] transition-colors cursor-pointer',
                      active
                        ? 'bg-[var(--bg-active)] text-[var(--fg-primary)]'
                        : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)]'
                    )}
                    style={{ borderRadius: 'var(--radius-sm)' }}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="shrink-0">{entry.icon}</span>
                      <span className="truncate font-medium">{entry.title}</span>
                    </span>
                    {entry.subtitle && (
                      <span className="shrink-0 truncate text-[11px] text-[var(--fg-muted)]">
                        {entry.subtitle}
                      </span>
                    )}
                  </button>
                </div>
              )
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/50 px-3.5 py-1.75 text-[11px] text-[var(--fg-muted)]">
          <span>↑↓ Navigate · ↵ Open · Esc Close</span>
          <span>Lokos Command Center</span>
        </div>
      </div>
    </div>
  )
}
