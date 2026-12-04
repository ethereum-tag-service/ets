# t4.ag Design Direction

**Date**: 2026-03-29
**Reference**: ENS homepage (ens.domains) — screenshot `ens-home.png` (kept outside this repository)
**Status**: Active

## Core Principle

Search-centric. The search bar IS the product. Everything else is secondary.

## Layout

- Spacious hero, centered search bar (ENS-style)
- Minimal nav: logo left, Connect Wallet right
- Below search bar: prompt buttons/links as discovery paths
  - "What?" — explainer
  - "Available" — browse unclaimed tags
  - "Recently minted/launched/deployed" — social proof feed
- Lots of whitespace. One action, one screen.

## Prompt Buttons

What happens when clicked (overlay, sliding pane, etc.) — TBD.
Search UX details — TBD.
Get the framework first.

## What This Replaces

Previous iteration was a dense 4-panel explorer layout (tag stream, info panel, header, search).
That code stays as the scaffold but the UX pivots to search-first, ENS-inspired.

## Anti-patterns

- NOT a dashboard or explorer
- NOT a dense log viewer
- NOT multiple panels competing for attention
- The search bar is not buried in a header — it's the hero
