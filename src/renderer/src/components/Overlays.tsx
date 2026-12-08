import clsx from 'clsx'
import { X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { IconButton } from './ui'

/* =============================== Modal Dialog =============================== */

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  width = 'lg',
  footer,
  children
}: {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  width?: 'md' | 'lg' | 'xl'
  footer?: ReactNode
  children: ReactNode
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const maxW =
    width === 'md' ? 'max-w-md' : width === 'xl' ? 'max-w-2xl' : 'max-w-xl'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className={clsx(
          'animate-popover flex max-h-[88vh] w-full flex-col overflow-hidden rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-modal)]',
          maxW
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
          <div>
            <h2 className="text-[14px] font-semibold tracking-tight text-[var(--fg-primary)]">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-[12px] text-[var(--fg-muted)]">{subtitle}</p>
            )}
          </div>
          <IconButton size="sm" onClick={onClose} aria-label="Close dialog">
            <X className="h-3.5 w-3.5" />
          </IconButton>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer && (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/45 px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}

/* ============================== Context Menu ============================== */

export interface ContextMenuItem {
  id: string
  label: string
  icon?: ReactNode
  danger?: boolean
  dividerBefore?: boolean
  onSelect: () => void
}

export function ContextMenu({
  position,
  items,
  onClose
}: {
  position: { x: number; y: number } | null
  items: ContextMenuItem[]
  onClose: () => void
}) {
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!position) return
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [position, onClose])

  if (!position) return null

  // Clamp coordinates so menu stays inside desktop window
  const clampedX = Math.min(position.x, Math.max(12, window.innerWidth - 208))
  const clampedY = Math.min(position.y, Math.max(12, window.innerHeight - items.length * 32 - 24))

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: clampedX, top: clampedY }}
      className="animate-popover fixed z-50 w-48 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-popover)] p-1 shadow-[var(--shadow-popover)] select-none"
    >
      {items.map((item) => (
        <div key={item.id}>
          {item.dividerBefore && (
            <div className="my-1 border-t border-[var(--border-hairline)]" />
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              item.onSelect()
            }}
            className={clsx(
              'flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-[12px] transition-colors cursor-pointer',
              item.danger
                ? 'text-[var(--danger)] hover:bg-[var(--danger-soft)]'
                : 'text-[var(--fg-primary)] hover:bg-[var(--bg-hover)]'
            )}
          >
            {item.icon && <span className="shrink-0 opacity-80">{item.icon}</span>}
            <span className="truncate">{item.label}</span>
          </button>
        </div>
      ))}
    </div>
  )
}
