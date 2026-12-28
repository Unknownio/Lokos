# Lokos Cloud (web)

Always-on Lokos for phones, hosted on Vercel. Installable PWA for Android and iPhone.
Accounts use an Account Code + Recovery Password (no email). Chats, documents and memory are end-to-end encrypted in the browser.

Plan and progress: see `to-do.txt` in the repo root, section "LOKOS MOBILE / CLOUD".

## Dev
    cd web
    cp .env.example .env.local   # fill in values
    npm install
    npm run dev

## Deploy
Import the `web/` folder as a Vercel project (Root Directory = `web`), add a Neon Postgres database and the env vars from `.env.example`.

Cloud mode cannot run local models (LM Studio/Ollama), stdio MCP servers, screen watch or computer control.
