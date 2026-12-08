import { ArrowRight, Bot, FileText, Lock, ShieldCheck, Wrench } from 'lucide-react'
import { Badge, Button } from '../components/ui'
import { useAppStore } from '../store/app-store'

export function PhasePreviewView({ section }: { section: 'agents' | 'documents' }) {
  const setSection = useAppStore((s) => s.setSection)

  if (section === 'agents') {
    return (
      <div className="mx-auto max-w-4xl space-y-6 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[16px] font-semibold tracking-tight">Agents &amp; Tool Workflows</h1>
              <Badge tone="violet">Phase 4 Roadmap</Badge>
            </div>
            <p className="mt-0.5 text-[12.5px] text-[var(--fg-muted)]">
              Permission-gated autonomous agents, centralized tool registry and execution trace inspector.
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setSection('prompts')}>
            Author Agent Prompts
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        {/* Clean subtle node-pipeline architecture preview */}
        <div className="rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="mb-4 text-[11px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
            Execution Pipeline Architecture (Phase 4)
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
              <div className="flex items-center gap-2 text-[12.5px] font-medium">
                <Bot className="h-3.75 w-3.75 text-[var(--accent)]" />
                <span>1. Agent Definition</span>
              </div>
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
                Custom system prompt, bound local or cloud model, turn budget and memory scope.
              </p>
            </div>

            <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
              <div className="flex items-center gap-2 text-[12.5px] font-medium">
                <Lock className="h-3.75 w-3.75 text-[var(--warn)]" />
                <span>2. Permission Gate</span>
              </div>
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
                Explicit user confirmation required before filesystem reads, sandboxed code runs or HTTP calls.
              </p>
            </div>

            <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
              <div className="flex items-center gap-2 text-[12.5px] font-medium">
                <Wrench className="h-3.75 w-3.75 text-[var(--ok)]" />
                <span>3. Tool Registry &amp; Trace</span>
              </div>
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-[var(--fg-muted)]">
                Calculator, scoped file reader, RAG search, structured data analyzer &amp; full step-by-step audit log.
              </p>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-[16px] font-semibold tracking-tight">Documents &amp; Local Knowledge Base</h1>
            <Badge tone="violet">Phase 5 Roadmap</Badge>
          </div>
          <p className="mt-0.5 text-[12.5px] text-[var(--fg-muted)]">
            Local extraction, chunking, vector embeddings and cited semantic retrieval across PDF, DOCX, Markdown, CSV, JSON and code.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => setSection('chat')}>
          Attach Files in Chat Today
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
        <div className="flex items-start gap-3">
          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
          <div className="space-y-2 text-[12.5px]">
            <div className="font-medium text-[var(--fg-primary)]">
              Direct File &amp; Image Attachments Are Active Now
            </div>
            <p className="leading-relaxed text-[var(--fg-secondary)]">
              You can already drag and drop source code, Markdown, JSON, CSV, plain text and images directly into <strong>AI Chat</strong> and <strong>Model Arena</strong>. Full multi-document PDF/DOCX extraction, local Ollama/LM Studio embedding indexing and cited RAG search arrive in Phase 5.
            </p>
            <div className="flex items-center gap-1.5 pt-1 text-[11.5px] text-[var(--ok)]">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Every attachment discloses the exact local or cloud provider before transmission.</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
