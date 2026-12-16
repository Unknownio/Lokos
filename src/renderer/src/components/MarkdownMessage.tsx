import clsx from 'clsx'
import hljs from 'highlight.js'
import { Brain, Check, ChevronDown, ChevronRight, Copy, Loader2, Square } from 'lucide-react'
import { isValidElement, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { stopSpeaking, useTtsPlayback } from '../lib/voice'

function extractPlainNodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractPlainNodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractPlainNodeText(node.props.children)
  }
  return ''
}

function normalizeForSpeechMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ')
    .trim()
}

function matchReadingState(
  blockText: string,
  activeNorm: string,
  completedNorms: string[]
): 'active' | 'done' | 'none' {
  const norm = normalizeForSpeechMatch(blockText)
  if (norm.length < 4) return 'none'
  if (activeNorm.length >= 4) {
    const probe = activeNorm.slice(0, Math.min(48, activeNorm.length))
    const revProbe = norm.slice(0, Math.min(48, norm.length))
    if (norm.includes(probe) || activeNorm.includes(revProbe)) {
      return 'active'
    }
  }
  for (const done of completedNorms) {
    if (done.length < 4) continue
    const probe = done.slice(0, Math.min(44, done.length))
    const revProbe = norm.slice(0, Math.min(44, norm.length))
    if (norm.includes(probe) || done.includes(revProbe)) {
      return 'done'
    }
  }
  return 'none'
}

interface ParsedThoughtContent {
  thoughtText: string
  answerText: string
  isActivelyThinking: boolean
}

function parseThinkingSegments(raw: string): ParsedThoughtContent {
  if (!raw || !/<(?:think|thought)(?:\s|>)/i.test(raw)) {
    return { thoughtText: '', answerText: raw, isActivelyThinking: false }
  }

  const thoughts: string[] = []
  let isActivelyThinking = false

  // Extract all closed <think>...</think> or <thought>...</thought> blocks
  let remaining = raw.replace(
    /<(think|thought)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi,
    (_full, _tag: string, inner: string) => {
      const trimmed = inner.trim()
      if (trimmed) thoughts.push(trimmed)
      return ''
    }
  )

  // Check for an unclosed <think>... or <thought>... still streaming at the end
  const unclosedMatch = /<(think|thought)(?:\s[^>]*)?>([\s\S]*)$/i.exec(remaining)
  if (unclosedMatch) {
    isActivelyThinking = true
    const partial = (unclosedMatch[2] ?? '').trim()
    if (partial) thoughts.push(partial)
    remaining = remaining.slice(0, unclosedMatch.index)
  }

  return {
    thoughtText: thoughts.join('\n\n'),
    answerText: remaining.trim(),
    isActivelyThinking
  }
}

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
      <pre className="lokos-code overflow-x-auto p-3.5 font-mono leading-[1.6] text-[var(--fg-primary)]">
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
  streaming = false,
  ttsSourceId
}: {
  content: string
  streaming?: boolean
  ttsSourceId?: string
}) {
  const { thoughtText, answerText, isActivelyThinking } = useMemo(
    () => parseThinkingSegments(content),
    [content]
  )
  const tts = useTtsPlayback()
  const isReadingThis = Boolean(ttsSourceId && tts.sourceId === ttsSourceId && tts.status !== 'idle')
  const activeSpeechNorm = useMemo(
    () => (isReadingThis ? normalizeForSpeechMatch(tts.activeChunkText) : ''),
    [isReadingThis, tts.activeChunkText]
  )
  const completedSpeechNorms = useMemo(
    () =>
      isReadingThis
        ? tts.chunks.slice(0, tts.activeChunkIndex).map((c) => normalizeForSpeechMatch(c))
        : [],
    [isReadingThis, tts.chunks, tts.activeChunkIndex]
  )
  const karaokeWords = useMemo(
    () => (isReadingThis && tts.activeChunkText ? tts.activeChunkText.split(/\s+/).filter(Boolean) : []),
    [isReadingThis, tts.activeChunkText]
  )
  const spokenWordCutoff = isReadingThis
    ? Math.max(1, Math.ceil(karaokeWords.length * Math.max(0.08, tts.chunkProgress)))
    : 0

  const getBlockReadingClass = (children: ReactNode): string => {
    if (!isReadingThis) return ''
    const state = matchReadingState(
      extractPlainNodeText(children),
      activeSpeechNorm,
      completedSpeechNorms
    )
    if (state === 'active') return 'tts-reading-active'
    if (state === 'done') return 'tts-reading-done'
    return ''
  }

  const [userExpanded, setUserExpanded] = useState<boolean | null>(null)
  const hasThoughtBlock = Boolean(thoughtText) || isActivelyThinking
  const isThoughtOpen =
    userExpanded !== null ? userExpanded : Boolean(streaming && isActivelyThinking)

  return (
    <div
      className={clsx(
        'lokos-prose space-y-2.5 leading-[1.68] text-[var(--fg-primary)] break-words',
        streaming && 'streaming-caret'
      )}
    >
      {isReadingThis && (
        <div className="overflow-hidden rounded-[8px] border border-[var(--accent)]/35 bg-[var(--bg-elevated)]/75">
          {/* Smooth overall reading completion bar */}
          <div className="h-1 w-full bg-[var(--bg-active)]">
            <div
              className="h-full bg-gradient-to-r from-[var(--accent)] to-[var(--violet)] transition-all duration-150"
              style={{ width: `${Math.max(4, Math.round(tts.overallProgress * 100))}%` }}
            />
          </div>
          <div className="space-y-1 px-3 py-1.75">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2 font-medium text-[var(--fg-primary)]">
                {tts.status === 'buffering' ? (
                  <Loader2 className="h-3.25 w-3.25 animate-spin text-[var(--accent)]" />
                ) : (
                  <span className="inline-flex items-end gap-0.5 h-3" aria-hidden="true">
                    <span className="lokos-eq-bar" style={{ animationDelay: '0ms' }} />
                    <span className="lokos-eq-bar" style={{ animationDelay: '160ms' }} />
                    <span className="lokos-eq-bar" style={{ animationDelay: '310ms' }} />
                    <span className="lokos-eq-bar" style={{ animationDelay: '120ms' }} />
                  </span>
                )}
                <span>
                  {tts.status === 'buffering'
                    ? 'Preparing voice audio…'
                    : `Reading aloud · Sentence ${tts.activeChunkIndex + 1} of ${Math.max(1, tts.chunks.length)}`}
                </span>
                <span className="font-mono text-[10.5px] text-[var(--fg-muted)] tabular-nums">
                  {Math.round(tts.overallProgress * 100)}%
                </span>
              </div>
              <button
                type="button"
                onClick={() => stopSpeaking()}
                className="inline-flex items-center gap-1 rounded-[4px] px-1.75 py-0.5 text-[10.5px] font-medium text-[var(--fg-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--fg-primary)] cursor-pointer"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                Stop
              </button>
            </div>
            {karaokeWords.length > 0 && (
              <p className="text-[11.5px] leading-[1.5] select-none">
                {karaokeWords.map((word, idx) => (
                  <span
                    key={idx}
                    className={clsx(
                      'transition-colors duration-150',
                      idx < spokenWordCutoff
                        ? 'font-medium text-[var(--accent)]'
                        : 'text-[var(--fg-muted)]'
                    )}
                  >
                    {word}{' '}
                  </span>
                ))}
              </p>
            )}
          </div>
        </div>
      )}
      {hasThoughtBlock && (
        <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/45">
          <button
            type="button"
            onClick={() => setUserExpanded(!isThoughtOpen)}
            className="flex w-full items-center justify-between gap-2 px-3 py-1.75 text-left text-[11.5px] font-medium text-[var(--fg-secondary)] hover:text-[var(--fg-primary)] cursor-pointer select-none"
          >
            <span className="inline-flex items-center gap-1.5">
              {isThoughtOpen ? (
                <ChevronDown className="h-3.25 w-3.25 text-[var(--fg-muted)]" />
              ) : (
                <ChevronRight className="h-3.25 w-3.25 text-[var(--fg-muted)]" />
              )}
              <Brain
                className={clsx(
                  'h-3.25 w-3.25',
                  streaming && isActivelyThinking
                    ? 'animate-pulse text-[var(--accent)]'
                    : 'text-[var(--fg-muted)]'
                )}
              />
              <span>
                {streaming && isActivelyThinking ? 'Thinking…' : 'Thought process'}
              </span>
            </span>
            <span className="text-[10.5px] font-normal text-[var(--fg-muted)]">
              {isThoughtOpen ? 'Hide' : 'Show'}
            </span>
          </button>
          {isThoughtOpen && thoughtText && (
            <div className="max-h-72 overflow-y-auto border-t border-[var(--border-hairline)] px-3 py-2 font-mono text-[11.5px] leading-[1.58] whitespace-pre-wrap text-[var(--fg-muted)]">
              {thoughtText}
            </div>
          )}
        </div>
      )}
      {answerText && (
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={[rehypeKatex]}
          components={{
            p: ({ children }) => (
              <p className={clsx('leading-[1.68]', getBlockReadingClass(children))}>{children}</p>
            ),
            ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
            ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
            li: ({ children }) => (
              <li className={clsx('pl-0.5', getBlockReadingClass(children))}>{children}</li>
            ),
            h1: ({ children }) => (
              <h1
                className={clsx(
                  'mt-4 mb-1.5 text-[1.18em] font-semibold tracking-tight',
                  getBlockReadingClass(children)
                )}
              >
                {children}
              </h1>
            ),
            h2: ({ children }) => (
              <h2
                className={clsx(
                  'mt-3.5 mb-1 text-[1.08em] font-semibold tracking-tight',
                  getBlockReadingClass(children)
                )}
              >
                {children}
              </h2>
            ),
            h3: ({ children }) => (
              <h3 className={clsx('mt-3 mb-1 text-[1em] font-semibold', getBlockReadingClass(children))}>
                {children}
              </h3>
            ),
            hr: () => <hr className="my-3 border-[var(--border-hairline)]" />,
            blockquote: ({ children }) => (
              <blockquote
                className={clsx(
                  'border-l-2 border-[var(--border-strong)] pl-3.5 text-[var(--fg-secondary)]',
                  getBlockReadingClass(children)
                )}
              >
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
        {answerText}
        </ReactMarkdown>
      )}
    </div>
  )
}
