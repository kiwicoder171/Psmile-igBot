> 🧠 **Obsidian Hub**: [[_Brain/Projects/Projects-for-Friends|Projects-for-Friends]] · [[Projects-for-Friends/CONTEXT|Projects-for-Friends/CONTEXT.md]]

# Psmile IG CF Drop Bot

A local cross-platform tool that monitors Instagram seller drops and automatically posts reservation comments (`จองของ` / `CF`) using dynamically extracted Thai and English codes.

## Language

### Instagram Entities

**Shop**:
An Instagram seller account (for example, `@lunayume.studio`) that releases limited items through scheduled posts.
_Avoid_: Account, target, creator, store

**Buyer Session**:
The user's single authenticated Instagram browser session used to inspect a **Shop** and submit a **Reservation Comment**.
_Avoid_: Bot account, login, credentials, cookie jar

**Drop**:
A scheduled release event by a **Shop** during which one or more **Drop Posts** are published in rapid succession.
_Avoid_: Release, launch, sale, batch

**Drop Post**:
An Instagram post published by a **Shop** during a **Drop Window** that offers an item for reservation via a **Reservation Code**.
_Avoid_: Item post, product post, listing

**Non-Drop Post**:
A post published by a **Shop** that does not offer an available item for reservation, such as delay notices, promos, teasers, or posts already marked sold.
_Avoid_: Notice, noise post, update

### Reservation & Extraction

**Reservation Code**:
The exact Thai or English word or short phrase specified in a **Drop Post** caption that a buyer must comment to claim the item (for example, `ฟ้า`, `เมี้ยวเมี้ยว`, `เดซี่ซี่`, `เดซี่`), stripped of surrounding wrappers, arrows, quotes, and decorative emojis.
_Avoid_: Keyword, password, trigger, CF text

**Reservation Comment**:
The comment submitted under a **Drop Post** containing its extracted **Reservation Code** to claim queue priority.
_Avoid_: Auto-reply, message, bid

### Drop Execution & Controls

**Drop Window**:
The armed time span around a **Drop** — beginning shortly before the scheduled release time and ending upon timeout, cap completion, or **Safety Halt** — during which the bot actively monitors for new **Drop Posts**.
_Avoid_: Polling loop, watch session, active window

**CF Policy**:
The active rule set governing whether a detected **Drop Post** receives a **Reservation Comment**, combining either a **Max Item Cap** or **Unlimited Mode** with per-**Shop** safety guards (sold check, comment-count cutoff, price ceiling, keyword filters, and deduplication).
_Avoid_: Filter config, bot settings, ruleset

**Max Item Cap**:
The maximum number of **Reservation Comments** allowed during a single **Drop Window** before the bot disarms automatically to protect against a **Shop**'s `CF no CC` cancellation penalty.
_Avoid_: Limit, quota, budget

**Unlimited Mode**:
An on-demand dashboard toggle that overrides the **Max Item Cap** so every eligible **Drop Post** during a **Drop Window** receives a **Reservation Comment**.
_Avoid_: Unconditional mode, spam mode, bypass

**Dry-Run Mode**:
A live monitoring mode that performs real **Shop** polling, **Reservation Code** extraction, and **CF Policy** evaluation without submitting any **Reservation Comment** to Instagram.
_Avoid_: Simulation, test mode, sandbox

**Safety Halt**:
An immediate automatic stop of an active **Drop Window** triggered by an Instagram rate limit (`429`), security checkpoint, login redirect, or user kill-switch, accompanied by an urgent alert.
_Avoid_: Crash, pause, error state
