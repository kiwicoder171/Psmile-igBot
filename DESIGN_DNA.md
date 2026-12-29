---
status: locked
tags: ["#status/locked", "design-dna", "porcelain-studio-console"]
register: "R1-R2"
---

> 🧠 **Obsidian Hub**: [[_Brain/Projects/Projects-for-Friends|Projects-for-Friends]] · [[Projects-for-Friends/CONTEXT|Projects-for-Friends/CONTEXT.md]]

# DESIGN_DNA — Porcelain Studio Console (`Psmile-igBot`)

> **Status**: `#status/locked` (approved via Domain Style Diagnosis + `inspo` MCP grounding + `no-slop-ui` + `pick-ui-library`)

## 1. Domain Diagnosis & Grounding

- **Product Archetype**: Real-time Instagram Drop Monitoring & Auto-CF Operational Cockpit for limited handmade ceramic/collector drops (Thai + English captions).
- **Expression Register**: `R1 Utility` → `R2 Composed` — zero visual clutter under 7:00 PM drop pressure; unambiguous state separation between `IDLE`, `ARMED`, `DRY-RUN`, `UNLIMITED`, and `SAFETY HALT`.
- **Macrostructure**: `Split Studio` (grounded in `inspo` MCP recommendation: fixed 240px left navigation sidebar + split live cockpit workspace where the Drop Control Strip & Armed Countdown anchor the left/top and the Live Detected Post Feed + Latency Telemetry anchor the right).
- **Reference Grounding**:
  - `inspo` MCP: `cartesia-ai` cool green-mineral data architecture (`#095028`, `#70BC84`, crisp structural hairlines) + `Split Studio` layout grammar.
  - `no-slop-ui`: Paired `Frost Bright` (light primary) and `Void Space` (dark companion) operational palettes; zero hero bloat, zero metric-card grids by habit, zero glassmorphism halos.

## 2. Six-Axis Design Language Fingerprint

| Axis | Locked Value | Rationale |
| :--- | :--- | :--- |
| **Surface** | Light primary (`#F6F8F9` mineral porcelain, `#FFFFFF` panes) + paired Dark (`#0D1117` void slate, `#151B23` panes) | High contrast under daylight and evening 7 PM drop sessions; full system/manual theme toggle. |
| **Chroma** | Low-chroma neutral canvas + high-clarity semantic signals only | Eliminates false visual urgency; colour carries operational meaning exclusively. |
| **Type** | `IBM Plex Sans Thai` + `Inter` (UI) · `JetBrains Mono` (`tabular-nums`, countdowns/codes/latency) | Clean Thai diacritic & tone-mark rendering (`เมี้ยวเมี้ยว`, `เดซี่ซี่`, `ฟ้า`) with zero jitter on 10Hz countdown ticks. |
| **Density** | Medium-tight operational (`4 / 8 / 12 / 16 / 24px` spacing scale) | Fits countdown, mode toggles, cap control, kill-switch, and live post feed in one 1280×800 viewport without scrolling. |
| **Radius** | Soft-crisp (`6px` buttons/inputs/badges, `10px` cards/panels) | Restrained engineering precision; no pill-button clutter or oversized 24px bubbles. |
| **Imagery** | Real fetched Instagram post thumbnails + 16–20px monochrome `lucide-react` icons | Zero decorative illustrations, stock photos, emojis-as-UI-chrome, or ambient gradient blobs. |

## 3. Token System (Light & Dark Paired)

```css
:root {
  /* Porcelain Studio (Light) */
  --bg-canvas: #F6F8F9;
  --bg-surface: #FFFFFF;
  --bg-subtle: #EEF2F5;
  --border-hairline: #DDE3E8;
  --border-strong: #C5CFD8;
  --text-primary: #0F172A;
  --text-secondary: #475569;
  --text-muted: #64748B;

  /* Semantic Operational Signals */
  --accent-armed: #0F766E;       /* Kiln-jade teal: Armed / CF Success / Primary CTA */
  --accent-armed-soft: #CCFBF1;
  --accent-danger: #DC2626;      /* Crimson: Kill-Switch, Safety Halt, Unlimited Mode */
  --accent-danger-soft: #FEE2E2;
  --accent-warn: #D97706;        /* Amber: Dry-Run, Skipped Post, Pre-Warm */
  --accent-warn-soft: #FEF3C7;
  --accent-info: #0284C7;        /* Cerulean: Caption-Edit Watcher / Info */
}

[data-theme="dark"] {
  /* Void Slate (Dark) */
  --bg-canvas: #0D1117;
  --bg-surface: #151B23;
  --bg-subtle: #1E2631;
  --border-hairline: #26303D;
  --border-strong: #374557;
  --text-primary: #F1F5F9;
  --text-secondary: #94A3B8;
  --text-muted: #64748B;

  --accent-armed: #14B8A6;
  --accent-armed-soft: rgba(20, 184, 166, 0.16);
  --accent-danger: #F43F5E;
  --accent-danger-soft: rgba(244, 63, 94, 0.16);
  --accent-warn: #F59E0B;
  --accent-warn-soft: rgba(245, 158, 11, 0.16);
  --accent-info: #38BDF8;
}
```

## 4. Style-Matched Component Stack (`pick-ui-library`)

| Slot | Chosen Library | Why It Fits `Porcelain Studio Console` |
| :--- | :--- | :--- |
| **Core Controls & Primitives** | `@base-ui-components/react` (`coss ui` dense patterns) + Tailwind CSS v4 | Accessible switches, dialogs, number steppers (Max Item Cap), tabs, and comboboxes with dense `R1–R2` ergonomics and zero animation bloat. |
| **Animated Integer Counters** | `@number-flow/react` (`NumberFlow`) | Smooth mechanical transitions for CF Sent / Detected counters while the 10Hz countdown timer stays raw `tabular-nums` CSS for zero lag. |
| **Toasts & Urgent Notices** | `sonner` | Crisp non-blocking confirmations plus persistent high-contrast alerts on `Safety Halt` / `429` checkpoints. |
| **Icons** | `lucide-react` | Consistent 16–20px monochrome functional icons; never emoji salad. |
| **Client State** | `zustand` | Clean real-time state synced to backend SSE stream without prop drilling. |
| **Variant Styling** | `clsx` + `class-variance-authority` (`cva`) | Typed visual states for `Idle`, `Scheduled`, `Pre-Warm`, `Armed`, `Dry-Run`, `Unlimited`, and `Safety Halt`. |

## 5. Navigation & Screen Map (4 Primary Views + Modal States)

1. **Drop Cockpit** *(Default)*: Top operational bar (Buyer Session badge + Launch IG Login button + Theme toggle + Global Kill-Switch), split main pane with **Drop Arming & Policy Console** (Shop selector, quick **Arm Now** or manual **Drop Time (`HH:MM`)** input for 5–10 min pre-drop arming, tabular countdown, Dry-Run switch, Max Item Cap stepper, high-contrast Crimson **Unlimited Mode** on-demand switch) and **Live Drop Telemetry Feed** (real-time post cards with thumbnail, extracted Reservation Code pill, latency ms, action outcome / skip reason).
2. **Shops & Rules**: Multi-shop registry (pre-seeded `@lunayume.studio`), custom pattern rule builder, per-shop safety guards (default Max Item Cap, comment-count cutoff, optional max price ceiling, keyword include/exclude).
3. **Caption Tester**: Side-by-side Thai/EN caption input + live pipeline trace (`Raw` → `Thai-Safe Normalized` → `Rule/Structural Match` → `Reservation Code`, `Price`, `Sold`, `Confidence`, `Latency ms`) with 1-click `@lunayume.studio` preset fixtures.
4. **Settings & Alerts**: Burst polling cadence/jitter, multi-post stagger delay (`400–800ms`), 15s caption-edit watcher toggle, optional Local Ollama endpoint/model configuration, desktop chime + LINE/Discord webhook config with live "Send Test Alert" button.
5. **Safety Halt / Checkpoint Banner & Onboarding Drawer**: Unmistakable top alert banner whenever `Buyer Session` is unauthenticated or Instagram returns `429`/checkpoint, offering a 1-click "Focus Browser Window" recovery action.

## 6. Anti-Slop & Motion Guardrails

- **Motion**: `120–180ms ease` opacity/colour transitions only; composite-only (`transform`, `opacity`) for dialogs (`scale(0.96) → 1`); zero bounce, zero hover elevation transforms, full `prefers-reduced-motion` support.
- **Banned Patterns**: No floating glassmorphism shells, no `blur-2xl` halos, no ALL-CAPS tracked eyebrows above every section, no decorative hero banners, no fake charts, no `transition: all`, no hardcoded light-only or dark-only styles.
