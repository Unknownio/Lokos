'use client'

import clsx from 'clsx'
import {
  ArrowUp,
  Check,
  FileCode2,
  Globe,
  Loader2,
  Mic,
  Paperclip,
  Plus,
  SlidersHorizontal,
  Square,
  Trash2,
  X
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  BUILTIN_PROMPT_PRESETS,
  type AttachmentItem,
  type PromptPresetItem
} from '@/lib/client-vault'
import type { CloudModelDTO } from '@/lib/provider-service'
import { ModelSelectorPopover } from './ModelSelectorPopover'

export function ChatComposer({
  value,
  attachments,
  streaming,
  recording,
  transcribing,
  enterToSend,
  webSearchActive,
  activeSystemPrompt,
  customPrompts,
  models,
  selectedProviderId,
  selectedModelId,
  favoriteModelKeys,
  recentModelKeys,
  placeholder,
  onChange,
  onSend,
  onStop,
  onPickFiles,
  onRemoveAttachment,
  onToggleVoice,
  onToggleWebSearch,
  onSelectModel,
  onToggleFavoriteModel,
  onChangeSystemPrompt,
  onSaveCustomPrompt,
  onDeleteCustomPrompt,
  onOpenProvidersSettings
}: {
  value: string
  attachments: AttachmentItem[]
  streaming: boolean
  recording: boolean
  transcribing: boolean
  enterToSend: boolean
  webSearchActive: boolean
  activeSystemPrompt: string
  customPrompts: PromptPresetItem[]
  models: CloudModelDTO[]
  selectedProviderId: string
  selectedModelId: string
  favoriteModelKeys: string[]
  recentModelKeys: string[]
  placeholder: string
  onChange: (next: string) => void
  onSend: () => void
  onStop: () => void
  onPickFiles: (files: FileList | null) => void
  onRemoveAttachment: (index: number) => void
  onToggleVoice: () => void
  onToggleWebSearch: () => void
  onSelectModel: (providerId: string, modelId: string) => void
  onToggleFavoriteModel: (key: string) => void
  onChangeSystemPrompt: (prompt: string) => void
  onSaveCustomPrompt: (title: string, content: string) => void
  onDeleteCustomPrompt: (id: string) => void
  onOpenProvidersSettings: () => void
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const promptRef = useRef<HTMLDivElement | null>(null)

  const [promptOpen, setPromptOpen] = useState(false)
  const [newPromptTitle, setNewPromptTitle] = useState('')
  const [draftPromptText, setDraftPromptText] = useState(activeSystemPrompt)

  useEffect(() => {
    setDraftPromptText(activeSystemPrompt)
  }, [activeSystemPrompt])

  // Auto-grow textarea cleanly up to 200px
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(200, Math.max(44, el.scrollHeight))}px`
  }, [value])

  useEffect(() => {
    if (!promptOpen) return
    const onDocClick = (e: MouseEvent) => {
      if (promptRef.current && !promptRef.current.contains(e.target as Node)) {
        setPromptOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [promptOpen])

  const allPresets = [...BUILTIN_PROMPT_PRESETS, ...customPrompts]
  const matchedPreset = allPresets.find(
    (p) => p.content.trim() === activeSystemPrompt.trim()
  )
  const promptLabel = activeSystemPrompt.trim()
    ? (matchedPreset?.title ?? 'Custom Prompt')
    : 'System Prompt'

  const canSend = (value.trim().length > 0 || attachments.length > 0) && !streaming

  return (
    <div className="shrink-0 bg-gradient-to-t from-[var(--bg-canvas)] via-[var(--bg-canvas)] to-transparent px-3 pt-1 pb-3 sm:px-5">
      <div className="mx-auto w-full" style={{ maxWidth: 'var(--chat-max-w, 780px)' }}>
        <div
          className="border border-[var(--border-subtle)] bg-[var(--bg-surface)] transition-colors focus-within:border-[var(--accent)]/70"
          style={{
            borderRadius: 'var(--radius-lg)',
            boxShadow: 'var(--shadow-soft)'
          }}
        >
          {/* Attachment Previews */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 border-b border-[var(--border-hairline)] px-3 pt-2.5 pb-2">
              {attachments.map((att, idx) => (
                <div
                  key={`${att.name}-${idx}`}
                  className="group relative flex items-center gap-2 border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[12px]"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                >
                  {att.kind === 'image' ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`data:${att.mimeType};base64,${att.data}`}
                      alt={att.name}
                      className="h-6 w-6 rounded object-cover"
                    />
                  ) : (
                    <FileCode2 className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                  )}
                  <span className="max-w-[160px] truncate text-[var(--fg-primary)]">
                    {att.name}
                  </span>
                  <button
                    type="button"
                    aria-label="Remove attachment"
                    onClick={() => onRemoveAttachment(idx)}
                    className="rounded p-0.5 text-[var(--fg-muted)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    <X className="h-3.25 w-3.25" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Expandable Multiline Input */}
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (enterToSend && !e.shiftKey) {
                  if (typeof window !== 'undefined' && window.innerWidth < 640) return
                  e.preventDefault()
                  if (canSend) onSend()
                } else if (!enterToSend && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  if (canSend) onSend()
                }
              }
            }}
            placeholder={placeholder}
            className="block w-full resize-none bg-transparent px-3.5 pt-3 pb-1.5 text-[14px] leading-[1.55] text-[var(--fg-primary)] placeholder:text-[var(--fg-muted)] outline-none"
          />

          {/* Bottom Controls Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 pt-1 pb-2.25">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Hidden file input */}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  onPickFiles(e.target.files)
                  e.target.value = ''
                }}
              />

              <button
                type="button"
                title="Attach files or images (or drag & drop anywhere)"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-7.5 w-7.5 items-center justify-center border border-transparent text-[var(--fg-secondary)] transition-colors hover:border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)] cursor-pointer"
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <Paperclip className="h-3.75 w-3.75" />
              </button>

              {/* Model Selector */}
              <ModelSelectorPopover
                models={models}
                selectedProviderId={selectedProviderId}
                selectedModelId={selectedModelId}
                favoriteKeys={favoriteModelKeys}
                recentKeys={recentModelKeys}
                onSelect={onSelectModel}
                onToggleFavorite={onToggleFavoriteModel}
                onOpenProvidersSettings={onOpenProvidersSettings}
                compact
              />

              {/* System Prompt Selector */}
              <div ref={promptRef} className="relative">
                <button
                  type="button"
                  onClick={() => setPromptOpen((v) => !v)}
                  title="Select or customize system prompt"
                  className={clsx(
                    'inline-flex h-7.5 items-center gap-1.5 border px-2.25 text-[12px] transition-colors cursor-pointer',
                    activeSystemPrompt.trim()
                      ? 'border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]'
                  )}
                  style={{ borderRadius: 'var(--radius-sm)' }}
                >
                  <SlidersHorizontal className="h-3.25 w-3.25" />
                  <span className="hidden max-w-[120px] truncate sm:inline">{promptLabel}</span>
                </button>

                {promptOpen && (
                  <div
                    className="absolute bottom-full left-0 z-50 mb-2 w-[320px] max-w-[90vw] border border-[var(--border-strong)] bg-[var(--bg-popover)] p-2.5 text-[12px]"
                    style={{
                      borderRadius: 'var(--radius-lg)',
                      boxShadow: 'var(--shadow-popover)'
                    }}
                  >
                    <div className="mb-1.5 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                      System Prompt Presets
                    </div>
                    <div className="max-h-40 space-y-0.5 overflow-y-auto">
                      {allPresets.map((p) => {
                        const isSel = p.content.trim() === activeSystemPrompt.trim()
                        const isCustom = !p.id.startsWith('preset_')
                        return (
                          <div
                            key={p.id}
                            className="group flex items-center justify-between rounded px-2 py-1.25 hover:bg-[var(--bg-hover)]"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onChangeSystemPrompt(p.content)
                                setDraftPromptText(p.content)
                                setPromptOpen(false)
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left text-[var(--fg-primary)] cursor-pointer"
                            >
                              <span className="truncate">{p.title}</span>
                              {isSel && <Check className="h-3.25 w-3.25 shrink-0 text-[var(--accent)]" />}
                            </button>
                            {isCustom && (
                              <button
                                type="button"
                                onClick={() => onDeleteCustomPrompt(p.id)}
                                className="hidden text-[var(--fg-muted)] hover:text-[var(--danger)] group-hover:inline-flex cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>

                    <div className="mt-2 space-y-1.5 border-t border-[var(--border-hairline)] pt-2">
                      <textarea
                        rows={3}
                        value={draftPromptText}
                        onChange={(e) => setDraftPromptText(e.target.value)}
                        placeholder="Custom system instructions for this chat…"
                        className="w-full resize-none border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 text-[11.5px] text-[var(--fg-primary)] outline-none focus:border-[var(--accent)]"
                        style={{ borderRadius: 'var(--radius-sm)' }}
                      />
                      <div className="flex items-center gap-1.5">
                        <input
                          value={newPromptTitle}
                          onChange={(e) => setNewPromptTitle(e.target.value)}
                          placeholder="Save preset as…"
                          className="h-7 flex-1 border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-[11.5px] outline-none focus:border-[var(--accent)]"
                          style={{ borderRadius: 'var(--radius-sm)' }}
                        />
                        {newPromptTitle.trim() && draftPromptText.trim() && (
                          <button
                            type="button"
                            onClick={() => {
                              onSaveCustomPrompt(newPromptTitle.trim(), draftPromptText.trim())
                              setNewPromptTitle('')
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--fg-primary)] hover:bg-[var(--bg-active)] cursor-pointer"
                          >
                            <Plus className="h-3 w-3" /> Save
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onChangeSystemPrompt(draftPromptText)
                            setPromptOpen(false)
                          }}
                          className="h-7 rounded bg-[var(--accent)] px-2.5 text-[11.5px] font-medium text-[var(--accent-fg)] cursor-pointer"
                        >
                          Apply
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Optional Web Search Toggle */}
              <button
                type="button"
                onClick={onToggleWebSearch}
                aria-pressed={webSearchActive}
                title="Toggle live web search via Parallel Search MCP"
                className={clsx(
                  'inline-flex h-7.5 items-center gap-1.5 border px-2.25 text-[12px] transition-colors cursor-pointer',
                  webSearchActive
                    ? 'border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--fg-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--fg-primary)]'
                )}
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                <Globe className="h-3.25 w-3.25" />
                <span className="hidden sm:inline">Search</span>
              </button>
            </div>

            {/* Right Controls: Mic + Send / Stop */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                title={recording ? 'Stop voice capture' : 'Voice dictation'}
                disabled={transcribing}
                onClick={onToggleVoice}
                className={clsx(
                  'inline-flex h-8 w-8 items-center justify-center border transition-colors cursor-pointer',
                  recording
                    ? 'border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)]'
                    : 'border-transparent text-[var(--fg-secondary)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]'
                )}
                style={{ borderRadius: 'var(--radius-sm)' }}
              >
                {transcribing ? (
                  <Loader2 className="h-3.75 w-3.75 animate-spin" />
                ) : recording ? (
                  <Square className="h-3.25 w-3.25 fill-current" />
                ) : (
                  <Mic className="h-3.75 w-3.75" />
                )}
              </button>

              {streaming ? (
                <button
                  type="button"
                  title="Stop generation (Esc)"
                  onClick={onStop}
                  className="inline-flex h-8 items-center gap-1.5 bg-[var(--fg-primary)] px-3 text-[12px] font-medium text-[var(--bg-canvas)] transition-opacity hover:opacity-90 cursor-pointer"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canSend}
                  title={enterToSend ? 'Send message (Enter)' : 'Send message (⌘+Enter)'}
                  onClick={onSend}
                  className="inline-flex h-8 w-8 items-center justify-center bg-[var(--accent)] text-[var(--accent-fg)] transition-opacity hover:bg-[var(--accent-hover)] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                  style={{ borderRadius: 'var(--radius-sm)' }}
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Keyboard Shortcut Hints */}
        <div className="mt-1.5 hidden items-center justify-between px-1 text-[11px] text-[var(--fg-muted)] sm:flex">
          <span>
            {enterToSend
              ? 'Enter to send · Shift + Enter for new line'
              : '⌘/Ctrl + Enter to send · Enter for new line'}
          </span>
          <span>⌘K Search · ⌘B Sidebar · ⌘/ Nerd Mode</span>
        </div>
      </div>
    </div>
  )
}
