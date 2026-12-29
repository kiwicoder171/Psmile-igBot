> 🧠 **Obsidian Hub**: [[_Brain/Projects/Projects-for-Friends|Projects-for-Friends]] · [[Projects-for-Friends/CONTEXT|Projects-for-Friends/CONTEXT.md]]

# Psmile-igBot — App Map (`Porcelain Studio Console`)

- **Entry**: `web/src/App.tsx` (Vite dev proxy `/api` → `http://127.0.0.1:4180`; production served statically by Fastify from `web/dist`).
- **State & API**: `web/src/store/useAppStore.ts` (Zustand + SSE `/api/events`), `web/src/lib/api.ts` (`X-Psmile-Token` bootstrap + 401 retry), `web/src/lib/audio.ts` (Web Audio synthesizer).
- **Shell**: `components/layout/Sidebar.tsx` (240px fixed nav), `TopBar.tsx` (Buyer Session pill, Launch/Focus Browser, Theme toggle, Crimson Kill-Switch), `SafetyBanner.tsx` (single-row Logged-Out / Checkpoint / Safety Halt recovery bar).
- **Views**:
  1. `views/DropCockpitView.tsx` — Shop selector, Drop Time (`HH:MM`) / Arm Now, 10Hz `tabular-nums` countdown, Dry-Run switch, Max Item Cap stepper, live Crimson Unlimited Mode switch, `NumberFlow` counters, Live Telemetry Feed (`TelemetryPostCard.tsx`), Dry-Run Profile Inspector (`InspectPostsModal.tsx`), and Run History (`RunHistoryDrawer.tsx`).
  2. `views/ShopsRulesView.tsx` — Multi-Shop CRUD, safety guards, custom regex/delimiter pattern rules with inline validation.
  3. `views/CaptionTesterView.tsx` — Side-by-side Thai/EN caption playground, 1-click `@lunayume.studio` fixtures, live pipeline trace & CF Policy verdict.
  4. `views/SettingsAlertsView.tsx` — Cadence/jitter, stagger (`400–800ms`), 15s Caption-Edit Watcher, Local Ollama toggle (off by default), audio chimes, write-only masked Discord/LINE webhooks, and Send Test Alert.
