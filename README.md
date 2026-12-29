# Psmile IG CF Drop Bot

A local cross-platform web cockpit (`http://127.0.0.1:4180`) for monitoring Thai/English Instagram seller drops (pre-configured for `@lunayume.studio`), extracting **Reservation Codes** locally in `<5ms`, and posting staggered **Reservation Comments** through your own persistent Playwright Chromium **Buyer Session** — with zero cloud API keys and zero stored passwords.

## Features

- **1-Click macOS & Windows Launchers**: Double-click setup and start scripts — no terminal workflow needed after installing Node.js.
- **Zero-Password Persistent Buyer Session**: Sign in interactively once inside the managed Chromium window (including 2FA). Your session stays local inside `data/ig-profile/`.
- **Thai-Safe `<5ms` Code Extractor**: Normalizes stylized Instagram Unicode fonts (`𝑵𝒐. 4`, `𝑷𝒓𝒊𝒄𝒆 : sold.-`) without corrupting composed Thai `ำ` (`U+0E33`), handles Thai/EN CF prefixes, arrows, quotes, and emojis, rejects sold/teaser posts, and supports per-Shop custom rules + optional local Ollama fallback.
- **Drop Cockpit & Safety Guards**:
  - Quick **Drop Time (`HH:MM`)** scheduler (`T-60s` pre-warm + baseline snapshot) or **Arm Now**.
  - **Dry-Run Mode** (live polling, extraction, and policy evaluation without commenting).
  - **Max Item Cap** (auto-disarms to protect against `CF no CC`) + on-demand **Unlimited Mode** switch.
  - 15-second **Caption-Edit Watcher**, `400–800ms` burst stagger queue, strict SQLite per-post deduplication, global **Kill-Switch**, and instant **Safety Halt** on HTTP `429` / login redirect / security checkpoint.
- **Alerts**: Cross-platform desktop/browser chimes plus optional Discord and LINE webhook notifications.

## Quick Start (macOS & Windows)

### Prerequisites
- **[Node.js 22.13+ (LTS)](https://nodejs.org/)** installed on your computer.

### macOS
1. **First-time setup**: Double-click `setup-mac.command` (or run `./setup-mac.command` in Terminal).
   - Installs dependencies, downloads Playwright Chromium, and builds the app.
2. **Every time after**: Double-click `start-mac.command` — starts the local server on `http://127.0.0.1:4180` and opens the cockpit in your browser.

### Windows
1. **First-time setup**: Double-click `setup-windows.bat`.
2. **Every time after**: Double-click `start-windows.bat` — starts the local server and opens `http://127.0.0.1:4180`.

### First Drop Checklist
1. Click **Launch IG Login** in the top bar and sign in to Instagram once inside the managed browser window.
2. Open **Caption Tester** to preview `@lunayume.studio` presets or paste custom seller captions.
3. Keep **Dry-Run Mode** ON for your first test run or click **Inspect Live Posts** to verify live detection before arming a real drop.

## Development & Tests

```bash
npm run build   # Build @psmile/core, server, and web cockpit
npm test        # Run all 59 unit, API, security, and orchestrator seam tests
npm start       # Start production server on http://127.0.0.1:4180
```

> **Note**: All local data (`data/psmile.db`, `data/ig-profile/`, encryption key) is gitignored and stored strictly on your own machine. This tool never attempts to bypass CAPTCHAs or Instagram security checkpoints — any challenge triggers an immediate **Safety Halt** for manual resolution.
