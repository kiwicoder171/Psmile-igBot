> 🧠 **Obsidian Hub**: [[_Brain/Projects/Projects-for-Friends|Projects-for-Friends]] · [[Projects-for-Friends/CONTEXT|Projects-for-Friends/CONTEXT.md]]

# Psmile-igBot — Project Context

**Summary**: Local cross-platform Instagram CF Drop Bot & operational web cockpit (`http://127.0.0.1:4180`) for Thai handmade/collector drops (pre-seeded for `@lunayume.studio`). Drives Instagram's same-origin Web API inside a persistent Playwright Chromium **Buyer Session** with `<5ms` local Thai-safe **Reservation Code** extraction, 15s **Caption-Edit Watcher**, `400–800ms` staggered dispatch, **Max Item Cap** / on-demand **Unlimited Mode**, **Dry-Run Mode**, **Safety Halt**, and cross-platform audio + Discord/LINE alerts.

## Architecture & Packages
- **Root Launchers**: `setup-mac.command`, `start-mac.command`, `setup-windows.bat`, `start-windows.bat`, `package.json` (Node `>=22.13.0` for built-in `node:sqlite`), `.gitignore`.
- **`packages/core/` (`@psmile/core`)**: Zero-dependency Thai-safe normalizer (preserves `ำ` `U+0E33`), 3-stage extractor (custom regex/delimiter rules w/ ReDoS guard → built-in Thai/EN rules → structural scorer → optional Local Ollama), `evaluateCfPolicy`, 5 `@lunayume.studio` golden fixtures, and cross-platform `createAlertDispatcher` (`afplay` / PowerShell beep / Discord / LINE w/ SSRF & secret masking).
- **`server/` (`@psmile/server`)**: Fastify HTTP+SSE server bound strictly to `127.0.0.1:4180`, `node:sqlite` (`data/psmile.db`) w/ AES-256-GCM at-rest webhook encryption & `UNIQUE(shop_id, post_pk)` deduplication, per-boot `X-Psmile-Token` (`401`) + loopback Origin/Fetch-Site guard (`403`) + sliding-window rate limiter (`429`), `PlaywrightInstagramGateway` (same-origin Web API + network-confirmed DOM fallback + zero-retry `SafetyHaltSignal`), and deterministic `DropOrchestrator` (`IDLE → SCHEDULED → PRE_WARM → ARMED_BURST → DISARMED | SAFETY_HALT`).
- **`web/` (`@psmile/web`)**: React 19 + Vite 6 + Tailwind CSS v4 + `@base-ui/react` + `@number-flow/react` + `sonner` + `zustand` implementing `DESIGN_DNA.md` (`Porcelain Studio Console` Light & Void Slate Dark).

## Canonical Docs
- `GLOSSARY.md` · `DESIGN_DNA.md` (`#status/locked`) · `APP-MAP.md` · `docs/adr/0001–0003`

## Latest Shipped Milestone (2026-12-29)
- Implemented all 6 tickets (`01`–`06`) end-to-end via 3-worker `/swarm`.
- **Verification**: `npm run build` clean; `npm test` **59/59 passed** (`32/32` core @ `0.015ms` median extraction + `27/27` server routes/seam/security tests).
- **Dual QA**: Patched all 7 Codex CLI (`gpt-6-astra`) findings (DOM response confirmation, `401`/`403`/`429` route guards, disarm+rearm poll recovery, cross-run comment isolation, SSE session cache sync, `armDrop` telemetry preservation & halt check) and verified 0 console / 0 HTTP errors + 14-capture Light/Dark `/ui-journey-review` at `1280×800`.
