import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { LokosLogo } from '@/components/ProviderLogo'

export default function TermsPage() {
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

        <h1 className="text-2xl font-semibold tracking-tight">Terms of Service</h1>
        <p className="mt-1 text-[12.5px] text-[var(--fg-muted)]">Last updated: December 2026</p>

        <div className="mt-6 space-y-5 text-[13.5px] leading-relaxed text-[var(--fg-secondary)]">
          <section className="space-y-1.5">
            <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
              1. Account Responsibility
            </h2>
            <p>
              You are responsible for maintaining the confidentiality of your account password,
              recovery key, and any third-party AI provider credentials connected to your Lokos
              account. Usernames must be unique and may not impersonate other individuals or
              organizations.
            </p>
          </section>

          <section className="space-y-1.5">
            <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
              2. Connected AI Providers
            </h2>
            <p>
              Lokos acts as a unified interface for AI providers and local servers that you
              configure. Your usage of third-party providers (such as OpenAI, Anthropic, Google
              Gemini, or OpenRouter) remains subject to each respective provider&apos;s terms and
              billing policies.
            </p>
          </section>

          <section className="space-y-1.5">
            <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
              3. Acceptable Use
            </h2>
            <p>
              You agree not to misuse the platform to attack external networks, probe internal
              infrastructure, bypass authentication controls, or violate applicable laws.
            </p>
          </section>

          <section className="space-y-1.5">
            <h2 className="text-[15px] font-semibold text-[var(--fg-primary)]">
              4. Account Deletion &amp; Data Ownership
            </h2>
            <p>
              You retain full ownership of the prompts, conversations, and documents you create. You
              may permanently delete your account and all associated database records at any time
              from Account Settings.
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
