<!-- last-reviewed: 2026-04-30 -->
# Channel API Post-`ets-1csp` Minimal Cleanup

**Status**: Approved follow-up direction, not yet scheduled  
**Audience**: ETS core contributors, contract reviewers, CLI/docs maintainers  
**Precondition**: `ets-1csp` is completed and validated end-to-end before this work begins

---

## Purpose

This document defines the **minimal post-`ets-1csp` cleanup package** for the Channel API naming/layering issue.

It exists as a follow-up to the broader PRD:

- [CHANNEL-API-NAMING-AND-LAYERING.md](./CHANNEL-API-NAMING-AND-LAYERING.md)

That PRD explored multiple cleanup tiers, including interface decomposition, abstract-base extraction, and full rename passes. This document records the chosen near-term path:

- finish and validate `ets-1csp`
- then ship **Tier 1 only**
- explicitly **do not** start Tier 3 rename work at this stage

This captures the current approval direction: **take the minimal clarity package over an immediate Tier 3 naming refactor**.

---

## Decision

After review of the current contract audience, implementation state, and epic sequencing, the approved path is:

1. Merge and complete the current Channel API implementation work.
2. Validate `ets-1csp` fully before structural cleanup begins.
3. Apply a narrow readability-focused cleanup package afterward.
4. Defer Tier 3 renames unless Tier 1 proves insufficient in practice.

In short:

- **Do now**: docs, examples, semantic validation, epic completion
- **Do next**: interface split + stronger code/document sectioning
- **Do later only if justified**: broad renames (`ChannelApi*` → `ChannelSubmit*`)

---

## Why This Path

For the current engineer-heavy audience, the main problem is **model acquisition**, not protocol correctness.

The existing code already supports the correct architecture:

- the channel contract has its own onchain interface
- the authorized write path is a standardized ETS protocol hosted by the channel
- the future ETS-hosted service is optional and external to the contract itself

What is weak today is:

- how quickly a reader can infer the layering
- how clearly the contract interface separates channel-owner concerns from standardized submit concerns
- how easy it is for an integrator to know which surface is relevant to them

Tier 1 addresses those issues directly with low risk.

Tier 3 does not solve a more urgent correctness problem. It mainly increases naming precision at the cost of:

- selector churn
- event/error rename churn
- contract ABI churn
- broader docs and package churn
- more review and CI noise while the feature is still being proven out

So the right sequence is: **prove the system, then improve the reading surface**.

---

## Scope

This cleanup package is intentionally narrow.

### Included

1. **Interface split**
   - Extract a smaller submit-focused interface from `IETSChannel`.
   - Leave the concrete `ETSChannel` contract behavior unchanged.
   - Preserve current external selectors and ABI behavior.

2. **Implementation sectioning**
   - Add strong section labeling in `ETSChannel.sol`.
   - Make the distinction between channel-owner surface and standardized submit surface visually obvious.

3. **Spec and docs alignment**
   - Update contract-facing docs so the same vocabulary is used consistently:
     - channel contract interface
     - direct write path
     - authorized write path
     - Channel API policy
     - ETS authorized-write protocol

4. **Integration-target clarity**
   - Make it easier for third-party builders to bind against the submit surface alone if they do not need the full owner/plugin/admin interface.

### Excluded

1. No contract logic changes
2. No storage-layout changes
3. No event renames
4. No error renames
5. No getter renames
6. No contract renames
7. No folder reorg
8. No CLI command rename work
9. No `channel-api-types` package rename work
10. No observability/dashboard label migration

This is a **clarity pass**, not a semantic refactor.

---

## Proposed Deliverables

### Contracts

- `packages/contracts/contracts/channels/interfaces/IETSChannel.sol`
  - retain channel-owner/admin/funding/plugin-oriented surface
  - remove submit-focused declarations that can live in a smaller interface

- `packages/contracts/contracts/channels/interfaces/IETSChannelSubmit.sol`
  - new interface for:
    - `quoteAuthorizedRequest`
    - authorized `applyTags`
    - authorized `replaceTags`
    - authorized `removeTags`
    - any request/authorization structs that are part of that surface

- `packages/contracts/contracts/channels/ETSChannel.sol`
  - implement both interfaces
  - add conspicuous section markers:
    - channel-owner surface
    - direct write surface
    - authorized write surface
    - internal submit helpers

### Documentation

- `packages/contracts/README.md`
  - keep the “Channel API Mental Model” section aligned with the new interface split

- `packages/contracts/SPEC.md`
  - make the layer boundary more obvious
  - add a short framing paragraph so readers know the difference between the channel contract interface and the ETS authorized-write protocol

- `docs/architecture/CHANNEL-API-VIEM-README.md`
  - remain the concrete example doc for direct vs authorized overloads

---

## Explicit Non-Goals

This package must not quietly expand into a naming overhaul.

The following ideas belong to the parent PRD and are explicitly deferred here:

- `ChannelApiPolicyPlugin` → `ChannelSubmitPolicyPlugin`
- `IChannelApiPolicy` → `IChannelSubmitPolicy`
- `ChannelApiSettlementRouter` → `ChannelSubmitRouter`
- `channelApiPolicy()` getter rename
- `ChannelApiPolicySet` event rename
- `ChannelApiPolicyNotConfigured` error rename

Those are Tier 3 concerns and require their own decision window.

---

## Acceptance Criteria

1. `ETSChannel` external behavior is unchanged.
2. No selector changes are introduced for existing public/external contract methods.
3. No storage layout changes are introduced to the beacon implementation.
4. `IETSChannelSubmit` exists as a smaller integration target for submit-oriented consumers.
5. `ETSChannel.sol` has obvious section boundaries that let a new reader distinguish:
   - owner/admin surface
   - direct write path
   - authorized write path
   - internal protocol helpers
6. `packages/contracts/SPEC.md` and `packages/contracts/README.md` use the same vocabulary as the PRD and companion docs.
7. `docs/architecture/CHANNEL-API-VIEM-README.md` remains accurate after the interface split.
8. No Tier 3 rename work is included.
9. Tests pass without changing runtime semantics.

---

## Validation Checklist

### Contract validation

- contract compile passes
- ABI generation passes
- no unintended ABI diff beyond interface decomposition artifacts
- storage layout remains safe for the beacon upgrade path

### Test validation

- existing contract tests pass
- authorized-path tests still pass unchanged in behavior
- direct-path tests still pass unchanged in behavior
- any new interface-level tests prove `ETSChannel` satisfies both interfaces cleanly

### Documentation validation

- terminology is consistent across:
  - the PRD
  - `packages/contracts/README.md`
  - `packages/contracts/SPEC.md`
  - `docs/architecture/CHANNEL-API-VIEM-README.md`

---

## Recommended Bead Shape

If converted into beads, keep it as a single small follow-up package, not a new sprawling epic.

Suggested breakdown:

1. Contract interface split and implementation sectioning
2. Spec/README alignment
3. Validation pass for ABI/storage/test safety

Do **not** mix Tier 3 rename work into the same bead set.

---

## Trigger To Revisit Tier 3

Only reopen the rename question if, after Tier 1 lands:

- reviewers still repeatedly confuse “the channel’s API” with “the ETS authorized-write protocol”
- integrators keep binding to the wrong surface
- audit prep indicates the naming itself materially harms comprehension
- external-facing docs still require awkward repeated disclaimers to avoid misinterpretation

If those signals are weak, Tier 3 should continue to stay deferred.

---

## References

- [CHANNEL-API-NAMING-AND-LAYERING.md](./CHANNEL-API-NAMING-AND-LAYERING.md)
- [packages/contracts/README.md](../../packages/contracts/README.md)
- [CHANNEL-API-VIEM-README.md](../architecture/CHANNEL-API-VIEM-README.md)
