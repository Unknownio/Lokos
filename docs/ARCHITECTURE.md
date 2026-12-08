# Lokos Architecture

Lokos is a local-first universal AI desktop assistant built on **Electron 45 (Node 24 + Chromium)**, **React 19**, **TypeScript**, **Tailwind CSS 4**, **Zustand**, and **SQLite (`node:sqlite`)**.

---

## 1. Process & Security Boundary

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Renderer Process (React 19 + Zustand, sandboxed Chromium)                │
│  - contextIsolation: true, nodeIntegration: false, sandbox: true         │
│  - Strict CSP: connect-src 'self' (cannot contact providers directly)    │
│  - Never receives plaintext API keys                                     │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ window.lokos.invoke / on
                                │ (frozen allow-listed channel bridge)
┌───────────────────────────────▼──────────────────────────────────────────┐
│ Preload Script (src/preload/index.ts, bundled CJS)                       │
│  - Exposes ONLY `invoke(channel, payload)` and `on(event, listener)`     │
│  - Rejects any channel not in IPC_CHANNELS / IPC_EVENTS                  │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ Electron IPC
┌───────────────────────────────▼──────────────────────────────────────────┐
│ Main Process (src/main, Node.js 24)                                      │
│  - IPC Router: verifies top-level trusted senderFrame + Zod schemas      │
│  - CredentialStore: OS keystore encryption via Electron safeStorage      │
│    (Windows DPAPI / macOS Keychain / Linux Secret Service)               │
│  - HttpClient (undici): DNS pre-flight + socket-level lookup policy      │
│    blocking link-local/metadata IPs, redirects, HTTP-to-public, and      │
│    public IPs when Local-only Mode is enabled                            │
│  - ProviderService + 7 stateless ProviderAdapters                        │
│  - SQLite WAL database (`node:sqlite`, append-only migrations)           │
│  - Redacting structured JSON logger (`src/main/security/redact.ts`)      │
└──────────────────────────────────────────────────────────────────────────┘
```

### Key Security Invariants
1. **Zero renderer key exposure:** `ProviderConfigDTO` exposes only `hasApiKey: boolean`. Plaintext keys exist transiently in main-process memory when dispatching an outbound HTTP request and are registered with `redact.ts` so they are scrubbed from every error message, activity entry, and log file.
2. **Refusal of weak keystores:** On Linux systems where Chromium falls back to `basic_text`, `CredentialStore` refuses to store credentials rather than saving weakly obfuscated keys.
3. **Dual-stage SSRF & Local-only enforcement:** `HttpClient` validates every target host twice — during pre-flight DNS resolution and inside `undici`'s custom socket `connect.lookup` hook — preventing DNS rebinding and blocking `169.254.0.0/16`, `fe80::/10`, `0.0.0.0/8`, multicast, HTTP-to-public, and all `3xx` redirects.
4. **No native compilation fragility:** By using Node 24's built-in `node:sqlite` shipped inside Electron 45 alongside Electron's built-in `safeStorage`, Lokos requires zero C++/node-gyp compilation on user or CI machines.

---

## 2. Directory Layout

```
src/
  shared/
    types.ts              # Renderer-safe DTOs, internal ChatMessage & ModelInfo contracts
    provider-catalog.ts   # Metadata, default endpoints & parameter schemas for all 7 providers
    ipc.ts                # Typed IPC invoke & event channel contracts
  preload/
    index.ts              # Sandboxed contextBridge allow-list
    api.d.ts              # Window.lokos TypeScript declaration
  main/
    index.ts              # App lifecycle, CSP headers, BrowserWindow hardening & wiring
    logger.ts             # Rotating JSON logger with automatic secret redaction
    db/
      migrations.ts       # Versioned, append-only SQLite migrations
      database.ts         # WAL initialization & transactional migration runner
    security/
      redact.ts           # Exact-secret + credential-pattern scrubber
      credentials.ts      # OS keystore wrapper
      network-policy.ts   # IPv4/IPv6 classifier & Local-only / LAN policy assertions
    net/
      http.ts             # Policy-enforcing HTTP & streaming client with idle timeouts
      stream-parsers.ts   # Incremental WHATWG SSE and NDJSON stream parsers
    providers/
      types.ts            # Standardized ProviderAdapter interface
      errors.ts           # Structured ProviderError codes & HTTP status mapping
      openai-compatible.ts# Base adapter for OpenAI REST dialect
      openai-family.ts    # OpenAI, OpenRouter, LM Studio (/api/v0 + /v1), Custom endpoints
      ollama.ts           # Native Ollama (/api/version, /api/tags, /api/show, /api/chat, /api/pull)
      gemini-anthropic.ts # Google Gemini (:streamGenerateContent) & Anthropic (/v1/messages)
      registry.ts         # Central adapter lookup
    ipc/
      schemas.ts          # Strict Zod schemas for every IPC channel
      router.ts           # Trusted-frame check, validation & redacted error envelopes
    services/
      settings-service.ts # Persistent app settings with change listeners
      activity-service.ts # Bounded local audit log
      provider-service.ts # Provider CRUD, connection probing, model caching, streaming & cancellation
  renderer/
    src/
      styles.css            # Centralized dark-first design tokens, syntax & KaTeX styles
      lib/ipc-client.ts     # Typed invoke/on wrapper
      store/app-store.ts    # Zustand state store (workspaces, streams, layout panels)
      components/
        ui.tsx              # Centralized primitives (Buttons, Badges, ProviderGlyphs, Tooltips)
        Overlays.tsx        # Accessible Modal dialogs & viewport-clamped ContextMenu
        ModelSelector.tsx   # Searchable model & Auto-Router popover
        MarkdownMessage.tsx # GFM + highlight.js syntax highlighting + KaTeX LaTeX math
        RightContextPanel.tsx # Optional collapsible workspace-adaptive right context panel
        AppShell.tsx        # Desktop 3-region layout (Collapsible Sidebar + Topbar + Context Panel + ^K Palette)
      views/                # AI Chat, Model Arena, Models & Providers, Prompts, Analytics, 8-section Settings
tests/
  security.test.ts        # Redaction & OS CredentialStore unit tests
  network-policy.test.ts  # IPv4/IPv6 policy & SSRF tests
  providers.test.ts       # End-to-end HTTP integration tests across all 7 provider adapters
```

---

## 3. Standardized Provider Adapter Contract

Every AI provider implements `ProviderAdapter` (`src/main/providers/types.ts`):
- `testConnection(ctx)` — performs a real authenticated/version probe against the endpoint.
- `listModels(ctx)` — discovers models and populates `ModelInfo` capabilities strictly from provider-reported metadata (`null` when unreported, never guessed).
- `streamChat(ctx, req)` — translates the internal `ChatMessage[]` format into the provider's wire format and yields standardized `StreamEvent` items (`delta`, `usage`, `done`).
- `pullModel?(ctx, model, onProgress)` — optional streaming model download (implemented for Ollama).

---

## 4. Phased Implementation Roadmap

- **Phase 1 (Complete):** Desktop shell, design system, 10-section navigation, SQLite + migrations, OS keystore credential management, network policy & Local-only Mode, all 7 provider adapters, multi-instance provider UI, model discovery, Ollama model pulling, and live streaming verification.
- **Phase 2 (Complete):** Unified Model Registry (favorites, global preferred default, per-model prompts, capability overrides), multi-turn streaming AI Chat (folders, full-text search, mid-conversation model switching, strict provider/model attribution, edit/regenerate/retry/stop, image & code attachments with vision guards, Markdown/JSON export), Prompt Library (`{{variable}}` templates, global instructions, collection import/export), and user-controlled Application Memory.
- **Phase 3 (Complete):** Side-by-side Multi-Model Comparison Arena (concurrent isolated streaming across 2–6 models, independent per-target cancellation, latency/token/cost comparison, preferred winner tracking, 1-click Continue in Chat) and Intelligent AI Model Router (task classification, capability/context/cost/latency constraints, user-defined priority rules, interactive routing simulator & inline explanations, transient retries, provider fallback, and strict local-never-silently-switches-to-cloud privacy guarantee).
- **Phase 4 (Next):** AI Agent framework, permission-gated tool registry, and sandboxed execution trace history.
- **Phase 5:** Document analysis & local RAG pipeline (PDF, DOCX, Markdown, CSV, JSON, code, images, chunking, local embeddings, vector search, citations).
- **Phase 6:** Comprehensive usage/latency/cost analytics, backup/restore, and Windows NSIS installer packaging polish.
