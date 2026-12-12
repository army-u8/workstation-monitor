# PRODUCT.md — VibeDesk / Workstation Monitor

> Written via the impeccable init flow, 2026-12-01. Facts sourced from AGENTS.md,
> DESIGN.md and the user's structured answers; inferred items are labeled **[inferred]**.

## Product

**VibeDesk (Workstation Monitor)** — a self-hosted, single-binary macOS workstation
mission control & AI coding cockpit. Rust (Axum) + SolidJS, real-time telemetry.

## Audience

A single professional developer running many AI agents, shells and toolchains on one
Apple Silicon Mac. Technically fluent; wants answers, not tutorials. **[inferred]** Uses
it intermittently during debugging sessions and environment cleanups, not continuously.

## Core jobs

1. **Diagnose**: find what is wrong with this workstation right now (secrets exposed,
   broken PATH, conflicting toolchains) and act on it.
2. **Observe**: live hardware / network / AI-agent telemetry at a glance.
3. **Reference**: look up a specific command, variable or port when needed.

## Cultural home

Native macOS developer utilities at their best: Activity Monitor, iStat Menus,
Raycast — instrument-grade, dark, precise, information-first. Not a marketing site,
not a game HUD.

## What success looks like

The user opens a page, and the *conclusion* ("you have 1 critical problem, here is the
evidence") is visible within seconds, with every supporting detail one click away —
never buried in flat lists.

## Quality bar

- Density with discipline; monospace for all data values (per DESIGN.md).
- Bilingual (zh/en) with zero hardcoded copy — enforced by `i18n:check`.
- The user explicitly rejects: text too small/dense, endless scrolling pages, gaudy
  decoration (glow, badges piled up). Readability over density, restraint over flourish.
