# Lokos

**A local-first, privacy-hardened universal AI desktop assistant & developer workspace.**

[![Download ZIP](https://img.shields.io/badge/Download-Repository%20ZIP-blue?style=for-the-badge&logo=github)](https://github.com/Unknownio/Lokos/archive/refs/heads/main.zip)

Lokos brings **local inference runtimes** (Ollama, LM Studio, custom OpenAI-compatible servers) and **cloud frontier models** (OpenAI, Google Gemini, Anthropic Claude, OpenRouter) together inside a fast, minimalist desktop application built with **Electron, React, TypeScript, and SQLite**.

Switch models mid-conversation, compare up to 6 models side by side, route prompts automatically by task & cost, collaborate with voice-enabled coding and desktop agents that watch your screen, and share automatic background memory across every model — while keeping all conversations, memories, and encrypted API keys stored locally on your machine.

![App screenshot](media/readme.png)

---

## Highlights

### 1. Unified Multi-Provider Architecture & Model Registry
- **7 Native Provider Adapters:**
  - **Local ($0, zero API keys):** **Ollama** (including in-app model pulling with live progress), **LM Studio**, and **Custom OpenAI-Compatible** endpoints (vLLM, llama.cpp, LocalAI, Jan, Kokoro).
  - **Cloud:** **OpenAI**, **Google Gemini** (with AI Studio `$0` Free Tier toggle and automatic filtering of retired model generations), **Anthropic Claude**, and **OpenRouter** (with a 1-click **Free models by default** switch right on the provider card).
- **Unified Model Registry:** Filter by visibility (`Visible`, `Free ($0)`, `Hidden`, `All`), locality (`Local` / `Cloud`), and capabilities (`Tools`, `Vision`, `Reasoning`, `Embeddings`), star favorites, override context windows, or bulk-hide models.

### 2. Streaming Multi-Model Chat & Token-Saving Compaction
- **Mid-Thread Model Switching:** Start a thread on a local Llama/Qwen model, switch to Claude or Gemini for an architectural review, and continue back locally in the same conversation.
- **Rich Technical Rendering:** Streaming Markdown, GFM tables, syntax-highlighted code blocks with 1-click copy, KaTeX math rendering, file/image attachments, and full conversation export (`.md` / `.json`).
- **Smart Context Compaction:** Manual or automatic token-threshold compaction summarizes older turns while keeping full UI scrollback intact — automatically preferring `$0` local/free models to summarize history so you don't burn paid cloud tokens.

### 3. Intelligent AI Model Router & Side-by-Side Model Arena
- **Automatic Task Routing (`Auto Router`):** Classifies prompts (`simple`, `coding`, `reasoning`, `document`, `vision`, `private`), scores available models across capability fit, locality preference (`balanced`, `free-only`, `prefer-local`, `local-only`, `prefer-cloud`), historical latency, and USD cost ceilings, and supports custom priority routing rules.
- **No Silent Local-to-Cloud Leaks:** Any prompt classified or routed as local/private is strictly guaranteed **never** to silently fail over to a cloud provider.
- **Model Arena (Side-by-Side Comparison):** Stream the same prompt across **2 to 6 models simultaneously**, inspect live time-to-first-token, tokens/sec, token usage, and estimated USD cost, pick a winner, and continue directly in Chat.

### 4. Autonomous Coding & Desktop Co-Pilot Agents
- **Workspace Folder Agents:** Attach one or more local project folders to inspect, search, edit files, and run terminal commands.
- **Current Web Research for Local Models:** Prompts asking for the latest/current information automatically search DuckDuckGo. Turn on **Search online** in the chat composer to force a fresh web search for every message until switched off. Choose a dedicated **Web Research Model** in Settings → AI; automatic mode prefers an enabled local Nemotron model, then another Nemotron if available. Lokos uses its sourced brief to ground the selected chat model's answer. Agents can use the optional **Search the Web** tool. Search terms are sent to DuckDuckGo, and Local-only Mode blocks public searches.
- **`$0` Workspace File Mapper & User-Prompted Cloud Escalation:** Agents index file purposes into a local SQLite cache (`mtime` + size aware) using `$0` free/local models first, and if a local/free model gets stuck or hits step limits, Lokos prompts you before escalating that turn to a cloud model.
- **3-Tier Safety Shield & Emergency Kill Switch:** Run agents under **Ask on Sensitive** (default), **Ask Every Tool**, or **Autonomous (Hands-Free)** approval policies, with a global emergency stop shortcut (`Ctrl+Shift+.` / `Cmd+Shift+.`) that immediately halts all active runs.

### 5. Human Neural Voices + Live Screen Watch + Computer Interaction
- **30 Built-In Human Neural Voices (`$0` Free) + Local Docker TTS:** Natural, expressive neural voices across 12 accents and languages (including Multilingual voices like *Ava*, *Andrew*, *Emma*, *Brian*, plus British, Australian, Canadian, Irish, German, French, Spanish, Italian, Brazilian, Romanian, and Japanese voices), alongside connected OpenAI/local studio voices (*Nova*, *Coral*, *Sage*, *Alloy*, *Onyx*, etc.) and offline OS voices. **For the best, near-instant TTS experience with zero cloud latency, have Docker running** with a local neural TTS container (see [Local High-Speed TTS & Voice Transcription Setup](#local-high-speed-tts--voice-transcription-setup-docker-recommended)).
- **Live Voice + Screen Co-Pilot:** Hands-free voice loop with Voice Activity Detection (auto-send on pause), dual-engine transcription (instant live WebSpeech + 16 kHz mono WAV provider transcription), live display/window screen capture, and desktop window, mouse, keyboard, and clipboard tools.

### 6. Automatic Cross-Model Memory
- **One Switch, Zero Manual Bookkeeping:** While you chat with any model, Lokos silently extracts durable preferences, project facts, and standing instructions in the background (preferring `$0` local/free models and keeping local chats strictly local).
- **Mid-Turn Memory Recall:** Whenever any model is unsure about your preferences or project context, it automatically queries saved local memory mid-turn and continues seamlessly — so every local and cloud model shares the same long-term context.

### 7. Hardened Security & Local-First Privacy
- **OS Credential Store Encryption:** API keys are encrypted at rest via Electron `safeStorage` (**Windows DPAPI**, **macOS Keychain**, **Linux Secret Service**) and redacted from logs and error payloads; raw keys never enter the renderer process.
- **DNS-Rebinding & SSRF-Protected Network Layer:** Every outbound request passes through pre-flight DNS resolution and socket-level IP classification (`loopback`, `lan`, `public`, `reserved`). Turning on **Local-Only Mode** blocks every public IP address across chat, agents, memory, updates, and cloud TTS.
- **Sandboxed Renderer & Validated IPC:** Runs with `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, a strict Content Security Policy, and runtime `zod` schema validation on every IPC channel.

---

## Architecture Overview

```text
Lokos/
├── src/
│   ├── main/                 # Electron main process (Node.js + SQLite + OS Keystore)
│   │   ├── db/               # SQLite (node:sqlite) connection & versioned migrations (v1–v7)
│   │   ├── ipc/              # Typed IPC router & runtime Zod payload schemas
│   │   ├── net/              # SSRF & DNS-rebinding hardened HttpClient (undici)
│   │   ├── providers/        # 7 streaming provider adapters (OpenAI, Gemini, Anthropic, OpenRouter, Ollama, LM Studio, Compatible)
│   │   ├── security/         # Network policy classifier & OS safeStorage credential vault
│   │   └── services/         # Providers, Registry, Conversations, Router, Arena, Agents, Memory, Human Neural TTS, Updates
│   ├── preload/              # Minimal contextBridge exposing only whitelisted IPC channels
│   ├── renderer/             # React 19 + TypeScript + Tailwind CSS v4 + Zustand IDE UI
│   │   └── src/
│   │       ├── components/   # Command palette, model selector, markdown/KaTeX renderer, UI primitives
│   │       ├── lib/          # Typed IPC client, sentence-chunked neural audio player & 16kHz WAV mic capture
│   │       ├── store/        # Central Zustand store
│   │       └── views/        # Chat, Compare, Agents, Models & Providers, Prompts, Settings
│   └── shared/               # Pure TypeScript DTOs, provider catalog & IPC contracts
└── tests/                    # Vitest end-to-end service, security, router, memory, compaction & TTS suites
```

---

## Getting Started

### Prerequisites
- **Windows:** Run `Install.bat`; it installs Node.js LTS and npm with Windows Package Manager (`winget`) when a supported version is not already available, then installs the project dependencies.
- **macOS/Linux or manual setup:** **Node.js** `22.13+`, `23.5+`, or `24+` (uses built-in `node:sqlite`; required by current Electron/Vite dependencies)
- **npm** `10+` (included with Node.js; installed automatically by `Install.bat` on Windows)
- **Docker** *(recommended — keep Docker running for the best, near-instant local neural Text-to-Speech experience)*
- *(Optional for local `$0` LLM inference)* [Ollama](https://ollama.com) (`http://127.0.0.1:11434`) or [LM Studio](https://lmstudio.ai) (`http://127.0.0.1:1234/v1`)

### Local High-Speed TTS & Voice Transcription Setup (Docker Recommended)

> **Best Voice Experience:** While Lokos includes 30 `$0` cloud neural voices and instant offline OS voices out of the box, **having Docker running** lets you host both a local neural **Text-to-Speech (TTS)** model (**Kokoro 82M** for reading responses aloud) and a local **Speech-to-Text (STT)** model (**Faster-Whisper** for microphone voice input) directly in RAM with zero cloud latency.

#### A. Reading Text Aloud — Local TTS (`Kokoro-FastAPI`)
1. Make sure **Docker** is running, then start a local OpenAI-compatible Kokoro TTS container:
   ```bash
   # CPU (works on any machine)
   docker run -d --name lokos-tts -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest

   # Or NVIDIA GPU (even faster)
   docker run -d --gpus all --name lokos-tts -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-gpu:latest
   ```
2. In Lokos, open **Models → Add Provider**, select **Custom (OpenAI-Compatible)**, set the name to `Local Kokoro TTS` and the Base URL to `http://127.0.0.1:8880/v1`, and save.
3. Lokos automatically detects the local TTS endpoint and unlocks local studio voices (*Nova*, *Coral*, *Sage*, *Alloy*, *Echo*, *Onyx*, etc.) in the **Speak** menu and **Settings → AI**.

#### B. Microphone Voice Input — Local Speech-to-Text (`Faster-Whisper / Speaches`)
> *Note:* Kokoro handles **reading text out loud (TTS)** only. To transcribe your microphone speech locally via Docker (**STT**), run a local Whisper container alongside it (or enable Google Gemini / OpenAI):

1. Start an OpenAI-compatible Faster-Whisper container in Docker:
   ```bash
   # CPU
   docker run -d --name lokos-whisper -p 8000:8000 ghcr.io/speaches-ai/speaches:latest-cpu

   # Or NVIDIA GPU
   docker run -d --gpus all --name lokos-whisper -p 8000:8000 ghcr.io/speaches-ai/speaches:latest-cuda
   ```
2. Pull a fast Whisper model once inside the container:
   ```bash
   docker exec lokos-whisper uv tool run speaches-cli model download Systran/faster-whisper-small
   ```
3. In Lokos, open **Models → Add Provider**, select **Custom (OpenAI-Compatible)**, name it `Local Whisper STT`, set Base URL to `http://127.0.0.1:8000/v1` and Default Model to `Systran/faster-whisper-small`, and save.

### Installation & Development

```bash
# Install dependencies (Windows users can run Install.bat instead)
npm install

# Launch Lokos in hot-reload development mode
npm run dev
```

On Windows, run `Install.bat` once to install Node.js if needed, project dependencies, and the Electron runtime, then launch with `Start.bat`. Automatic Node.js installation requires Windows Package Manager (`winget`, included with App Installer) and an internet connection; Windows may ask for permission to install it. `Start.bat` runs setup automatically if the Electron runtime is missing.

### Typechecking, Testing & Production Build

```bash
# Run full TypeScript check (main + preload + renderer)
npm run typecheck

# Run the Vitest test suite
npm test

# Compile production bundles into out/
npm run build
```

### Packaging Desktop Installers

```bash
# Windows (NSIS installer)
npm run dist:win

# macOS (DMG)
npm run dist:mac

# Linux (AppImage)
npm run dist:linux
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+K` / `Cmd+K` | Open global command & conversation search palette |
| `Ctrl+N` / `Cmd+N` | Start a new chat conversation |
| `Ctrl+B` / `Cmd+B` | Toggle left navigation sidebar |
| `Ctrl+,` / `Cmd+,` | Open Settings |
| `Ctrl+Shift+.` / `Cmd+Shift+.` | **Emergency Stop** — immediately halt all active agent runs |
| `Enter` / `Shift+Enter` | Send message / Insert newline |

---

## Data & Privacy

All local data is stored in your OS user data directory (`%APPDATA%/lokos` on Windows, `~/Library/Application Support/lokos` on macOS, `~/.config/lokos` on Linux):
- `lokos.db` — SQLite WAL database containing conversations, agent runs, workspace file maps, prompt templates, routing rules, memories, and encrypted API key ciphertext.
- `logs/` — Rotating local diagnostic logs with automatic credential redaction.
- Zero telemetry, zero analytics servers, and zero cloud accounts required.
