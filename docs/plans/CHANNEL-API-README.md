<!-- last-reviewed: 2026-04-29 -->
# ETS Channel API — Orientation

**You are here:** Reading this file because you found a Channel API document and want to know how it relates to the others.

The Channel API is being built across three coordinated artifacts: a canonical implementation plan, a bead epic, and a standalone design note that captures one major decision in detail. **Read in this order:**

## 1. Implementation plan (canonical)

**`ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md`** (currently v2.5 — see status header).

This is the single source of truth for what gets built. It covers contracts, API service, subgraph, explorer, tests, observability, rollout, and acceptance criteria. Every other artifact references back to this.

If you're an implementer or reviewer, **start here**.

## 2. Bead epic (work tracking)

**Epic: `ets-1csp`** (49 children + 1 epic) — view via `br show ets-1csp` or `bv -robot-bead ets-1csp`.

The bead epic decomposes the implementation plan into work items. Each bead has its own description + design + acceptance_criteria + dependencies. Workers spawned via `/ph:spawn` execute against this epic.

If you're working on a specific piece, find your bead via `br ready` or `br show ets-1csp`. Bead bodies are intended to be self-contained — you should be able to execute without re-opening the plan, but the plan is the disambiguator if anything is unclear.

## 3. Design history (one decision in depth)

**`ETS-CHANNEL-API-HOSTED-SUBMITTER-REGISTRY-DESIGN.md`** — *status: SUPERSEDED*.

This is a design exploration document. It originally proposed a global onchain `ETSApiSubmitterRegistry` as the authorization primitive for sponsored execution. After review, we landed on a simpler model (signer signature is the sole trust object for sponsored writes; no per-channel submitter allowlist). The original proposal is preserved as design history; the **"Decision and Supersession"** section at the bottom captures the chosen direction with a defensive case + anticipated counter-arguments.

The chosen model is folded into the implementation plan and the bead epic. You don't need to read this doc to implement v1 — but if you wonder "why don't we have a submitter registry?" or "could we add one later?", the answer is in this doc.

## Earlier review materials (preserved for reasoning trail)

- **`ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md`** — v1 of the plan (predecessor to v2). Kept for historical reference; superseded by v2.
- **`ETS-CHANNEL-API-IMPLEMENTATION-PLAN-CODEX.md`** — first Codex review of the v1 plan. Findings folded into v2.
- **`ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2-codex.md`** — first Codex re-review of v2. Findings folded into v2.4.

## Aligned shipping work (read these for context, not changes)

The Channel API does NOT modify the existing sponsor model in `apps/data-api/`. The sponsor model is shipping production code and the Channel API aligns with it additively:

- **`SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md`** — canonical sponsor model spec (gas vs fee sponsor, `AttributionSource = OBSERVED | CORRECTED`, `TaggerSelfModified` correction pattern).
- **`SPONSOR-CUTOVER.md`** — cutover status + the `NEXT_PUBLIC_SPONSOR_UI_ENABLED` feature flag.

The implementation plan §1.6 explains how the Channel API's two new orthogonal axes (`attributionMode` for consent + `settlementPayer` for router-funded payments) layer alongside the existing sponsor fields without redefining them.

## Working with the bead epic

```bash
# See the epic and entry points
br show ets-1csp
br ready

# Inspect a specific bead
br show ets-1csp.7        # the IChannelApiPolicy interface
br show ets-1csp.11       # the unified channel write-path refactor
br show ets-1csp.41       # Tagcaster migration

# Visualize dependencies
bv -robot-bead ets-1csp
bv -robot-blocker-chain ets-1csp.11

# Check for cycles before assigning work
br dep cycles
```

## Spawn baseline tag

The state at which workers spawn is tagged for reference — see `git tag --list 'channel-api-*'`. Use the tag if you need to compare worker output against the spawn-time baseline.
