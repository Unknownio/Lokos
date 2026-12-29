import type { CloudProviderKind } from '@/lib/provider-service'

export function LokosLogo({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <rect
        x="2.5"
        y="2.5"
        width="27"
        height="27"
        rx="7.5"
        fill="var(--bg-elevated)"
        stroke="var(--border-strong)"
        strokeWidth="1.3"
      />
      <path
        d="M16 7.2L18.15 13.85L24.8 16L18.15 18.15L16 24.8L13.85 18.15L7.2 16L13.85 13.85L16 7.2Z"
        fill="var(--accent)"
      />
    </svg>
  )
}

export function ProviderLogo({
  kind,
  className = 'h-4 w-4'
}: {
  kind: CloudProviderKind | string
  className?: string
}) {
  switch (kind) {
    case 'openai':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.6" opacity="0.85" />
          <path
            d="M12 6.5L16.8 9.25V14.75L12 17.5L7.2 14.75V9.25L12 6.5Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'gemini':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 3C12.6 8.2 15.8 11.4 21 12C15.8 12.6 12.6 15.8 12 21C11.4 15.8 8.2 12.6 3 12C8.2 11.4 11.4 8.2 12 3Z"
            fill="#60A5FA"
          />
        </svg>
      )
    case 'anthropic':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M8.7 18.5L12 6L15.3 18.5M9.6 15H14.4"
            stroke="#E59A6D"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'openrouter':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M4 12H11L15 8H20M11 12L15 16H20M17.5 5.5L20 8L17.5 10.5M17.5 13.5L20 16L17.5 18.5"
            stroke="#818CF8"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'ollama':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect
            x="5"
            y="6"
            width="14"
            height="13"
            rx="5"
            stroke="#34D399"
            strokeWidth="1.7"
          />
          <circle cx="9.5" cy="11.5" r="1.2" fill="#34D399" />
          <circle cx="14.5" cy="11.5" r="1.2" fill="#34D399" />
          <path d="M8 6V3.8M16 6V3.8" stroke="#34D399" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      )
    case 'lmstudio':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect
            x="3.5"
            y="4.5"
            width="17"
            height="15"
            rx="3.5"
            stroke="#A78BFA"
            strokeWidth="1.7"
          />
          <path
            d="M7.5 15V9.5M7.5 15H11M13 15V9.5L15.2 12.5L17.4 9.5V15"
            stroke="#A78BFA"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect
            x="4"
            y="4"
            width="16"
            height="16"
            rx="4"
            stroke="currentColor"
            strokeWidth="1.6"
            opacity="0.8"
          />
          <path
            d="M8.5 10L11 12L8.5 14M12.5 14H15.5"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
  }
}
