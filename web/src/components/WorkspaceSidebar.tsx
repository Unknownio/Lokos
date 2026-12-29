'use client'

import clsx from 'clsx'
import {
  Archive,
  BarChart3,
  Bot,
  Brain,
  ChevronDown,
  ChevronRight,
  Columns2,
  Cpu,
  Edit3,
  FileText,
  Folder,
  FolderKanban,
  FolderPlus,
  Globe,
  LayoutDashboard,
  Library,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Plus,
  Search,
  Settings,
  Trash2,
  User,
  X
} from 'lucide-react'
import Link from 'next/link'
import { useMemo, useRef, useState } from 'react'
import type { ConversationItem, FolderItem } from '@/lib/client-vault'
import { LokosLogo } from './ProviderLogo'

export type ActiveWorkspaceView =
  | 'dashboard'
  | 'chat'
  | 'conversations'
  | 'pinned'
  | 'projects'
  | 'compare'
  | 'agents'
  | 'documents'
  | 'memory'
  | 'analytics'
  | 'models'
  | 'settings'

export function WorkspaceSidebar({
  open,
  mobileOpen,
  width,
  activeView,
  conversations,
  folders,
  documentsCount = 0,
  modelsCount = 0,
  activeConvId,
  username,
  userEmail,
  avatarDataUrl,
  usedBytes,
  quotaBytes,
  nerdMode,
  labels,
  onToggleCollapse,
  onCloseMobile,
  onResizeWidth,
  onNewChat,
  onSelectConversation,
  onPinConversation,
  onArchiveConversation,
  onMoveConversationToFolder,
  onRenameConversation,
  onDeleteConversation,
  onCreateFolder,
  onDeleteFolder,
  onSelectView,
  onOpenAccountSettings,
  onOpenProvidersSettings,
  onLogout,
  searchInputRef
}: {
  open: boolean
  mobileOpen: boolean
  width: number
  activeView: ActiveWorkspaceView
  conversations: ConversationItem[]
  folders: FolderItem[]
  documentsCount?: number
  modelsCount?: number
  activeConvId: string | null
  username: string
  userEmail?: string | null
  avatarDataUrl?: string | null
  usedBytes: number
  quotaBytes: number
  nerdMode: boolean
  labels: {
    newChat: string
    searchPlaceholder: string
    pinned: string
    projects: string
    recent: string
    documents: string
    memory: string
    settings: string
  }
  onToggleCollapse: () => void
  onCloseMobile: () => void
  onResizeWidth: (nextWidth: number) => void
  onNewChat: () => void
  onSelectConversation: (id: string) => void
  onPinConversation: (id: string, pinned: boolean) => void
  onArchiveConversation?: (id: string, archived: boolean) => void
  onMoveConversationToFolder: (id: string, folderId: string | null) => void
  onRenameConversation: (id: string, title: string) => void
  onDeleteConversation: (id: string) => void
  onCreateFolder: (name: string) => void
  onDeleteFolder: (id: string) => void
  onSelectView: (view: ActiveWorkspaceView) => void
  onOpenAccountSettings: () => void
  onOpenProvidersSettings: () => void
  onLogout: () => void
  searchInputRef?: React.RefObject<HTMLInputElement | null>
}) {
  const [search, setSearch] = useState('')
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({})
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [menuConvId, setMenuConvId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const draggingRef = useRef(false)

  const nonArchivedConvs = useMemo(
    () => conversations.filter((c) => !c.archived),
    [conversations]
  )

  const filteredConvs = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return nonArchivedConvs
    return nonArchivedConvs.filter((c) => c.title.toLowerCase().includes(q))
  }, [nonArchivedConvs, search])

  const pinnedCount = useMemo(
    () => nonArchivedConvs.filter((c) => c.pinned).length,
    [nonArchivedConvs]
  )

  const recentThreads = useMemo(() => filteredConvs.slice(0, 12), [filteredConvs])

  const navItems: {
    id: ActiveWorkspaceView
    label: string
    shortcut?: string
    badge?: number | string
    icon: React.ComponentType<{ className?: string }>
    group: 'workspace' | 'capabilities'
  }[] = useMemo(
    () => [
      {
        id: 'dashboard',
        label: 'Dashboard',
        icon: LayoutDashboard,
        group: 'workspace'
      },
      {
        id: 'conversations',
        label: 'All Conversations',
        badge: nonArchivedConvs.length || undefined,
        icon: MessageSquare,
        group: 'workspace'
      },
      {
        id: 'pinned',
        label: 'Pinned Conversations',
        badge: pinnedCount || undefined,
        icon: Pin,
        group: 'workspace'
      },
      {
        id: 'projects',
        label: 'Projects / Workspaces',
        badge: folders.length || undefined,
        icon: FolderKanban,
        group: 'workspace'
      },
      {
        id: 'compare',
        label: 'Model Comparison',
        icon: Columns2,
        group: 'capabilities'
      },
      {
        id: 'documents',
        label: labels.documents,
        badge: documentsCount || undefined,
        icon: FileText,
        group: 'capabilities'
      },
      {
        id: 'analytics',
        label: 'Analytics',
        icon: BarChart3,
        group: 'capabilities'
      },
      {
        id: 'models',
        label: 'Model Library',
        badge: modelsCount || undefined,
        icon: Library,
        group: 'capabilities'
      },
      {
        id: 'memory',
        label: labels.memory,
        icon: Brain,
        group: 'capabilities'
      },
      {
        id: 'agents',
        label: 'AI Agents',
        badge: 'APP',
        icon: Bot,
        group: 'capabilities'
      }
    ],
    [
      documentsCount,
      folders.length,
      labels.documents,
      labels.memory,
      modelsCount,
      nonArchivedConvs.length,
      pinnedCount
    ]
  )

  const filteredNavItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return navItems
    return navItems.filter((item) => item.label.toLowerCase().includes(q))
  }, [navItems, search])

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault()
    draggingRef.current = true
    const startX = e.clientX
    const startW = width
    const onMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return
      const next = Math.min(380, Math.max(228, startW + (ev.clientX - startX)))
      onResizeWidth(next)
    }
    const onUp = () => {
      draggingRef.current = false
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const renderConvRow = (c: ConversationItem) => {
    const active = activeView === 'chat' && c.id === activeConvId
    const isRenaming = renamingId === c.id
    const menuOpen = menuConvId === c.id

    return (
      <div
        key={c.id}
        className={clsx(
          'group relative flex items-center justify-between gap-1 px-2 text-[12px] transition-colors',
          active
            ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
            : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
        )}
        style={{
          borderRadius: 'var(--radius-sm)',
          paddingTop: 'var(--row-py)',
          paddingBottom: 'var(--row-py)'
        }}
      >
        {isRenaming ? (
          <input
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => {
              if (renameDraft.trim()) onRenameConversation(c.id, renameDraft.trim())
              setRenamingId(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (renameDraft.trim()) onRenameConversation(c.id, renameDraft.trim())
                setRenamingId(null)
              } else if (e.key === 'Escape') {
                setRenamingId(null)
              }
            }}
            autoFocus
            className="w-full rounded border border-[var(--accent)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[12px] text-[var(--fg-primary)] outline-none"
          />
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                onSelectConversation(c.id)
                onCloseMobile()
              }}
              className="flex min-w-0 flex-1 items-center gap-1.75 truncate text-left cursor-pointer"
            >
              {c.pinned && <Pin className="h-3 w-3 shrink-0 text-[var(--accent)]" />}
              <span className="truncate">{c.title}</span>
            </button>

            <button
              type="button"
              aria-label="Conversation actions"
              onClick={(e) => {
                e.stopPropagation()
                setConfirmDeleteId(null)
                setMenuConvId(menuOpen ? null : c.id)
              }}
              className={clsx(
                'rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--bg-active)] hover:text-[var(--fg-primary)] cursor-pointer',
                menuOpen ? 'inline-flex' : 'hidden group-hover:inline-flex'
              )}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>
          </>
        )}

        {menuOpen && (
          <div
            onMouseLeave={() => {
              setMenuConvId(null)
              setConfirmDeleteId(null)
            }}
            className="absolute top-full right-1 z-50 mt-1 w-46 border border-[var(--border-strong)] bg-[var(--bg-popover)] p-1 text-[12px]"
            style={{
              borderRadius: 'var(--radius-md)',
              boxShadow: 'var(--shadow-popover)'
            }}
          >
            <button
              type="button"
              onClick={() => {
                onPinConversation(c.id, !c.pinned)
                setMenuConvId(null)
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              <Pin className="h-3.25 w-3.25" />
              {c.pinned ? 'Unpin' : 'Pin conversation'}
            </button>
            <button
              type="button"
              onClick={() => {
                setRenameDraft(c.title)
                setRenamingId(c.id)
                setMenuConvId(null)
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              <Edit3 className="h-3.25 w-3.25" />
              Rename
            </button>

            {onArchiveConversation && (
              <button
                type="button"
                onClick={() => {
                  onArchiveConversation(c.id, !c.archived)
                  setMenuConvId(null)
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <Archive className="h-3.25 w-3.25" />
                {c.archived ? 'Unarchive' : 'Archive'}
              </button>
            )}

            {folders.length > 0 && (
              <div className="my-1 border-t border-[var(--border-hairline)] pt-1">
                <div className="px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                  Move to project
                </div>
                {c.folderId && (
                  <button
                    type="button"
                    onClick={() => {
                      onMoveConversationToFolder(c.id, null)
                      setMenuConvId(null)
                    }}
                    className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11.5px] text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    Remove from project
                  </button>
                )}
                {folders.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      onMoveConversationToFolder(c.id, f.id)
                      setExpandedFolders((prev) => ({ ...prev, [f.id]: true }))
                      setMenuConvId(null)
                    }}
                    className="flex w-full items-center gap-2 truncate rounded px-2 py-1 text-left text-[11.5px] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    <Folder className="h-3 w-3 shrink-0" />
                    <span className="truncate">{f.name}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="mt-1 border-t border-[var(--border-hairline)] pt-1">
              {confirmDeleteId === c.id ? (
                <div className="flex items-center justify-between gap-1 px-1.5 py-1">
                  <span className="text-[11px] font-medium text-[var(--danger)]">Confirm?</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded px-1.5 py-0.5 text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                    >
                      No
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteConversation(c.id)
                        setConfirmDeleteId(null)
                        setMenuConvId(null)
                      }}
                      className="rounded bg-[var(--danger)] px-2 py-0.5 text-[11px] font-medium text-white cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(c.id)}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                >
                  <Trash2 className="h-3.25 w-3.25" />
                  Delete
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  const renderNavRow = (item: (typeof navItems)[number]) => {
    const Icon = item.icon
    const isActive = activeView === item.id
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          onSelectView(item.id)
          onCloseMobile()
        }}
        className={clsx(
          'group relative flex w-full items-center justify-between gap-2 px-2.25 py-1.5 text-[12.5px] transition-colors cursor-pointer',
          isActive
            ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
            : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
        )}
        style={{ borderRadius: 'var(--radius-sm)' }}
      >
        {isActive && (
          <span className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-r bg-[var(--accent)]" />
        )}
        <span className="flex min-w-0 items-center gap-2">
          <Icon
            className={clsx(
              'h-3.75 w-3.75 shrink-0',
              isActive
                ? 'text-[var(--accent)]'
                : 'text-[var(--fg-muted)] group-hover:text-[var(--fg-secondary)]'
            )}
          />
          <span className="truncate">{item.label}</span>
        </span>
        {item.badge !== undefined && item.badge !== 0 && (
          <span
            className={clsx(
              'rounded px-1.5 py-0.25 font-mono text-[10px]',
              item.badge === 'APP'
                ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                : 'bg-[var(--bg-surface)] text-[var(--fg-muted)]'
            )}
          >
            {item.badge}
          </span>
        )}
      </button>
    )
  }

  const expandedBody = (
    <div className="flex h-full flex-col select-none bg-[var(--bg-sidebar)]">
      {/* Top Brand + Collapse */}
      <div className="safe-top flex h-12 shrink-0 items-center justify-between px-3">
        <button
          type="button"
          onClick={() => {
            onSelectView('dashboard')
            onCloseMobile()
          }}
          className="flex items-center gap-2 text-left cursor-pointer"
        >
          <LokosLogo className="h-5.5 w-5.5" />
          <div className="flex items-center gap-1.5">
            <span className="text-[14px] font-semibold tracking-tight text-[var(--fg-primary)]">
              Lokos
            </span>
            <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.25 py-0.25 font-mono text-[9.5px] text-[var(--fg-muted)]">
              AI
            </span>
          </div>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Collapse sidebar (⌘B)"
            onClick={onToggleCollapse}
            className="hidden rounded p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] md:inline-flex cursor-pointer"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Close sidebar"
            onClick={onCloseMobile}
            className="rounded p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] md:hidden cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* New Chat & Searchable Navigation / Conversations Filter */}
      <div className="space-y-2 px-2.5 pb-2.5">
        <button
          type="button"
          onClick={() => {
            onNewChat()
            onCloseMobile()
          }}
          className="flex h-8.5 w-full items-center justify-between border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.75 text-[12.5px] font-medium text-[var(--fg-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-active)] cursor-pointer"
          style={{ borderRadius: 'var(--radius-sm)' }}
        >
          <span className="inline-flex items-center gap-2">
            <Plus className="h-3.75 w-3.75 text-[var(--accent)]" />
            {labels.newChat}
          </span>
          <kbd className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.25 py-0.25 font-mono text-[10px] text-[var(--fg-muted)]">
            ⌘N
          </kbd>
        </button>

        <div className="relative">
          <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--fg-muted)]" />
          <input
            ref={searchInputRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter pages & chats…"
            className="h-7.5 w-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-6 pl-8 text-[12px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none focus:border-[var(--accent)]"
            style={{ borderRadius: 'var(--radius-sm)' }}
          />
          {search && (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => setSearch('')}
              className="absolute top-1.75 right-1.75 rounded p-0.5 text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Navigation + Projects + Recent Chats */}
      <div className="flex-1 space-y-4 overflow-y-auto px-2.5 py-1">
        {/* Primary Workspace Section */}
        {filteredNavItems.some((x) => x.group === 'workspace') && (
          <div>
            <div className="mb-1 px-2 text-[10px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
              Workspace
            </div>
            <div className="space-y-0.5">
              {filteredNavItems
                .filter((x) => x.group === 'workspace')
                .map(renderNavRow)}
            </div>
          </div>
        )}

        {/* AI Platform Capabilities Section */}
        {filteredNavItems.some((x) => x.group === 'capabilities') && (
          <div>
            <div className="mb-1 px-2 text-[10px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
              Platform
            </div>
            <div className="space-y-0.5">
              {filteredNavItems
                .filter((x) => x.group === 'capabilities')
                .map(renderNavRow)}
            </div>
          </div>
        )}

        {/* Inline Project Folders */}
        <div>
          <div className="mb-1 flex items-center justify-between px-2">
            <button
              type="button"
              onClick={() => {
                onSelectView('projects')
                onCloseMobile()
              }}
              className="text-[10px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase hover:text-[var(--fg-secondary)] cursor-pointer"
            >
              {labels.projects}
            </button>
            <button
              type="button"
              title="New project workspace"
              onClick={() => setCreatingFolder((v) => !v)}
              className="rounded p-0.5 text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
            >
              <FolderPlus className="h-3.25 w-3.25" />
            </button>
          </div>

          {creatingFolder && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (newFolderName.trim()) {
                  onCreateFolder(newFolderName.trim())
                  setNewFolderName('')
                  setCreatingFolder(false)
                }
              }}
              className="mb-1.5 px-1"
            >
              <input
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Project name…"
                autoFocus
                onBlur={() => {
                  if (!newFolderName.trim()) setCreatingFolder(false)
                }}
                className="h-7 w-full border border-[var(--accent)] bg-[var(--bg-canvas)] px-2 text-[12px] text-[var(--fg-primary)] outline-none"
                style={{ borderRadius: 'var(--radius-sm)' }}
              />
            </form>
          )}

          {folders.length === 0 && !creatingFolder ? (
            <button
              type="button"
              onClick={() => setCreatingFolder(true)}
              className="w-full px-2 py-1 text-left text-[11.5px] text-[var(--fg-muted)] hover:text-[var(--fg-secondary)] cursor-pointer"
            >
              + Create project folder
            </button>
          ) : (
            <div className="space-y-0.5">
              {folders.map((f) => {
                const isExp = expandedFolders[f.id] ?? false
                const inFolder = filteredConvs.filter((c) => c.folderId === f.id)
                return (
                  <div key={f.id}>
                    <div
                      className="group flex items-center justify-between px-2 py-1 text-[12px] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]"
                      style={{ borderRadius: 'var(--radius-sm)' }}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedFolders((prev) => ({ ...prev, [f.id]: !isExp }))
                        }
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
                      >
                        {isExp ? (
                          <ChevronDown className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />
                        ) : (
                          <ChevronRight className="h-3 w-3 shrink-0 text-[var(--fg-muted)]" />
                        )}
                        <Folder className="h-3.25 w-3.25 shrink-0 text-[var(--accent)]" />
                        <span className="truncate font-medium">{f.name}</span>
                        <span className="text-[10.5px] text-[var(--fg-muted)]">
                          {inFolder.length}
                        </span>
                      </button>
                      <button
                        type="button"
                        title="Delete project folder"
                        onClick={() => onDeleteFolder(f.id)}
                        className="hidden rounded p-0.5 text-[var(--fg-muted)] hover:text-[var(--danger)] group-hover:inline-flex cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    {isExp && inFolder.length > 0 && (
                      <div className="ml-3 border-l border-[var(--border-hairline)] pl-1.5">
                        {inFolder.map(renderConvRow)}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Recent Threads Quick Jump */}
        <div>
          <div className="mb-1 flex items-center justify-between px-2">
            <span className="text-[10px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
              {labels.recent}
            </span>
            {nonArchivedConvs.length > 8 && (
              <button
                type="button"
                onClick={() => {
                  onSelectView('conversations')
                  onCloseMobile()
                }}
                className="text-[10.5px] text-[var(--accent)] hover:underline cursor-pointer"
              >
                All
              </button>
            )}
          </div>
          {recentThreads.length === 0 ? (
            <p className="px-2 py-2 text-[11.5px] text-[var(--fg-muted)]">
              No conversations yet.
            </p>
          ) : (
            <div className="space-y-0.5">{recentThreads.map(renderConvRow)}</div>
          )}
        </div>
      </div>

      {/* Bottom Settings & User Account Identity */}
      <div className="safe-bottom shrink-0 space-y-1.5 border-t border-[var(--border-hairline)] p-2.5">
        <button
          type="button"
          onClick={() => {
            onSelectView('settings')
            onCloseMobile()
          }}
          className={clsx(
            'relative flex w-full items-center justify-between px-2.25 py-1.5 text-[12.5px] transition-colors cursor-pointer',
            activeView === 'settings'
              ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
              : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
          )}
          style={{ borderRadius: 'var(--radius-sm)' }}
        >
          {activeView === 'settings' && (
            <span className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-r bg-[var(--accent)]" />
          )}
          <span className="inline-flex items-center gap-2">
            <Settings
              className={clsx(
                'h-3.75 w-3.75',
                activeView === 'settings' ? 'text-[var(--accent)]' : 'text-[var(--fg-muted)]'
              )}
            />
            {labels.settings}
          </span>
          <kbd className="font-mono text-[10px] text-[var(--fg-muted)]">⌘,</kbd>
        </button>

        {/* User Profile Menu & Identity Card */}
        <div className="relative">
          {profileMenuOpen && (
            <div
              onMouseLeave={() => setProfileMenuOpen(false)}
              className="absolute right-0 bottom-full left-0 z-50 mb-1.5 border border-[var(--border-strong)] bg-[var(--bg-popover)] p-1.5 text-[12px]"
              style={{
                borderRadius: 'var(--radius-md)',
                boxShadow: 'var(--shadow-popover)'
              }}
            >
              <div className="border-b border-[var(--border-hairline)] px-2 py-1.5">
                <div className="truncate font-semibold text-[var(--fg-primary)]">@{username}</div>
                {userEmail && (
                  <div className="truncate text-[11px] text-[var(--fg-muted)]">{userEmail}</div>
                )}
              </div>

              <div className="mt-1 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false)
                    onSelectView('dashboard')
                    onCloseMobile()
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                >
                  <LayoutDashboard className="h-3.5 w-3.5" />
                  <span>Workspace Dashboard</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false)
                    onOpenAccountSettings()
                    onCloseMobile()
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                >
                  <User className="h-3.5 w-3.5" />
                  <span>Account Settings</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false)
                    onOpenProvidersSettings()
                    onCloseMobile()
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
                >
                  <Cpu className="h-3.5 w-3.5" />
                  <span>Models &amp; Providers</span>
                </button>
                <Link
                  href="/?preview=1"
                  onClick={() => {
                    setProfileMenuOpen(false)
                    onCloseMobile()
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]"
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>Product Home</span>
                </Link>
              </div>

              <div className="mt-1 border-t border-[var(--border-hairline)] pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false)
                    onLogout()
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          )}

          <div
            className="flex items-center justify-between gap-2 border border-[var(--border-hairline)] bg-[var(--bg-surface)]/75 px-2.5 py-2 transition-colors hover:border-[var(--border-subtle)]"
            style={{ borderRadius: 'var(--radius-md)' }}
          >
            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
            >
              {avatarDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={avatarDataUrl}
                  alt={`@${username}`}
                  className="h-7 w-7 shrink-0 rounded-full border border-[var(--border-subtle)] object-cover"
                />
              ) : (
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11.5px] font-semibold uppercase text-[var(--accent)]">
                  {(username[0] ?? 'U').toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[12px] font-medium text-[var(--fg-primary)]">
                    @{username}
                  </span>
                  {nerdMode && (
                    <span className="rounded bg-[var(--accent-soft)] px-1 py-0.25 font-mono text-[9.5px] text-[var(--accent)]">
                      NERD
                    </span>
                  )}
                </div>
                <div className="truncate text-[10.5px] text-[var(--fg-muted)]">
                  {userEmail ||
                    `${(usedBytes / (1024 * 1024)).toFixed(1)}/${Math.round(
                      quotaBytes / (1024 * 1024)
                    )} MB synced`}
                </div>
              </div>
            </button>

            <button
              type="button"
              title="Sign out"
              onClick={onLogout}
              className="rounded p-1.5 text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)] cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )

  /* Collapsed Desktop Icon Rail with instant CSS hover tooltips */
  const collapsedRail = (
    <div className="flex h-full w-[58px] flex-col items-center justify-between bg-[var(--bg-sidebar)] py-2 select-none">
      <div className="flex flex-col items-center gap-1.5">
        <div className="group relative flex h-9 w-9 items-center justify-center">
          <button
            type="button"
            title="Expand sidebar (⌘B)"
            onClick={onToggleCollapse}
            className="flex h-8.5 w-8.5 items-center justify-center rounded-md text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
          <span className="pointer-events-none absolute left-full z-50 ml-2.5 hidden whitespace-nowrap rounded border border-[var(--border-strong)] bg-[var(--bg-popover)] px-2 py-1 text-[11px] font-medium text-[var(--fg-primary)] shadow-lg group-hover:block">
            Expand Sidebar (⌘B)
          </span>
        </div>

        <div className="group relative">
          <button
            type="button"
            title={`${labels.newChat} (⌘N)`}
            onClick={onNewChat}
            className="flex h-8.5 w-8.5 items-center justify-center border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--accent)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-active)] cursor-pointer"
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <Plus className="h-4 w-4" />
          </button>
          <span className="pointer-events-none absolute top-1/2 left-full z-50 ml-2.5 hidden -translate-y-1/2 whitespace-nowrap rounded border border-[var(--border-strong)] bg-[var(--bg-popover)] px-2 py-1 text-[11px] font-medium text-[var(--fg-primary)] shadow-lg group-hover:block">
            {labels.newChat} (⌘N)
          </span>
        </div>

        <div className="my-1 h-px w-6 bg-[var(--border-hairline)]" />

        {navItems.map((item) => {
          const Icon = item.icon
          const isActive = activeView === item.id
          return (
            <div key={item.id} className="group relative">
              <button
                type="button"
                title={item.label}
                onClick={() => onSelectView(item.id)}
                className={clsx(
                  'relative flex h-8.5 w-8.5 items-center justify-center transition-colors cursor-pointer',
                  isActive
                    ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                    : 'text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
                )}
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                {isActive && (
                  <span className="absolute top-1.5 bottom-1.5 -left-1.5 w-0.5 rounded-r bg-[var(--accent)]" />
                )}
                <Icon className="h-4 w-4" />
              </button>
              <span className="pointer-events-none absolute top-1/2 left-full z-50 ml-2.5 hidden -translate-y-1/2 whitespace-nowrap rounded border border-[var(--border-strong)] bg-[var(--bg-popover)] px-2 py-1 text-[11px] font-medium text-[var(--fg-primary)] shadow-lg group-hover:block">
                {item.label}
              </span>
            </div>
          )
        })}
      </div>

      <div className="flex flex-col items-center gap-1.5">
        <div className="group relative">
          <button
            type="button"
            title={`${labels.settings} (⌘,)`}
            onClick={() => onSelectView('settings')}
            className={clsx(
              'flex h-8.5 w-8.5 items-center justify-center transition-colors cursor-pointer',
              activeView === 'settings'
                ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                : 'text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
            )}
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <Settings className="h-4 w-4" />
          </button>
          <span className="pointer-events-none absolute top-1/2 left-full z-50 ml-2.5 hidden -translate-y-1/2 whitespace-nowrap rounded border border-[var(--border-strong)] bg-[var(--bg-popover)] px-2 py-1 text-[11px] font-medium text-[var(--fg-primary)] shadow-lg group-hover:block">
            {labels.settings} (⌘,)
          </span>
        </div>

        <div className="group relative">
          <button
            type="button"
            title={`@${username} · Account Settings`}
            onClick={onOpenAccountSettings}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] cursor-pointer"
          >
            {avatarDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={avatarDataUrl}
                alt={`@${username}`}
                className="h-7 w-7 rounded-full object-cover"
              />
            ) : (
              <span className="text-[11px] font-semibold uppercase text-[var(--accent)]">
                {(username[0] ?? 'U').toUpperCase()}
              </span>
            )}
          </button>
          <span className="pointer-events-none absolute top-1/2 left-full z-50 ml-2.5 hidden -translate-y-1/2 whitespace-nowrap rounded border border-[var(--border-strong)] bg-[var(--bg-popover)] px-2 py-1 text-[11px] font-medium text-[var(--fg-primary)] shadow-lg group-hover:block">
            @{username} · Account
          </span>
        </div>

        <div className="group relative">
          <button
            type="button"
            title="Sign out"
            onClick={onLogout}
            className="flex h-7.5 w-7.5 items-center justify-center rounded text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--danger)] cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
          <span className="pointer-events-none absolute top-1/2 left-full z-50 ml-2.5 hidden -translate-y-1/2 whitespace-nowrap rounded border border-[var(--border-strong)] bg-[var(--bg-popover)] px-2 py-1 text-[11px] font-medium text-[var(--fg-primary)] shadow-lg group-hover:block">
            Sign out
          </span>
        </div>
      </div>
    </div>
  )

  return (
    <>
      {/* Desktop Collapsible + Resizable Sidebar (Expanded or 58px Tooltip Icon Rail) */}
      <aside
        style={{ width: open ? `${width}px` : '58px' }}
        className="relative hidden h-full shrink-0 border-r border-[var(--border-hairline)] transition-[width] duration-200 ease-out md:block"
      >
        {open ? (
          <div style={{ width: `${width}px` }} className="h-full overflow-hidden">
            {expandedBody}
          </div>
        ) : (
          collapsedRail
        )}
        {open && (
          <div
            onMouseDown={startResize}
            title="Drag to resize sidebar"
            className="absolute top-0 right-0 h-full w-1 cursor-col-resize hover:bg-[var(--accent)]/40"
          />
        )}
      </aside>

      {/* Mobile / Tablet Slide-Over Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="h-full w-[284px] max-w-[85vw] border-r border-[var(--border-subtle)] shadow-2xl">
            {expandedBody}
          </div>
          <div
            className="flex-1 bg-black/55 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
        </div>
      )}
    </>
  )
}
