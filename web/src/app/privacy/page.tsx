import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { LokosLogo } from '@/components/ProviderLogo'

export default function PrivacyPage() {
  return (
    <div className="min-h-[100dvh] bg-[var(--bg-canvas)] px-4 py-12 text-[var(--fg-primary)] sm:px-6">
      <div className="mx-auto max-w-3xl">
        <div className="mb-8 flex items-center justify-between border-b border-[var(--border-hairline)] pb-4">
          <Link href="/" className="flex items-center gap-2">
            <LokosLogo className="h-5.5 w-5.5" />
            <span className="text-[14.5px] font-semibold">Lokos</span>
          </Link>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back</span>
          </Link>
        </div>

        <h1 className="text-2xl font-semibold tracking-tight">Privacy Policy</h1>
        <p className="mt-1 text-[12.5px] text-[var(--fg-muted)]">Last updated: December 2026</p>

        <div className="mt-6 space-y-5 text-[13.5px] leading-relaxed text-[var(--fg-secondary)]">
          <section className="space-y-1.5">
            <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
              1. Client-Side Encrypted Workspace History
            </h2>
            <p>
              Your conversations, messages, uploaded documents, memory items, and workspace
              preferences are encrypted in your browser using AES-256-GCM with a key derived from
              your password via PBKDF2-SHA256 before being stored for cross-device sync.
            </p>
          </section>

          <section className="space-y-1.5">
            <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
              2. Account Identity &amp; Credentials
            </h2>
            <p>
              We store your unique username, an encrypted copy and cryptographic hash of your email
              address, a memory-hard scrypt password hash, and AES-256-GCM encrypted provider API
              keys. Plaintext passwords and raw provider API keys are never logged or exposed to
              client scripts.
            </p>
          </section>

          <section className="space-y-1.5">
            <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
              3. Strict Account Isolation
            </h2>
            <p>
              Every request is authenticated against an HttpOnly, SameSite=Strict session token, and
              every database query scopes records strictly to the authenticated user ID.
            </p>
          </section>

          <section className="space-y-1.5">
            <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
              4. Right to Erasure
            </h2>
            <p>
              Deleting your account from Account Settings immediately and permanently removes your
              user profile, active sessions, encrypted provider keys, and synced records from the
              database.
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
