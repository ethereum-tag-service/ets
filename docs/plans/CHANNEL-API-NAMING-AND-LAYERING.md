# Channel API — Naming & Layering Clarity

<!-- last-reviewed: 2026-04-30 -->

**Status**: Design proposal (not yet scheduled)
**Trigger**: Reading `ETSChannel.sol` and surrounding contracts after PR #714 (Channel API v1) — concern that the naming and file layout obscure the architectural separation of concerns.
**Audience**: ETS core contributors, channel operators thinking about integrations, third-party app builders.
**Decision needed**: Pick a tier (or none), schedule the work, sequence relative to other contract changes.

---

## TL;DR

The "Channel API" we shipped in PR #714 is a **protocol-level standard interface** that channels opt into hosting — not a channel's bespoke API. The implementation correctly separates this from channel-owner concerns at the architectural level, but the **naming and file layout do not surface that separation to a reader**. As a result, the contracts feel bloated and the mental model is hard to acquire on first read.

Four cleanup tiers are proposed, ranging from "interface split + section labels" (low cost, high readability win) to "full folder reorg with renames" (high cost, breaking). **Recommended starting point: Tier 1.** All tiers should land **after** PR #714 merges, in a separate focused PR.

## Vocabulary (recommended terms)

To avoid the linguistic blur in docs, product copy, and code comments:

| Term | Means |
|------|-------|
| **channel contract interface** | The channel's actual onchain API — everything callable at the channel address, including both `applyTags()` overloads, admin, funding, plugins. |
| **direct write path** | `applyTags(rawInput[])` overload. Caller is the tagger. No request envelope, no signature. Provenance resolves as `IMPLICIT_SELF`. |
| **authorized write path** | `applyTags(request, payload, auth)` overload. Signed request envelope. Goes through policy gating. Provenance via `SELF` / `DELEGATED` / `ASSERTED`. |
| **Channel API policy** | The per-channel ruleset (`ChannelApiPolicyPlugin`) that gates the authorized write path: signers, attribution floor, funding modes, spend caps, replay, policy revision. |
| **ETS authorized-write protocol** | The standardized signed-request model itself (the `AuthorizedTagRequest` typed-data shape, hash, and execution flow). |
| **ETS-hosted Channel API** | *Future* — optional ETS-operated offchain service that speaks the authorized-write protocol on behalf of integrators (quoting, submission, monitoring). Not yet built. |
| **Channel API settlement router** | `ChannelApiSettlementRouter` — onchain front for USDC sponsored writes via EIP-3009. One implementation of the authorized-write protocol; not the protocol itself. |

**Avoid the bare phrase "Channel API"** — it has been overloaded across all of the above. Always pair with disambiguating context.

---

## Problem statement

After reading the contracts cold for the first time, three observations:

1. **`ETSChannel.sol` is 847 lines** and mixes two distinct concerns in one file with no visual separation:
   - The channel-owner surface (admin, funding, plugin install/order)
   - The protocol-standard submit surface (signed-request entry points, attribution resolution, fee quoting, request hashing)
2. **`IETSChannel`** is 508 lines and lumps both surfaces into one interface, separated only by a section comment.
3. **The phrase "Channel API"** is overloaded: it sounds like "the channel's API" but means "a protocol the channel hosts." This linguistic blur reinforces the implementation blur.

Net effect: a channel owner reading their own contract has to mentally separate "things I administer" from "things third parties call against me through a standard," and a third-party app builder has no clean target interface to integrate against — they must read the whole channel contract and decide for themselves which methods are theirs to use.

---

## Mental model (proposed)

A channel offers two write paths and an admin surface, gated by a per-channel policy. A future ETS-operated hosted service may sit in front of the authorized path.

### Layer A — Channel-owner surface

Admin / funding / plugin management. Lives on the channel contract. Surface includes:
- Admin: `pause`, `unpause`, `changeOwner`, `withdrawETH`, `setChannelApiPolicy`, `installPlugin`, `removePlugin`, `reorderPlugins`
- Funding: `deposit`, `getBalance`
- Plugin hooks (Before/After action, channel-fee, etc.)
- **Whatever the channel owner adds by extending the contract** (bespoke methods, contract-to-contract entry points)

ETS does not constrain what a channel adds here.

### Layer B — Channel write surface (dual overload)

Two `applyTags()` overloads on the channel contract — `viem` resolves them by argument shape:

| Overload | Signature | Caller | Provenance |
|----------|-----------|--------|------------|
| **Direct** | `applyTags(TaggingRecordRawInput[])` | tagger themselves | `IMPLICIT_SELF` |
| **Authorized** | `applyTags(AuthorizedTagRequest, TagExecutionPayload, AuthorizationBundle)` | tagger or sponsor with signed request | `SELF` / `DELEGATED` / `ASSERTED` |

Both spend from the channel's ETH balance (deposit upfront or send `value` payable). Same conceptual operation; the authorized overload adds an envelope, signature, and policy gating.

The same dual-overload exists for `replaceTags()` and `removeTags()`.

### Layer C — Channel API policy (gates Layer B's authorized overload)

`ChannelApiPolicyPlugin`, plus the `IChannelApiPolicy` interface. Controls:
- API enabled toggle (`setApiEnabled`)
- Funding modes accepted (`SELF` / `SPONSORED`)
- Attribution modes accepted (floor)
- Authorized signer set + per-signer expiry
- Router submitter set + emergency-disable
- Per-request fee ceiling, spend cap per window, request size limits
- Replay guard via request-hash
- Policy revision counter (forces stale signed requests to revert)

This is a separate plugin contract installed on the channel. It does not replace the channel's interface; it gates one specific write path.

### Layer D (future) — ETS-hosted Channel API

A planned ETS-operated offchain service that speaks the authorized-write protocol so integrators do not have to. Could provide:
- Request quoting
- Pre-submission validation
- Transaction submission and finality tracking
- Operator-friendly dashboards and webhooks

Optional. A channel does not need it to be usable. It is one client of the channel's authorized-write interface, not the definition of the channel itself.

The onchain `ChannelApiSettlementRouter` is a related-but-distinct artifact: it is an onchain front for USDC sponsored writes, not an offchain service.

### Why the layering matters

| Audience | Cares about |
|----------|-------------|
| **Channel owner** | Layer A (admin) + Layer C configuration (policy) |
| **App writing as itself to a channel they control** | Layer B direct overload |
| **3rd-party app submitting on behalf of users** | Layer B authorized overload + (future) Layer D |
| **Sponsored-write integrator (USDC)** | `ChannelApiSettlementRouter` (sits in front of Layer B authorized) |
| **Auditor** | Separation between owner-mutable state and protocol-enforced gates |

Today, all of them read the same 847-line `ETSChannel.sol` to figure out which methods are theirs.

### Coupling

The channel contract and the (future) ETS-hosted Channel API are related but **not inherently the same thing**:
- Coupled at the protocol level when an integrator uses the authorized-write flow
- Not coupled operationally — a channel does not need ETS infrastructure to be usable
- Enabling the authorized-write path does not mean ETS becomes the only way to write to a channel

That distinction matters for communications. A better framing for socialization:
- Every channel has its own contract interface
- ETS defines a standard authorized-write framework for channels
- ETS may also operate a hosted API service for that framework

---

## Where the blur lives in the code

### Linguistic
- `ChannelApiPolicyPlugin` reads as "policy for the channel's API." It is actually "policy for the protocol the channel hosts." Same root word, different scopes.
- Events: `ChannelApiPolicySet`, errors: `ChannelApiPolicyNotConfigured` — same overload.
- `applyTags(request, payload, auth)` lives next to `pause()` in the implementation file, with no marker that one is a protocol-standard entry point and the other is a channel-owner action.

### Structural
- `IETSChannel` interface declares both surfaces. A consumer wanting to target "the protocol" has no smaller interface to bind against.
- `ETSChannel.sol` mixes:
  - 14 admin/funding/plugin-management functions (Layer A)
  - 3 unified submit entry points + 8 internal helpers for authorized request execution (Layer B)
  - Storage for both
- `ChannelApiPolicyPlugin` is a separate file (good), but its name doesn't signal that it's the protocol's policy enforcement — not the channel's.

### Documentation
- `SPEC.md` section 305 (`IETSChannel`) and 321 (`Authorized request entry points (Channel API v1)`) implicitly mark the boundary. Could be promoted to a top-level section split with a 1-paragraph preamble explaining the layering.

---

## Cleanup options (tiered)

### Tier 1 — Interface split + section labels (low cost, high value)

Split the interface in place:

```
contracts/channels/interfaces/
├── IETSChannel.sol            ← admin / funding / plugins (Layer A)
└── IETSChannelSubmit.sol      ← applyTags/replaceTags/removeTags
                                 + AuthorizedTagApplied/Replaced/Removed events
                                 + AuthorizedTagRequest struct
```

Then `ETSChannel.sol`:

```solidity
contract ETSChannel is IETSChannel, IETSChannelSubmit, ... {
    // ============================================================
    // CHANNEL-OWNER SURFACE — admin, funding, plugins (Layer A)
    // ============================================================
    function pause() external override { ... }
    function setChannelApiPolicy(IChannelApiPolicy policy) external override { ... }
    ...

    // ============================================================
    // ETS CHANNEL SUBMIT PROTOCOL — third-party signed requests (Layer B)
    // ============================================================
    function applyTags(AuthorizedTagRequest calldata request, ...) external override returns (...) { ... }
    ...

    // ============================================================
    // INTERNAL HELPERS — submit-protocol implementation
    // ============================================================
    function _executeAuthorizedRequest(...) internal returns (...) { ... }
    ...
}
```

**Cost**: ~1 day.
**Wins**: Reader of the implementation immediately sees the two concerns. ABIs concatenate naturally. No rename of contracts/events/external symbols. No storage layout change. Third-party app builders can bind against `IETSChannelSubmit` alone.
**Trade-offs**: Two interface files to maintain. `ETSChannel.sol` still 847 lines (just better organized).

### Tier 2 — Helper extraction into abstract base (medium cost)

Pull the protocol-submit logic into an abstract contract:

```
contracts/channels/
├── ETSChannelSubmitBase.sol  ← abstract: _executeAuthorizedRequest,
│                                _quoteAuthorizedRequest, _resolveFundingMode,
│                                _resolveAttributionMode, _hashAuthorizedTagRequest,
│                                _validateStaticRequest
└── ETSChannel.sol            ← inherits ETSChannelSubmitBase;
                                only owner surface lives here
```

The 500+ lines of unified-path helpers move out of the main contract. Storage stays in the concrete contract. Inheritance chain stays shallow (one level).

**Cost**: ~2 days.
**Wins**: Each file becomes single-concern. Audit scope per file is narrower. Pattern matches OpenZeppelin (`ERC721Pausable is ERC721`).
**Trade-offs**: Readers must follow one `is` link. Storage layout is more sensitive to refactor (must keep declarations in order). Slight upgrade-path risk if a future change wants to add storage in the base.

### Tier 3 — Naming pass (medium cost, breaking)

Rename to remove the linguistic blur:

| Current | Proposed | Affects |
|---------|----------|---------|
| `ChannelApiPolicyPlugin` | `ChannelSubmitPolicyPlugin` | contract, ABI |
| `IChannelApiPolicy` | `IChannelSubmitPolicy` | interface, ABI |
| `ChannelApiSettlementRouter` | `ChannelSubmitRouter` | contract, ABI |
| Errors: `ChannelApiPolicyNotConfigured` | `SubmitPolicyNotConfigured` | error selector |
| Events: `ChannelApiPolicySet` | `ChannelSubmitPolicySet` | event selector |
| Storage: `channelApiPolicy` getter | `channelSubmitPolicy` | external getter selector |

**Pre-public-launch this is "free"** — no production deployments depend on the names. Post-launch it would be a hard fork.

**Cost**: ~1 day mechanical work in contracts; downstream churn in `@ethereum-tag-service/channel-api-types`, observatory, ets-cli, deployment scripts, plans/docs.
**Wins**: Reader of the contract no longer has to mentally distinguish "Channel API" the noun from "channel API" the colloquialism. Third-party app builders see a clear "Submit Protocol" label.
**Trade-offs**: Wide blast radius. Every consumer package follows. Best done as one focused PR. Would need a coordinated comms moment if there are external integrators (today: there are none).

### Tier 4 — Full folder reorg (high cost)

```
contracts/channels/
├── core/                   ← Layer A: channel-owner surface
│   ├── ETSChannel.sol
│   └── interfaces/IETSChannel.sol
├── submit/                 ← Layer B: protocol-standard submit
│   ├── ETSChannelSubmitBase.sol
│   ├── interfaces/IETSChannelSubmit.sol
│   ├── interfaces/IChannelSubmitPolicy.sol
│   └── ChannelSubmitPolicyPlugin.sol
├── router/                 ← optional sponsored submit front
│   └── ChannelSubmitRouter.sol
└── plugins/                ← user plugins (BeforeAction, ChannelFee, etc.)
```

Conceptually clean — folder hierarchy mirrors the layering. But cost is high: every import path changes, deploy scripts move, observatory/CLI/types package follow. Probably overkill if Tiers 1–3 land.

**Recommendation**: skip unless Tier 3 alone leaves the folder organization confusing.

---

## Q&A

### 1. Does this dramatically complicate the channel factory?

**No.** The factory (`ETSChannelFactory.sol`, 136 lines) is a thin BeaconProxy deployer:

```solidity
import { IETSChannel } from "./channels/interfaces/IETSChannel.sol";          // ← Layer A interface
import { IChannelApiPolicy } from "./channels/interfaces/IChannelApiPolicy.sol"; // ← Layer B policy interface
import { ETSChannel } from "./channels/ETSChannel.sol";                       // ← concrete contract for selector
```

Factory dependencies by tier:

| Tier | Factory impact |
|------|----------------|
| **Tier 1** (interface split) | Trivial. Factory only uses `IETSChannel.DefaultPlugin` struct (Layer A). No code change required. |
| **Tier 2** (abstract base) | Zero. Factory still constructs `ETSChannel`. Inheritance is internal to the channel. |
| **Tier 3** (renames) | Mechanical. ~5 lines: 2 import paths, 1 storage variable name (`channelApiPolicy` → `channelSubmitPolicy`), 1 initialize parameter rename. |
| **Tier 4** (folder reorg) | Mechanical. ~3 import path updates. |

The factory's role (deploy a beacon proxy initialized with `(name, ets, etsToken, etsTarget, accessControls, owner, creator, defaults, channelApiPolicy)`) is orthogonal to the channel's internal architecture. As long as the `initialize` selector and signature are preserved (or coordinated via `reinitialize` for upgrades), the factory is largely insulated.

**Caveat**: the existing beacon implementation (`ETSChannelBeacon`) points to a single deployed `ETSChannel` implementation. Restructuring that implementation must preserve storage layout to avoid corrupting deployed channels. This constraint already applies to any non-trivial change in `ETSChannel.sol` (it applied to PR #714's unified-path refactor as well) and is not specific to this proposal.

### 2. Same PR as #714, or separate?

**Separate, after #714 merges.** Reasoning:

- PR #714 is already 26k+ lines across 110+ files, with two CI fix-up rounds and three pilot-driven CI fixes. Adding architectural refactoring on top would:
  - Trigger more CI churn just as we have stable green
  - Force reviewers to re-evaluate already-reviewed code under a new structure
  - Risk losing the local CI green state and starting over
  - Conflate "ship the feature" with "improve the contract architecture"
- Tier 3 (renames) is breaking by definition. It deserves its own focused review window with stakeholders explicitly aligned on the scope.
- Tier 4 (folder reorg) ripples into every consumer package. Same rationale.

**Proposed sequencing**:

1. Merge PR #714 as-is (after final review pass, currently in flight).
2. File a follow-up bead under the existing `ets-17se` epic for **Tier 1** (interface split + section labels).
3. After Tier 1 lands, evaluate whether further work is needed:
   - If `ETSChannel.sol` still feels muddled despite section labels → schedule **Tier 2**.
   - If the linguistic blur is the bigger pain point → schedule **Tier 3** as a separate breaking-rename bead/epic.
4. Defer **Tier 4** indefinitely.

---

## Open questions for socialization

1. **Is "ETS Channel Submit API" the right brand name** for what we currently call "Channel API"? Alternatives considered:
   - "ETS Submit Protocol" (drops "Channel" — but channels are central)
   - "Channel Submission Protocol" (reads naturally, deviates from "API" framing)
   - "Authorized Channel Submit" (technical but precise)
   - Keep "Channel API" but always pair with disambiguating context in docs
2. **Audience prioritization**: who hurts most from the current blur — channel owners reading their contract, or third-party app builders trying to integrate? The answer informs whether interface clarity (Tier 1) or naming clarity (Tier 3) is more urgent.
3. **Audit posture**: if we are heading toward a third-party audit before public launch, doing Tier 1 + 3 *before* the audit window is cheaper than after. Doing them after produces a delta that needs re-review.
4. **Tooling impact**: how disruptive is a Tier 3 rename to `@ethereum-tag-service/channel-api-types`, the observatory dashboards, and ets-cli command names? A cost estimate per package would inform scope.
5. **Comms plan**: if "Channel API" is currently in any external-facing docs or marketing, who owns updating those, and on what timeline?

---

## Non-goals

- **Not a contract-logic change.** No protocol behavior shifts in any tier. This is purely about naming, file structure, and interface decomposition.
- **Not a re-audit trigger** if scoped to interface split + section labels + comment renames. Tier 3 (selector renames) and Tier 4 (folder reorg) may warrant a re-scan but not a full re-audit.
- **Not blocking PR #714.**
- **Not a v2 protocol.** This proposal is read-time clarity only.

---

## References

- PR #714: `feature/ets-1csp-channel-api-v1` — Channel API v1 implementation (currently in final review)
- `packages/contracts/contracts/channels/ETSChannel.sol` — main file at 847 lines
- `packages/contracts/contracts/channels/interfaces/IETSChannel.sol` — interface at 508 lines
- `packages/contracts/contracts/channels/plugins/ChannelApiPolicyPlugin.sol` — policy at 538 lines
- `packages/contracts/SPEC.md` §305, §321 — current interface documentation
- [Protocol Constitution](../architecture/ETS-PROTOCOL-CONSTITUTION.md) — values informing the layering proposal (Sovereignty, Simplicity)
- Bead `ets-17se` — existing follow-up epic; natural home for Tier 1 work

## Companion documents

These shipped alongside or near this proposal and form the integration-and-language layer:

- [`packages/contracts/README.md`](../../packages/contracts/README.md) — "Channel API Mental Model" section (audience-facing layering and recommended language for channel owners and integrators)
- [`docs/architecture/CHANNEL-API-VIEM-README.md`](../architecture/CHANNEL-API-VIEM-README.md) — concrete `viem` snippets for the direct vs authorized `applyTags()` paths. Foundation for a growing library of integration-recipe docs (DELEGATED, ASSERTED, sponsored router, etc.).

This proposal (`CHANNEL-API-NAMING-AND-LAYERING.md`) covers the **architectural and naming concerns**; the two companion docs cover the **vocabulary** and **integration mechanics**. Together they form the socialization package.
