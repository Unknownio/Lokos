'use client'

import clsx from 'clsx'
import {
  Brain,
  ChevronDown,
  ChevronRight,
  Cpu,
  Edit3,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  LogOut,
  MoreHorizontal,
  PanelLeftClose,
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

export type ActiveWorkspaceView = 'chat' | 'documents' | 'memory' | 'settings'

export function WorkspaceSidebar({
  open,
  mobileOpen,
  width,
  activeView,
  conversations,
  folders,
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
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const draggingRef = useRef(false)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return conversations
    return conversations.filter((c) => c.title.toLowerCase().includes(q))
  }, [conversations, search])

  const pinnedList = useMemo(() => filtered.filter((c) => c.pinned), [filtered])
  const unpinnedNoFolder = useMemo(
    () => filtered.filter((c) => !c.pinned && !c.folderId),
    [filtered]
  )

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault()
    draggingRef.current = true
    const startX = e.clientX
    const startW = width
    const onMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return
      const next = Math.min(380, Math.max(220, startW + (ev.clientX - startX)))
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
          'group relative flex items-center justify-between gap-1 px-2 text-[12.5px] transition-colors',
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
            onMouseLeave={() => setMenuConvId(null)}
            className="absolute top-full right-1 z-50 mt-1 w-44 border border-[var(--border-strong)] bg-[var(--bg-popover)] p-1 text-[12px]"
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
              <button
                type="button"
                onClick={() => {
                  onDeleteConversation(c.id)
                  setMenuConvId(null)
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
              >
                <Trash2 className="h-3.25 w-3.25" />
                Delete
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const body = (
    <div className="flex h-full flex-col select-none bg-[var(--bg-sidebar)]">
      {/* Top Brand + Collapse */}
      <div className="safe-top flex h-12 shrink-0 items-center justify-between px-3">
        <button
          type="button"
          onClick={() => {
            onSelectView('chat')
            onCloseMobile()
          }}
          className="flex items-center gap-2 text-left cursor-pointer"
        >
          <LokosLogo className="h-5.5 w-5.5" />
          <span className="text-[14px] font-semibold tracking-tight text-[var(--fg-primary)]">
            Lokos
          </span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Collapse sidebar"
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

      {/* New Chat & Search */}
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
            placeholder={labels.searchPlaceholder}
            className="h-7.5 w-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-2.5 pl-8 text-[12px] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none focus:border-[var(--accent)]"
            style={{ borderRadius: 'var(--radius-sm)' }}
          />
        </div>
      </div>

      {/* Scrollable Conversations, Pinned & Folders */}
      <div className="flex-1 space-y-4 overflow-y-auto px-2.5 py-1">
        {/* Pinned */}
        {pinnedList.length > 0 && (
          <div>
            <div className="mb-1 px-2 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
              {labels.pinned}
            </div>
            <div className="space-y-0.5">{pinnedList.map(renderConvRow)}</div>
          </div>
        )}

        {/* Folders / Projects */}
        <div>
          <div className="mb-1 flex items-center justify-between px-2">
            <span className="text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
              {labels.projects}
            </span>
            <button
              type="button"
              title="New project folder"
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
                const isExp = expandedFolders[f.id] ?? true
                const inFolder = filtered.filter((c) => !c.pinned && c.folderId === f.id)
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
                        title="Delete folder"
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

        {/* Recent History */}
        <div>
          <div className="mb-1 px-2 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
            {labels.recent}
          </div>
          {unpinnedNoFolder.length === 0 ? (
            <p className="px-2 py-3 text-[11.5px] text-[var(--fg-muted)]">
              No recent conversations.
            </p>
          ) : (
            <div className="space-y-0.5">{unpinnedNoFolder.map(renderConvRow)}</div>
          )}
        </div>
      </div>

      {/* Bottom Workspace Links, Settings & User Profile */}
      <div className="safe-bottom shrink-0 space-y-1 border-t border-[var(--border-hairline)] p-2.5">
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => {
              onSelectView('documents')
              onCloseMobile()
            }}
            className={clsx(
              'flex items-center gap-1.75 px-2.25 py-1.5 text-[12px] transition-colors cursor-pointer',
              activeView === 'documents'
                ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
                : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
            )}
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>{labels.documents}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onSelectView('memory')
              onCloseMobile()
            }}
            className={clsx(
              'flex items-center gap-1.75 px-2.25 py-1.5 text-[12px] transition-colors cursor-pointer',
              activeView === 'memory'
                ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
                : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
            )}
            style={{ borderRadius: 'var(--radius-sm)' }}
          >
            <Brain className="h-3.5 w-3.5" />
            <span>{labels.memory}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onSelectView('settings')
            onCloseMobile()
          }}
          className={clsx(
            'flex w-full items-center justify-between px-2.25 py-1.75 text-[12.5px] transition-colors cursor-pointer',
            activeView === 'settings'
              ? 'bg-[var(--bg-active)] font-medium text-[var(--fg-primary)]'
              : 'text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
          )}
          style={{ borderRadius: 'var(--radius-sm)' }}
        >
          <span className="inline-flex items-center gap-2">
            <Settings className="h-3.75 w-3.75" />
            {labels.settings}
          </span>
          <kbd className="font-mono text-[10px] text-[var(--fg-muted)]">⌘,</kbd>
        </button>

        {/* User Profile Menu & Identity Card */}
        <div className="relative mt-1">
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

  return (
    <>
      {/* Desktop Collapsible + Resizable Rail */}
      <aside
        style={{ width: open ? `${width}px` : '0px' }}
        className={clsx(
          'relative hidden h-full shrink-0 overflow-hidden border-r border-[var(--border-hairline)] transition-[width] duration-200 ease-out md:block',
          !open && 'border-r-0'
        )}
      >
        <div style={{ width: `${width}px` }} className="h-full">
          {body}
        </div>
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
          <div className="h-full w-[280px] max-w-[84vw] border-r border-[var(--border-subtle)] shadow-2xl">
            {body}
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
