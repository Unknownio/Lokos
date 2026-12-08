import clsx from 'clsx'
import hljs from 'highlight.js'
import { Check, Copy } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false)

  const highlightedHtml = useMemo(() => {
    try {
      if (language && hljs.getLanguage(language)) {
        return hljs.highlight(code, { language, ignoreIllegals: true }).value
      }
      return hljs.highlightAuto(code).value
    } catch {
      return null
    }
  }, [code, language])

  const copy = () => {
    void navigator.clipboard.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div className="group/code my-3 overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-code)]">
      <div className="flex h-7.5 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/65 px-3 text-[11px] text-[var(--fg-muted)]">
        <span className="font-mono">{language || 'text'}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11px] text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
        >
          {copied ? (
            <Check className="h-3 w-3 text-[var(--ok)]" />
          ) : (
            <Copy className="h-3 w-3" />
          )}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[12px] leading-[1.6] text-[var(--fg-primary)]">
        {highlightedHtml ? (
          <code className="hljs" dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
        ) : (
          <code>{code}</code>
        )}
      </pre>
    </div>
  )
}

export function MarkdownMessage({
  content,
  streaming = false
}: {
  content: string
  streaming?: boolean
}) {
  return (
    <div
      className={clsx(
        'space-y-2.5 text-[13.5px] leading-[1.68] text-[var(--fg-primary)] break-words',
        streaming && 'streaming-caret'
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          p: ({ children }) => <p className="leading-[1.68]">{children}</p>,
          ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
          li: ({ children }) => <li className="pl-0.5">{children}</li>,
          h1: ({ children }) => (
            <h1 className="mt-4 mb-1.5 text-[16px] font-semibold tracking-tight">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-3.5 mb-1 text-[14.5px] font-semibold tracking-tight">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-3 mb-1 text-[13.5px] font-semibold">{children}</h3>
          ),
          hr: () => <hr className="my-3 border-[var(--border-hairline)]" />,
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-[var(--border-strong)] pl-3.5 text-[var(--fg-secondary)]">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-[7px] border border-[var(--border-subtle)]">
              <table className="w-full border-collapse text-left text-[12px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-[var(--bg-elevated)] text-[var(--fg-secondary)]">{children}</thead>
          ),
          th: ({ children }) => (
            <th className="border-b border-[var(--border-subtle)] px-3 py-1.75 font-semibold">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-[var(--border-hairline)] px-3 py-1.75">{children}</td>
          ),
          a: ({ href, children }) => (
            <span className="text-[var(--accent)] underline underline-offset-2" title={href}>
              {children}
            </span>
          ),
          code: ({ className, children }: { className?: string; children?: ReactNode }) => {
            const raw = String(children ?? '').replace(/\n$/, '')
            const match = /language-([\w+-]+)/.exec(className ?? '')
            const isBlock = Boolean(match) || raw.includes('\n')
            if (isBlock) {
              return <CodeBlock language={match?.[1] ?? ''} code={raw} />
            }
            return (
              <code className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.25 py-0.25 font-mono text-[12px] text-[var(--fg-primary)]">
                {raw}
              </code>
            )
          }
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
