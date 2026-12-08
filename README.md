# Lokos — Universal AI Desktop Assistant

Lokos is a local-first, cross-platform desktop AI assistant built with **Electron**, **React**, **TypeScript**, and **SQLite**. Connect local inference engines (**Ollama**, **LM Studio**, **vLLM / llama.cpp / Custom OpenAI-compatible servers**) alongside cloud APIs (**OpenAI**, **Google Gemini**, **Anthropic Claude**, **OpenRouter**) under one unified, security-hardened interface.

---

## Current Status: Phase 3 (Multi-Model Comparison & Intelligent AI Model Router) Complete

### Implemented & Verified (Phases 1–3)
- **Hardened Electron Shell:** Context isolation enabled, renderer sandboxed, `nodeIntegration: false`, strict Content Security Policy (`connect-src 'self'`), frozen preload allow-list, and Zod-validated IPC handlers.
- **SQLite Persistence (`node:sqlite`):** WAL-mode local database with transactional, append-only schema migrations (v1–v3) and zero native C++ build dependencies.
- **OS Keystore Credential Storage:** API keys are encrypted via Electron `safeStorage` (**Windows DPAPI**, **macOS Keychain**, **Linux Secret Service/KWallet**), never leave the main process, and are scrubbed from all logs and errors.
- **Network Destination Policy & Local-only Mode:** Pre-flight and socket-level IP classification blocking SSRF/link-local addresses (`169.254.0.0/16`, `fe80::/10`), plain-HTTP to public hosts, and all public internet traffic when **Local-only Mode** is active.
- **All 7 Official Provider Adapters:** OpenAI, Google Gemini, Anthropic Claude, OpenRouter, Ollama (including live model pull), LM Studio, and Custom OpenAI-compatible servers.
- **Unified Model Registry:** Centralized cross-provider model browser with search, locality/capability filters, favorite models, global preferred default model, assigned per-model system prompts, and explicit user capability overrides (`vision`, `tools`, `streaming`, `reasoning`).
- **Multi-Model Streaming Chat:** Persistent multi-turn conversations with folders, full-text message search, pin/archive/rename, Markdown/JSON export, mid-conversation model switching (plus **`✦ Auto (Intelligent Model Router)`**), strict provider/model/locality attribution on every response, stop/regenerate/retry/edit-and-resend, and image/code file attachments with vision capability guards.
- **Side-by-Side Multi-Model Comparison:** Dispatch the same prompt concurrently to 2–6 local and cloud models with isolated streaming & cancellation (one provider failing never interrupts the others), TTFT & total latency comparison, token usage & estimated cost comparison, preferred response selection, and 1-click **"Continue in Chat"**.
- **Intelligent AI Model Router:** Task complexity & category classification (`simple`, `coding`, `reasoning`, `document`, `vision`, `private`), capability & context-window matching, historical latency scoring, maximum cost & execution time ceilings, user-defined priority routing rules, interactive dry-run routing simulator & inline chat explanations, transient retries, provider fallback, and **strict local-never-silently-switches-to-cloud enforcement**.
- **Prompt Library & Application Memory:** Built-in starter templates, live `{{variable}}` extraction & fill-in, global system instructions, JSON collection import/export, and user-controlled Application Memory kept strictly separate from conversation history.

### Scheduled for Upcoming Phases
Navigation entries for **AI Agents (Phase 4)**, **Documents & Local RAG (Phase 5)**, and **Analytics (Phase 6)** transparently display their phase roadmap rather than nonfunctional placeholder buttons.

---

## Quick Start

### Prerequisites
- **Node.js 22+** and **npm 10+**
- Supported OS: **Windows 10/11** (primary), **macOS**, **Linux**

### Install & Run

```powershell
# Install dependencies
npm install

# Launch in development mode with hot reload
npm run dev

# Type-check both Node/Electron and Web/React projects
npm run typecheck

# Run automated unit & integration tests (Vitest)
npm test

# Build production bundles into out/
npm run build

# Launch production build locally
npm start
```

### Packaging Desktop Installers

```powershell
# Build Windows NSIS installer into release/
npm run dist:win
```

---

## Troubleshooting

| Symptom | Cause & Resolution |
|---|---|
| **`Connection refused — is the server running?`** on Ollama or LM Studio | Ensure **Ollama** is running (`ollama serve`, default `http://127.0.0.1:11434`) or start the local server in **LM Studio → Developer → Start Server** (default `http://127.0.0.1:1234/v1`). |
| **`Blocked by Local-only mode`** when testing OpenAI / Gemini / Anthropic / OpenRouter | **Local-only Mode** is active in **Settings → Privacy & Network Destination Policy**. Disable it when you explicitly want to permit outbound cloud requests. |
| **`Blocked: ... is on your local network`** when connecting to a LAN server (`192.168.x.x` / `10.x.x.x`) | Enable **Allow LAN Inference Endpoints** in **Settings → Privacy & Network Destination Policy**. |
| **`Secure credential storage is not available`** (Linux) | Unlock or install `gnome-keyring` or `KWallet`. Lokos refuses to save plaintext or `basic_text` API keys. |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for detailed system design and security invariants.
