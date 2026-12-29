'use client'

import clsx from 'clsx'
import hljs from 'highlight.js'
import { Brain, Check, ChevronDown, ChevronRight, Copy } from 'lucide-react'
import { isValidElement, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'

function extractText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children)
  }
  return ''
}

function splitThinkingBlocks(raw: string): {
  thought: string
  answer: string
  activelyThinking: boolean
} {
  if (!raw || !/<(?:think|thought)(?:\s|>)/i.test(raw)) {
    return { thought: '', answer: raw, activelyThinking: false }
  }
  const chunks: string[] = []
  let activelyThinking = false
  let rest = raw.replace(
    /<(think|thought)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi,
    (_m, _tag: string, inner: string) => {
      if (inner.trim()) chunks.push(inner.trim())
      return ''
    }
  )
  const unclosed = /<(think|thought)(?:\s[^>]*)?>([\s\S]*)$/i.exec(rest)
  if (unclosed) {
    activelyThinking = true
    if (unclosed[2]?.trim()) chunks.push(unclosed[2].trim())
    rest = rest.slice(0, unclosed.index)
  }
  return {
    thought: chunks.join('\n\n'),
    answer: rest.trim(),
    activelyThinking
  }
}

function CodeBlock({
  language,
  code,
  wrapLines
}: {
  language: string
  code: string
  wrapLines: boolean
}) {
  const [copied, setCopied] = useState(false)

  const highlighted = useMemo(() => {
    try {
      if (language && hljs.getLanguage(language)) {
        return hljs.highlight(code, { language, ignoreIllegals: true }).value
      }
      return hljs.highlightAuto(code).value
    } catch {
      return null
    }
  }, [code, language])

  const handleCopy = () => {
    void navigator.clipboard.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div
      className="my-3 overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-code)]"
      style={{ borderRadius: 'var(--radius-md)' }}
    >
      <div className="flex h-8 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/75 px-3 text-[11.5px] text-[var(--fg-muted)]">
        <span className="font-mono lowercase">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11.5px] text-[var(--fg-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3.25 w-3.25 text-[var(--ok)]" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.25 w-3.25" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre
        className={clsx(
          'p-3.5 font-mono leading-[1.6] text-[var(--fg-primary)]',
          wrapLines ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto'
        )}
        style={{ fontSize: 'var(--code-font-size)' }}
      >
        {highlighted ? (
          <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
        ) : (
          <code>{code}</code>
        )}
      </pre>
    </div>
  )
}

export function MarkdownRenderer({
  content,
  streaming = false,
  renderMarkdown = true,
  renderLatex = true,
  wrapCodeLines = false
}: {
  content: string
  streaming?: boolean
  renderMarkdown?: boolean
  renderLatex?: boolean
  wrapCodeLines?: boolean
}) {
  const { thought, answer, activelyThinking } = useMemo(
    () => splitThinkingBlocks(content),
    [content]
  )
  const [thoughtOpen, setThoughtOpen] = useState(false)
  const showThoughtBody = thoughtOpen || activelyThinking

  return (
    <div className="space-y-2.5">
      {thought && (
        <div
          className="border border-[var(--border-hairline)] bg-[var(--bg-surface)]/55"
          style={{ borderRadius: 'var(--radius-md)' }}
        >
          <button
            type="button"
            onClick={() => setThoughtOpen((v) => !v)}
            className="flex w-full items-center justify-between px-3 py-1.75 text-left text-[12px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Brain
                className={clsx(
                  'h-3.5 w-3.5 text-[var(--accent)]',
                  activelyThinking && 'animate-pulse'
                )}
              />
              <span className="font-medium">
                {activelyThinking ? 'Thinking…' : 'Thought process'}
              </span>
            </span>
            {showThoughtBody ? (
              <ChevronDown className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
            )}
          </button>
          {showThoughtBody && (
            <div className="border-t border-[var(--border-hairline)] px-3.5 py-2.5 text-[12.5px] leading-relaxed whitespace-pre-wrap text-[var(--fg-muted)]">
              {thought}
            </div>
          )}
        </div>
      )}

      {!renderMarkdown ? (
        <div className="lokos-prose whitespace-pre-wrap break-words">{answer}</div>
      ) : answer ? (
        <div className="lokos-prose break-words">
          <ReactMarkdown
            remarkPlugins={renderLatex ? [remarkGfm, remarkMath] : [remarkGfm]}
            rehypePlugins={renderLatex ? [rehypeKatex] : []}
            components={{
              a({ href, children }) {
                return (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {children}
                  </a>
                )
              },
              table({ children }) {
                return (
                  <div className="my-3 overflow-x-auto">
                    <table>{children}</table>
                  </div>
                )
              },
              pre({ children }) {
                return <>{children}</>
              },
              code({ className, children }) {
                const match = /language-([A-Za-z0-9_+-]+)/.exec(className || '')
                const rawText = extractText(children).replace(/\n$/, '')
                const isBlock = Boolean(match) || rawText.includes('\n')
                if (!isBlock) {
                  return <code className={className}>{children}</code>
                }
                return (
                  <CodeBlock
                    language={match?.[1] ?? ''}
                    code={rawText}
                    wrapLines={wrapCodeLines}
                  />
                )
              }
            }}
          >
            {answer}
          </ReactMarkdown>
          {streaming && (
            <span className="ml-1 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse rounded-xs bg-[var(--accent)]" />
          )}
        </div>
      ) : streaming && !activelyThinking ? (
        <div className="flex items-center gap-1.5 py-1">
          <span className="h-1.75 w-1.75 animate-pulse rounded-full bg-[var(--fg-muted)]" />
          <span
            className="h-1.75 w-1.75 animate-pulse rounded-full bg-[var(--fg-muted)]"
            style={{ animationDelay: '150ms' }}
          />
          <span
            className="h-1.75 w-1.75 animate-pulse rounded-full bg-[var(--fg-muted)]"
            style={{ animationDelay: '300ms' }}
          />
        </div>
      ) : null}
    </div>
  )
}
