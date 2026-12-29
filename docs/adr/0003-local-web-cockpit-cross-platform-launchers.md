> 🧠 **Obsidian Hub**: [[_Brain/Projects/Projects-for-Friends|Projects-for-Friends]] · [[Projects-for-Friends/CONTEXT|Projects-for-Friends/CONTEXT.md]]

# Local Web Cockpit with Cross-Platform 1-Click Launchers

We deliver the application as a single cross-platform Node.js + TypeScript codebase serving a local `localhost` React cockpit backed by Fastify, Server-Sent Events (SSE), and SQLite, wrapped in thin OS-specific 1-click setup and launch scripts (`setup-mac.command` / `start-mac.command` for macOS and `setup-windows.bat` / `start-windows.bat` for Windows). This gives non-technical users a friendly browser UI without terminal workflows while avoiding separate Mac/Windows codebases or binary signing hurdles.

## Considered Options

- **Packaged Electron or Tauri desktop binaries (`.dmg` / `.exe`)**: Rejected because bundling Chromium alongside Playwright creates ~250MB+ installers and triggers macOS Gatekeeper and Windows SmartScreen warnings without paid developer signing certificates.
- **Browser Extension (Chrome / Firefox-Zen)**: Rejected because users run different browsers (including Zen/Firefox and Chrome), MV3 background timers throttle unpredictably, and automating cross-tab Instagram sessions inside a daily personal browser is fragile.

## Consequences

- First-time installation requires Node.js LTS on the target machine, checked automatically with clear guided prompts in the macOS and Windows setup scripts.
- All local state (SQLite database, **Buyer Session** browser profile, and logs) lives strictly inside a project-local `data/` folder so moving or resetting the app is trivial.
