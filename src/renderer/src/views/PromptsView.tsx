import type {
  PromptCategory,
  PromptCollectionExport,
  PromptTemplateDTO,
  PromptTemplateInput
} from '@shared/types'
import clsx from 'clsx'
import {
  AlertTriangle,
  BookOpen,
  Download,
  Globe,
  MessageSquarePlus,
  Plus,
  Search,
  Save,
  Trash2,
  Upload
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Badge, Button, Card, Input, Switch } from '../components/ui'
import { Modal } from '../components/Overlays'
import { useAppStore } from '../store/app-store'

const EMPTY_DRAFT: PromptTemplateInput = {
  title: '',
  description: '',
  category: 'custom',
  content: ''
}

const NEW_PROMPT_DRAFT: PromptTemplateInput = {
  ...EMPTY_DRAFT,
  content: 'You are a helpful specialist in {{domain}}.'
}

const CATEGORIES: { id: 'all' | PromptCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'programming', label: 'Programming' },
  { id: 'research', label: 'Research' },
  { id: 'writing', label: 'Writing' },
  { id: 'analysis', label: 'Analysis' },
  { id: 'custom', label: 'Custom' }
]

export function interpolatePrompt(content: string, values: Record<string, string>): string {
  return content.replace(/\{\{\s*([a-zA-Z0-9_.-]{1,64})\s*\}\}/g, (_full, name: string) => {
    const val = values[name]?.trim()
    return val ? val : `{{${name}}}`
  })
}

function detectVariables(content: string): string[] {
  const seen = new Set<string>()
  const regex = /\{\{\s*([a-zA-Z0-9_.-]{1,64})\s*\}\}/g
  let m: RegExpExecArray | null
  while ((m = regex.exec(content)) !== null) {
    if (m[1]) seen.add(m[1])
  }
  return [...seen]
}

export function PromptsView() {
  const prompts = useAppStore((s) => s.prompts)
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const createPrompt = useAppStore((s) => s.createPrompt)
  const updatePrompt = useAppStore((s) => s.updatePrompt)
  const deletePrompt = useAppStore((s) => s.deletePrompt)
  const exportPrompts = useAppStore((s) => s.exportPrompts)
  const importPrompts = useAppStore((s) => s.importPrompts)
  const startConversation = useAppStore((s) => s.startConversation)
  const setSection = useAppStore((s) => s.setSection)
  const pushToast = useAppStore((s) => s.pushToast)

  const [categoryFilter, setCategoryFilter] = useState<'all' | PromptCategory>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(prompts[0]?.id ?? null)
  const [creating, setCreating] = useState(false)
  const [pendingTransition, setPendingTransition] = useState<(() => void) | null>(null)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [savingGlobal, setSavingGlobal] = useState(false)

  const selected = useMemo(
    () => (creating ? null : prompts.find((p) => p.id === selectedId) ?? prompts[0] ?? null),
    [creating, prompts, selectedId]
  )

  const [draft, setDraft] = useState<PromptTemplateInput>(() =>
    selected
      ? {
          title: selected.title,
          description: selected.description,
          category: selected.category,
          content: selected.content
        }
      : { title: '', description: '', category: 'custom', content: '' }
  )

  const [varValues, setVarValues] = useState<Record<string, string>>({})
  const [globalText, setGlobalText] = useState(settings.globalSystemPrompt)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const originalDraft = creating
    ? NEW_PROMPT_DRAFT
    : selected
      ? {
          title: selected.title,
          description: selected.description,
          category: selected.category,
          content: selected.content
        }
      : EMPTY_DRAFT
  const hasUnsavedChanges = JSON.stringify(draft) !== JSON.stringify(originalDraft)

  const selectTemplate = (tpl: PromptTemplateDTO) => {
    setCreating(false)
    setSelectedId(tpl.id)
    setDraft({
      title: tpl.title,
      description: tpl.description,
      category: tpl.category,
      content: tpl.content
    })
    setVarValues({})
  }

  const beginCreate = () => {
    setCreating(true)
    setSelectedId(null)
    setDraft(NEW_PROMPT_DRAFT)
    setVarValues({})
  }

  const requestTransition = (transition: () => void) => {
    if (hasUnsavedChanges) {
      setPendingTransition(() => transition)
      return
    }
    transition()
  }

  const filtered = useMemo(
    () => {
      const query = searchQuery.trim().toLocaleLowerCase()
      return prompts.filter((p) => {
        if (categoryFilter !== 'all' && p.category !== categoryFilter) return false
        if (!query) return true
        return [p.title, p.description, p.content].some((value) =>
          value.toLocaleLowerCase().includes(query)
        )
      })
    },
    [prompts, categoryFilter, searchQuery]
  )

  const liveVars = useMemo(() => detectVariables(draft.content), [draft.content])
  const missingVars = liveVars.filter((name) => !varValues[name]?.trim())

  const handleSave = async () => {
    try {
      if (creating || !selected) {
        const created = await createPrompt(draft)
        setCreating(false)
        setSelectedId(created.id)
        setDraft({
          title: created.title,
          description: created.description,
          category: created.category,
          content: created.content
        })
      } else {
        const updated = await updatePrompt(selected.id, draft)
        setDraft({
          title: updated.title,
          description: updated.description,
          category: updated.category,
          content: updated.content
        })
      }
    } catch (e) {
      pushToast('error', (e as Error).message)
    }
  }

  const handleStartChatWithPrompt = async () => {
    if (missingVars.length > 0) return
    const resolved = interpolatePrompt(draft.content, varValues)
    try {
      await startConversation({
        title: draft.title.trim() || 'Prompt Chat',
        systemPrompt: resolved
      })
      setSection('chat')
    } catch (e) {
      pushToast('error', (e as Error).message)
    }
  }

  const handleDelete = async () => {
    if (!selected || selected.isBuiltin) return
    try {
      await deletePrompt(selected.id)
      setConfirmDeleteOpen(false)
      const next = prompts.find((prompt) => prompt.id !== selected.id)
      if (next) selectTemplate(next)
      else beginCreate()
    } catch (e) {
      pushToast('error', (e as Error).message)
    }
  }

  const handleSaveGlobalInstructions = async () => {
    setSavingGlobal(true)
    try {
      await updateSettings({ globalSystemPrompt: globalText })
      pushToast('ok', 'Saved global system instructions')
    } catch (e) {
      pushToast('error', (e as Error).message)
    } finally {
      setSavingGlobal(false)
    }
  }

  const handleExport = async () => {
    const data = await exportPrompts()
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `lokos-prompts-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as PromptCollectionExport
      await importPrompts(parsed)
    } catch (e) {
      pushToast('error', `Import failed: ${(e as Error).message}`)
    }
  }

  return (
    <div className="flex h-full min-h-0">
      {/* Left sidebar: Prompt catalog */}
      <div className="flex w-80 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]/40">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
          <div>
            <h1 className="text-sm font-semibold">Prompt Library</h1>
            <p className="text-[11px] text-[var(--fg-muted)]">
              Reusable templates &amp; {'{{variables}}'}
            </p>
          </div>
          <Button size="sm" variant="primary" onClick={() => requestTransition(beginCreate)}>
            <Plus className="h-3.5 w-3.5" />
            New
          </Button>
        </div>

        <div className="border-b border-[var(--border-subtle)] p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--fg-muted)]" />
            <Input
              aria-label="Search prompt templates"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search prompts…"
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>

        {/* Category pills */}
        <div className="flex flex-wrap gap-1 border-b border-[var(--border-subtle)] px-3 py-2">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategoryFilter(c.id)}
              className={clsx(
                'rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer',
                categoryFilter === c.id
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--fg-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)]'
              )}
            >
              {c.label}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
          {filtered.map((p) => {
            const active = !creating && selected?.id === p.id
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => requestTransition(() => selectTemplate(p))}
                className={clsx(
                  'flex w-full flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer',
                  active
                    ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)]/50'
                    : 'border-transparent hover:bg-[var(--bg-hover)]'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-medium">{p.title}</span>
                  <Badge tone="neutral">{p.category}</Badge>
                </div>
                {p.description && (
                  <p className="line-clamp-2 text-[11px] text-[var(--fg-muted)]">{p.description}</p>
                )}
                {p.variables.length > 0 && (
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {p.variables.map((v) => (
                      <span
                        key={v}
                        className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--accent)]"
                      >
                        {`{{${v}}}`}
                      </span>
                    ))}
                  </div>
                )}
              </button>
            )
          })}
          {filtered.length === 0 && (
            <p className="px-3 py-6 text-center text-xs text-[var(--fg-muted)]">
              {prompts.length === 0
                ? 'No prompt templates yet. Create one to get started.'
                : 'No prompts match your search and category.'}
            </p>
          )}
        </div>

        {/* Import / Export bar */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] p-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void handleImportFile(f)
              e.target.value = ''
            }}
          />
          <Button
            size="sm"
            variant="secondary"
            className="flex-1"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-3 w-3" />
            Import
          </Button>
          <Button size="sm" variant="secondary" className="flex-1" onClick={() => void handleExport()}>
            <Download className="h-3 w-3" />
            Export
          </Button>
        </div>
      </div>

      {/* Right pane: Prompt editor + Variable Fill-in + Global Instructions */}
      <div className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-3xl space-y-6">
          <Card className="space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="text-sm font-semibold">
                  {creating ? 'New Prompt Template' : selected?.title ?? 'Prompt Template'}
                </h2>
                {selected?.isBuiltin && <Badge tone="neutral">Starter Template</Badge>}
              </div>
              <div className="flex items-center gap-2">
                {!creating && selected && !selected.isBuiltin && (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setConfirmDeleteOpen(true)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </Button>
                )}
                <Button size="sm" variant="primary" onClick={() => void handleSave()}>
                  <Save className="h-3.5 w-3.5" />
                  {creating ? 'Create Template' : 'Save Template'}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]">
                  Template Title
                </label>
                <Input
                  value={draft.title}
                  onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                  placeholder="e.g. TypeScript Security Reviewer"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]">
                  Category
                </label>
                <select
                  value={draft.category}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, category: e.target.value as PromptCategory }))
                  }
                  className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-[13px] text-[var(--fg-primary)] focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="programming">Programming</option>
                  <option value="research">Research</option>
                  <option value="writing">Writing</option>
                  <option value="analysis">Analysis</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--fg-secondary)]">
                Short Description
              </label>
              <Input
                value={draft.description}
                onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                placeholder="When to use this system prompt…"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-[var(--fg-secondary)]">
                  System Prompt Content
                </label>
                <span className="text-[11px] text-[var(--fg-muted)]">
                  Use <code className="font-mono">{'{{variable}}'}</code> for reusable placeholders
                </span>
              </div>
              <textarea
                rows={7}
                value={draft.content}
                onChange={(e) => setDraft((d) => ({ ...d, content: e.target.value }))}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs leading-relaxed text-[var(--fg-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            {/* Interactive variable fill-in & launch chat */}
            <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">Launch Conversation with Template</span>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!draft.content.trim() || missingVars.length > 0}
                  onClick={() => void handleStartChatWithPrompt()}
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  Start Chat with Prompt
                </Button>
              </div>

              {liveVars.length > 0 && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {liveVars.map((v) => (
                    <div key={v}>
                      <label className="mb-1 block font-mono text-[11px] text-[var(--accent)]">
                        {`{{${v}}}`}
                      </label>
                      <Input
                        value={varValues[v] ?? ''}
                        onChange={(e) => setVarValues((prev) => ({ ...prev, [v]: e.target.value }))}
                        placeholder={`Value for ${v}…`}
                        className="h-8 text-xs"
                      />
                    </div>
                  ))}
                </div>
              )}
              {missingVars.length > 0 && (
                <p className="text-[11px] text-[var(--fg-muted)]" role="status">
                  Fill in {missingVars.map((name) => `{{${name}}}`).join(', ')} to start this chat.
                </p>
              )}
            </div>
          </Card>

          {/* Global System Instructions */}
          <Card className="space-y-3.5 p-5">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[var(--ok)]" />
                <div>
                  <h2 className="text-sm font-semibold">Global System Instructions</h2>
                  <p className="text-xs text-[var(--fg-muted)]">
                    Prepended automatically to all chat conversations when enabled.
                  </p>
                </div>
              </div>
              <Switch
                checked={settings.globalSystemPromptEnabled}
                label="Enable global instructions"
                onChange={(globalSystemPromptEnabled) =>
                  void updateSettings({ globalSystemPromptEnabled }).catch((e: Error) =>
                    pushToast('error', e.message)
                  )
                }
              />
            </div>

            <textarea
              rows={4}
              value={globalText}
              onChange={(e) => setGlobalText(e.target.value)}
              placeholder="e.g. Prefer concise, direct answers with concrete code examples…"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 text-xs leading-relaxed text-[var(--fg-primary)] focus:border-[var(--accent)] focus:outline-none"
            />

            <div className="flex justify-end">
              <Button
                size="sm"
                variant="secondary"
                disabled={savingGlobal}
                onClick={() => void handleSaveGlobalInstructions()}
              >
                <Save className="h-3.5 w-3.5" />
                {savingGlobal ? 'Saving…' : 'Save Global Instructions'}
              </Button>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={pendingTransition !== null}
        onClose={() => setPendingTransition(null)}
        title="Discard unsaved changes?"
        subtitle="Your edits to this prompt have not been saved."
        width="md"
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setPendingTransition(null)}>
              Keep editing
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                const transition = pendingTransition
                setPendingTransition(null)
                transition?.()
              }}
            >
              Discard and continue
            </Button>
          </>
        }
      >
        <p className="text-xs text-[var(--fg-secondary)]">
          Save your changes before switching templates if you want to keep them.
        </p>
      </Modal>

      <Modal
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        title="Delete prompt template?"
        subtitle={selected?.title}
        width="md"
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setConfirmDeleteOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" onClick={() => void handleDelete()}>
              Delete template
            </Button>
          </>
        }
      >
        <div className="flex items-start gap-2 text-xs text-[var(--fg-secondary)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
          <p>This cannot be undone. Built-in starter templates are protected from deletion.</p>
        </div>
      </Modal>
    </div>
  )
}
