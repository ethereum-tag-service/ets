# ETS Channel API — Implementation Plan (v2)

**Source PRD:** `ets_channel_api_prd_v1.md` (not in this repository)
**Predecessor:** `docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md` (v1)
**Codex reviews integrated:** `docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-CODEX.md` (initial), `docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2-codex.md` (re-review)
**Aligned with shipping work:** `docs/plans/SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md`, `docs/plans/SPONSOR-CUTOVER.md`
**Status:** Draft v2.5 — drops the per-channel `sponsoredSubmitters[channel]` allowlist for sponsored mode; signer signature alone is the trust object. The HTTP API operates a submitter pool as an offchain operational concern (no contract-level submitter check for sponsored mode). Anyone with a valid signed envelope can broadcast it (paying their own gas if not using the API). Channel operators retain sovereignty: self-host or use ETS-hosted, both work without ETS approval. A global `ETSApiSubmitterRegistry` is captured as deferred (additive when needed) — see standalone design doc `ETS-CHANNEL-API-HOSTED-SUBMITTER-REGISTRY-DESIGN.md` for the design exploration and decision rationale.

Builds on v2.4 (Codex re-review #2 fixes: implicit-self carve-out, two-phase auth decision tree, txHash-based sponsor join, factory auto-install + backfill, external-consumer audit gate) and v2.3 (user-story walkthrough, attribution model, sponsor-spec alignment, policyRevision freshness, finality state machine, lifecycle defaults, low-cardinality metrics, app-owned migrations).
**Owner:** ETS Core
**Target start:** 2026-04-28
**Target v1 cut:** 2026-07-07 (10 weeks)

---

## 0. Meta

- **Project:** ETS Channel API
- **Target users:** Channel operators (the protagonist — see §1 *Who this is for*). Agents and end users participate through *someone's* channel; they are not customers of the API itself.
- **Problem:** Today, tagging through a channel requires going through `onlyOwner` relay paths that bypass plugin hooks. Agents and app backends cannot transact against ETS without custom per-channel plumbing. There is no uniform HTTP surface, no atomic USDC-funded path, and no protocol-level mechanism to verify that a channel's attribution claim about a tagger reflects the tagger's actual consent.
- **Constraints:**
  - Must not weaken the onchain invariant: *channel funds are only spent when authorization is verifiable by the channel contract or an installed plugin.*
  - Must work with the existing `ETSChannel` beacon proxy and plugin architecture. The channel's legacy quartet (`applyTagsFor`, `applyTagsForMany`, `applyTagsForManyBestEffort`, plus `replaceTagsFor*` / `removeTagsFor*`) and direct-call signatures (`applyTags(rawInput[])`, `replaceTags(rawInput[])`, `removeTags(rawInput[])`) are **removed** as part of this refactor — see §3.0. The unified `(request, authorization)` entry points subsume them with `implicit-self` attribution covering the direct-call use case.
  - **Must preserve `taggerModifyTags()` and `TaggerSelfModified` on ETS Core.** These are sovereignty primitives AND the mechanism the shipping sponsor model depends on for its correction pattern. See §1.6.
  - Must support localhost / Base Sepolia / Base mainnet in parity.
  - Keys are role-separated. The API never holds user funds or private keys on behalf of end users.
- **Environment:**
  - API app runtime: **TypeScript**, Node.js **v20.19.4**.
  - Contracts toolchain: **Node 22** for Hardhat 3 compile/test/deploy in `packages/contracts/`.
  - Web framework: **Fastify 5**.
  - Chain libs: **viem 2.x**. No new ethers usage.
  - Contracts: Solidity **0.8.12**, Hardhat 3, Ignition.
  - Payment funding: **one agent path, atomic only.** `ChannelApiSettlementRouter` performs USDC→WETH→ETH top-up and calls the channel's tagging entry point in a single transaction, gated by a payer-signed router execution intent bound to the request hash and swap constraints. There is no off-chain reimbursement path, no post-success capture worker, and no operator credit model.
  - Durable state: operation ledger stored in a dedicated `channel_api` schema inside the existing shared Postgres service. **Schema and migrations owned by `apps/channel-api/drizzle/`**, not by `ets-core-processor`.
  - Observability: OpenTelemetry (traces + metrics), structured pino logs, existing ETS Observatory for flow correlation.
  - Deployment: standalone app at `apps/channel-api/`. Hosted same way as `apps/data-api`.
  - Chain-pinned addresses (USDC, WETH9, Uniswap V3 SwapRouter02 per chain) sourced from Base docs at deploy time and codified in `packages/contracts/src/deployments.ts`.

---

## 1. Goals / Non-Goals

### Who this is for

The Channel API has **no use case outside a channel context.** Every request — `/quote`, `/tag`, `/capabilities` — operates against exactly one channel, and that channel's policy plugin is what decides whether the call is allowed, who pays, who can sign, what the limits are, and what attribution claims the channel may make. Strip the channel away and there is nothing left to expose.

**Target user is the channel operator.** Power users and agents are participants in *someone's* channel, not customers of the API itself. There is no API user account; there is no API key. The unit of opt-in is a channel, performed by its owner, onchain. Even an individual using the API directly is doing one of two things: (a) tagging through someone else's channel (the operator's policy still governs them), or (b) running their own channel (in which case they **are** a channel operator, even if it's a channel of one). There is no third mode.

**Implications for design (load-bearing, not aesthetic):**

- **No implicit default channel.** The path always carries `{channelRef}`.
- **Onboarding to the API is onboarding *a channel* to the API.** The channel owner installs `ChannelApiPolicyPlugin`, flips `apiEnabled`, opts into the funding modes they want, opts into the attribution modes they will accept, registers signers and submitters. The API has no separate sign-up surface, no platform-issued credentials, no out-of-band trust.
- **Most-restrictive launch state.** New channels start with `apiEnabled=false`, every funding mode disabled, every API-relayed attribution mode disabled, no signers, no submitters. Owners enable what they want. ETS Reference Channel ships pre-configured. (`implicit-self` direct calls remain universally available since they're just direct user wallet calls — they don't require API enablement.)
- **Every surface reinforces the channel framing.** Error messages, capabilities responses, observatory dashboards, metric labels, and docs are all channel-first.
- **Naming hygiene (in this plan):** the protocol's first-party deployed channel is referred to throughout as **"ETS Reference Channel"** to avoid the historical collision with `ETSChannel.sol` (the contract every channel is built from). A docs sweep applies this rename before v1 ships — see T0.6.

### User stories (the two paths v1 supports)

The protagonist is **Maya, a channel operator**. She owns an `ETSChannel`, controls its policy plugin onchain, and decides who's allowed to tag through it.

#### Story 1 — Sponsored: "My users shouldn't need a wallet for this"

> *As Maya, I want my app's users to tag through my channel without a wallet popup or paying gas. I'll pay the protocol fee from my prefunded channel — that's the cost of running a free product.*

**One-time setup:** Maya installs `ChannelApiPolicyPlugin`, flips `apiEnabled` and `mode=sponsored`, registers her backend's signer key in `authorizedSigners`, declares which attribution modes she'll accept (`asserted` for ambient/inferred attribution; `self` and `delegated` for proven consent), sets a `spendCapPerWindowWei`, and funds the channel with ETH. (No per-channel submitter allowlist — anyone with a valid signed envelope can broadcast; the signature is the auth.)

**Per-tag flow:** Maya's backend posts user activity to `/quote`, signs the canonical envelope with her signer key, posts to `/tag`. The API picks any submitter from its pool and broadcasts; the channel pays the fee from its prefunded ETH; hooks fire normally; attribution mode is recorded onchain alongside the canonical sponsor fields the existing sponsor model already tracks. (Maya could also self-host: sign the envelope and broadcast via her own backend, paying her own gas. The contract behaves identically — the signer signature is the auth.)

#### Story 2 — Router-funded: "I want to accept tags from agents I've never heard of"

> *As Maya, I want autonomous agents to tag through my channel without my underwriting them. They have USDC; they should pay. I won't run a billing system, and I won't trust an API to capture money on my behalf after the fact.*

**One-time setup:** Maya installs the policy plugin, flips `mode=router`, allowlists the singleton `ChannelApiSettlementRouter` in `routerSubmitters`. She does **not** need to prefund the channel for these requests.

**Per-tag flow:** Agent posts to `/tx-plan`, signs both an EIP-3009 USDC authorization for the router and a payer-bound `RouterExecutionIntent`, then submits the router tx (or hands it to a relayer). In one atomic transaction: USDC is pulled, swapped exact-output to ETH, deposited into Maya's channel, the tag is applied, residual USDC is refunded. Any revert reverts everything.

#### Why there is no Story 3

There is no off-chain reimbursement path, no x402 post-success capture, no operator credit risk. Both stories settle atomically per-request. If a use case requires deferred settlement, it is a v2+ design conversation — see Guiding principles.

### Guiding principles

1. **Atomic on-chain settlement or don't ship.** Every paid agent write must settle in a single transaction. If an atomic path cannot serve a use case, we do not build a non-atomic fallback.
2. **Keep infrastructure on-chain whenever possible.** The protocol layer is the source of truth for authorization, fees, attribution provenance, and state transitions. Off-chain services exist only to canonicalize input, surface errors, and observe state — never to hold funds, reconcile deferred payments, or re-run write-path logic the contract already enforces.
3. **Provenance is the product.** "Who tagged what" and "who paid for it" are the protocol's core promises. The system must distinguish — and surface — both axes: attribution (consent) and sponsorship (payment). Both are visible, both are queryable, neither is collapsed.
4. **Hooks always run.** No path bypasses installed plugins. The "best effort" hook-bypass family in legacy contracts is removed, not preserved.
5. **Preserve sovereignty primitives.** `taggerModifyTags()` on ETS Core remains untouched. It's the protocol's escape hatch for taggers to modify their own records bypassing channel policy. The Channel API adds new authorization paths; it never reduces this baseline.
6. **Most-restrictive defaults.** New channels launch in lockdown. Operators enable each mode deliberately. The capability surface should never be "permissive by default with operator opt-out."

### Goals (v1)

1. **Explicit channel-scoped HTTP surface** — every state-changing route is `…/channels/{channelRef}/…`. `{channelRef}` is a checksummed address or a registered name resolved via `ETSAccessControls.getChannelAddressFromName(...)`.
2. **Single unified onchain write path per action.** All API-driven writes go through three self-named functions on `ETSChannel`: `applyTags(request, payload, auth)`, `replaceTags(request, payload, auth)`, `removeTags(request, payload, auth)`. Each runs hooks. The legacy quartet (`applyTagsFor*` / `replaceTagsFor*` / `removeTagsFor*` / `*BestEffort`) and the legacy direct-call signatures (`applyTags(rawInput[])`, etc.) are removed; the unified entry points subsume them via `implicit-self` attribution when the tagger calls directly.
3. **Agent-paid flow (router-funded)** working end-to-end against a real channel on Base Sepolia. The payer signs a USDC EIP-3009 authorization, a payer-bound router execution intent, and the canonical request envelope; anyone may submit the router tx; the router atomically pulls USDC, swaps to ETH, tops up the channel, and calls the channel's tagging entry point.
4. **Channel-sponsored flow** — a backend signer registered in the policy plugin signs a canonical envelope; **anyone** (the API, the channel's own backend, any third party with the envelope) can broadcast it to the same entry point. The signer signature is the sole authorization — the contract does not gatekeep on `msg.sender` for sponsored writes. Channel pays protocol + plugin fees from its prefunded ETH balance.
5. **Onchain attribution model** with four modes: `asserted`, `delegated`, `self`, `implicit-self`. Channel owners declare which modes they accept. Every record stores its attribution mode onchain. Modifications respect the **Provenance Floor Rule** — see §2.5.
6. **Sponsor model alignment.** The Channel API does not redefine the existing sponsor model — it produces operations that the shipping sponsor handlers attribute correctly. New: `settlementPayer` (USDC payer in router mode) layered alongside `gasSponsor` and `feeSponsor`. See §1.6 and §2.5.
7. **Offchain delegation in v1.** Taggers grant time-bounded, per-channel delegation by signing an EIP-712 `Delegation` message — no onchain transaction or ETH required. Revocation is a single-tx universal epoch bump per tagger. Onchain per-channel delegation registry is captured for v2 (see §3.5) but not built in v1.
8. **Onchain policy** stored in `ChannelApiPolicyPlugin`: `apiEnabled`, mode toggles (per funding mode and per attribution mode), `routerSubmitters` allowlist (for the singleton SettlementRouter address per chain — sponsored mode does NOT have a per-channel submitter allowlist; signer signature is the sole auth), `authorizedSigners` allowlist with lifecycle `validUntil`, `taggerEpoch` for delegation revocation, `usedRequestHash` set for replay protection, `policyRevision` monotonic counter for freshness, `maxFeePerRequestWei`, `spendCapPerWindowWei`, request-size limits.
9. **Horizontal scaling primitives.** `usedRequestHash` set replaces sequential signer nonces, enabling parallel signing and submission. Submitter allowlists are sets, not single addresses. Throughput equation in §8.4.
10. **Durable operation state with explicit finality.** Operation states distinguish `submitted` (sent), `confirmed` (receipt seen), `finalized` (depth threshold reached), `reorged`, and `completed`. `GET /operations/{id}` is the recovery surface.
11. **No silent fallbacks** — every rejection is an explicit, typed error with an actionable `reason`.
12. **Tagcaster migrated** to use `ChannelApiPolicyPlugin` signers (its operator key separated from channel ownership; plugin hooks fire on its traffic for the first time). Migration completes before legacy contract surface drops.
13. **Loud + noisy provenance surfacing.** Every API response, subgraph entity, explorer view, and dashboard renders both `attributionMode` (consent) and sponsor facts (payment) as first-class data. Channels accepting only `asserted` look visibly different. Neutral language; no shaming, no warnings — just fidelity.

### Non-Goals (v1)

- **Tagger-funded balances / internal credit ledger.** Deferred per PRD §12.
- **Onchain per-channel delegation registry.** Captured shape in §3.5 for v2; v1 ships offchain delegation only.
- **Constraint expression on delegations** (URI patterns, daily caps, per-tag limits). v1 delegations are unconstrained: "channel X may tag as me until Y, revocable via epoch bump."
- **Channel name editability.** Channel names remain immutable in v1. ENS-based naming is a v2 conversation.
- **Off-chain reimbursement / x402 post-success capture.** Violates principle 1.
- **Fiat on-ramps.** USDC on Base only.
- **SDK wrapper.** REST-first. viem + typed schemas suffice.
- **Distinct `appendTags` HTTP verb.** Existing onchain semantics conflate `appendTags` with `applyTags`. The HTTP surface exposes `applyTags` only.
- **Migration window for the legacy *channel* contract surface.** Hard cutover. The legacy quartet + direct-call forms drop in the same release that ships the new surface. Known callers (Tagcaster, t4ag, ets-cli) are migrated as part of this plan.
- **Removal of `taggerModifyTags()` or `TaggerSelfModified`.** These are kept indefinitely. They're sovereignty primitives AND the shipping sponsor model's correction trigger.
- **Permit2 or alternative funding authorizations.** EIP-3009 USDC on Base only.
- **Multi-venue swap routing.** Single allowlisted Uniswap V3 exact-output path per chain.
- **Router-funded `replaceTags` / `removeTags`.** v1 router supports `applyTags` only. Modify-via-router is a v2 ADR.

### 1.6 Alignment with the shipping sponsor model

This plan **aligns with**, does not redefine, the sponsor model already in production. References:
- `docs/plans/SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md` — canonical sponsor semantics.
- `docs/plans/SPONSOR-CUTOVER.md` — rollout status (schema deployed 2026-03-10; verification PR #697; Explorer UI PR #701).

**Critical facts:**

- The shipping sponsor model uses `TaggerSelfModified` as the correction trigger in its "default-then-correct" pattern (`OBSERVED → CORRECTED` operations on `TaggingRecordOperation`). Removing `TaggerSelfModified` would break sponsor attribution for every tagger-direct modification. **This plan does not remove it.**
- The shipping `gasSponsor` (`TaggingRecord.gasPaidBy`) and `feeSponsor` (`TaggingRecord.feeSponsorUser`) fields are canonical. The Channel API populates operations that the existing handlers already index correctly — no new sponsor handlers needed for these flows.
- `taggingFeeWei` tracks ETS protocol fees only (excludes plugin fees). The Channel API does not change this.

**What the Channel API adds to the sponsor surface:**

- `settlementPayer` — a new role specific to router-funded mode. It's the USDC payer (the address whose `EIP-3009` authorization funded the swap). The existing sponsor spec didn't model this because it only handled ETH-funded flows. `settlementPayer` is layered alongside `gasSponsor` and `feeSponsor`, not on top.
- `attributionMode` — a Channel API consent layer (asserted/delegated/self/implicit-self), distinct from the sponsor spec's `attributionSource` (observed/corrected). Different concepts. Both fields coexist on the same operation.

**Disambiguation of two "attribution" terms:**

| Term | Source | Concern |
|------|--------|---------|
| `attributionMode` | Channel API (this plan) | *Who tagged*, with what level of consent proof |
| `attributionSource` | Sponsor spec (shipping) | *How the sponsor was determined*: observed directly vs. corrected via `TaggerSelfModified` |

They are orthogonal. A single tagging record carries one `attributionMode` and one `attributionSource`. In capabilities and tag-response objects, the Channel API exposes:
- `attribution: { mode: "self" | "delegated" | "asserted" | "implicit-self" }`
- `sponsor: { gasSponsor, feeSponsor, settlementPayer? }`

Two facts, no collision once the labels are clean.

---

## 2. Architecture

### 2.1 Components

```
┌───────────────────────────────┐        ┌────────────────────────────┐
│        Client / Agent         │        │  Channel Backend (signer)  │
│ (wallet + HTTP quote client)  │        │                            │
└──────────────┬────────────────┘        └──────────────┬─────────────┘
               │ HTTP quote + onchain tx                 │ EIP-712 signed
               │  (+ optional tagger-signed              │ AuthorizedTagRequest
               │   Delegation envelope)                  │
               ▼                                         ▼
        ┌──────────────────────────────────────────────────────┐
        │               apps/channel-api (Fastify)             │
        │                                                      │
        │  ┌──────────────┐ ┌────────────────┐ ┌────────────┐  │
        │  │ quote +      │ │ channel-signed │ │ intake +   │  │
        │  │ tx planner   │ │ verifier +     │ │ routing    │  │
        │  │              │ │ delegation     │ │            │  │
        │  └──────┬───────┘ └────────┬───────┘ └─────┬──────┘  │
        │         ▼                  ▼               ▼         │
        │  ┌────────────────────────────────────────────────┐  │
        │  │ Request Orchestrator + Operation Ledger +      │  │
        │  │ Router Operation Watcher + Finality Tracker    │  │
        │  │  1. Resolve channel                            │  │
        │  │  2. Onchain preflight (capabilities, quote,    │  │
        │  │     policyRevision)                            │  │
        │  │  3. Build canonical AuthorizedTagRequest       │  │
        │  │     + maxTotalFeeWei + attributionMode         │  │
        │  │  4. Verify authorization                       │  │
        │  │     or build payer-bound router intent         │  │
        │  │  5. Persist operation; submit or return plan   │  │
        │  │  6. Watch / verify-attest external router txs  │  │
        │  │  7. Confirm receipt → finalize at depth        │  │
        │  │  8. Emit telemetry + return 200 or 202         │  │
        │  └───────────────┬────────────────────────────────┘  │
        └──────────────────┼────────────────────────────────────┘
                           │ viem writeContract OR
                           │ payer-submitted router tx
                           ▼
             ┌─────────────────────────────────────┐
             │            Base (L2)                │
             │                                     │
             │  ┌───────────────────────────────┐  │
             │  │ ChannelApiSettlementRouter    │  │
             │  │  - verify payer intent        │  │
             │  │  - pull USDC (EIP-3009)       │  │
             │  │  - exact-output USDC→WETH swap│  │
             │  │  - unwrap, top up channel     │  │
             │  │  - call channel.applyTags     │  │
             │  │  - refund unused USDC         │  │
             │  └──────────────┬────────────────┘  │
             │                 │                   │
             │  ┌──────────────┐   ┌────────────┐  │
             │  │ ETSChannel   │──▶│   ETS      │  │
             │  │ (+ plugins)  │   │   Core     │  │
             │  │              │   │ records    │  │
             │  │ applyTags    │   │ store      │  │
             │  │ replaceTags  │   │ attribution│  │
             │  │ removeTags   │   │   mode +   │  │
             │  │              │   │   sponsor  │  │
             │  │ taggerModify │   │   fields   │  │
             │  │   Tags*      │   │            │  │
             │  └──────────────┘   └────────────┘  │
             │  (* sovereignty primitive,          │
             │   stays untouched)                  │
             │                                     │
             │  ┌────────────────────────────────┐ │
             │  │ ChannelApiPolicyPlugin         │ │
             │  │  - apiEnabled / mode toggles   │ │
             │  │  - attribution-mode allowlist  │ │
             │  │  - authorizedSigners[]         │ │
             │  │    (validUntil per signer)     │ │
             │  │  - routerSubmitters[]          │ │
             │  │    (singleton router only)     │ │
             │  │  (no sponsoredSubmitters —     │ │
             │  │   signature is the sole auth)  │ │
             │  │  - usedRequestHash set         │ │
             │  │  - taggerEpoch[tagger]         │ │
             │  │  - policyRevision (monotonic)  │ │
             │  │  - risk caps                   │ │
             │  │  - validateAndConsume(...)     │ │
             │  └────────────────────────────────┘ │
             └─────────────────────────────────────┘
                           │
                           ▼
             ┌─────────────────────────────┐
             │   Subgraph (data-api)       │
             │   + ETS Observatory flow    │
             │   (enrichment only;         │
             │    indexes attributionMode  │
             │    AND aligns with shipping │
             │    sponsor handlers)        │
             └─────────────────────────────┘
```

### 2.2 Boundaries and invariants

| # | Invariant | Enforcement |
|---|-----------|-------------|
| I1 | A request only executes onchain if the **channel contract** considers it authorized. | All Channel API writes go through `ETSChannel.applyTags` / `replaceTags` / `removeTags` `(request, payload, auth)`. Each calls `ChannelApiPolicyPlugin.validateAndConsume(...)` and runs `_apply*(..., true)` so all hooks fire. The channel's legacy `applyTagsFor*` family is removed. |
| I2 | The API never holds end-user funds and never performs post-success reconciliation. | USDC moves payer→router→swap→channel inside one transaction; the API never touches USDC. There is no reimbursement, capture worker, or deferred settlement. |
| I3 | The API submitter wallets are **distinct** from `ETS_PLATFORM_KEY` / `ETS_PROCESSOR_KEY` / `ETS_DEPLOYER_KEY`. | API submitter pool keys (`ETS_CHANNEL_API_SUBMITTER_POOL_*`) are dedicated EOAs. In staging/prod, signing is via KMS/HSM. Pool keys have zero ETS AccessControls roles. They are NOT contract-trust-bearing for sponsored mode (signer signature is the auth); they are operational gas-payers only. The router-mode allowlist (`routerSubmitters[channel]`) is the only contract-level submitter check, and it gates only the singleton SettlementRouter address. |
| I4 | No silent fallback, no cross-mode demotion. | Every error path returns a typed error. |
| I5 | Channel funds cannot be spent without contract-verifiable authorization. | The unified entry points accept either: (a) implicit-self where `msg.sender == request.tagger` AND `auth.requestSignature` is empty; (b) router-mode where `msg.sender ∈ routerSubmitters[channel]` (singleton SettlementRouter only); or (c) sponsored-mode where `auth.requestSignature` is non-empty AND the recovered signer is in `authorizedSigners[channel]` — the broadcaster identity does not matter for sponsored. Per-request and per-window spend caps are enforced onchain by the policy plugin. |
| I6 | Per-channel opt-in is mandatory and most-restrictive by default. | `apiEnabled = false` default. Each funding mode (`router`, `sponsored`) opts in independently. Each API-relayed attribution mode (`asserted`, `delegated`, `self`) opts in independently and starts disabled. `implicit-self` direct user calls do not require API enablement. |
| I7 | Submit ambiguity is durable, not silent. | On RPC transport ambiguity, the operation ledger persists `submission_unknown`; clients recover via `GET /operations/{id}` rather than blind-retrying a write. |
| I8 | Fees cannot drift between quote and submit. | Every signed `AuthorizedTagRequest` binds `maxTotalFeeWei`; the contract reverts if recomputed fees exceed the ceiling. |
| I9 | Router-funded requests are payer-bound. | A payer-signed `RouterExecutionIntent` binds `requestHash`, `channel`, `swapPathHash`, `maxUsdcIn`, deadline. The router verifies this intent against the USDC authorization before any funds move. |
| I10 | **Provenance Floor.** Modifications never downgrade a record's attribution strength. | ETS Core stores `attributionMode` on each tagging record. `replaceTags` / `removeTags` read the stored floor and reject any request whose attribution mode is weaker than the original. |
| I11 | Offchain delegations are revocable bearer tokens with bounded lifetime. | The plugin verifies `Delegation.epoch == taggerEpoch[tagger]` (live onchain read) and `block.timestamp <= delegation.validUntil`. Tagger calls `bumpEpoch()` to invalidate every outstanding delegation in one tx. |
| I12 | Hooks always run. | Every entry point dispatches with `_runHooks = true`. The legacy `*BestEffort` hook-bypass behavior is removed. |
| I13 | **Sponsor provenance is preserved across funding modes.** | Every operation records `gasSponsor`, `feeSponsor`, and (router-mode) `settlementPayer`. The API does not redefine these — `gasSponsor` and `feeSponsor` follow the canonical rules in `SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md` and are populated by the existing subgraph handlers. `settlementPayer` is the new Channel-API-specific field for the USDC payer. |
| I14 | **Sovereignty preserved.** | `taggerModifyTags()` on ETS Core remains a direct, channel-policy-bypassing escape hatch for taggers to modify their own records. `TaggerSelfModified` continues to be emitted. The Channel API never mediates or restricts this path. |
| I15 | **Stale plans fail deterministically.** | Every signed `AuthorizedTagRequest` binds `policyRevision`. Channel policy mutations bump a monotonic revision so stale signed requests fail at preflight (offchain) or at `validateAndConsume` (onchain) before any state change. |
| I16 | **Finality is explicit.** | Operation state distinguishes `confirmed` (receipt seen at depth 1) from `finalized` (configured chain-specific depth). UI may present `confirmed` as success; alerts and runbooks treat `finalized` as the operationally trusted state. Reorgs transition `confirmed → reorged`. |
| I17 | **Attestation is verified, not trusted.** | `POST /operations/{id}/attest` decodes the supplied tx, verifies `to == router`, `requestHash == hash(operation.request)`, `payer == operation.expectedPayer`, and receipt logs match the operation's expected `RequestAuthorized` event before linking. |

### 2.3 Data flow — canonical paths

#### Path A — Agent-paid, router-funded (preferred)

1. Agent → `POST /channels/{channelRef}/quote` to preview.
2. Agent → `POST /channels/{channelRef}/tx-plan` to create a durable `planned` operation. API resolves `channelRef`, preflights, builds canonical `AuthorizedTagRequest` (with declared `attributionMode = self` since the agent is the tagger and will sign), reads current `policyRevision`, calls onchain `quoteAuthorizedRequest(...)`, returns `{ operationId, requestHash, quote, maxUsdcIn, router, payerIntentTemplate, usdcAuthorizationTemplate, requestSignatureTemplate, policyRevision, planExpiresAt }`.
3. Agent signs:
   - a USDC EIP-3009 authorization for `router` covering `maxUsdcIn`,
   - a payer-bound `RouterExecutionIntent` binding `requestHash`, `channel`, `swapPathHash`, `maxUsdcIn`, expiry, `policyRevision`,
   - the EIP-712 `AuthorizedTagRequest` itself (agent = tagger = signer).
4. Anyone (agent, relayer, or `ETS_CHANNEL_API_KEY`) submits `SettlementRouter.executeWithUSDC(...)`.
5. Router verifies payer intent, recomputes fee onchain via `channel.quoteAuthorizedRequest(...)`, pulls USDC, exact-output swap, unwrap, `channel.deposit{value: totalFeeWei}()`, calls `channel.applyTags(request, payload, auth)`, refunds residual USDC. Atomic. Sponsor populated by ETS Core: `feeSponsor = channel`, `settlementPayer = payerIntent.payer` (recorded by Channel API), `gasSponsor = msg.sender` (whoever submitted the router tx).
6. API correlates the external tx by `requestHash` via the watcher OR `POST /operations/{id}/attest` (with verification — see I17). Operation transitions `planned → external_submitted → confirmed → finalized → completed`.

#### Path B — Channel-sponsored

1. Channel backend builds canonical `AuthorizedTagRequest`. Attribution mode depends on what the channel offers:
   - `asserted` (channel claims tagger identity) — channel signs the request alone.
   - `delegated` — channel signs the request and includes the tagger's `Delegation` signature.
   - `self` (rare for this path; agent could choose to sign their own request) — tagger signature alone.
2. Client → `POST /channels/{channelRef}/tag` with the signed envelope.
3. API: verify signature(s) offchain (fast reject), check `policyRevision` matches, check channel ETH balance ≥ `maxTotalFeeWei`, write operation `received → authorized`.
4. API: submit `channel.applyTags(request, payload, auth)` from any submitter in the API pool. Onchain: plugin verifies signer + policy; broadcaster identity is not gated. Channel pays fees from prefunded ETH; hooks fire. Sponsor: `feeSponsor = channel`, `gasSponsor = the API pool address that broadcast the tx` (recorded for analytics; not used for auth), `settlementPayer = null`.
5. Confirm receipt → operation transitions `submitted → confirmed → finalized → completed`. Return `200` or `202` with `operationId`.

#### Path C — Implicit-self direct call (no API needed)

A tagger calling their own wallet directly: `channel.applyTags(request, payload, AuthorizationBundle{ requestSignature: "", delegation: zero, delegationSignature: "" })` with `msg.sender == request.tagger`. The empty `requestSignature` plus the `msg.sender == tagger` match constitutes implicit consent. No signature needed; **no API enablement needed** — the policy plugin's `validateAndConsume` carves out `IMPLICIT_SELF` from API-gating checks (see §3.0 Phase 3). Channel safety bounds (request-size limits, spend caps, `usedRequestHash` dedup) still apply. Sponsor: `gasSponsor = tagger`, `feeSponsor = channel`, `settlementPayer = null`.

This path requires the channel to have `ChannelApiPolicyPlugin` installed. Per §3.0, `ETSChannelFactory` auto-installs the plugin on every new channel; existing channels are backfilled via T1.15. Channels without the plugin cannot use any of the new entry points (use Path E `taggerModifyTags()` for sovereignty-preserving direct modification).

#### Path D — Read-only (capabilities, quote)

Reserved for non-state-changing endpoints. Rate-limited by `resolvedChannelAddress + IP + asserted principal`.

#### Path E — Tagger sovereignty (preserved, untouched)

Tagger calls `ETS.taggerModifyTags(taggingRecordId, action, tagIds)` directly on ETS Core. **Bypasses all channel policy.** This is the protocol's escape hatch — it stays. Emits `TaggingRecordUpdated` and `TaggerSelfModified` in that order, triggering the shipping sponsor model's correction pattern. Sponsor: `gasSponsor = tagger`, `feeSponsor = tagger` (if fee-bearing), `attributionSource = CORRECTED` after the second event.

The Channel API does not mediate this path. The CLI exposes it as `ets-cli tags self-modify ...` for power users.

### 2.4 Where the code lives

| Concern | Location |
|---------|----------|
| New HTTP service | `apps/channel-api/` |
| App-owned schema migrations | `apps/channel-api/drizzle/` |
| Shared types | `packages/channel-api-types/` (new) |
| Onchain policy plugin | `packages/contracts/contracts/channels/plugins/ChannelApiPolicyPlugin.sol` |
| Settlement router | `packages/contracts/contracts/channels/ChannelApiSettlementRouter.sol` (singleton per chain) |
| Channel write-path refactor | `packages/contracts/contracts/channels/ETSChannel.sol` — drops legacy quartet + direct-call signatures, adds unified `(request, payload, auth)` entry points + `quoteAuthorizedRequest` + `deposit() payable` |
| ETS Core attribution storage | `packages/contracts/contracts/ETS.sol` — adds `attributionMode` to stored tagging-record struct. `taggerModifyTags()` / `TaggerSelfModified` **untouched.** |
| Ignition modules | `packages/contracts/ignition/modules/ChannelApiPolicyPlugin.ts`, `ChannelApiSettlementRouter.ts` |
| Tests: contracts | `packages/contracts/test/ChannelApiPolicyPlugin.test.ts`, `ChannelApiSettlementRouter.test.ts`, `AttributionMode.test.ts`, `ProvenanceFloor.test.ts`, `OffchainDelegation.test.ts`, `SponsorProvenance.test.ts`, `SovereigntyParity.test.ts`, `PolicyRevision.test.ts`, rewritten `ETSChannel.test.ts` |
| Tests: API integration | `apps/channel-api/test/integration/` |
| Tests: E2E | `scripts/e2e/channel-api-e2e.ts` |
| Subgraph changes | `apps/data-api/src/mappings/channel-api.ts` (new — policy plugin events + settlement-payer indexing). Existing `mappings/ETS.ts` (sponsor handlers, `handleTaggerSelfModified`) **untouched.** |
| CLI refactor | `packages/ets-cli/src/commands/tags.ts` (rewrite to use new envelope; add `self-modify` subcommand for `taggerModifyTags`), `channel.ts` (add policy + delegation subcommands) |
| Tagcaster migration | `apps/tagcaster-processor/src/activities/batchTaggingActivities.ts` + related (rewire to new entry point + signer key separated from owner) |
| Observatory collectors | `apps/ets-observatory/src/collectors/channel-api.ts` |
| Operation ledger | `channel_api` schema in shared Postgres, migrations under `apps/channel-api/drizzle/` |
| Operation watcher | `apps/channel-api/src/workers/router-operation-watcher.ts` |
| Finality tracker | `apps/channel-api/src/workers/finality-tracker.ts` |
| Docs | `docs/architecture/sequences/channel-api-router.mmd`, `channel-api-sponsored.mmd`, `channel-write-path-unified.mmd`; `apps/channel-api/README.md`, `apps/channel-api/SPEC.md`; Constitution attribution + sponsor section |

### 2.5 Provenance: two orthogonal models

The protocol exposes two distinct provenance facts on every tagging record. They are independent and must not be collapsed.

#### Attribution model (consent — Channel API contribution)

Four modes, in strength order (weakest → strongest):

| Mode | What it means | Who signs |
|------|---------------|-----------|
| `asserted` | Channel claims tagger identity, no proof. | Channel signer only. |
| `delegated` | Tagger pre-authorized this channel via a signed offchain `Delegation`. | Channel signer + tagger's offchain delegation signature. |
| `self` | Tagger signed the specific request. | Tagger directly. |
| `implicit-self` | Tagger is `msg.sender`. | Tagger sends the tx themselves. |

`self` and `implicit-self` are equivalent strength (both prove tagger consent for *this exact request*). `delegated` is one tier weaker (consent is broader). `asserted` is weakest (no tagger consent).

**Channel-level opt-in (most-restrictive default):**
The policy plugin exposes `setAttributionMode(channel, mode, enabled)`. **All API-relayed attribution modes start disabled.** `implicit-self` is universally available since it's just direct user calls.

**The Provenance Floor Rule (Invariant I10):**
A record's attribution strength may **never** be downgraded after creation. ETS Core stores `attributionMode` (one packed enum slot) on each tagging record at creation; it never changes. `replaceTags` and `removeTags` read the stored floor and reject the request if its `attributionMode` is weaker.

| Originally created with | Modifications must use |
|-------------------------|------------------------|
| `asserted` | any (asserted/delegated/self/implicit-self) |
| `delegated` | delegated/self/implicit-self |
| `self` or `implicit-self` | self/implicit-self |

#### Sponsor model (payment — aligned with shipping spec)

This is **not redefined here.** The Channel API populates operations whose sponsor fields are indexed by the existing handlers per `SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md`.

Three roles, all addresses:

| Role | Definition | Source |
|------|------------|--------|
| `gasSponsor` | Address that submitted the top-level transaction. | `event.transaction.from` (already canonical: `TaggingRecord.gasPaidBy`). |
| `feeSponsor` | Address whose balance directly funded the ETS protocol fee. | Per sponsor spec: channel contract for channel-mediated flows; tagger for `taggerModifyTags` flows (already canonical: `TaggingRecord.feeSponsorUser`). |
| `settlementPayer` | **(NEW)** Address whose USDC funded a router-mode transaction. | Channel-API-specific. Derived from `payerIntent.payer`. Recorded by the policy plugin / API. |

**Resolved sponsor matrix per Channel API path:**

| Flow | `gasSponsor` | `feeSponsor` | `settlementPayer` | `attributionSource` |
|------|-------------|--------------|-------------------|---------------------|
| Path A (router, agent-as-tagger) | Whoever submits router tx | channel | `payerIntent.payer` | OBSERVED |
| Path B (sponsored, asserted) | `ETS_CHANNEL_API_KEY` | channel | `null` | OBSERVED |
| Path B (sponsored, delegated) | `ETS_CHANNEL_API_KEY` | channel | `null` | OBSERVED |
| Path C (implicit-self) | tagger | channel | `null` | OBSERVED |
| Path E (`taggerModifyTags`) | tagger | tagger | `null` | CORRECTED |

#### Loud + noisy surfacing

Both axes are first-class on every surface:

- `attributionMode` and `attributionSource` are on every onchain event for record state changes.
- The subgraph indexes both fields; existing sponsor entities (`User`, `Channel`, `TaggingRecordOperation`) gain `attributionMode`; new entities (`ChannelApiPolicy`, `ChannelApiRequest`) carry `settlementPayer`.
- `ChannelCapabilities` exposes `attribution.accepted[]` and a derived `provenanceTier`.
- Every API tag response returns both the resolved `attribution.mode` and `sponsor.{gas,fee,settlement}`.
- Explorer renders attribution + sponsor prominently. Channels accepting only `asserted` look visibly different. **No warnings, no shaming** — neutral, factual rendering.

---

## 3. Onchain changes

### 3.0 Channel write-path refactor (precondition for §3.1–§3.5)

Single fresh-deployment refactor. **Channel** legacy surface is removed in the same release as the new surface. **ETS Core sovereignty primitives are preserved.**

**Removed from `ETSChannel.sol`:**
- `applyTags(IETS.TaggingRecordRawInput[])` (direct-call form — subsumed by unified entry with `implicit-self`)
- `applyTagsFor(...)`, `applyTagsForMany(...)`, `applyTagsForManyBestEffort(...)`
- `replaceTags(IETS.TaggingRecordRawInput[])` (direct-call form)
- `replaceTagsFor*` family (if present)
- `removeTags(IETS.TaggingRecordRawInput[])` (direct-call form)
- `removeTagsFor*` family (if present)

**NOT removed from `ETS.sol` / `IETS.sol`:**
- `taggerModifyTags()` — sovereignty primitive, stays.
- `TaggerSelfModified` event — stays. Shipping sponsor model depends on it for the correction pattern.
- All existing sponsor-related state and event emission — stays.

**Added to `ETSChannel.sol`:**
- `applyTags(AuthorizedTagRequest calldata request, TagExecutionPayload calldata payload, AuthorizationBundle calldata auth)` external payable
- `replaceTags(AuthorizedTagRequest calldata request, TagExecutionPayload calldata payload, AuthorizationBundle calldata auth)` external payable
- `removeTags(AuthorizedTagRequest calldata request, TagExecutionPayload calldata payload, AuthorizationBundle calldata auth)` external payable
- `quoteAuthorizedRequest(AuthorizedTagRequest calldata request, TagExecutionPayload calldata payload) view returns (AuthorizedTagQuote)`
- `deposit() payable` with `ChannelFunded(address indexed funder, uint256 amount)` event

**Added to `ETS.sol`:**
- `attributionMode` field on the stored tagging-record struct (one packed enum slot)
- `_applyTags` / `_replaceTags` / `_removeTags` accept the mode and persist it on creation; modifications enforce the Provenance Floor against the stored value
- `attributionMode` added to existing event signatures (or new event variant) for indexers

**Behavior guarantees across all three new entry points:**

- Hooks always run (`_runHooks = true`).
- Plugin fees always distribute.
- Contract enforces `request.channel == address(this)`, `request.action == uint8(ApplyTags|ReplaceTags|RemoveTags)` (rejecting envelope/function mismatch), `request.chainId == block.chainid`, `block.timestamp <= request.deadline`, `keccak256(payload) == request.inputsHash`.
- `policyRevision` check: contract reads `policy.policyRevision(channel)` and reverts if `request.policyRevision != current`.

**Authorization resolution (three phases, evaluated in order):**

Two-phase decision tree separates *who can call* from *what consent mode resolves*. The third phase is the policy gate.

**Phase 1 — Caller authorization (`fundingMode` resolution):**

```
if msg.sender == request.tagger AND auth.requestSignature.length == 0:
    fundingMode = DIRECT  // implicit-self direct call; no signature needed
elif msg.sender ∈ routerSubmitters[channel]:
    fundingMode = ROUTER  // singleton SettlementRouter address
elif auth.requestSignature.length > 0:
    fundingMode = SPONSORED  // ANY caller with a valid signed envelope
                             // signature is the auth (verified in Phase 2)
                             // no per-channel sponsored-submitter allowlist
else:
    revert SUBMITTER_NOT_AUTHORIZED  // not the tagger, not the router,
                                     // and no signature → no auth path
```

Note on the SPONSORED branch: the contract does NOT gatekeep WHO broadcasts a sponsored envelope. The signer signature in `auth.requestSignature` is the sole authorization (Phase 2 + the policy plugin's `authorizedSigners[channel]` check). This is a deliberate v2.5 simplification: anyone with a valid signed envelope can broadcast it (paying their own gas if not using the API). The HTTP API service operates a submitter pool as an offchain operational concern; channel operators may also self-host their own backend without ETS approval. See standalone design doc `ETS-CHANNEL-API-HOSTED-SUBMITTER-REGISTRY-DESIGN.md` for the full decision rationale and the registry alternative captured for future consideration.

**Phase 2 — Attribution resolution (`attributionMode`):**

```
if msg.sender == request.tagger AND auth.requestSignature.length == 0:
    attributionMode = IMPLICIT_SELF
elif auth.requestSignature.length > 0:
    recovered = ECRecover(auth.requestSignature, eip712Hash(request))
    if recovered == request.tagger:
        attributionMode = SELF
    elif recovered ∈ authorizedSigners[channel] AND not isExpired(recovered):
        if auth.delegationSignature.length > 0:
            verify Delegation: signature recovers to request.tagger,
                               delegation.channel == request.channel,
                               block.timestamp <= delegation.validUntil,
                               delegation.epoch == taggerEpoch[tagger]
            attributionMode = DELEGATED
        else:
            attributionMode = ASSERTED
    else:
        revert SIGNER_NOT_AUTHORIZED  // (or SIGNER_EXPIRED)
else:
    revert SIGNATURE_INVALID  // signature absent and caller != tagger
```

Verify `attributionMode == request.attributionModeClaim` (envelope must declare what the call provably is). Mismatch → revert `SIGNATURE_INVALID`.

Notes:
- The router cannot tag without a non-empty `auth.requestSignature` because Phase 2 requires either implicit-self (which requires `msg.sender == tagger`) or a non-empty signature. The router is never the tagger, so it must always pass through with a signature.
- Implicit-self does not require `msg.sender ∈ routerSubmitters` (no sponsoredSubmitters set exists). It is its own caller-authorization path.
- SPONSORED mode does not require `msg.sender` to be in any allowlist. The `authorizedSigners[channel]` check in Phase 2 is the gatekeep; the broadcaster identity is operationally important (gas sponsor) but not contract-trust-bearing.

**Phase 3 — Policy validation (`validateAndConsume`):**

```
validateAndConsume(channel, requestHash, attributionMode, fundingMode, ...):
    // IMPLICIT_SELF carve-out: skip API-only gates
    if attributionMode != IMPLICIT_SELF:
        require apiEnabled[channel]
        require isFundingModeEnabled[channel][fundingMode]
        require isAttributionModeAccepted[channel][attributionMode]

    // Universal channel safety bounds (apply to all paths including IMPLICIT_SELF)
    require expectedPolicyRevision == policyRevision[channel]
    require recordCount <= maxRecordsPerRequest[channel]
    require maxTagsPerRecordSeen <= maxTagsPerRecord[channel]
    require totalTags <= maxTagsPerRequest[channel]
    require totalFeeWei <= maxFeePerRequestWei[channel]
    require spentInCurrentWindow[channel] + totalFeeWei <= spendCapPerWindowWei[channel]
    require !usedRequestHash[channel][requestHash]

    // Consume
    usedRequestHash[channel][requestHash] = true
    spentInCurrentWindow[channel] += totalFeeWei
    emit RequestAuthorized(channel, requestHash, attributionMode, fundingMode)
    return true
```

This carve-out is the load-bearing reason `IMPLICIT_SELF` works on a channel with `apiEnabled=false` — the path the plan promises. Channel safety bounds (spend caps, request-size, replay) still apply because they're not API-specific concerns; they protect the channel from any caller.

- Provenance Floor: `replaceTags` / `removeTags` additionally read the stored `attributionMode` of each affected record from ETS Core and revert if the request's mode is weaker.
- Sponsor: emits per-record events that the existing subgraph handlers attribute correctly. `feeSponsor` is the channel contract (because it calls ETS Core after being topped up), populated via the canonical sponsor handlers — no change needed there.

**Plugin install dependency.** All three new entry points require `ChannelApiPolicyPlugin` to be installed on the channel. `ETSChannelFactory` auto-installs the plugin during channel creation (see T1.14). Existing channels (ETS Reference, Tagcaster, t4ag) are backfilled via T1.15. Channels without the plugin can only be modified through `taggerModifyTags()` (Path E sovereignty primitive on ETS Core).

### 3.1 `ChannelApiPolicyPlugin` (new)

Implements **only** `IChannelApiPolicy` (called explicitly by the authorized channel entry points and read by the API offchain). **Not** installed as an `IAccessGatePlugin` — the existing hook plugins continue to execute unchanged after policy validation succeeds. This keeps API-only gating from leaking into `taggerModifyTags` paths.

**Universally installed.** `ETSChannelFactory` auto-installs this plugin on every new channel as part of the standard channel creation flow. Existing channels are backfilled via a one-time scripted `policy.install(channel)` call. This is foundational, not optional: every channel has the policy plugin, and direct user calls (`IMPLICIT_SELF`) work on every channel without operator setup because `validateAndConsume` carves out `IMPLICIT_SELF` from API-only gates (see §3.0 Phase 3).

```solidity
// packages/contracts/contracts/channels/interfaces/IChannelApiPolicy.sol
interface IChannelApiPolicy {
    enum AttributionMode { ASSERTED, DELEGATED, SELF, IMPLICIT_SELF }
    enum FundingMode { DIRECT, ROUTER, SPONSORED }
    // DIRECT applies only when msg.sender == request.tagger (implicit-self path).
    // ROUTER and SPONSORED are the API-mediated funding modes that require operator opt-in.

    // Enablement (mode-scoped)
    function apiEnabled(address channel) external view returns (bool);
    function isFundingModeEnabled(address channel, FundingMode mode) external view returns (bool);
    function isAttributionModeAccepted(address channel, AttributionMode mode) external view returns (bool);

    // Authorization
    function isAuthorizedSigner(address channel, address signer) external view returns (bool);
    function signerValidUntil(address channel, address signer) external view returns (uint64);
    function isRouterSubmitter(address channel, address submitter) external view returns (bool);
    function routerSubmitterValidUntil(address channel, address submitter) external view returns (uint64);
    // No isSponsoredSubmitter / sponsoredSubmitterValidUntil — sponsored mode does NOT have a per-channel
    // submitter allowlist. Signer signature is the sole authorization for sponsored writes (verified onchain
    // via authorizedSigners[channel]). The HTTP API operates a submitter pool offchain as an operational
    // convenience; channel operators may also self-host without ETS approval. See standalone design note
    // ETS-CHANNEL-API-HOSTED-SUBMITTER-REGISTRY-DESIGN.md for the decision rationale and the registry
    // alternative captured for future consideration.

    // Replay protection
    function isRequestHashConsumed(address channel, bytes32 requestHash) external view returns (bool);

    // Offchain delegation
    function taggerEpoch(address tagger) external view returns (uint256);
    function bumpEpoch() external; // tagger calls to revoke all outstanding delegations

    // Freshness
    function policyRevision(address channel) external view returns (uint64);

    // Risk caps
    function maxFeePerRequestWei(address channel) external view returns (uint256);
    function spendCapPerWindowWei(address channel) external view returns (uint256 cap, uint256 windowSec);
    function spentInCurrentWindow(address channel) external view returns (uint256);
    function maxRecordsPerRequest(address channel) external view returns (uint32);
    function maxTagsPerRecord(address channel) external view returns (uint32);
    function maxTagsPerRequest(address channel) external view returns (uint32);

    // Onchain validation (called explicitly by ETSChannel entry points).
    // IMPLICIT_SELF carve-out: when attributionMode == IMPLICIT_SELF, this function
    // skips API-only gates (apiEnabled, isFundingModeEnabled, isAttributionModeAccepted)
    // but still enforces channel safety bounds (policyRevision, request-size limits,
    // spend caps, usedRequestHash dedup). See §3.0 Phase 3 for the full algorithm.
    function validateAndConsume(
        address channel,
        bytes32 requestHash,
        AttributionMode attributionMode,
        FundingMode fundingMode,
        uint64 expectedPolicyRevision,
        uint256 totalFeeWei,
        uint32 recordCount,
        uint32 maxTagsPerRecordSeen,
        uint32 totalTags
    ) external returns (bool);

    // Plugin install (called by ETSChannelFactory on new channels and by scripted
    // backfill on existing channels). Idempotent; reverts if already installed.
    function install(address channel) external;

    // Events
    event ChannelPolicyInstalled(address indexed channel, address indexed installer, uint256 blockNumber);
    event ApiEnabledChanged(address indexed channel, bool enabled);
    event FundingModeToggled(address indexed channel, FundingMode indexed mode, bool enabled);
    event AttributionModeToggled(address indexed channel, AttributionMode indexed mode, bool enabled);
    event SignerAdded(address indexed channel, address indexed signer, uint64 validUntil);
    event SignerRemoved(address indexed channel, address indexed signer);
    event RouterSubmitterAdded(address indexed channel, address indexed submitter, uint64 validUntil);
    event RouterSubmitterRemoved(address indexed channel, address indexed submitter);
    // No SponsoredSubmitterAdded/Removed events — sponsored submitter is not a per-channel concept.
    event RiskCapsUpdated(address indexed channel, uint256 maxFeePerRequestWei, uint256 spendCapPerWindowWei, uint256 windowSec);
    event RequestSizeLimitsUpdated(address indexed channel, uint32 maxRecords, uint32 maxTagsPerRecord, uint32 maxTags);
    event RequestAuthorized(address indexed channel, bytes32 indexed requestHash, AttributionMode attributionMode, FundingMode fundingMode);
    event RouterSubmitterDisabledByEmergency(address indexed channel, address indexed submitter);
    // No SponsoredSubmitterDisabledByEmergency — sponsored has no per-channel submitter allowlist to revoke from.
    event TaggerEpochBumped(address indexed tagger, uint256 newEpoch);
    event PolicyRevisionBumped(address indexed channel, uint64 newRevision, bytes32 reasonCode);
}
```

**Owner-only setters** (channel owner): `setApiEnabled`, `setFundingMode(mode, enabled)`, `setAttributionMode(mode, enabled)`, `addSigner(signer, validUntil)`, `removeSigner`, `addRouterSubmitter(submitter, validUntil)`, `removeRouterSubmitter`, `setRiskCaps`, `setRequestSizeLimits`, `disableRouterSubmitterEmergency(submitter)`. (No `addSponsoredSubmitter`/`removeSponsoredSubmitter` — sponsored has no per-channel allowlist. The router-side emergency disable applies only to router submitters; sponsored emergency response uses the channel's signer revocation + `apiEnabled=false` levers.)

**`policyRevision` bumps on:** `setApiEnabled`, `setFundingMode`, `setAttributionMode`, `addSigner`, `removeSigner`, `addRouterSubmitter`, `removeRouterSubmitter`, `setRiskCaps`, `setRequestSizeLimits`, `disableRouterSubmitterEmergency`. Does NOT bump on `bumpEpoch` (tagger-side state, not channel policy) or `install` (channel state initialization, not policy mutation).

**Replay protection: `usedRequestHash` set, not sequential nonces.**

```solidity
mapping(address channel => mapping(bytes32 requestHash => bool consumed)) usedRequestHash;
```

Each `AuthorizedTagRequest` has a unique `requestHash` derived from its EIP-712 typed-data hash (which incorporates `clientRequestId` for caller-controlled uniqueness). `validateAndConsume` reverts if the hash is already consumed; otherwise sets to true. **No counters.** Storage cost ~22k gas per consumed hash on Base — negligible at L2 prices. Pruning deferred (see §13).

### 3.2 Three unified entry points on `ETSChannel`

```solidity
/// @notice Accept ETH for fee funding (used by SettlementRouter and channel ops).
function deposit() external payable;

/// @notice Deterministically quote the exact fee for an authorized request under current channel state.
function quoteAuthorizedRequest(
    AuthorizedTagRequest calldata request,
    TagExecutionPayload calldata payload
) external view returns (AuthorizedTagQuote memory quote);

function applyTags(
    AuthorizedTagRequest calldata request,
    TagExecutionPayload calldata payload,
    AuthorizationBundle calldata auth
) external payable whenNotPaused nonReentrant;

function replaceTags(
    AuthorizedTagRequest calldata request,
    TagExecutionPayload calldata payload,
    AuthorizationBundle calldata auth
) external payable whenNotPaused nonReentrant;

function removeTags(
    AuthorizedTagRequest calldata request,
    TagExecutionPayload calldata payload,
    AuthorizationBundle calldata auth
) external payable whenNotPaused nonReentrant;

struct AuthorizedTagRequest {
    uint16 requestVersion;              // 1
    address channel;                    // must equal address(this)
    uint8 action;                       // enum { APPLY=0, REPLACE=1, REMOVE=2 }
    uint8 attributionModeClaim;         // enum { ASSERTED=0, DELEGATED=1, SELF=2, IMPLICIT_SELF=3 }
    address payable tagger;
    bytes32 inputsHash;                 // canonical hash of TagExecutionPayload
    uint256 maxTotalFeeWei;
    uint256 deadline;
    uint256 chainId;
    bytes32 clientRequestId;
    uint64 policyRevision;              // must match plugin's current revision at submit
}

struct TagExecutionPayload {
    IETS.TaggingRecordRawInput[] inputs;
}

struct AuthorizationBundle {
    bytes requestSignature;             // EIP-712 over AuthorizedTagRequest, OR empty for implicit-self/router-passthrough
    Delegation delegation;              // zero-value when not delegated
    bytes delegationSignature;          // empty when not delegated
}

struct Delegation {
    uint16 version;                     // 1
    address tagger;                     // must equal request.tagger
    address channel;                    // must equal request.channel
    uint256 validUntil;
    uint256 epoch;                      // must equal taggerEpoch[tagger] at submit time
    uint256 chainId;
}

struct AuthorizedTagQuote {
    uint256 protocolFeeWei;
    uint256 pluginFeeWei;
    uint256 totalFeeWei;
    uint32 recordCount;
    uint32 totalTags;
    uint32 maxTagsPerRecordSeen;
}
```

Notes:
- EIP-712 domain for `AuthorizedTagRequest`: `name = "ETSChannel"`, `version = "1"`, `chainId`, `verifyingContract = channel address`.
- EIP-712 domain for `Delegation`: `name = "ChannelApiPolicyPlugin"`, `version = "1"`, `chainId`, `verifyingContract = plugin address`. **Distinct domain** so a delegation signature cannot be replayed as a tag request signature (T13).
- `request.channel` must equal `address(this)`.
- `request.policyRevision` must equal `policy.policyRevision(channel)` at submit time.
- Canonical `inputsHash` rules in `packages/channel-api-types/src/canonicalize.ts`, with shared Solidity↔TS fixtures.
- Each entry point dispatches to internal `_applyTags` / `_replaceTags` / `_removeTags` per record with `_runHooks = true`.
- `replaceTags` and `removeTags` additionally read stored `attributionMode` from ETS Core and enforce the Provenance Floor.
- Emits `RequestAuthorized(channel, requestHash, attributionMode, fundingMode)` once per request. ETS Core continues to emit existing per-record events (now carrying `attributionMode`) which the existing sponsor handlers attribute correctly.
- None of the three is `onlyOwner`. Safe because policy + attribution + provenance-floor validation is mandatory and atomic with execution.

### 3.3 `ChannelApiSettlementRouter` (singleton per chain)

```solidity
contract ChannelApiSettlementRouter {
    IERC20 public immutable USDC;       // chain-pinned
    IWETH9 public immutable WETH;
    ISwapRouter public immutable SWAP;  // Uniswap V3 SwapRouter02
    IChannelApiPolicy public immutable POLICY;
    bytes32 public immutable SWAP_PATH_HASH;

    struct RouterExecutionIntent {
        uint16 version;                 // 1
        address payer;                  // must equal usdcAuth.from
        address channel;                // target ETSChannel
        bytes32 requestHash;            // hash of AuthorizedTagRequest
        bytes32 swapPathHash;           // must equal SWAP_PATH_HASH
        uint256 maxUsdcIn;              // exact cap, must equal usdcAuth.value
        uint64 policyRevision;          // must match plugin at submit
        uint256 deadline;
        uint256 nonce;                  // per-payer, consumed by router
        uint256 chainId;
    }

    function executeWithUSDC(
        IETSChannel channel,
        AuthorizedTagRequest calldata request,
        TagExecutionPayload calldata payload,
        AuthorizationBundle calldata auth,    // requestSignature must be non-empty
        EIP3009Authorization calldata usdcAuth,
        RouterExecutionIntent calldata payerIntent,
        bytes calldata payerSignature,
        bytes calldata swapPath               // must hash to SWAP_PATH_HASH
    ) external;
}
```

- Atomic flow: verify `payerSignature` over `RouterExecutionIntent` → require all bindings (`payer == usdcAuth.from`, `channel == address(channel)`, `requestHash == hash(request)`, `swapPathHash == SWAP_PATH_HASH`, `maxUsdcIn == usdcAuth.value`, `policyRevision == policy.policyRevision(channel)`) → consume `(payer, nonce)` → `channel.quoteAuthorizedRequest(request, payload)` → exact-output swap USDC→WETH for `quote.totalFeeWei` → `WETH.withdraw` → `channel.deposit{value: quote.totalFeeWei}()` → `channel.applyTags(request, payload, auth)` → refund residual USDC.
- Records `settlementPayer = payerIntent.payer` via the policy plugin event stream (the router calls `policy.recordSettlementPayer(...)` or includes it in a router-emitted event for indexers).
- The router does **not** trust caller-supplied ETH requirements. Current fee always recomputed onchain.
- No admin functions beyond emergency `pause()` (held by ETS deployer multisig).
- Channels opt in by adding the router to `ChannelApiPolicyPlugin.routerSubmitters[channel]`.
- The router itself can only call `applyTags` (not `replaceTags` / `removeTags`) in v1.

### 3.4 Offchain delegation (the v1 delegation mechanism)

The tagger signs an EIP-712 `Delegation` message — never broadcasts a tx. Mechanics, revocation via `bumpEpoch()`, and bearer-token tradeoffs are unchanged from the previous draft.

**Granting:** tagger constructs and signs the `Delegation` struct (see §3.2). Lives offchain (channel database, or carried in each tag request body).

**Using:** the channel includes the signed `Delegation` in `auth.delegation` and `auth.delegationSignature`. The contract verifies all bindings in `applyTags`/`replaceTags`/`removeTags`.

**Revocation:** tagger calls `ChannelApiPolicyPlugin.bumpEpoch()` (one tx). Universal lockdown.

**Bearer-token risk (T11):** mitigations — short validity windows in operator docs; encrypted at rest; `RequestAuthorized` events let taggers monitor activity in their name; one-tx universal revocation.

### 3.5 Onchain delegation registry (FUTURE — v2, captured for reference)

Not built in v1. A standalone `TaggerDelegation.sol` contract would expose per-channel granular delegation with public discoverability. Properties it would add: anyone can query who delegated to whom; per-channel revocation in one tx; no bearer-token risk. Tagger pays gas to grant. Plugin's `validateAndConsume` would gain an alternative path.

### 3.6 ETS Core changes

- **Add** `attributionMode` to the stored tagging-record struct (one packed enum slot). Persisted on creation; never mutated.
- **Add** `attributionMode` to existing events (or new event variant) for indexers.
- **Backfill** existing records to `asserted` (most permissive floor; forward-compatible).
- **Untouched:** `taggerModifyTags()`, `TaggerSelfModified`, all sponsor-related state. The shipping sponsor model's correction pattern continues to work.

### 3.7 Subgraph signals

- **Existing handlers untouched.** `handleTaggerSelfModified`, sponsor entities (`User`, `Channel`, `Platform`, `TaggingRecordOperation`), `AttributionSource = OBSERVED | CORRECTED`, `feesSponsored` aggregates — all stay.
- **Schema additions:**
  - `attributionMode` field on `TaggingRecord` (enum: ASSERTED, DELEGATED, SELF, IMPLICIT_SELF).
  - `attributionMode` field on `TaggingRecordOperation` (mirrors record at creation; per-op for modifications).
  - **`settlementPayer` field on `TaggingRecordOperation`** (nullable; populated for router-funded ops; null otherwise). Pushing this onto the per-op entity avoids a join for the common Explorer rendering case.
  - `acceptedAttributionModes[]` and derived `provenanceTier` on `Channel`.
  - New entity `ChannelApiPolicy { channel, apiEnabled, fundingModes[], attributionModes[], signerCount, routerSubmitterCount, riskCaps, lifetimeRequests, currentPolicyRevision }`. (No `sponsoredSubmitterCount` — sponsored has no per-channel submitter allowlist.)
  - New entity `ChannelApiRequest { txHash, requestHash, channel, fundingMode, attributionMode, gasSponsor, feeSponsor, settlementPayer, totalFeeWei, recordCount, blockNumber, finalityStatus }`. **Standardized schema** — this exact shape is the single canonical reference; earlier drafts that omitted `feeSponsor` or other fields are superseded.
- **New handler:** `apps/data-api/src/mappings/channel-api.ts` indexes `ChannelApiPolicyPlugin` events and `ChannelApiSettlementRouter` events (for `settlementPayer` recording).
- **Sponsor coexistence:** `TaggingRecordOperation` gains `attributionMode` and `settlementPayer` alongside its existing `attributionSource` and sponsor fields. Both axes are queryable; neither is collapsed.

#### Sponsor join: deterministic by `txHash`

Every event in a tx shares the same `transaction.hash`. The Channel API's request-level event (`RequestAuthorized`) and ETS Core's per-record events (`TaggingRecordCreated`, `TaggingRecordUpdated`, etc.) all share that `txHash`. The subgraph correlates per-record events to their `ChannelApiRequest` by joining on `txHash`.

**v1 contract design guarantees one `RequestAuthorized` per tx** — the new entry points do not multicall, and an `inputs[]` array still produces a single request-level event. Multi-record requests share a single `ChannelApiRequest`; per-record `TaggingRecordOperation` entities all reference the same parent. This makes the join deterministic and 1:1.

For records modified via `taggerModifyTags()` (Path E sovereignty path), there is **no `ChannelApiRequest`** for that tx. The per-record `TaggingRecordOperation` carries `attributionMode = SELF` (or whatever the original record's mode was — `taggerModifyTags` does not change the stored `attributionMode` on the record itself, but the modification is provably tagger-consented because only the record's tagger can call it). `settlementPayer` is `null`. Existing sponsor handlers populate `gasSponsor` and `feeSponsor` per the `SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md` rules. No join is needed.

**Multi-record assertion:** integration test §10.3 scenario 37 asserts that for a single tx containing N records (e.g. an `inputs[]` of length 5), each per-record `TaggingRecordOperation` correctly carries the request-level `attributionMode` and `settlementPayer`, AND that joining via `txHash` to `ChannelApiRequest` produces the same answer.

The Channel API's capabilities endpoint reads safety-critical fields **live** from chain (batched via multicall) and layers subgraph metadata (channel name, owner, lifetime counters, attribution mix) on top.

---

## 4. Data model / schemas

### 4.1 Request envelope (HTTP / TypeScript)

The HTTP body wraps a canonical signed envelope plus authorization material. Canonical form matches the Solidity structs byte-for-byte.

```ts
// packages/channel-api-types/src/request.ts
export type HexAddress = `0x${string}`;
export type Hex = `0x${string}`;
export type Hex32 = `0x${string}`;

export type ChannelAction = "applyTags" | "replaceTags" | "removeTags" | "quote";
export type AttributionMode = "asserted" | "delegated" | "self" | "implicit-self";
export type FundingMode = "router" | "channel-sponsored";

export interface AuthorizedTagRequest {
  requestVersion: 1;
  channel: HexAddress;
  action: 0 | 1 | 2;                    // APPLY | REPLACE | REMOVE
  attributionModeClaim: 0 | 1 | 2 | 3;  // ASSERTED | DELEGATED | SELF | IMPLICIT_SELF
  tagger: HexAddress;
  inputsHash: Hex32;
  maxTotalFeeWei: string;
  deadline: number;
  chainId: 8453 | 84532;
  clientRequestId: string;
  policyRevision: string;               // uint64 as decimal string
}

export interface TagExecutionPayload {
  inputs: Array<{ targetURI: string; tagStrings: string[]; recordType: string }>;
}

export interface AuthorizationBundle {
  requestSignature: Hex;                // empty for implicit-self
  delegation?: Delegation;
  delegationSignature?: Hex;
}

export interface Delegation {
  version: 1;
  tagger: HexAddress;
  channel: HexAddress;
  validUntil: number;
  epoch: string;
  chainId: 8453 | 84532;
}

export interface RouterExecutionIntent {
  version: 1;
  payer: HexAddress;
  channel: HexAddress;
  requestHash: Hex32;
  swapPathHash: Hex32;
  maxUsdcIn: string;
  policyRevision: string;
  deadline: number;
  nonce: string;
  chainId: 8453 | 84532;
}

export interface RouterFundingBundle {
  payerIntent: RouterExecutionIntent;
  payerSignature: Hex;
  usdcAuthorization: {
    scheme: "eip3009-usdc-base";
    from: HexAddress;
    to: HexAddress;
    value: string;
    validAfter: number;
    validBefore: number;
    nonce: Hex32;
    signature: Hex;
  };
  swapPath: Hex;
}

export interface TagRequestBody {
  request: AuthorizedTagRequest;
  payload: TagExecutionPayload;
  auth: AuthorizationBundle;
}

export interface TxPlanResponse {
  requestId: string;
  operationId: string;
  status: "planned";
  request: AuthorizedTagRequest;
  payload: TagExecutionPayload;
  requestHash: Hex32;
  policyRevision: string;
  quoteExpiresAt: string;
  planExpiresAt: string;
  quote: {
    protocolFeeWei: string;
    pluginFeeWei: string;
    totalFeeWei: string;
    maxTotalFeeWei: string;
    tagCount: number;
    recordCount: number;
  };
  router: {
    address: HexAddress;
    usdc: HexAddress;
    weth: HexAddress;
    swapVenue: "uniswap-v3-exact-output";
    swapPathHash: Hex32;
  };
  payerIntentTemplate: RouterExecutionIntent;
  usdcAuthorizationTemplate: {
    to: HexAddress;
    value: string;
    validAfter: number;
    validBefore: number;
    nonce: Hex32;
  };
  requestSignatureTemplate: {           // EIP-712 typed data the tagger signs
    domain: object;
    types: object;
    message: object;
  };
}
```

### 4.2 Capabilities schema

```ts
export interface ChannelCapabilities {
  channelId: HexAddress;
  channelName: string;
  apiEnabled: boolean;
  policyRevision: string;
  fundingModes: {
    router: { enabled: boolean; routerAddress: HexAddress; activeSubmitterCount: number; usdc: HexAddress; chainId: 8453 | 84532 };
    sponsored: { enabled: boolean; authorizedSignerCount: number; activeSubmitterCount: number; channelEthBalanceWei: string };
  };
  attribution: {
    accepted: AttributionMode[];        // live from policy plugin
    provenanceTier: "self-only" | "consent-required" | "any";
  };
  limits: { maxRecordsPerRequest: number; maxTagsPerRecord: number; maxTagsPerRequest: number };
  risk: { maxFeePerRequestWei: string; spendCapPerWindowWei: string; windowSec: number; spentInWindowWei: string };
  finality: { confirmationDepth: number };
  onchain: { policyPlugin: HexAddress; pluginVersion: string; readBlockNumber: number };
}
```

### 4.3 Error response schema

```ts
export interface ChannelApiError {
  code:
    | "CHANNEL_NOT_FOUND"
    | "API_DISABLED"
    | "FUNDING_MODE_DISABLED"
    | "ATTRIBUTION_MODE_DISABLED"
    | "ACTION_DISABLED"
    | "SIGNATURE_INVALID"
    | "SIGNATURE_EXPIRED"
    | "SIGNATURE_REPLAYED"               // requestHash already consumed
    | "SIGNER_NOT_AUTHORIZED"
    | "SIGNER_EXPIRED"
    | "SUBMITTER_NOT_AUTHORIZED"
    | "SUBMITTER_EXPIRED"
    | "DELEGATION_INVALID"
    | "DELEGATION_EXPIRED"
    | "DELEGATION_EPOCH_MISMATCH"
    | "PROVENANCE_FLOOR_VIOLATED"
    | "STALE_PLAN"                       // policyRevision mismatch
    | "ATTESTATION_MISMATCH"             // attest tx doesn't match operation
    | "SPEND_CAP_EXCEEDED"
    | "FEE_CEILING_EXCEEDED"
    | "CHANNEL_BALANCE_LOW"
    | "SWAP_SLIPPAGE_EXCEEDED"
    | "ROUTER_PAUSED"
    | "QUOTE_EXPIRED"
    | "ONCHAIN_REVERT"
    | "RATE_LIMITED"
    | "UPSTREAM_UNAVAILABLE"
    | "SUBMISSION_UNKNOWN"
    | "INTERNAL";
  message: string;
  reason?: Record<string, unknown>;
  requestId: string;
  operationId?: string;
}
```

### 4.4 Success response schema

```ts
export interface TagResponse {
  requestId: string;
  operationId: string;
  status: "completed" | "submitted" | "confirmed" | "finalized" | "index_pending";
  txHash?: Hex;
  channelId: HexAddress;
  taggingRecordIds: string[];
  attribution: { mode: AttributionMode };
  sponsor: {
    gasSponsor: HexAddress;
    feeSponsor: HexAddress;
    settlementPayer?: HexAddress;
    effectiveSponsor?: HexAddress;       // derived; UI-only
  };
  quote: { protocolFee: string; pluginFees: string; totalWei: string; tagCount: number; maxTotalFeeWei: string };
  payment: { mode: FundingMode };
  tagger: HexAddress;
  blockNumber?: number;
  finality?: { status: "pending" | "confirmed" | "finalized" | "reorged"; confirmationDepth: number; observedBlockNumber?: number };
  index: { status: "indexed" | "pending" | "skipped" };
}
```

### 4.5 Operation ledger (Postgres / Drizzle)

For v1, the API uses the existing shared Postgres service. Schema is `channel_api`. **Migrations are owned by `apps/channel-api/drizzle/`**, not by `ets-core-processor`. App startup fails closed if the minimum required `channel_api` schema version is not present.

Core tables:

| Table | Purpose | Key columns |
|-------|---------|-------------|
| `channel_api.operations` | Durable source of truth for `/tx-plan` and `/tag` operation lifecycle. | `id uuid pk`, `kind`, `channel_id`, `funding_mode`, `attribution_mode`, `gas_sponsor`, `fee_sponsor`, `settlement_payer`, `status`, `finality_status`, `idempotency_key`, `request_hash`, `body_hash`, `tx_hash`, `observed_block_number`, `policy_revision`, `max_total_fee_wei`, `quoted_total_fee_wei`, `max_usdc_in`, `error_code`, `created_at`, `updated_at`, `terminal_at` |
| `channel_api.operation_events` | Append-only audit trail. | `operation_id`, `from_state`, `to_state`, `source`, `detail_json`, `created_at` |

Indexes / constraints:
- `UNIQUE (channel_id, idempotency_key)` where `idempotency_key IS NOT NULL`
- `INDEX (request_hash)`
- `INDEX (tx_hash)`
- `INDEX (status, updated_at)`
- `INDEX (channel_id, attribution_mode, created_at)` (analytics)
- `INDEX (channel_id, funding_mode, created_at)` (analytics)

Persistence rules:
- Never store raw request bodies, signatures, EIP-3009 authorizations, router intent signatures, or **tagger delegation signatures**.
- Store only canonical hashes, counts, fee ceilings, channel refs, addresses, tx hashes, attribution mode, sponsor fields, typed error codes, timestamps.
- State transitions use row-level locking (`SELECT … FOR UPDATE`).

### 4.6 Operation response schema

```ts
export type OperationStatus =
  | "planned"
  | "received"
  | "authorized"
  | "submitted"
  | "submission_unknown"
  | "external_submitted"        // router path: ETS or 3rd-party submitted; we know txHash via attest
  | "observed"                  // router path: watcher correlated by requestHash
  | "confirmed"
  | "finalized"
  | "completed"                 // happy terminal: our submitter's tx finalized
  | "externally_completed"      // sponsored path NEW (v2.5): a third-party broadcast the same envelope
                                // before our submitter; usedRequestHash consumed; tag is recorded;
                                // gasSponsor is the third party; operation is terminal but not via us
  | "reorged"
  | "failed"
  | "expired";

export interface OperationResponse {
  operationId: string;
  kind: "tx-plan" | "tag";
  fundingMode: FundingMode;
  attributionMode: AttributionMode;
  channelId: HexAddress;
  requestHash: Hex32;
  status: OperationStatus;
  finality?: { status: "pending" | "confirmed" | "finalized" | "reorged"; confirmationDepth: number; observedBlockNumber?: number };
  txHash?: Hex;
  requestId?: string;
  sponsor?: {
    gasSponsor?: HexAddress;
    feeSponsor?: HexAddress;
    settlementPayer?: HexAddress;
  };
  quote?: { maxTotalFeeWei: string; quotedTotalFeeWei?: string; maxUsdcIn?: string };
  policyRevision: string;
  error?: { code: ChannelApiError["code"]; message: string };
  createdAt: string;
  updatedAt: string;
  expiresAt?: string;
  index?: { status: "indexed" | "pending" | "skipped" };
}
```

---

## 5. API surface

All endpoints return `application/json` and accept `application/json`. All requests should include `X-Request-Id` (server generates if absent). `X-Idempotency-Key` is mandatory for `POST /channels/{channelRef}/tx-plan`, `POST /channels/{channelRef}/tag`, and `POST /operations/{operationId}/attest`.

| Method | Path | Purpose |
|--------|------|---------|
| `GET`  | `/healthz` | Liveness. |
| `GET`  | `/readyz`  | Readiness: RPC, durable store (with schema version check), signer/KMS. |
| `GET`  | `/channels/{channelRef}/capabilities` | Per-channel capabilities (live onchain reads + subgraph enrichment). |
| `POST` | `/channels/{channelRef}/quote` | Preview only. Stateless. |
| `POST` | `/channels/{channelRef}/tx-plan` | Create durable `planned` operation for router path. Returns templates and current `policyRevision`. |
| `POST` | `/channels/{channelRef}/tag` | Execute sponsored or self-via-API request. Returns `200` on completion or `202` with `operationId`. |
| `POST` | `/operations/{operationId}/attest` | Verified association of an externally submitted router `txHash`. API decodes calldata, verifies router address, `requestHash`, channel, payer binding, and receipt logs before linking (I17). Idempotent. |
| `GET`  | `/operations/{operationId}` | Durable operation state, attribution mode, sponsor, finality, tx hash, indexing status. |

`{channelRef}` accepts a checksummed address or a registered channel name. No implicit default. No numeric channel id.

### 5.1 Rate limits (v1)

- Per-IP global: `60 rpm`.
- Per-channel: live onchain caps + API-side per-channel quotas (`30 requests/channel/minute` default).
- Per-signer (sponsored): `120 requests/minute`.
- Per-tagger (delegation operations): `60 requests/minute`.

Local dev may use in-memory buckets. Staging/prod **must** use Redis. Exceeding → `429` with `Retry-After`.

---

## 6. Execution flow (detailed)

### 6.1 Request lifecycle

```
intake → resolve channel → preflight (incl. policyRevision)
       → canonicalize+quote → resolve attribution → authorize
       → persist op → submit → confirm → finalize → index? → respond
```

| Stage | What happens | Failure mode |
|-------|--------------|--------------|
| intake | Validate body. Assign `requestId` + `idempotencyKey`. | 400 `BAD_REQUEST`. |
| resolve channel | Resolve `{channelRef}` to address. Cache TTL 60s, invalidated on policy events. | 404 `CHANNEL_NOT_FOUND`. |
| preflight | Batched multicall: `apiEnabled`, `policyRevision`, funding mode enabled, attribution mode accepted, `paused`, `isChannelLocked`, request-size limits, channel ETH balance (sponsored), router pause (router). | 403 family / 409 `STALE_PLAN` / 503 `CHANNEL_PAUSED` / 503 `ROUTER_PAUSED`. |
| canonicalize+quote | Canonicalize inputs; build envelope (with declared `attributionMode`); call onchain `quoteAuthorizedRequest(...)`; derive `requestHash`. | 400 `QUOTE_INVALID` / 410 `QUOTE_EXPIRED`. |
| resolve attribution | Sponsored: verify channel signer; if `delegated`, verify tagger delegation. Router/self: tagger signature on the request itself, verified onchain. | 401 family. |
| authorize | Sponsored: signer is allowlisted offchain (fast reject). Router: build payer-intent template only. | 401 / 403 family. |
| persist op | `/tx-plan`: write `planned`. `/tag`: write `received → authorized`. Idempotency key + body hash collision returns existing operation. | Fail-closed on store unavailability. |
| submit | `/tag` only: `writeContract` via viem. `/tx-plan` returns templates and performs no write. | Typed `ONCHAIN_REVERT`, or persist `submission_unknown` and respond `202`. |
| observe external submit | Router only: `POST /operations/{id}/attest` with verification, OR watcher correlates by `requestHash`. | 409 `ATTESTATION_MISMATCH`. |
| confirm | Poll receipt within bounded budget (default 8s). Transitions to `confirmed` (depth 1). | `202` + `operationId` if budget exceeded. |
| finalize | Finality tracker advances `confirmed → finalized` at chain-specific depth (Base Sepolia: 6, Base mainnet: 12). Re-checks block ancestry; can transition `confirmed → reorged`. | `reorged` triggers alert. |
| index | Optional subgraph wait, capped budget. Never blocks final operation state. | `index.status = pending` if lag exceeds budget. |
| respond | Return `200` (terminal) or `202` (with `operationId`, `txHash?`, `attribution.mode`, `sponsor`, `finality.status`, `index.status`). | — |

### 6.2 Idempotency and operation state

Keyed by `X-Idempotency-Key` + `channelRef` + body hash. Stored in durable ledger ≥24h. Repeated requests return current operation state.

Operation states:
- Router path: `planned → (external_submitted | observed) → confirmed → finalized → completed | reorged | failed | expired`
- Sponsored path (v2.5): `received → authorized → submitted → (submission_unknown |) confirmed → finalized → completed | externally_completed | reorged | failed`. The `externally_completed` transition is the v2.5-specific recovery path when a third party broadcasts the same envelope before the API's submitter (per T17 + scenario 41).

**Note on `externally_completed` × `finality.status` orthogonality:** `status = externally_completed` describes the operation's business outcome (a third party's tx, not ours, consumed the envelope). It is **independent** of `finality.status` (`pending` / `confirmed` / `finalized` / `reorged`). An externally-completed operation still goes through the same finality state machine — the watcher tracks the third party's tx hash, advances `finality.status` from `confirmed` to `finalized` at the chain-specific depth, and can transition to `reorged` if the third party's tx ancestry changes. Operators MUST NOT treat `externally_completed` as terminal until `finality.status = finalized`. Reading the operation requires checking BOTH dimensions.

`planned` operations auto-expire at `request.deadline + graceWindow`. The watcher correlates by `txHash` (when verifiably attested) and by `requestHash` / `RequestAuthorized` event.

For UX, the API returns `200` at `confirmed` with `finality.status = "confirmed"`. Operation reaches `completed` only at `finalized`. Alerts and runbooks treat `finalized` as the operationally trusted state.

---

## 7. Security & privacy

### 7.1 Threat model

| # | Threat | Mitigation |
|---|--------|-----------|
| T1 | Attacker spoofs sponsored request to drain channel balance. | Signature-gated onchain by `ChannelApiPolicyPlugin`; `usedRequestHash` set prevents replay; per-window spend cap limits blast radius. |
| T2 | Attacker replays or retargets a USDC EIP-3009 authorization across channels / requests / routers. | Router requires both EIP-3009 authorization **and** payer-signed `RouterExecutionIntent`. Rejects mismatches on `payer`, `channel`, `requestHash`, `swapPathHash`, `maxUsdcIn`, deadline, `policyRevision`. |
| T3 | Submitter key compromise. | Router-mode submitters (the singleton SettlementRouter): channel-allowlisted onchain (`routerSubmitters`); have `validUntil`; emergency `disableRouterSubmitterEmergency` revokes. Sponsored-mode submitters: NOT contract-trust-bearing — anyone with a valid signer signature can broadcast a sponsored envelope, so submitter compromise alone does nothing (attacker still needs a valid signer signature to authorize tags; signer compromise is the real threat — see T1). The HTTP API operates a submitter pool offchain; pool-key compromise damage is bounded by the API's own access controls + the channel-side spend caps + signer signature requirements. Staging/prod pool keys via KMS/HSM. |
| T4 | Channel owner toggles `apiEnabled=true` and is then immediately griefed. | Onchain events; explorer surfaces status; default opt-in stays false; per-window spend cap bounds early exposure; most-restrictive launch defaults. |
| T5 | Malicious or misconfigured channel overcharges agents. | Signed envelope binds `maxTotalFeeWei`; contract reverts if recomputed fees exceed; per-env `MAX_QUOTE_WEI` gateway sanity cap. |
| T6 | DoS via spam requests. | Multi-instance shared rate limits; router path requires real onchain gas; sponsored path enforces quotas + onchain spend cap. |
| T7 | Leakage of signatures, payment authorizations, or delegation signatures via logs/traces. | **No request bodies in logs at any level.** Persist only canonical hashes, fee ceilings, channel refs, tx hashes, operation IDs, sponsor addresses, attribution modes. |
| T8 | Replay of captured body. | `usedRequestHash` set; concurrent races revert one side. |
| T9 | Channel ETH balance depleted between quote and submit (sponsored). | Pre-submit live balance check; typed `CHANNEL_BALANCE_LOW`; tx will revert onchain if balance drops below recomputed fee. |
| T10 | Router slippage / liquidity manipulation or caller-supplied overfunding. | Payer signs `maxUsdcIn`; router recomputes current `quote.totalFeeWei` onchain; exact-output swap reverts on slippage; emergency `pause()`. |
| T11 | **Bearer-token risk** on offchain delegations. | Short validity windows; encrypted at rest; `RequestAuthorized` events let taggers monitor; one-tx universal revocation via `bumpEpoch()`. |
| T12 | **Provenance downgrade attack** — channel attempts to overwrite a self-signed record with an asserted modification. | Provenance Floor (I10): ETS Core stores `attributionMode` per record; modification entry points read it and revert if request mode is weaker. Typed `PROVENANCE_FLOOR_VIOLATED`. |
| T13 | Compromised channel signer signs delegations on behalf of taggers. | Distinct EIP-712 domains for `AuthorizedTagRequest` (`name = "ETSChannel"`) vs `Delegation` (`name = "ChannelApiPolicyPlugin"`). Domain separation prevents cross-replay. |
| T14 | **Stale plan execution** — operator changes policy between `/tx-plan` and submit. | `policyRevision` bound to signed envelope; mismatch fails at preflight (offchain) or `validateAndConsume` (onchain). Typed `STALE_PLAN`. |
| T15 | **Malicious attestation** — attacker calls `attest` with unrelated tx hash to corrupt operation state. | Attestation verified before linking (I17): decode calldata, verify router address, `requestHash`, channel, payer; verify receipt logs match expected `RequestAuthorized` event. Typed `ATTESTATION_MISMATCH`. |
| T16 | **Reorg orphans completed operation.** | Finality state machine: `confirmed → finalized` requires depth threshold; watcher verifies block ancestry; can transition `confirmed → reorged` and alert. |
| T17 | **External broadcaster preemption** (NEW under v2.5 simpler-submitter model). A third party with possession of a valid signed envelope broadcasts it before the API's chosen submitter does. Channel pays the protocol fee from prefunded ETH; `gasSponsor` is the third party (not the API). The API's subsequent broadcast attempt reverts `SIGNATURE_REPLAYED`. | **The residual risk under v2.5 is envelope confidentiality and timing leakage, NOT unauthorized spend.** The signer's intent is not violated — the tag records exactly what was signed. The third party becomes the gas sponsor and may publish the tag earlier than the operator intended. This is **expected behavior** under the permissionless broadcaster axis, not a protocol-integrity failure. **Secondary effect of repeated leakage:** if many valid envelopes leak simultaneously, third-party broadcasts may consume the channel's `spendCapPerWindowWei` faster than the operator intended — still a confidentiality/timing problem (the spend was authorized; only the timing changed), not a new auth failure, but worth noting because it can compress the operator's window of opportunity to react before the spend cap exhausts. Mitigations: (a) signed envelopes have short deadlines (tighter for sensitive channels); (b) `usedRequestHash` ensures one-shot consumption; (c) the API's operation ledger detects preemption and transitions the operation to `externally_completed` (orthogonal to finality.status — both must be checked); (d) operational guidance: keep envelopes confidential until broadcast (don't expose them in logs, traces, untrusted infrastructure, or third-party services); (e) metrics counter `channel_api_externally_completed_total{channel_tier}` tracks rate; alert thresholds in §8.3. |

### 7.2 Secrets handling

- `ETS_CHANNEL_API_KEY` (new) — local-dev only as a hex private key. **Staging/prod use a remote signer (KMS/HSM).** Raw private keys never in production containers.
- ~~HMAC key for signed quotes~~ — removed. Quote integrity enforced by contract via `maxTotalFeeWei`.
- All secrets via `config.ts` single load point.

### 7.3 Privacy

- No PII collected. Tagger addresses are the only identity.
- Request bodies never persisted in logs. Aggregated counts retained 90d. Operation ledger stores hashes/addresses/codes — never signatures or payment authorizations or delegations.
- Explorer only surfaces what's onchain.

### 7.4 Submitter gas funding (v1 decision)

API submitter wallet pays gas for sponsored txs. Router path doesn't consume submitter gas.

**v1 model: treasury top-up cron.** When `submitter_balance < 10 × rolling_p95(recent_tx_gas_cost)`, top up to `100 × rolling_p95`. Cron failures and submitter low-balance both monitored (§8.3).

**Migration criteria to onchain rebate (post-v1):** sustained sponsored volume > 10k txs/day, channel fee revenue covers gas with margin, ops pager burden.

**Explicitly not in v1:** ERC-4337 paymasters, per-channel onchain submitter pools, onchain gas-split.

---

## 8. Performance targets

| Metric | Target (p50 / p95 / p99) |
|--------|--------------------------|
| `GET /capabilities` end-to-end | 40ms / 120ms / 250ms |
| `POST /quote` end-to-end | 80ms / 200ms / 400ms |
| `POST /tag` API time excluding onchain wait | 150ms / 400ms / 800ms |
| `POST /tag` including 1 tx receipt on Base Sepolia | 3s / 6s / 10s |
| `POST /tag` to `finalized` (depth threshold) | adds chain-specific finality window |
| Capabilities cache hit rate | ≥ 90% steady-state |
| Base Sepolia RPC failure rate | < 0.1% (else circuit-break) |
| CPU / request | < 5ms userland (Node) |
| Memory per pod | < 512 MB RSS at 200 rpm |

Load target for v1: **200 rpm sustained**, **600 rpm burst** for 60s, ≥2 API instances behind a load balancer.

### 8.1 Instrumentation

- **Traces** (OpenTelemetry): `channel_api.request` root span, child spans per stage. `attribution.mode`, `funding.mode`, `policy.revision` as span attributes (not metric labels).
- **Metrics** (Prometheus, **low-cardinality**):
  - `channel_api_requests_total{route,funding_mode,attribution_mode,status}` (no `channel` label)
  - `channel_api_request_duration_seconds{route,stage}`
  - `channel_api_onchain_revert_total{error_selector,funding_mode}` (no `channel`)
  - `channel_api_router_executions_total{status}`
  - `channel_api_router_intent_reject_total{reason}`
  - `channel_api_attribution_resolved_total{mode}`
  - `channel_api_delegation_rejects_total{reason}`
  - `channel_api_provenance_floor_violations_total`
  - `channel_api_stale_plan_rejects_total`
  - `channel_api_attestation_mismatch_total`
  - `channel_api_externally_completed_total{channel_tier}` (NEW v2.5: tracks operations that completed via third-party broadcast rather than via the API's submitter; expected behavior under permissionless sponsored model; spike on a single channel may indicate adversarial preemption — see T17)
  - `channel_api_finality_transitions_total{from,to}`
  - `channel_api_quote_expiry_total`
  - `channel_api_submission_unknown_total`
  - `channel_api_operation_watcher_lag_seconds`
  - `channel_api_operations_stuck_total{status}`
  - `channel_api_db_errors_total`
  - `channel_api_redis_errors_total`
  - `channel_api_submitter_balance_wei{address}` (gauge — bounded set)
  - `channel_api_channel_balance_wei{channel_tier}` (bounded gauge family — tiers like `top10` / `active` / `other`, not per-channel)
- **Per-channel drill-down** comes from the operation ledger, structured logs, traces, and subgraph analytics — never from unbounded Prometheus labels.
- **Logs** (pino, JSON): every request logs `{requestId, operationId, channelId, action, fundingMode, attributionMode, status, durationMs, txHash?, finalityStatus?, reason?}`. Stage transitions at `debug`. Never log signatures or payment authorizations or delegation signatures.
- **Observatory integration**: every `POST /tag` emits a flow event correlating operationId ↔ onchain tx ↔ subgraph record ↔ resolved attribution + sponsor.

### 8.2 Dashboards

- `Channel API — Overview`: request rate, p95 latency, error breakdown, operation state distribution, attribution mode distribution, funding mode mix.
- `Channel API — Onchain`: revert rate by selector, gas spent, submitter balance, channel balance gauges, provenance floor violations, stale plan rejects.
- `Channel API — Router`: router execution success rate, swap slippage distribution, intent-reject breakdown, attestation mismatch.
- `Channel API — Provenance`: attribution mix over time; `provenanceTier` distribution; delegation epoch bumps; sponsor breakdown (gas vs fee vs settlement).
- `Channel API — Finality`: time-to-confirm and time-to-finalize p50/p95/p99; reorg rate; finality transition counts.
- `Channel API — Top Channels`: built from operation ledger / subgraph (not Prometheus).

### 8.3 Alerts and runbooks

- `submission_unknown` rate above baseline for 5m → page.
- `channel_api_operation_watcher_lag_seconds > 60` for 5m → page.
- `channel_api_operations_stuck_total{status=planned|external_submitted|submitted}` above threshold → ticket + Slack.
- Enabled channel ETH balance below `10 ×` rolling p95 request fee → warn. Below `3 ×` → page.
- `ETS_CHANNEL_API_KEY` submitter balance below `10 ×` rolling p95 tx gas cost → warn. Below `3 ×` → page.
- Router paused unexpectedly or Redis / Postgres unavailable → page.
- `channel_api_provenance_floor_violations_total` increasing → ticket (always investigate).
- `channel_api_delegation_rejects_total{reason="EPOCH_MISMATCH"}` spike on a single channel → warn.
- `channel_api_stale_plan_rejects_total` sustained spike → warn (likely policy churn).
- `channel_api_attestation_mismatch_total > 0` → ticket (potential abuse).
- `channel_api_externally_completed_total` sustained spike on a single channel → ticket-grade warn (NOT page by default). Expected behavior under v2.5 permissionless sponsored model is some preemption rate; sustained spike may indicate adversarial preemption. Runbook: investigate whether the channel's signed envelopes are leaking (logs, untrusted infrastructure, network interception); rotate signer key if needed; consider tightening signature deadlines.

  **Escalate to page severity** when the spike correlates with one or more of: (a) sustained spikes across multiple channels simultaneously (suggests systemic envelope leakage, not a single-channel issue); (b) unexplained `SignerRemoved` events on the affected channel (suggests an in-progress incident); (c) spike in `channel_api_submission_unknown_total` for the same channel (suggests transport-layer compromise affecting both broadcasts); (d) the affected channel is on the operator-curated "critical" list (e.g., ETS Reference Channel itself, or a channel with high spend-cap-per-window where preemption could exhaust caps). The base alert is warn; the correlation rules upgrade to page only when the operational signal becomes actionable.
- `channel_api_finality_transitions_total{to="reorged"} > 0` → page. Runbook: validate chain ancestry, confirm Base RPC health.

### 8.4 Throughput model (explicit)

```
v1_throughput = submitter_pool_size × txs_per_block_per_submitter
              × records_per_request (when caller batches)
```

Three independent dials:
1. **Signer parallelism** — `usedRequestHash` is a set; signers can sign in parallel with no coordination.
2. **Submitter pool** — `routerSubmitters` is a per-channel set (typically just the singleton SettlementRouter address); add a router via `policy.addRouterSubmitter(submitter, validUntil)`. For sponsored-mode submitters: there is NO per-channel allowlist — the HTTP API runs an internal submitter pool (KMS/HSM-backed in staging/prod) and picks among them at runtime. Operators who want to scale sponsored throughput add more keys to the API's pool config; no contract-side change required. Channel operators who self-host their own backend just sign envelopes with their own registered signer and broadcast directly via viem.
3. **Per-request batching** — `inputs[]` lets callers bundle records for gas amortization. Optional; not API-managed.

What is **not** a bottleneck: per-signer nonce sequencing, channel-owner-as-only-submitter, "best effort" hook bypass.

What **is** a deliberate ceiling: `spendCapPerWindowWei` per channel (operator-set, blast-radius control).

---

## 9. Error handling, retries, and the no-silent-fallback rule

### 9.1 Philosophy

Every failure is **loud**.

### 9.2 Retry policy

| Layer | Retries | Notes |
|-------|---------|-------|
| RPC staticcalls | 3 retries, exponential 50ms → 200ms → 800ms | Idempotent. |
| RPC `writeContract` | **0 automatic resubmits.** | On ambiguous transport, persist `submission_unknown` and respond `202`. |
| `POST /operations/{id}/attest` | Idempotent upsert by `(operation_id, tx_hash)` + verification (I17). | Conflicting tx hashes for same `requestHash` fail closed. |
| Router operation watcher | Poll every 5s; backfill 500 blocks on restart; re-verify block ancestry for observed txs. | Can transition `confirmed → reorged` if receipt's block ancestry changes. |
| Finality tracker | Polls confirmed operations; advances to `finalized` at chain-specific depth. | Configurable per chain. |
| Subgraph fetches (indexing wait) | Poll every 500ms up to 10s budget. | Non-fatal. |
| Idempotency / operation-ledger writes | Durable write (Postgres). No retries; on failure, fail closed. | |

### 9.3 Explicit errors, never fallbacks

- Router execution reverts → typed code, never "retry as sponsored".
- Sponsored signer invalid → `401`, never "retry as router".
- Delegation invalid → `401` with typed `DELEGATION_*`, never silently fall through to asserted.
- Provenance floor violated → `403` with `PROVENANCE_FLOOR_VIOLATED`, never silently downgrade.
- Stale plan → `409` with `STALE_PLAN`, never proceed.
- Attestation mismatch → `409` with `ATTESTATION_MISMATCH`, never link.
- Subgraph behind → response carries `index.status = pending`, never "pretend indexed".
- RPC down → `503` with `UPSTREAM_UNAVAILABLE`, never cached stale onchain state.
- Submit transport ambiguous → `202` with `submission_unknown`, never optimistic 200.
- Reorg detected → operation transitions to `reorged`, alert fires, status returned via `GET /operations/{id}`.

CI rule: every `catch` either re-throws or maps to a typed `ChannelApiError`. Enforced by code review, unit tests on the mapping table, and `pr-review-toolkit:silent-failure-hunter`. **No net-new custom linter** — repo standardizes on Biome.

---

## 10. Test plan

### 10.1 Contracts (Hardhat + Vitest)

Location: `packages/contracts/test/`. **Toolchain: Node 22.**

Unit (new test files):
- `ChannelApiPolicyPlugin.test.ts`: default locked-down (everything off); owner-only setters; `authorizedSigners` + `routerSubmitters` allowlists with `validUntil` (no sponsored-submitter allowlist exists in v2.5); `usedRequestHash` set; spend-cap window; router-side emergency disable (`disableRouterSubmitterEmergency`); `taggerEpoch` + `bumpEpoch`; `policyRevision` bumps on every relevant setter and not on `bumpEpoch` or `install`; events fire with correct args.
- `ChannelApiSettlementRouter.test.ts`: payer intent verification; EIP-3009 pull; exact-output swap; unwrap; top-up; atomic execute; reverts on slippage / expired auth / expired payer intent / mismatched payer/channel/requestHash/swapPathHash / `policyRevision` mismatch / unauthorized router-submitter at channel / fee-ceiling breach; refund correctness; `pause()`.
- `AttributionMode.test.ts`: all four modes end-to-end; per-channel allowlist enforcement; `attributionMode` persists onchain on the record; events carry mode.
- `ProvenanceFloor.test.ts`: floor enforcement on `replaceTags`/`removeTags` for every `(originalMode → modificationMode)` pair. Violations revert with `PROVENANCE_FLOOR_VIOLATED`.
- `OffchainDelegation.test.ts`: sign delegation, present in tag request, accepted; expired delegation rejected; wrong-channel rejected; epoch mismatch (post-`bumpEpoch`) rejected; signer/delegation domain separation (T13).
- `SponsorProvenance.test.ts`: verifies `gasSponsor`, `feeSponsor`, `settlementPayer`, `attributionSource` across all paths (router, sponsored, implicit-self, `taggerModifyTags`); aligns with `SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md` matrix.
- `SovereigntyParity.test.ts`: `taggerModifyTags()` and `TaggerSelfModified` continue to function exactly as before when `apiEnabled=false`; sponsor correction pattern (`OBSERVED → CORRECTED`) still produces correct attribution.
- `PolicyRevision.test.ts`: plan/quote created at revision N, policy changes to N+1, stale request rejected with `STALE_PLAN`; concurrent operations with same `policyRevision` execute correctly.
- `LifecycleExpiry.test.ts`: signer expires between sign and submit → typed `SIGNER_EXPIRED`; router-submitter expires between sign and submit → typed `ROUTER_SUBMITTER_EXPIRED`; overlapping rotation (old + new key both valid for window) works for both. (No sponsored-submitter expiry test — sponsored has no per-channel submitter allowlist; the API pool's own internal expiry is a runtime concern, not contract behavior.)

Unit (rewritten):
- `ETSChannel.test.ts` — full rewrite around the three new entry points. Tests:
  - Happy paths for every authorization variant: signer-only (asserted), signer + delegation (delegated), tagger-direct (self), implicit-self via `msg.sender == tagger`.
  - Channel/action/chainId/policyRevision mismatch rejections.
  - `usedRequestHash` replay rejections.
  - Fee-ceiling, spend-cap, request-size violations.
  - All hooks fire on every entry point.
  - `quoteAuthorizedRequest` parity with executed fee.
  - `deposit` accepts ETH and emits `ChannelFunded`.

Integration:
- Full Ignition deploy including `ChannelApiPolicyPlugin` + `ChannelApiSettlementRouter`.
- Install plugin into a fresh channel; verify all toggles default off; flip flags; register signer (and, for router mode, the routerSubmitter address); declare attribution modes; produce signature; execute tag. (No sponsored-submitter registration step — sponsored has no per-channel allowlist in v2.5.)
- Negative: channel paused, locked, plugin missing, router paused, all-modes-off → revert with expected selectors.
- Full plugin interaction matrix: `ChannelFeePlugin`, `RateLimiterPlugin`, `TagFilterPlugin`, `TargetFilterPlugin`, `TaggerGatePlugin` all fire on the new entry points.
- `taggerModifyTags` parity test: existing sponsor correction pattern still produces `OBSERVED → CORRECTED` operations correctly after Channel API contracts are deployed.

Removed tests:
- All `applyTagsFor` / `applyTagsForMany` / `applyTagsForManyBestEffort` test cases (channel functions are gone).

**Untouched tests (must continue to pass):**
- `apps/data-api/tests/sponsor/tagger-self-modified-correction.test.ts` — sponsor correction still works.
- All existing sponsor handler tests.

### 10.2 API unit tests (Vitest)

Cover input validation; `AuthorizedTagRequest` / `RouterExecutionIntent` / `Delegation` canonicalization (parity fixtures with Solidity); EIP-712 verification for both domains; EIP-3009 parsing; error mapping; operation ledger semantics; `POST /operations/{id}/attest` validation including verification logic; submitter signer adapter (KMS swappable with hex-key); attribution resolution logic; `policyRevision` freshness checks.

### 10.3 API integration tests (Vitest, against Anvil fork)

Harness: Anvil fork of Base Sepolia, full ETS stack, API + Postgres + Redis.

Scenarios (minimum):
1. Capabilities for ETS Reference Channel (address and registered name); confirms `attribution.accepted[]`, `provenanceTier`, `policyRevision`.
2. Quote happy path (preview only, no operation row).
3. Tx-plan happy path: `planned` operation with canonical request, quote, policyRevision, payer-intent template, EIP-3009 template, request-signature template.
4. Router happy path with attestation: tx-plan → sign → router tx → `attest` (verified) → channel funded → tag executed → operation `confirmed` → `finalized` → `completed`. Resolved `attribution.mode = self`; `sponsor.settlementPayer = agent`.
5. Router happy path without attestation: watcher correlates by `requestHash`.
6. Router rejects tampered payer intent / swap path / request body / `policyRevision`.
7. Router slippage exceeded.
8. Router execution against channel where `mode=router` is disabled.
9. Sponsored happy path with `asserted` attribution.
10. Sponsored happy path with `delegated` attribution (tagger-signed delegation in body).
11. Sponsored happy path with `self` attribution (tagger signed envelope, channel posts via API).
12. Sponsored with unauthorized signer.
13. Sponsored with expired signer (`SIGNER_EXPIRED`).
14. Sponsored with expired deadline.
15. Sponsored with replay (`usedRequestHash` already consumed).
16. Sponsored with `maxTotalFeeWei` exceeded → `FEE_CEILING_EXCEEDED`.
17. Sponsored with channel ETH balance below quoted total → `CHANNEL_BALANCE_LOW`.
18. Sponsored with `attributionMode = asserted` against channel that disabled asserted → `ATTRIBUTION_MODE_DISABLED`.
19. Delegation rejected — expired → `DELEGATION_EXPIRED`.
20. Delegation rejected — wrong channel → `DELEGATION_INVALID`.
21. Delegation rejected — epoch bumped between sign and submit → `DELEGATION_EPOCH_MISMATCH`.
22. **Provenance Floor violation:** record created `self`, `replaceTags` attempted with `asserted` → `PROVENANCE_FLOOR_VIOLATED`.
23. **Provenance Floor allowed:** record created `asserted`, `replaceTags` with `asserted` succeeds.
24. **Stale plan:** policy changes between `/tx-plan` and submit → typed `STALE_PLAN`.
25. **Attestation mismatch:** `POST /operations/{id}/attest` with unrelated `txHash` → `ATTESTATION_MISMATCH`.
26. Channel paused mid-flight.
27. Onchain revert (e.g. tag filter plugin rejects).
28. Subgraph lag: operation reaches `confirmed` while `index.status = pending`.
29. API crash after submit but before response: same idempotency key resumes the same operation; no double submit.
30. Two API instances receive the same idempotency key concurrently: only one onchain submission.
31. Submit transport ambiguity: operation persists `submission_unknown`; `GET /operations/{id}` resolves once chain catches up.
32. Watcher restart backfills missed router events from the last 500 blocks.
33. **Receipt observed then reorged:** finality tracker transitions `confirmed → reorged`; alert fires; operation reflects status.
34. **Router submitter expires between sign and submit (router mode):** typed `ROUTER_SUBMITTER_EXPIRED`. (Sponsored mode has no per-channel submitter, so no equivalent scenario exists for it.)
35. **Sponsor parity:** Tagcaster smoke flow produces a record with `attributionMode = asserted` AND `gasSponsor = ETS_CHANNEL_API_KEY` AND `feeSponsor = channel`.
36. **Sovereignty parity:** `taggerModifyTags()` flow still works after deploy; produces `OBSERVED → CORRECTED` sponsor operations correctly; `attributionMode` on the corrected operation reflects the original record's mode (no Provenance Floor violation since tagger calls directly).
37. **Multi-record sponsor join:** single tx contains 5-record `inputs[]` request. Each per-record `TaggingRecordOperation` carries the request-level `attributionMode` and `settlementPayer` directly (no join needed). Joining via `txHash` to `ChannelApiRequest` produces the same answer. Explorer rendering matches across both paths.
38. **Implicit-self on fresh channel:** brand-new channel created via `ETSChannelFactory` (with auto-installed plugin, `apiEnabled=false`, all funding/attribution modes off) accepts a direct `applyTags(request, payload, AuthorizationBundle{ requestSignature: "", ... })` call from a tagger wallet. Resolved `attributionMode = IMPLICIT_SELF`. Channel safety bounds (request-size limits, spend caps) still applied. No operator setup required.
39. **Implicit-self on locked-down policy:** existing channel with `apiEnabled=false`, no signers, no submitters — implicit-self direct call still succeeds (carve-out works). Sponsored signer call on the same channel reverts with `API_DISABLED`.
40. **Caller-authorization paths under v2.5:** three sub-scenarios proving the simpler model:
    a. **Anyone-can-broadcast-sponsored**: a random EOA (not the tagger, not the router, not in any allowlist) submits a valid signed envelope → success; resolves `fundingMode = SPONSORED`, `attributionMode = ASSERTED`/`DELEGATED`/`SELF` based on signature; `gasSponsor` = the random EOA address. Proves sponsored is permissionless on the broadcaster axis.
    b. **No-signature-and-not-tagger-and-not-router**: a random EOA submits an envelope with empty `auth.requestSignature` → reverts `SUBMITTER_NOT_AUTHORIZED`. Proves Phase 1 still rejects when there's no valid auth path at all.
    c. **External broadcaster preemption**: API constructs an envelope; before the API's chosen submitter broadcasts, a third party broadcasts the same envelope first → first-broadcast wins (gasSponsor = third party); API's subsequent attempt reverts `SIGNATURE_REPLAYED` via `usedRequestHash`; the API's operation ledger reconciles to `externally_completed` status (see scenario 41 for the recovery semantics).
41. **External broadcaster preemption recovery (sponsored, v2.5-specific):** the new edge case introduced by the simpler model. Sequence:
    - Test setup: a tagger or operator possesses a valid signed envelope; the API has a `submitted` operation row pending broadcast.
    - Action: a third-party EOA broadcasts the SAME envelope to `channel.applyTags(...)` directly via viem, before the API's chosen submitter does.
    - First-broadcast result: third party's tx succeeds; `usedRequestHash[channel][requestHash] = true`; channel pays the fee from prefunded ETH; `gasSponsor` = third-party EOA; `feeSponsor` = channel; per-record events fire normally.
    - API reconciliation: when the API's chosen submitter attempts its broadcast → reverts `SIGNATURE_REPLAYED`. The API's operation ledger detects this via the failed broadcast AND a parallel watcher pass that finds a matching `RequestAuthorized` event by `requestHash`. The operation transitions to a NEW state `externally_completed` (not `failed`, not `completed`) — distinguishing "this operation succeeded but not via our submitter" from "this operation failed."
    - GET /operations/{id} returns `status = externally_completed`, `txHash = <third party's txHash>`, `gasSponsor = <third party address>`, plus a `note` field explaining the operation completed externally.
    - Persistence rules: the operation row is updated (not duplicated); idempotent re-submit of the same envelope returns the externally_completed state, never re-broadcasts.
    - Alert behavior: NOT a page-worthy alert (this is expected behavior under v2.5's permissionless model); a metrics counter `channel_api_externally_completed_total` tracks the rate. A sustained spike on a single channel may indicate adversarial preemption (worth a ticket alert at high rates) but is not by itself a security failure.
    - Test asserts: GET /operations/{id} returns the right status; idempotent POST returns same; metrics counter increments; no double-broadcast happens.

Logging assertions: signatures, payment authorizations, delegation signatures **never** appear in any log.
OTel span assertions: `attribution.mode`, `funding.mode`, `policy.revision` as attributes (not labels).

### 10.4 E2E (against Base Sepolia)

`scripts/e2e/channel-api-e2e.ts`. Full path against real Base Sepolia, real USDC, real Uniswap V3 liquidity. Nightly via GitHub Actions. Failure artifacts: sanitized metadata only. Publishes `e2e-report.json` with timing, tx hashes, attribution modes, sponsor fields, finality times, operation IDs.

### 10.5 Load test

k6 at `scripts/load/channel-api.k6.ts`. 200 rpm sustained 5m, 600 rpm burst 60s, ≥2 API instances, shared Postgres + Redis, watcher + finality tracker enabled. Weekly against staging. Fails if p95 latency for `/tag` (API time only) > 400ms.

### 10.6 Tagcaster migration validation

Smoke test: Tagcaster operating against staging Base Sepolia using `ChannelApiPolicyPlugin` signers; channel-owner key separated from operator key; tags land successfully; installed plugins (filters, rate limiters) actually fire on Tagcaster traffic; attribution mode for Tagcaster records is consistently `asserted` and surfaced in the explorer; sponsor handlers continue to attribute correctly (`gasSponsor = submitter`, `feeSponsor = channel`).

### 10.7 Sponsor cutover compatibility

Verify that the existing `NEXT_PUBLIC_SPONSOR_UI_ENABLED` feature flag (per `SPONSOR-CUTOVER.md`) still behaves correctly when Channel API contracts are deployed:
- All `OBSERVED → CORRECTED` correction patterns continue to fire.
- `User.totalTaggingFeesSponsoredWei` aggregates remain accurate.
- Channel sponsor aggregates are not double-counted.
- Verification queries from `SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md` §"Verification queries for backfill validation" pass.

---

## 11. Rollout plan

### 11.1 Flags

| Flag | Scope | Default | Purpose |
|------|-------|---------|---------|
| `CHANNEL_API_ENABLED` | env | `false` in prod until GA | Master switch for the API service. |
| `CHANNEL_API_ROUTER_ENABLED` | env | `true` | Turn off router-funded path without taking down sponsored. |
| `CHANNEL_API_SPONSORED_ENABLED` | env | `true` | Inverse. |
| `CHANNEL_API_WAIT_FOR_INDEX_DEFAULT` | env | `false` | Default for the `waitForIndex` query param. |
| `CHANNEL_API_FINALITY_DEPTH_BASE_SEPOLIA` | env | `6` | Confirmation depth for `finalized` state on Base Sepolia. |
| `CHANNEL_API_FINALITY_DEPTH_BASE_MAINNET` | env | `12` | Confirmation depth for `finalized` state on Base mainnet. |
| Channel-level `apiEnabled` | onchain | `false` | Per-channel opt-in. |
| Channel-level `fundingMode=router/sponsored` | onchain | `false` each | Per-funding-mode opt-in. |
| Channel-level `attributionMode=asserted/delegated/self` | onchain | `false` each | Per-API-relayed-attribution-mode opt-in. `implicit-self` always available for direct user calls. |

### 11.2 Migration strategy (additive in spirit; channel surface only is a hard cutover)

The Channel API path is fully additive at the protocol level — `taggerModifyTags()` and the sponsor model are untouched. The only hard cutover is the channel's legacy quartet + direct-call signatures, which are removed in the same release as the new entry points because all known callers (Tagcaster, t4ag, ets-cli) are migrated as part of this plan.

Stages:

1. **S0** (week 1–2): Contract refactor lands on a feature branch. **External-consumer audit (T0.8) runs in parallel and must complete before stage gate.**
   - Drop legacy quartet + direct-call signatures from `ETSChannel.sol`.
   - Add `attributionMode` to ETS Core record struct + events. **`taggerModifyTags()` and `TaggerSelfModified` untouched.**
   - Add unified `(request, payload, auth)` entry points + `quoteAuthorizedRequest` + `deposit` to `ETSChannel.sol`.
   - Implement `ChannelApiPolicyPlugin` with `usedRequestHash`, attribution-mode allowlist, mode-scoped submitter sets with `validUntil`, `taggerEpoch` + `bumpEpoch`, `policyRevision`. Plugin's `validateAndConsume` carves out `IMPLICIT_SELF` from API-only gates.
   - **Modify `ETSChannelFactory` to auto-install the plugin** on every new channel.
   - **Backfill plugin install** on existing channels (ETS Reference, Tagcaster, t4ag, plus any others surfaced by T0.8 audit).
   - Full contract tests + fuzz green on localhost + fork, including implicit-self-on-fresh-channel and multi-record sponsor join scenarios.
   - **Audit gate:** if T0.8 finds zero external consumers, hard cutover is approved and S1 proceeds. If any found, add deprecation wrappers + 30-day soak before legacy removal lands in main.
2. **S1** (week 3): Migrations of in-repo callers land on the same branch.
   - Tagcaster migrated to use new entry point + signer key separated from channel ownership.
   - ets-cli `tags.ts` rewritten; new `tags self-modify` subcommand for `taggerModifyTags()`.
   - t4ag survey + migration.
   - Subgraph schema additions; new `mappings/channel-api.ts`. Existing sponsor handlers untouched.
   - All contract test suites updated.
3. **S2** (week 4): API scaffold + capabilities + `/quote` + `/tx-plan` + operation ledger + finality tracker + KMS signer adapter wired to Base Sepolia. No writes yet. `channel_api` Postgres schema applied (owned by `apps/channel-api/drizzle/`).
4. **S3** (week 5): Sponsored `/tag` canary on a single channel (ETS Reference Channel). Asserted, delegated, and self attribution modes all exercised. Alerts + rollback runbook live.
5. **S4** (week 6–7): `ChannelApiSettlementRouter` deployed on localhost + fork + Base Sepolia; router-funded tagging green E2E with live Uniswap V3 liquidity; watcher + verified `/operations/{id}/attest` exercised in staging.
6. **S5** (week 8): Multi-instance load test; dashboards + alerts; explorer surfaces attribution + sponsor + capability columns; staged production deploy with `CHANNEL_API_ENABLED=false` by default.
7. **S6** (week 9): Sponsor cutover compatibility verified (§10.7); Tagcaster cuts over to staging Channel API for soak; Constitution updated with attribution + sponsor section; "ETS Reference Channel" docs sweep complete.
8. **S7** (week 10): Production enablement gated on staging soak; multi-lever rollback drill in staging; Ops sign-off.

### 11.3 Backwards compatibility

- Channel legacy quartet + direct-call signatures are **gone**. Any consumer relying on them must migrate before the release.
- ETS Core sovereignty primitives (`taggerModifyTags()`, `TaggerSelfModified`) are **preserved**. No external migration needed for them.
- ETS Core stores `attributionMode` on records — backfill: existing records default to `asserted`.
- Subgraph schema additions; existing sponsor entities and `AttributionSource` enum remain. Subgraph version bump: v0.0.23 → v0.1.0 (minor: new fields/entities; no removals).

### 11.4 Deprecation

The legacy channel surface is removed, not deprecated. There is nothing to monitor.

### 11.5 Rollback order

Use the least-destructive lever first:

1. Set env flags (`CHANNEL_API_ENABLED=false`, mode-specific flags).
2. Toggle channel-level `apiEnabled=false` or funding-mode disable on affected channels.
3. Toggle channel-level attribution-mode disable to lock down a specific provenance level.
4. Revoke router submitters with `disableRouterSubmitterEmergency(submitter)`. (Sponsored has no per-channel submitter allowlist; sponsored emergency response uses signer revocation [`removeSigner`] + the per-channel `apiEnabled=false` lever.)
5. Pause the shared router if router-specific.
6. Affected taggers can `bumpEpoch()` to invalidate any leaked offchain delegations.
7. Freeze creation of new plans/operations while leaving reads and recovery endpoints live (env flag `CHANNEL_API_WRITE_FROZEN=true`).
8. Leave the additive DB schema in place; no schema rollback for incident mitigation.
9. Run a synthetic rollback drill in staging before each release candidate.

---

## 12. Task breakdown (dependency graph)

**Legend:** `[C]` = contracts, `[A]` = API, `[I]` = infra / observability, `[D]` = docs, `[M]` = migration of existing code.

### Stage 0 — Foundations

| ID | Task | Deps |
|----|------|------|
| T0.1 `[D]` | `docs/architecture/sequences/channel-api-router.mmd`, `channel-api-sponsored.mmd`, `channel-write-path-unified.mmd` (Mermaid). | — |
| T0.2 `[D]` | `apps/channel-api/SPEC.md` skeleton with endpoints, error codes, attribution modes, sponsor fields. | — |
| T0.3 `[A]` | Scaffold `packages/channel-api-types/`: `AuthorizedTagRequest`, `TagExecutionPayload`, `AuthorizationBundle`, `Delegation`, `RouterExecutionIntent`, `RouterFundingBundle`, `TxPlanResponse`, `OperationResponse`, `TagRequestBody`, `ChannelCapabilities`, error + response shapes, canonicalization helpers + shared fixtures. | — |
| T0.4 `[I]` | `ETS_CHANNEL_API_KEY` in `.env.template`; KMS/HSM in staging/prod docs. | — |
| T0.5 `[I]` | `channel_api` schema in shared Postgres via `apps/channel-api/drizzle/` (operations + operation_events tables, all required indexes). App startup fails closed if schema version is behind. | — |
| T0.6 `[D]` | Rename the legacy public channel label to "ETS Reference Channel" across `docs/`, `launch-truth.json`, `apps/explorer/` copy, `ets-distribution` materials. | — |
| T0.7 `[I]` | Confirm + document chain-pinned addresses (USDC, WETH9, Uniswap V3 SwapRouter02) for Base Sepolia and Base mainnet from Base docs; codify in `packages/contracts/src/deployments.ts`. | — |
| T0.8 `[D]` | **External-consumer audit for legacy channel direct-call ABI.** Survey Block Explorer / Etherscan tx histories on Base Sepolia for deployed channels (calls to `applyTags(IETS.TaggingRecordRawInput[])`, `applyTagsFor`, `applyTagsForMany`, `applyTagsForManyBestEffort`, `replaceTagsFor*`, `removeTagsFor*`); GitHub code search across known integrations; ETS Distribution + community channels. Document findings in `apps/channel-api/EXTERNAL-CONSUMER-AUDIT.md`. If audit finds zero external consumers, hard cutover proceeds. If any found, add a deprecation wrapper for those specific call patterns + 30-day soak. | — |

### Stage 1 — Contract refactor + plugin + ETS Core attribution storage

| ID | Task | Deps |
|----|------|------|
| T1.1 `[C]` | Drop channel legacy quartet (`applyTagsFor*`, `replaceTagsFor*`, `removeTagsFor*`, `*BestEffort`) + direct-call `applyTags(rawInput[])` / `replaceTags(rawInput[])` / `removeTags(rawInput[])` from `ETSChannel.sol`. | — |
| T1.2 `[C]` | Add `attributionMode` to ETS Core stored tagging-record struct; emit on existing events. Backfill: existing records default to `asserted`. **`taggerModifyTags()` / `TaggerSelfModified` untouched.** | — |
| T1.3 `[C]` | Write `IChannelApiPolicy.sol` interface (router-only submitter allowlist, attribution modes, lifecycle `validUntil` on signers + router submitters, `usedRequestHash`, `taggerEpoch`, `policyRevision`). NO sponsoredSubmitters surface — sponsored mode has no per-channel submitter allowlist. | — |
| T1.4 `[C]` | Implement `ChannelApiPolicyPlugin.sol` (NOT installed as `IAccessGatePlugin`; called explicitly). Per-channel config; rolling-window spend cap; lifecycle expiry; `policyRevision` bump on relevant setters. | T1.3 |
| T1.5 `[C]` | Plugin unit tests: setters, events, default lockdown, gating, replay, epoch bump, `policyRevision` bumps and non-bumps. | T1.4 |
| T1.6 `[C]` | Add `quoteAuthorizedRequest`, `applyTags(request, payload, auth)`, `replaceTags(request, payload, auth)`, `removeTags(request, payload, auth)`, `deposit() payable`, `ChannelFunded` event to `ETSChannel.sol`. EIP-712 domains pinned. | T1.1, T1.2, T1.4 |
| T1.7 `[C]` | Provenance Floor enforcement in `replaceTags`/`removeTags`. | T1.6 |
| T1.8 `[C]` | Tests: full coverage of three entry points × four attribution modes × happy/replay/expired/wrong-signer/unauthorized-router-submitter (router only)/fee-ceiling/spend-cap/paused/hooks-fire/policyRevision-mismatch matrix. PLUS the v2.5 sponsored matrix from §10.3 scenario 40 (anyone-can-broadcast-sponsored, no-sig-from-random-EOA reverts SUBMITTER_NOT_AUTHORIZED, external broadcaster preemption). | T1.6 |
| T1.9 `[C]` | `AttributionMode.test.ts`, `ProvenanceFloor.test.ts`, `OffchainDelegation.test.ts`, `SponsorProvenance.test.ts`, `SovereigntyParity.test.ts`, `PolicyRevision.test.ts`, `LifecycleExpiry.test.ts`. | T1.6, T1.7, T1.4 |
| T1.10 `[C]` | Fuzz/property tests: canonical `inputsHash` parity (Solidity ↔ TS), tag ordering, replay, fee-ceiling rounding, delegation domain separation, `policyRevision` boundary cases. | T1.6, T0.3 |
| T1.11 `[C]` | Ignition module `ChannelApiPolicyPlugin.ts` + params for localhost / baseSepolia. | T1.4 |
| T1.12 `[C]` | Update `scripts/deployment/configure-ets.ts` to install plugin into ETS Reference Channel and pre-configure modes/signers/submitters there only. | T1.11 |
| T1.13 `[C]` | Update `scripts/deployment/emit-release-addresses.ts`. | T1.11 |
| T1.14 `[C]` | **Modify `ETSChannelFactory` to auto-install `ChannelApiPolicyPlugin` on every new channel** as part of the standard creation flow. New channels emerge with the plugin installed and all modes off (lockdown defaults). Tests: factory deploys channel, plugin is installed and queryable, `IMPLICIT_SELF` direct call succeeds against fresh channel without operator setup. | T1.6, T1.11 |
| T1.15 `[C]` | **Backfill plugin install for existing channels.** Scripted task: enumerate all deployed channels (ETS Reference, Tagcaster, t4ag, any others on Base Sepolia per T0.8 audit), call `policy.install(channel)` on each. Idempotent. Document in `infrastructure/runbooks/channel-api-plugin-backfill.md`. | T1.6, T0.8 |
| T1.16 `[C]` | Integration test: full Ignition deploy → factory creates new channel with plugin auto-installed → `IMPLICIT_SELF` direct call works on fresh channel → toggle flags + attribution modes → quote → sign → tag → modify with floor enforcement → `taggerModifyTags` parity. | T1.8, T1.9, T1.11, T1.14 |

### Stage 2 — Migration of in-repo callers (lands with Stage 1)

| ID | Task | Deps |
|----|------|------|
| T2.1 `[M]` | Rewrite `packages/ets-cli/src/commands/tags.ts`: use new envelope; sign locally (implicit-self / self attribution); add `tags self-modify` subcommand for `taggerModifyTags()`. | T0.3, T1.6 |
| T2.2 `[M]` | Add `policy install`, `policy set-funding-mode`, `policy set-attribution-mode`, `policy add-signer`, `policy remove-signer`, `policy add-router-submitter`, `policy remove-router-submitter`, `policy set-risk-caps` subcommands to `packages/ets-cli/src/commands/channel.ts`. (No `policy add-sponsored-submitter` / `remove-sponsored-submitter` — sponsored has no per-channel submitter allowlist in v2.5.) | T1.4 |
| T2.3 `[M]` | Tagcaster migration: rewire to (a) generate signer key separate from channel owner, (b) register signer in `ChannelApiPolicyPlugin`, (c) build envelope per batch with `inputs[]`, (d) sign EIP-712 with signer key, (e) submit via `channel.applyTags(...)`, (f) set `attributionMode = asserted`. Channel owner rotated to a separate cold key. Drop "best effort" semantics — partial-success per-request. Update `apps/tagcaster-processor/CLAUDE.md`, `SPEC.md`, env config. | T1.6, T2.2 |
| T2.4 `[M]` | t4ag survey + migration if any direct contract writes exist. | T1.6 |
| T2.5 `[M]` | Subgraph schema additions: `attributionMode` on `TaggingRecord` and `TaggingRecordOperation`; `acceptedAttributionModes[]` + `provenanceTier` on `Channel`; new entities `ChannelApiPolicy` and `ChannelApiRequest` (with `gasSponsor`, `settlementPayer`, `feeSponsor`). **Existing sponsor handlers and `AttributionSource` enum untouched.** | T1.2, T1.4 |
| T2.6 `[M]` | New subgraph mapping `apps/data-api/src/mappings/channel-api.ts`: indexes policy plugin events + settlement-router events. Existing `mappings/ETS.ts` untouched. | T2.5 |
| T2.7 `[M]` | Update `packages/contracts/scripts/integration/test-batch-tagging.ts`. | T1.6 |
| T2.8 `[M]` | Update `packages/contracts/contracts/mocks/ChannelMock.sol` and `test/ETSChannelUpgradeTest.sol`. | T1.6 |

### Stage 3 — API scaffold

| ID | Task | Deps |
|----|------|------|
| T3.1 `[A]` | Create `apps/channel-api/` Fastify app: health/ready (with schema-version check), config, logging (with secret + signature + delegation redaction), OTel bootstrap. | T0.3 |
| T3.2 `[A]` | Channel resolver (address or `getChannelAddressFromName`), with cache invalidated on policy events. | T3.1 |
| T3.3 `[A]` | `GET /channels/{ref}/capabilities`: batched viem multicall + subgraph enrichment; returns `attribution.accepted[]`, `provenanceTier`, `policyRevision`, finality config. | T3.2, T1.4 |
| T3.4 `[A]` | `POST /channels/{ref}/quote` (preview only). Calls onchain `quoteAuthorizedRequest(...)`. | T3.3, T1.6 |
| T3.5 `[A]` | Operation ledger on `channel_api` schema + idempotency middleware + `GET /operations/{id}`. Multi-instance safe (row-level locks). Persist sponsor fields. | T3.1, T0.5 |
| T3.6 `[A]` | `POST /operations/{id}/attest` with verification (decode calldata, verify router/requestHash/channel/payer, verify receipt logs); router-operation-watcher worker; operation expiry sweeper. | T3.5, T3.1 |
| T3.7 `[A]` | Finality tracker worker: advances `confirmed → finalized` at chain-specific depth; transitions `confirmed → reorged` on ancestry changes. | T3.5 |
| T3.8 `[A]` | Rate limit middleware (Redis in staging/prod, in-memory in dev). | T3.1 |
| T3.9 `[A]` | OTel trace wiring; Prometheus metrics at `/metrics` with low-cardinality labels (no `channel` on hot-path counters/histograms). | T3.1 |
| T3.10 `[A]` | KMS/HSM signer adapter behind `SubmitterSigner` interface; local-dev hex-key path. | T3.1 |

### Stage 4 — Sponsored flow (with attribution + delegation)

| ID | Task | Deps |
|----|------|------|
| T4.1 `[A]` | EIP-712 verifier for `AuthorizedTagRequest` (domain: `ETSChannel`). Unit tests with shared fixtures. | T0.3 |
| T4.2 `[A]` | EIP-712 verifier for `Delegation` (domain: `ChannelApiPolicyPlugin`). Verifies `validUntil` and `epoch == taggerEpoch[tagger]`. | T0.3 |
| T4.3 `[A]` | Attribution resolver: given a request body, determine resolved mode and reject mismatches between declared and provable modes. | T4.1, T4.2 |
| T4.4 `[A]` | `POST /channels/{ref}/tag` orchestrator: preflight (incl. `policyRevision`) → quote → resolve attribution → balance check → submit `applyTags(...)` via viem; persist operation with sponsor fields; return 200/202. | T4.1, T4.2, T4.3, T3.4, T3.5, T3.10, T1.6 |
| T4.5 `[A]` | Error-selector → `ChannelApiError` mapping including all new codes. | T3.3 |
| T4.6 `[A]` | Integration tests against Anvil fork — scenarios 1, 2, 9–14, 16–23, 26–28, 33–37 from §10.3. | T4.4, T4.5, T1.16 |
| T4.7 `[A]` | Multi-instance idempotency tests — scenarios 29, 30. | T4.4, T3.5 |

### Stage 5 — Settlement router

| ID | Task | Deps |
|----|------|------|
| T5.1 `[C]` | Implement `ChannelApiSettlementRouter.sol` with payer-intent verification (incl. `policyRevision`), chain-pinned USDC/WETH/single-path Uniswap V3 router, emergency `pause()`. | T1.6, T0.3, T0.7 |
| T5.2 `[C]` | EIP-3009 USDC pull → onchain `quoteAuthorizedRequest(...)` → exact-output swap → unwrap → `channel.deposit{value}()` → `applyTags(request, payload, auth)` → refund residual; settlement-payer recording; atomicity tests. | T5.1 |
| T5.3 `[C]` | Tests: swap success, payer-intent tamper, path-hash mismatch, expired EIP-3009 auth, expired payer intent, `policyRevision` mismatch, unauthorized router-submitter at channel, full-revert atomicity, refund correctness, paused router. | T5.2 |
| T5.4 `[A]` | `POST /channels/{ref}/tx-plan`: create `planned` operations; return payer-intent template + EIP-3009 template + EIP-712 request-signature template + `policyRevision`. | T5.2, T3.4, T3.5 |
| T5.5 `[A]` | Fork integration tests for router flow + watcher + verified attest — scenarios 3–8, 24, 25, 31, 32 from §10.3. | T5.3, T5.4, T3.6, T1.16 |
| T5.6 `[I]` | Ignition module + deploy params for `ChannelApiSettlementRouter` on localhost / baseSepolia. | T5.2 |

### Stage 6 — E2E, load, ops, docs

| ID | Task | Deps |
|----|------|------|
| T6.1 `[A]` | `scripts/e2e/channel-api-e2e.ts` (sponsored + router) + GitHub Actions workflow. | T4.6, T5.5 |
| T6.2 `[A]` | k6 load test (≥2 API instances, shared Redis/Postgres, watcher + finality tracker enabled). | T5.4, T3.6, T3.7 |
| T6.3 `[I]` | Grafana dashboards (low-cardinality) + alert rules. | T3.9 |
| T6.4 `[I]` | Observatory collector for channel-api flows. | T3.9, T2.6 |
| T6.5 `[D]` | `apps/channel-api/README.md` (install, run, curl examples, router quickstart, delegation quickstart). | T5.4 |
| T6.6 `[D]` | Update `SPECS.md`, root `CLAUDE.md` nav, `packages/contracts/CLAUDE.md`, `packages/contracts/SPEC.md`, `packages/contracts/contracts/channels/PLUGINS.md`, `apps/tagcaster-processor/CLAUDE.md`. | T6.5 |
| T6.7 `[D]` | Constitution update: new section on attribution + sponsor model alignment (the two orthogonal axes; cross-reference `SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md`). | T1.2 |
| T6.8 `[I]` | Deploy to staging; sponsored canary on one channel; Ops sign-off + 9-step rollback runbook (§11.5). | T6.1, T6.3, T6.4 |
| T6.9 `[I]` | Treasury top-up cron for `ETS_CHANNEL_API_KEY` per §7.4: scheduled job, threshold policy, runbook, pager alert. | T3.10, T6.3 |
| T6.10 `[M]` | Tagcaster cutover to staging Channel API for soak; validate plugin hooks fire; `attributionMode = asserted` surfaces in explorer; sponsor handlers continue to attribute correctly. | T2.3, T6.8 |
| T6.11 `[D]` | Tagcaster CLAUDE.md / SPEC.md updates documenting the new architecture and channel-owner-vs-operator key separation. | T2.3 |
| T6.12 `[I]` | Sponsor cutover compatibility verification (§10.7): run sponsor-spec verification queries against staging post-deploy; assert zero drift. | T6.10 |

### Critical path

```
T1.1, T1.2, T1.3 → T1.4 → T1.6 → T1.7 → T1.8 → T1.14 → T1.16
                                                       │
                                              T0.8 ──┘ T1.15
                     │      │
                     └→ T1.9 ┘
                     │
T2.1, T2.2, T2.3 ───┘ (lands with Stage 1)
                     │
T0.3 → T3.1 → T3.2 → T3.3 → T3.4 → T3.5 → T3.6, T3.7
                                   │       │
                                   ├─→ T4.4 → T4.6 → T6.1 → T6.8 → T6.10 → T6.12
                                   │
                                   └─→ T5.1 → T5.2 → T5.4 → T5.5 ┘
```

Parallelism: Stage 1 contract drops + plugin + ETS Core changes can run in parallel after T1.3. Stage 2 migrations land with Stage 1 (they're hard-cutover dependencies). Stage 3 API work proceeds in parallel with Stage 1 once T0.3 publishes. Stage 5 contracts can begin once T1.6 lands and proceed in parallel with Stage 4.

---

## 13. Open questions (to resolve before bead conversion or in early implementation)

1. **Modify-via-router (v2 ADR).** v1 router supports `applyTags` only. v2 design needed for router-funded `replaceTags` / `removeTags` (Provenance Floor implications: agent paying USDC for `self`-attributed modification is straightforward; for `delegated` is more nuanced).
2. **Router emergency pause governance.** Multisig topology and timelock for `pause()` / `unpause()`.
3. **`usedRequestHash` pruning.** Storage grows forever. v1 accepts this. v2: time-bucketed pruning, bitmap-packed nonces (Permit2 style), or `markRequestExpired(bytes32)` event for a future pruner. Should we add the event interface in v1 to avoid a future contract upgrade?
4. **Asserted-on-asserted modification audit trail.** When a channel modifies its own asserted record with a fresh asserted attribution, emit a fresh `RequestAuthorized` event each time so the audit trail is complete.
5. **Tagger-side delegation UX.** Where do taggers actually call `bumpEpoch()`? Likely needs a small "ETS account" UI surface in the explorer — not v1 deliverable but a known gap.
6. **Spend Permissions as v2 alternative funding model.** Base Account-native taggers could grant a channel a USDC spend permission, eliminating per-request EIP-3009 friction. Worth a v2 ADR aligning with `@base-org/account/spend-permission`.
7. **Flashblocks-aware finality.** Base supports sub-second pre-confirmations. Could tighten the `submitted → confirmed` transition. Worth a post-v1 watcher cadence experiment; v1 sticks with 5s polling.
8. **`settlementPayer` indexing detail.** Should the policy plugin emit `SettlementPayerRecorded(channel, requestHash, payer)` directly, or should the router emit it? Decision: router emits, since it's the only contract that knows the payer at execution time. Subgraph cross-correlates by `requestHash`.
9. **ETS Reference Channel pre-configuration.** What attribution modes ship enabled on Reference Channel? Probably `self` and `implicit-self` (consent-based), with `delegated` ready to enable once `bumpEpoch` UX exists. `asserted` opt-in only after operator demand.

---

## 14. Acceptance criteria for v1

1. All Stage 1 + Stage 5 contract tests pass on localhost + fork:baseSepolia (Node 22 toolchain).
2. ETS Reference Channel on Base Sepolia has `ChannelApiPolicyPlugin` installed, `apiEnabled=true`, both funding modes enabled, attribution modes pre-configured per §13.9, `ChannelApiSettlementRouter` allowlisted as a router-submitter, and one or more channel-controlled signer keys registered in `authorizedSigners`. (No sponsored-submitter allowlisting — sponsored mode has no per-channel submitter allowlist; the API submitter pool is internal and not contract-trust-bearing.)
3. The legacy channel quartet (`applyTagsFor*`, `replaceTagsFor*`, `removeTagsFor*`, `*BestEffort`, direct-call signatures) is **removed** from `ETSChannel.sol`. No grep hits remain.
4. **`taggerModifyTags()` and `TaggerSelfModified` are preserved on ETS Core.** Sponsor correction pattern continues to work; `apps/data-api/tests/sponsor/tagger-self-modified-correction.test.ts` passes.
5. An agent can, using nothing but an HTTP client and a USDC-funded wallet on Base Sepolia, call `POST /channels/{etsRef}/tx-plan`, sign EIP-3009 + `RouterExecutionIntent` + `AuthorizedTagRequest`, submit `SettlementRouter.executeWithUSDC(...)`, and land a `self`-attributed tagging record atomically funded from USDC.
6. A channel operator can `POST /channels/{ownChannel}/tag` with a backend-signed envelope and the channel pays the protocol fee from prefunded ETH; resolved `attribution.mode` is correctly reported as `asserted` (no delegation in body) or `delegated` (with valid offchain delegation in body).
7. A tagger can sign an EIP-712 `Delegation` for a channel; the channel uses it for tagging; `bumpEpoch()` revokes all outstanding delegations atomically.
8. `replaceTags` / `removeTags` enforce the Provenance Floor: every `(originalMode → modificationMode)` pair behaves per §2.5; violations revert with `PROVENANCE_FLOOR_VIOLATED`.
9. **Sponsor provenance:** every operation records `gasSponsor`, `feeSponsor`, and (router-mode) `settlementPayer`. Existing sponsor handlers continue to attribute correctly. `User.totalTaggingFeesSponsoredWei` aggregates remain accurate post-deploy. Verification queries from `SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md` pass.
10. **`policyRevision` freshness:** stale `tx-plan` requests fail with `STALE_PLAN` after policy mutations.
11. **Finality:** operations transition `confirmed → finalized` at chain-specific depth; reorgs transition `confirmed → reorged` and trigger alerts.
12. **Verified attestation:** `POST /operations/{id}/attest` with mismatched tx → `ATTESTATION_MISMATCH`.
13. Every scenario in §10.3 (1–36, 40, 41) is green in CI; multi-instance idempotency tests run under at least two API processes. (Scenarios 40 and 41 are the v2.5 sponsored-model + preemption coverage.)
14. Grafana dashboards and alerts are live against staging; `submission_unknown`, watcher lag, low channel balance, low submitter balance, `provenance_floor_violations`, `stale_plan_rejects`, `attestation_mismatch`, `finality_transitions{to=reorged}` alerts fire in synthetic tests.
15. Explorer renders both `attributionMode` and sponsor fields (`gasSponsor`, `feeSponsor`, `settlementPayer`) on every tagging record. `provenanceTier` on every channel card. Channels accepting only `asserted` are visibly distinct.
16. Rollback procedure has **8 independent levers** (env flag, channel `apiEnabled`, funding mode disable, attribution-mode disable, signer revocation [primary sponsored lever] + router-side `disableRouterSubmitterEmergency`, router pause, write-freeze flag, tagger `bumpEpoch`, additive DB schema preservation), each tested via runbook. (v2.4's "9 levers" included a mode-scoped `disableSubmitterEmergency` for sponsored; that lever is gone in v2.5 because sponsored has no per-channel submitter allowlist — sponsored emergency response is signer revocation + apiEnabled=false instead.)
17. Submitter signing in staging/prod uses KMS/HSM; no raw private key is mounted into the app container.
18. `channel_api` schema migration applied to shared Postgres via `apps/channel-api/drizzle/`; staging/prod run with shared Postgres + Redis. Readiness fails closed if schema version is behind.
19. Treasury top-up cron is running in staging, exercised by at least one simulated low-balance event.
20. Tagcaster running on the new entry point with signer key separate from channel ownership; installed plugins demonstrably fire on Tagcaster traffic; Tagcaster records surfaced in the explorer with `attributionMode = asserted`.
21. Legacy public channel label rename complete across docs, `launch-truth.json`, explorer, and distribution materials, with "ETS Reference Channel" used consistently.
22. Constitution updated with attribution + sponsor model section.
23. Chain-pinned addresses (USDC, WETH9, Uniswap V3 SwapRouter02) confirmed against Base docs and codified in `packages/contracts/src/deployments.ts`.
24. **Implicit-self carve-out verified.** Brand-new channel created via `ETSChannelFactory` accepts a direct user wallet call with `apiEnabled=false` and all funding/attribution modes off. Sponsored-mode call on the same channel correctly reverts with `API_DISABLED`. (Scenarios 38, 39 in §10.3.)
25. **Two-phase auth resolution implemented and tested under v2.5 model.** Phase 1 (caller authorization → fundingMode resolution) and Phase 2 (attribution resolution → attributionMode resolution) are independently exercised. Specifically tested per scenario 40: (a) anyone-can-broadcast-sponsored succeeds when the envelope has a valid signature, (b) no-signature-and-not-tagger-and-not-router reverts SUBMITTER_NOT_AUTHORIZED, (c) external broadcaster preemption produces an `externally_completed` operation state in the API ledger (scenario 41).
26. **Multi-record sponsor join.** A single tx with N records (`inputs[]`) produces per-record `TaggingRecordOperation` entities each carrying the request-level `attributionMode` and `settlementPayer`; joining via `txHash` to `ChannelApiRequest` produces the same answer (scenario 37). Explorer renders consistently across both paths.
27. **Factory auto-installs `ChannelApiPolicyPlugin`** on every new channel. Existing channels backfilled. No channel exists post-deploy without the plugin.
28. **External-consumer audit complete.** `apps/channel-api/EXTERNAL-CONSUMER-AUDIT.md` documents the survey method and findings. If zero external consumers found, hard cutover is approved; if any found, deprecation wrappers are in place for those specific call patterns and the 30-day soak has elapsed before legacy removal.

---

## 15. Out of scope references

- Tagger-funded internal balances (PRD §2, §12) — post-v1.
- **Onchain per-channel delegation registry** (`TaggerDelegation.sol`) — captured shape in §3.5, deferred to v2.
- **Constraint expression on delegations** (URI patterns, daily caps) — v2 design effort.
- **Channel name editability** — v2; ENS-based naming is the candidate direction (channel as ENS subname like `maya.ets.eth`).
- **Onchain gas rebate / paymaster** — post-v1; criteria in §7.4.
- **Multi-venue router / Permit2 / arbitrary swap paths** — post-v1.
- **Spend Permissions integration as Base Account-native tagger funding** — v2 ADR (§13.6).
- **Router-funded `replaceTags` / `removeTags`** — v2 ADR (§13.1).
- **`usedRequestHash` pruning machinery** — v2; v1 accepts the storage growth.
- **Flashblocks-aware watcher cadence** — post-v1 experiment (§13.7).
- **Off-chain payment reconciliation of any kind** — violates principle 1.
- **`appendTags` distinct HTTP verb** — out unless ADR clarifies semantics distinct from `applyTags`.
- **Removal of `taggerModifyTags()` or `TaggerSelfModified`** — explicitly out of scope, indefinitely. These are sovereignty primitives AND the shipping sponsor model's correction trigger.
- **Agent tooling / SDK** — defer until external agent authors request it.
- **First-party web UI for direct tagging-record creation** — a third ETS-offered surface alongside the HTTP Channel API and `ets-cli`. Architecturally a frontend client of the existing primitives (sponsored mode → calls `/quote` + `/tag`; router-funded mode → calls `/tx-plan` + has user sign in their wallet + submits router tx; implicit-self mode → has user sign envelope + submits direct via wallet). No protocol changes needed. Defer until there is a clear consumer-product use case (potentially a "Tagcaster v2" with wallet-connect, per the user-story exploration).
- **Global ETS-hosted submitter registry (`ETSApiSubmitterRegistry`)** — proposed in standalone design note `ETS-CHANNEL-API-HOSTED-SUBMITTER-REGISTRY-DESIGN.md` and explored in detail before being deferred in favor of the simpler "signer signature is the sole trust object" model that v2.5 adopts. The registry remains a viable additive option if real-world experience shows defense-in-depth or governance over sponsored execution is needed: deploy `ETSApiSubmitterRegistry`, add an optional check in `validateAndConsume` gated by a per-channel flag (e.g., `requiresRegistrySubmitter`), let channels opt in. This is purely additive — no migration of existing channels, no forced adoption. See the standalone design doc's "Decision and Supersession" section for the full reasoning trail.

### Note on third-party operator architecture

Channel operators choose their own backend architecture: direct via viem, or through the HTTP Channel API. Tagcaster and t4ag (which ship in this monorepo for development convenience) are independent third-party consumers that happen to use the direct-via-viem path — an operator-side product decision, not an ETS architectural mandate. Their migrations (covered in the implementation plan) are known-caller cutover work, not reference implementations that other operators must follow.

---

*End of plan v2.5.*
