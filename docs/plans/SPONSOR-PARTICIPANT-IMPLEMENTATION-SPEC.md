<!-- last-reviewed: 2026-03-12 -->
# Sponsor Participant Implementation Spec

## Status

Draft — v3

## Purpose

Define how ETS should model and index a new participant role: the **sponsor**.

This spec covers:

- protocol semantics in contracts
- subgraph schema and mapping changes
- phased rollout with minimal breakage
- the difference between credited actors and paying actors

## Problem Statement

ETS currently models credited participants well:

- `creator` for TAG creation
- `tagger` for tagging records
- `channel` for the contract that mediated the operation

But ETS does not model the participant who **paid to make the operation happen**.

Today the graph partially captures this through gas-payer fields:

- `Tag.creationGasPaidBy`
- `TaggingRecord.gasPaidBy`

This is incomplete for two reasons:

1. It does not establish sponsor as a first-class participant role.
2. It does not separate:
   - the address that paid transaction gas
   - the address whose balance funded the ETS tagging fee

Those two addresses are sometimes the same and sometimes not.

## Goals

- Introduce sponsor as a first-class ETS participant role.
- Keep credited roles (`creator`, `tagger`) separate from paying roles.
- Support both EOAs and contracts as sponsors.
- Make sponsor indexing deterministic from onchain data.
- Minimize breaking changes to existing graph consumers.
- Preserve sponsorship provenance across mutable record updates.
- Support deterministic replay, backfill, and aggregate recomputation.
- Enable safe consumer migration from legacy fee metrics to sponsor-correct metrics.

## Non-Goals

- Renaming the `User` entity in the first iteration.
- Recovering the ultimate offchain source of capital for a prefunded channel.
- Modeling plugin fee sponsorship in the first iteration. Plugin fees (from `ChannelFeePlugin`, `ETSPluginDefaults`, etc.) are a separate economic flow and are excluded from `taggingFeeWei`.
- Reworking historical dashboards in the same change set.

## Terminology

### Credited actor

The participant ETS credits with authorship or action.

- For TAG creation: `creator`
- For tagging records: `tagger`

### Gas sponsor

The address that submitted the top-level transaction and paid network gas.

In the subgraph, this is observable as `event.transaction.from`.

### Fee sponsor

The address whose balance directly funded the ETS protocol tagging fee for a tagging operation.

This is a protocol-level concept. It is not always the same as the gas sponsor.

Important: `taggingFeeWei` tracks only the ETS protocol tagging fee (`tagCount * taggingFee` from `GlobalSettings`). It excludes plugin fees charged by the channel's plugin stack.

### Sponsor

An umbrella participant role meaning:

- a participant acted as a gas sponsor, or
- a participant acted as a fee sponsor, or
- both

### Effective sponsor

A UI/product-level convenience concept derived from canonical fields.

This spec does not store `effectiveSponsor` onchain or in the subgraph. Clients may derive it.

## Current Contract Semantics

### Tag creation

`TagCreated` stores:

- `creator`
- `channel`

It does not store sponsor information.

Relevant contract surface:

- `TagCreated(...)` in [packages/contracts/contracts/interfaces/IETSToken.sol](../../packages/contracts/contracts/interfaces/IETSToken.sol#L112)

In practice:

- the credited creator can differ from the transaction sender
- tests already exercise this pattern

Example:

- TAG credited to `creator`
- transaction submitted by a different address

See [packages/contracts/test/ETSToken.test.ts](../../packages/contracts/test/ETSToken.test.ts#L131).

### Tagging records

`TaggingRecordCreated` stores:

- `channel`
- `tagger`

It does not store sponsor information.

Relevant contract surface:

- `TaggingRecordCreated(...)` in [packages/contracts/contracts/interfaces/IETS.sol](../../packages/contracts/contracts/interfaces/IETS.sol#L128)
- `_processTaggingFees(...)` in [packages/contracts/contracts/ETS.sol](../../packages/contracts/contracts/ETS.sol#L653)

### Fee processing detail

The contract charges fees only for **genuinely new** tags:

- **CREATE**: all tags are new; fee = `tagIds.length * taggingFee`
- **APPEND**: fee is charged only for tags not already in the record (computed via `UintArrayUtils.difference`)
- **REPLACE**: fee is charged only for tags being added that are not already present
- **REMOVE**: no tagging fee

Separately, every raw input with a non-empty target-data envelope owes `targetDataFee`, whatever the action (CREATE, APPEND, REPLACE, REMOVE, and no-op writes alike). ETS Core emits `TargetDataFeeAccrued(treasury, channel, tagger, amount)` for it.

Fee validation is exact: `msg.value != tagFee + dataFee` reverts with `WrongFeeSupplied`. This means the subgraph can deterministically recompute the tagging fee from the new-tag count; the target-data fee is read from its event.

### Relay and sponsorship flows

Relay behavior already exists at the channel layer:

- `applyTagsFor(...)`
- `applyTagsForMany(...)`
- `applyTagsForManyBestEffort(...)`

Relevant contract surface:

- [packages/contracts/contracts/channels/ETSChannel.sol](../../packages/contracts/contracts/channels/ETSChannel.sol#L179)

Important distinction:

- `gas sponsor` is the top-level transaction sender
- `fee sponsor` is the address whose balance sends ETH into ETS Core

For channel-mediated operations, the channel contract forwards the ETS protocol fee when it calls ETS Core. The channel's 6-phase fee model computes protocol fees and plugin fees separately, then sends the protocol fee to ETS Core in Phase 4. Only the protocol fee portion is relevant to this spec.

The forwarded ETH comes from the channel balance unless the caller attached it to the same transaction sent directly to the channel (self-funded); in that case the caller is the fee sponsor. See [Tagging records](#tagging-records) for the rule and its approximations. Submitting the top-level transaction alone (for example as owner or relayer, without attached value) does not make the sender the fee sponsor.

### Escape hatch updates

`taggerModifyTags(...)` allows the tagger to update their own record directly.

In those flows:

- gas sponsor = tagger
- fee sponsor = tagger, when fee-bearing append/replace paths occur

Relevant contract surface:

- `TaggerSelfModified(...)` in [packages/contracts/contracts/interfaces/IETS.sol](../../packages/contracts/contracts/interfaces/IETS.sol#L169)

Event ordering within a `taggerModifyTags` transaction:

1. `TaggingRecordUpdated` fires first (from `_modifyRecord`)
2. `TaggerSelfModified` fires second (from `taggerModifyTags`)

This ordering is critical for the mapping correction pattern described below.

## Current Graph Semantics

The graph already stores gas-payer data:

- `Tag.creationGasPaidBy` ([apps/data-api/schema.graphql](../../apps/data-api/schema.graphql#L373))
- `TaggingRecord.gasPaidBy` ([apps/data-api/schema.graphql](../../apps/data-api/schema.graphql#L438))

Those are populated from `event.transaction.from`:

- [apps/data-api/src/entities/Tag.ts](../../apps/data-api/src/entities/Tag.ts#L160)
- [apps/data-api/src/mappings/ETS.ts](../../apps/data-api/src/mappings/ETS.ts#L78)

The graph also has a participant aggregation entity:

- `User` in [apps/data-api/schema.graphql](../../apps/data-api/schema.graphql#L24)

Despite the name, `User` is already keyed by address and can represent contract addresses as well as wallets.

### Current inconsistency

`User.feesPaid` and `Tagger.feesPaid` are currently attributed to the credited tagger, not the fee sponsor:

- [apps/data-api/src/entities/User.ts](../../apps/data-api/src/entities/User.ts#L98)
- [apps/data-api/src/entities/Tagger.ts](../../apps/data-api/src/entities/Tagger.ts#L35)

This should be treated as legacy behavior once sponsor modeling is added.

## Proposed Model

## Core Decision

Treat sponsor as a **role on the existing address-participant entity** (`User`), not as a new top-level entity.

Do not add a separate `Sponsor` entity.

Reasoning:

- sponsor is not a different kind of identity from creator/tagger/channel-owner
- the current graph already consolidates address-based roles in `User`
- adding `Sponsor` would repeat the older `Creator` / `Tagger` duplication pattern

## Design Requirements

The implementation should follow these constraints:

1. Preserve immutable sponsorship history per operation.
2. Keep current-state convenience fields for common queries.
3. Make any estimated values explicitly marked as estimated.
4. Support replay, backfill, and aggregate recomputation without semantic drift.
5. Keep public API semantics clear enough that coding agents do not need to infer intent from prose alone.

## Canonical Sponsor Semantics

### TAG creation

For TAG creation, ETS only needs **gas sponsorship**.

Canonical rule:

- tag sponsor = top-level transaction sender

Implementation:

- reuse the existing `creationGasPaidBy` field as the canonical sponsor field for TAG creation

### Tagging records

For tagging records, ETS should track two sponsorship dimensions:

- `gas sponsor`
- `fee sponsor`

Canonical rule:

- `gas sponsor` = `event.transaction.from`
- `fee sponsor` = address that directly funds the ETS protocol fee

Under current contracts, that means:

- `TaggingRecordCreated` / `TaggingRecordUpdated` via channel flow, self-funded (the transaction sends ETH directly to the channel: `transaction.value > 0` and `transaction.to == channel`):
  - fee sponsor = `transaction.from` (the caller that attached the fee)
- `TaggingRecordCreated` / `TaggingRecordUpdated` via channel flow, channel balance (sponsored requests, direct calls without attached value, router settlement):
  - fee sponsor = channel contract
- `TaggerSelfModified` append/replace:
  - fee sponsor = tagger wallet
- remove-only operations:
  - no fee sponsor when the input carries no target data (no ETS fee is charged)
  - with target data, the target-data fee payer (same rule as above) is the fee sponsor

The channel always forwards the fee to ETS Core; what differs is where the forwarded ETH came from. The indexer resolves the payer per event with one helper (`resolveTaggingFeePayer` in `apps/data-api/src/mappings/ETS.ts`). ROUTER settlement stays channel-paid because the router deposits into the channel in its own call and the top-level transaction targets the router; the end payer is recorded separately as `settlementPayer`.

Known approximations of the transaction-level rule:

- any attached value credits the whole tagging fee to the caller. `ETSChannel` does not require the attached value to equal the quote (Core's exact-fee check applies to what the channel forwards), so a partial top-up completed from the channel balance is still credited to the caller. The DIRECT client attaches the full quote, so this is not expected in practice.
- calls that reach the channel through another contract (smart wallet, ERC-4337 EntryPoint, multicall) have a different `transaction.to` and are credited to the channel even if the caller attached the fee.
- zero-fee writes keep the previous behaviour (create records the channel; update/remove record `null`).

Channel sponsor aggregates (`Channel.taggingRecordsFeeSponsored`, `Channel.totalTaggingFeesSponsoredWei`) move only when the channel paid. `Platform.totalTaggingFeesSponsoredWei` counts every tagging fee regardless of payer, consistent with corrections leaving it unchanged.

### Fee amount calculation

`taggingFeeWei` tracks the ETS protocol tagging fee only.

Calculation rules:

- **CREATE**: `taggingFeeWei = newTagIds.length * taggingFee`
  - All tags in a new record are new, so `newTagIds.length == tagIds.length`
- **APPEND**: `taggingFeeWei = genuinelyNewTagIds.length * taggingFee`
  - Only tags not already in the record incur a fee
  - The mapping already computes this via the difference between event `tagIds` and the record's previous `tags`
- **REPLACE**: `taggingFeeWei = genuinelyNewTagIds.length * taggingFee`
  - Only newly added tags incur a fee; removed tags are free
- **REMOVE**: `taggingFeeWei = 0`

Read `taggingFee` from the `GlobalSettings` entity at the time of the event.

### Target-data fee attribution (subgraph 0.1.2)

The target-data fee is reported separately from the tagging fee and never folded into `taggingFeeWei`:

- `TaggingRecordOperation.targetDataFeeWei` / `TaggingRecord.targetDataFeeWei`: the `TargetDataFeeAccrued` amount of the same raw input; `totalFeeWei = taggingFeeWei + targetDataFeeWei`.
- `TargetDataObservation.targetDataFeeWei`, `feeSponsorUser`, `taggingRecordOperation`: the fee paid for that observation, its payer, and the operation that took it.
- `User` / `Channel`: `totalTargetDataFeesSponsoredWei` and `totalProtocolFeesSponsoredWei` (tagging + target-data) next to `totalTaggingFeesSponsoredWei` (still tagging-only). `Platform.totalTargetDataFeesSponsoredWei` is the wei form of `targetDataFeesRevenueEth`.
- `ChannelApiRequest.targetDataFeeWei`; non-router `totalFeeWei` adds each target-data fee (router `totalFeeWei` keeps mirroring the router quote, which already includes it).

**Association rule.** `TargetDataFeeAccrued` carries no record id. For one raw input ETS Core emits, in one `nonReentrant` call:

```
[REPLACE only: TaggingRecordUpdated(REMOVE)]
[TaggingFeesAccrued]  TargetDataFeeAccrued
[TaggingRecordCreated(+V2) | TaggingRecordUpdated(APPEND | REMOVE)]
TargetDataObserved
```

The fee is charged exactly when the envelope is non-empty, which is exactly when `TargetDataObserved` is emitted, so each fee is closed by its own observation before the next input starts (inputs run sequentially). Any record event between a fee and the next observation in the same transaction therefore belongs to that fee's input. Graph Node runs handlers in log order across data sources, so `handleTargetDataFeeAccrued` opens a per-transaction `PendingTargetDataFee`, the first `TaggingRecordCreated`/`Updated` with the same channel and tagger takes it, and `handleTargetDataObserved` closes it. A REPLACE's leading REMOVE precedes the fee and takes none; the APPEND that follows takes it.

When no record event falls inside the window (a no-op append/remove/replace, or a replace whose only change is a removal), no operation carries the fee: the observation records it with `taggingRecordOperation = null`. The wei aggregates are applied at the fee event, once per event, so they include these fees either way.

**Payer.** The target-data fee uses `resolveTaggingFeePayer` (self-funded: `tx.value > 0` and `tx.to == channel` → `transaction.from`; otherwise the channel). An operation's `feeSponsorUser` is resolved on its total fee, so a REMOVE carrying target data has a fee sponsor and counts in `taggingRecordsFeeSponsored`. The escape hatch takes tag ids, not a raw input, so it never pays a target-data fee and corrections re-attribute the tagging fee only.

## Schema Changes

### 1. Re-document `User` as an address participant

Do not rename `User` in the first iteration.

Update comments/docs to clarify:

- `User` represents any ETS participant address
- this may be an EOA, smart wallet, or contract

### 2. Add sponsor role and metrics to `User`

Proposed additive fields:

```graphql
type User @entity {
  isSponsor: Boolean!

  tagCreationsSponsored: BigInt!
  taggingRecordsGasSponsored: BigInt!
  taggingRecordsFeeSponsored: BigInt!

  totalGasSponsoredWei: BigInt
  gasSponsoredWeiAccuracy: String! # EXACT | ESTIMATED | UNAVAILABLE
  totalTaggingFeesSponsoredWei: BigInt!
}
```

Notes:

- `isSponsor` becomes true if any of the above counts is non-zero
- `totalGasSponsoredWei` is optional until exact gas accounting is confirmed available in the indexing runtime
- `gasSponsoredWeiAccuracy` makes precision explicit to downstream consumers
- `totalTaggingFeesSponsoredWei` tracks ETS protocol tagging fees only (excludes plugin fees)

### 3. Keep existing TAG gas field

Keep:

```graphql
creationGasPaidBy: User
```

Interpretation after this change:

- this is the canonical sponsor field for TAG creation

Optional later rename:

- `creationSponsorUser`

Not required in v1.

### 4. Extend `TaggingRecord`

Additive fields:

```graphql
type TaggingRecord @entity {
  feeSponsorUser: User
  taggingFeeWei: BigInt
  lastOperationId: Bytes
}
```

Keep:

```graphql
gasPaidBy: User
```

Interpretation after this change:

- `gasPaidBy` = canonical gas sponsor field
- `feeSponsorUser` = canonical fee sponsor field
- `lastOperationId` = pointer to the most recent `TaggingRecordOperation` for this record (used internally by the `TaggerSelfModified` correction pattern; not intended for public query use)

### 4a. Add immutable sponsorship operation history

Current-state fields on `TaggingRecord` are not sufficient to preserve full sponsor provenance across updates.

Add an immutable operation entity:

```graphql
type TaggingRecordOperation @entity(immutable: true) {
  id: Bytes! # txHash + logIndex (see ID construction below)
  taggingRecord: TaggingRecord!
  action: String! # CREATE | APPEND | REPLACE | REMOVE
  blockNumber: BigInt!
  timestamp: BigInt!
  transactionHash: Bytes!

  taggerUser: User!
  gasSponsorUser: User!
  feeSponsorUser: User
  taggingFeeWei: BigInt!

  newTagCount: BigInt!
  removedTagCount: BigInt!
  attributionSource: String! # OBSERVED | CORRECTED
  correctsOperationId: Bytes  # null for OBSERVED; points to the superseded operation's ID for CORRECTED
}
```

The `@entity(immutable: true)` directive enables graph-node storage optimizations: no update tracking, no version history, append-only writes. **Because immutable entities cannot be updated after creation**, the correction pattern creates a *new* operation rather than mutating an existing one (see Correction Pattern below).

ID construction in AssemblyScript:

```typescript
const id = event.transaction.hash.concatI32(event.logIndex.toI32());
```

Field semantics:

- `newTagCount` / `removedTagCount` replace the original `tagsAddedCount` / `tagsRemovedCount` for clarity — these count tags added/removed in this specific operation, not cumulative
- `attributionSource`:
  - `OBSERVED` = attribution derived directly from the event that created this operation
  - `CORRECTED` = this operation was created by `handleTaggerSelfModified` to supersede a prior `OBSERVED` operation (see Correction Pattern below)
- `correctsOperationId`:
  - `null` for `OBSERVED` operations
  - for `CORRECTED` operations, contains the `id` of the superseded `OBSERVED` operation — this makes supersession explicit and eliminates the need for consumers to infer it from `(taggingRecord, transactionHash)` pairs

Guidance:

- `TaggingRecord` keeps latest/current sponsor fields for convenience
- `TaggingRecordOperation` is the source of truth for history, audits, and recomputation
- `User` sponsor aggregates should be derived from operation-level facts

### 4b. Add sponsor aggregates to `Channel`

The channel entity should reflect its sponsorship activity:

```graphql
type Channel @entity {
  taggingRecordsFeeSponsored: BigInt!
  totalTaggingFeesSponsoredWei: BigInt!
}
```

These are incremented whenever the channel is identified as the fee sponsor for a tagging operation.

### 4c. Add sponsor aggregates to `Platform`

```graphql
type Platform @entity {
  sponsorCount: BigInt!
  totalTaggingFeesSponsoredWei: BigInt!
}
```

- `sponsorCount` = count of unique addresses with `isSponsor == true`
- `totalTaggingFeesSponsoredWei` = sum of all protocol tagging fees across all operations

### 5. Keep legacy fields as legacy

Keep for compatibility:

- `User.feesPaid`
- `Tagger.feesPaid`

But mark them as legacy or inaccurate for relay/channel-sponsored flows.

## Data Quality and Precision Guarantees

Implementations must distinguish between values that are directly observed and values that are inferred.

Rules:

- `gasPaidBy` and `creationGasPaidBy` are directly observed from `event.transaction.from`
- `feeSponsorUser` is derived from the canonical contract flow rules in this spec
- `totalTaggingFeesSponsoredWei` is deterministic from ETS fee logic
- `totalGasSponsoredWei` must only be exposed when exact or explicitly-estimated semantics are available

If exact gas-cost accounting is unavailable during Phase 1:

- leave `totalGasSponsoredWei = null`
- set `gasSponsoredWeiAccuracy = UNAVAILABLE`
- do not present gas-spend totals in Explorer or dashboards as if they are exact

Gas cost fields (`creationGasUsed`, `gasUsed`, etc.) depend on `event.receipt` being non-null. When the receipt is unavailable:

- leave gas cost fields as `null`
- do not fail the handler; continue with sponsor attribution

## Canonical Attribution Matrix

Implementations must follow this table exactly in v1:

| Flow | Credited actor | Gas sponsor | Fee sponsor | `taggingFeeWei` |
|------|----------------|-------------|-------------|--------------------|
| `TagCreated` | `creator` | top-level tx sender | n/a | `0` |
| `TaggingRecordCreated` via channel, channel balance | `tagger` | top-level tx sender | channel contract | `newTagIds.length * taggingFee` |
| `TaggingRecordCreated` via channel, self-funded (value sent directly to the channel) | `tagger` | top-level tx sender | top-level tx sender | `newTagIds.length * taggingFee` |
| `TaggingRecordUpdated` via channel append/replace, channel balance | `tagger` | top-level tx sender | channel contract | `genuinelyNewTagIds.length * taggingFee` |
| `TaggingRecordUpdated` via channel append/replace, self-funded (value sent directly to the channel) | `tagger` | top-level tx sender | top-level tx sender | `genuinelyNewTagIds.length * taggingFee` |
| `TaggerSelfModified` append/replace | `tagger` | `tagger` | `tagger` | `genuinelyNewTagIds.length * taggingFee` |
| remove-only update | `tagger` | call-path-specific sender | `null` | `0` |
| remove-only update with target data | `tagger` | call-path-specific sender | target-data fee payer (self-funded caller or channel) | `0` (`targetDataFeeWei = targetDataFee`) |

Rows with a target-data envelope add `targetDataFeeWei` (see [Target-data fee attribution](#target-data-fee-attribution-subgraph-012)); `taggingFeeWei` is unchanged.

V1 decisions:

- remove-only updates without target data MUST store `feeSponsorUser = null`
- clients may derive convenience labels, but indexers MUST NOT preserve the last non-null fee sponsor on remove-only updates
- `JobSucceeded` may be indexed for internal analytics, but SHOULD remain internal-only in public API surfaces during Phase 1

Precision note:

- `genuinelyNewTagIds` means tags present in the event's `tagIds` array that were NOT already in the record's `tags` array before this operation
- For REMOVE, the event's `tagIds` are tags being removed — `newTagCount = 0`

## Mapping Changes

## TAG creation mapping

Existing logic already sets:

- `creationGasPaidBy = event.transaction.from`

Required additions:

- update sponsor metrics on that `User`
- set `isSponsor = true`
- increment `tagCreationsSponsored`
- add gas cost to `totalGasSponsoredWei` only when exact or explicitly-estimated semantics are supported
- otherwise leave `totalGasSponsoredWei = null` and set `gasSponsoredWeiAccuracy = UNAVAILABLE`

Note:

- an immutable TAG-creation history entity is not required in v1
- if later replay or audit requirements demand full tag-creation history symmetry with tagging records, add it as a separate additive entity

Relevant current implementation:

- [apps/data-api/src/entities/Tag.ts](../../apps/data-api/src/entities/Tag.ts#L115)

## Tagging record creation mapping

For `TaggingRecordCreated`:

- create immutable `TaggingRecordOperation`
- keep `gasPaidBy = event.transaction.from`
- set `feeSponsorUser = ensureUser(feePayer, event)`, where `feePayer` is `transaction.from` for a self-funded call (value sent directly to the channel) and the channel otherwise
- set `taggingFeeWei = newTagIds.length * taggingFee` (for CREATE, all tags are new)
- store the operation ID as `taggingRecord.lastOperationId`
- update user sponsor aggregates for `feePayer`
- update channel sponsor aggregates only when the channel paid

Rationale:

- record creation always comes through `onlyChannel`, and the channel forwards the ETS fee into ETS Core
- the forwarded ETH comes either from the caller (attached to the same transaction) or from the channel balance

Relevant current implementation:

- [apps/data-api/src/mappings/ETS.ts](../../apps/data-api/src/mappings/ETS.ts#L42)

## Tagging record update mapping

For `TaggingRecordUpdated`, fee-sponsor attribution depends on the update path.

### Event ordering and the correction pattern

The `TaggingRecordUpdated` event fires for ALL update paths. The `TaggerSelfModified` event fires ONLY for tagger escape-hatch updates and always AFTER `TaggingRecordUpdated` in the same transaction.

This creates an ordering challenge: when `handleTaggingRecordUpdated` runs, it cannot yet know whether a `TaggerSelfModified` event will follow.

**Resolution: Default-then-correct pattern**

1. `handleTaggingRecordUpdated` creates an `OBSERVED` operation with the resolved fee payer (self-funding caller or the record's existing `channel`) and applies that payer's sponsor aggregates. The escape hatch calls ETS Core directly, so `transaction.to` is never the channel and the observed payer is the channel.
2. `handleTaggingRecordUpdated` stores the operation ID as `taggingRecord.lastOperationId`.
3. If the update was tagger-initiated, `handleTaggerSelfModified` fires next in the same transaction. Because `TaggingRecordOperation` is immutable, it **cannot** mutate the existing operation. Instead it:
   - loads the `TaggingRecord` by ID from the event
   - reads `taggingRecord.lastOperationId` to identify the superseded operation
   - creates a **new** `CORRECTED` operation with `correctsOperationId` pointing to the superseded operation
   - sets correct tagger attribution on the new operation
   - reverses the observed payer's sponsor aggregates (channel aggregates only when the channel was that payer) and applies tagger sponsor aggregates

If no `TaggerSelfModified` follows, the observed attribution stands — non-self-modified updates are always channel-mediated, and the payer was already resolved from the transaction.

### Channel-mediated update

For channel-mediated append/replace (no `TaggerSelfModified` follows):

- create immutable `TaggingRecordOperation`
- `gasPaidBy = event.transaction.from`
- `feeSponsorUser = ensureUser(feePayer, event)`, where `feePayer` is `transaction.from` for a self-funded call (value sent directly to `channelAddress`) and `channelAddress` otherwise; `channelAddress` is loaded from the existing `TaggingRecord.channel`
- `taggingFeeWei = genuinelyNewTagIds.length * taggingFee`
- `attributionSource = OBSERVED`
- store operation ID as `taggingRecord.lastOperationId`
- update user sponsor aggregates for `feePayer`; update channel sponsor aggregates only when the channel paid

### Tagger escape hatch (correction)

For `TaggerSelfModified` append/replace:

1. Load `TaggingRecord` using `event.params.taggingRecordId`
2. Read `taggingRecord.lastOperationId` to get the ID of the `OBSERVED` operation created by `handleTaggingRecordUpdated`
3. Create a **new** `TaggingRecordOperation` with its own `txHash + logIndex` ID:
   - `attributionSource = CORRECTED`
   - `correctsOperationId = taggingRecord.lastOperationId`
   - `feeSponsorUser = tagger`
   - `gasSponsorUser = tagger`
   - copy `action`, `taggingFeeWei`, `newTagCount`, `removedTagCount` from the superseded operation (or recompute from event context)
4. Update `taggingRecord.lastOperationId` to point to the new corrective operation
5. Update `taggingRecord.feeSponsorUser` to tagger
6. Reverse the observed payer's sponsor aggregates: decrement the User sponsor counts of the superseded operation's `feeSponsorUser` (the channel if unset), and decrement the channel's `taggingRecordsFeeSponsored` and `totalTaggingFeesSponsoredWei` only when that payer was the channel
7. Apply tagger sponsor aggregates (increment tagger's `taggingRecordsFeeSponsored`, `totalTaggingFeesSponsoredWei`, set `isSponsor = true`)

For REMOVE actions, no correction is needed (no fee sponsor to correct).

**Consumer supersession rule**: When querying operation history, consumers should treat an operation with `correctsOperationId != null` as the authoritative record. The superseded `OBSERVED` operation (referenced by `correctsOperationId`) should be excluded from aggregate recomputation. This is deterministic and does not require inference from transaction hashes.

**Why two operations exist**: `handleTaggingRecordUpdated` must apply aggregates immediately because it cannot know whether a `TaggerSelfModified` will follow. The correction handler then reverses and reapplies. Both operations are retained for full auditability. This is the recommended v1 approach because it avoids cross-handler state coordination.

### Remove-only updates

For remove-only operations:

- create immutable `TaggingRecordOperation`
- `taggingFeeWei = 0`
- without target data: `feeSponsorUser = null` and no sponsor aggregate updates for fee sponsorship
- with target data: `targetDataFeeWei = targetDataFee`, `feeSponsorUser` = the target-data fee payer, and the operation counts once in `taggingRecordsFeeSponsored`
- gas sponsor aggregates still updated

## Replay and Backfill Requirements

The sponsor model must be safe under full reindex, partial replay, and consumer-side recomputation.

Requirements:

- tagging-record sponsor aggregates on `User` (`taggingRecordsGasSponsored`, `taggingRecordsFeeSponsored`, `totalTaggingFeesSponsoredWei`) MUST be derivable from immutable `TaggingRecordOperation` history. The `tagCreationsSponsored` counter is an exception: it has no corresponding immutable operation entity in v1 and is maintained incrementally by the TAG creation handler
- mappings MUST remain idempotent under subgraph replay
- a backfill from genesis or the supported deployment start block MUST reproduce the same sponsor aggregates as live indexing
- sampled historical transactions MUST be verified before consumer cutover
- the correction pattern (channel default → tagger correction) MUST produce identical final state regardless of whether handlers run in the same indexing pass or across restarts

### Verification queries for backfill validation

Run these queries after a full reindex and assert the stated invariants before enabling sponsor-aware consumers.

**Query 1: User fee-sponsor aggregates match operation-level sums**

```graphql
# For each fee sponsor, sum taggingFeeWei from authoritative operations
# (exclude superseded operations where correctsOperationId is not null on the correcting op)
{
  taggingRecordOperations(
    where: { attributionSource: "OBSERVED", correctsOperationId: null }
    first: 1000
  ) {
    feeSponsorUser { id }
    taggingFeeWei
  }
}

# Separately fetch CORRECTED operations (these are authoritative for corrected flows)
{
  taggingRecordOperations(
    where: { attributionSource: "CORRECTED" }
    first: 1000
  ) {
    feeSponsorUser { id }
    taggingFeeWei
    correctsOperationId
  }
}
```

**Invariant**: For each address, `SUM(taggingFeeWei)` across authoritative operations == `User.totalTaggingFeesSponsoredWei`. An operation is authoritative if it is `OBSERVED` and no `CORRECTED` operation references it via `correctsOperationId`, OR if it is `CORRECTED`.

**Query 2: Channel fee-sponsor aggregates match operation-level sums**

```graphql
{
  channels(where: { totalTaggingFeesSponsoredWei_gt: "0" }) {
    id
    taggingRecordsFeeSponsored
    totalTaggingFeesSponsoredWei
  }
}
```

**Invariant**: For each channel, `totalTaggingFeesSponsoredWei` == sum of `taggingFeeWei` from authoritative operations where `feeSponsorUser == channel.id`.

**Query 3: No orphaned corrections**

```graphql
{
  taggingRecordOperations(
    where: { attributionSource: "CORRECTED" }
    first: 1000
  ) {
    id
    correctsOperationId
  }
}
```

**Invariant**: Every `correctsOperationId` must reference an existing `OBSERVED` operation. Zero orphans.

**Verification script**: Create `apps/data-api/scripts/verify-sponsor-backfill.ts` that runs these queries, computes the invariants, and exits non-zero on drift. Run after every full reindex:

```bash
pnpm --filter data-api run verify-sponsor-backfill --subgraph-url <endpoint>
```

## Required new indexed events

The subgraph should index:

- `TaggerSelfModified` from ETS
- `TagsRelayedFor` from ETSChannel
- `JobSucceeded` from ETSChannel

Why:

- `TaggerSelfModified` is **required** to separate self-funded updates from channel-funded updates (correction pattern)
- `TagsRelayedFor` is useful for explicit relay analytics
- `JobSucceeded` is useful for best-effort batch sponsorship and cost analytics

Current subgraph gap:

- `TaggerSelfModified` is not in the ETS datasource
- `TagsRelayedFor` and `JobSucceeded` are not in the ETSChannel template

Required `subgraph.yaml` additions:

**ETS datasource** (add to eventHandlers):
```yaml
- event: TaggerSelfModified(indexed uint256,indexed address,uint8)
  handler: handleTaggerSelfModified
```

**ETSChannel template** (add to eventHandlers):
```yaml
- event: TagsRelayedFor(indexed address,indexed address,uint256)
  handler: handleTagsRelayedFor
- event: JobSucceeded(indexed bytes32,indexed address,uint256,uint256)
  handler: handleJobSucceeded
```

See:

- [apps/data-api/subgraph.yaml](../../apps/data-api/subgraph.yaml#L147)
- [apps/data-api/subgraph.yaml](../../apps/data-api/subgraph.yaml#L229)

## Legacy Metric Strategy

### Keep old metrics during migration

Do not remove immediately:

- `User.feesPaid`
- `Tagger.feesPaid`

### Introduce sponsor-correct metrics

New dashboards and queries should use:

- `User.totalTaggingFeesSponsoredWei`
- `TaggingRecord.feeSponsorUser`
- `TaggingRecord.taggingFeeWei`
- existing gas fields plus new sponsor aggregates

### Deprecation path

1. Add sponsor fields and begin indexing them.
2. Migrate consumers and dashboards.
3. Mark legacy fee-paid fields deprecated in schema comments (use `@deprecated` directive if supported by graph-node version).
4. Remove only in a later schema-breaking release.

## Query and Scalability Guidance

Consumer surfaces should use:

- current-state entities (`User`, `Tag`, `TaggingRecord`) for profile and summary views
- immutable operation entities for deep history, audits, and recomputation

Guidance:

- prefer paginated sponsor views over unbounded reverse lookups
- avoid broad sponsor leaderboards until production-sized query cost is measured
- avoid cross-entity sponsor joins in hot UI paths when a pre-aggregated current-state field will suffice
- keep sponsor history screens explicitly paginated and cursor-friendly
- use `@derivedFrom` for reverse lookups on `TaggingRecordOperation` (e.g., `TaggingRecord.operations`) to avoid storing arrays

## Contract Changes

## Required for v1

None.

The first sponsor implementation can ship entirely as a graph/schema/mapping change if ETS accepts this canonical rule:

- fee sponsor = address that directly paid ETS Core

That is enough to model:

- channel-sponsored record creation/update
- tagger-sponsored escape-hatch updates
- gas sponsorship for tag creation

## Optional later enhancements

If ETS later wants richer provenance around relay flows, add additive events at the channel layer.

Potential future event:

```solidity
event SponsorshipRecorded(
    bytes32 indexed operationKey,
    address indexed gasSponsor,
    address indexed feeSponsor,
    address creditedParticipant,
    uint256 feeAmount
);
```

This is not required for the initial rollout.

## Security and Privacy Considerations

- sponsor attribution is limited to publicly observable onchain addresses
- the system MUST NOT claim to identify the ultimate offchain source of funds for prefunded wallets or contracts
- public APIs SHOULD expose protocol-relevant sponsor fields only
- internal operational fields such as relay job metadata SHOULD remain internal unless there is a clear public need
- Explorer copy SHOULD avoid implying that an address-level sponsor identity maps to a specific human or legal entity
- the correction pattern (`handleTaggerSelfModified` overriding channel attribution) must not be exploitable: since `TaggerSelfModified` can only be emitted by the ETS Core contract in response to a valid `taggerModifyTags` call, there is no spoofing vector

## Rollout Plan

### Phase 1. Subgraph-only sponsor role

- re-document `User` as address participant
- add sponsor fields to `User`
- add sponsor aggregates to `Channel` and `Platform`
- add `feeSponsorUser`, `taggingFeeWei`, and `lastOperationId` to `TaggingRecord`
- add immutable `TaggingRecordOperation` with `@entity(immutable: true)`
- keep `Tag.creationGasPaidBy` and `TaggingRecord.gasPaidBy` as canonical gas sponsor fields
- index `TaggerSelfModified`
- index `TagsRelayedFor`
- index `JobSucceeded`
- implement default-then-correct pattern for update attribution
- update mappings and tests

### Phase 1a. Verification and backfill

- backfill sponsor fields from the full supported chain history
- verify sampled historical transactions across each canonical attribution path
- compare recomputed aggregates from immutable operations to stored user aggregates
- run verification queries (see Replay section) and assert zero drift
- keep sponsor-aware consumers disabled until verification passes

### Phase 2. Consumer migration

- update Explorer and internal dashboards to use sponsor metrics
- stop treating `User.feesPaid` as sponsor truth
- expose sponsor filters/queries where useful
- keep sponsor-related UI behind a feature flag during initial rollout

### Phase 2a. Cutover controls

- publish a consumer cutover note that marks legacy fields as deprecated
- enable sponsor-based Explorer views only after backfill and verification complete
- keep legacy dashboard queries available for one stable release cycle
- document exact cutover dates for public and internal consumers

### Phase 3. Optional protocol provenance refinement

- add explicit sponsorship events only if Phase 1 proves insufficient

### Rollback plan

- if sponsor attribution defects are detected, disable sponsor-based UI and dashboard paths via feature flag
- retain legacy fields and legacy queries during the rollback window
- repair mappings and reindex before re-enabling public sponsor views
- if aggregate drift is detected, aggregates can be recomputed from immutable `TaggingRecordOperation` entities without reindexing

## Explorer UI Expansion

This section defines how the Explorer should surface sponsor semantics once Phase 1 sponsor indexing is available.

The Explorer should treat sponsor as **provenance on existing ETS objects**, not as a new first-class navigation object.

### UI goals

The Explorer should make the following legible:

- who received credit for the action
- who paid to make the action happen
- whether the action was self-sponsored or subsidized
- when relevant, whether sponsorship refers to gas sponsorship, fee sponsorship, or both

This preserves the core ETS provenance model:

- credited actor remains distinct from paying actor
- sponsorship is visible without overwhelming the default UI

### Information architecture decision

Do **not** add a top-level `Sponsors` route in the initial Explorer implementation.

Reasoning:

- sponsor is a role on `User`, not a separate entity
- the Explorer is already organized around `Tags`, `Users`, `Channels`, and `Activity`
- most sponsorship questions are naturally answered in the context of an existing tag, record, user, or channel

A dedicated `Sponsors` screen should only be introduced later if sponsor discovery becomes a primary exploration task, such as:

- sponsor leaderboards
- sponsorship economics analysis
- public-goods or protocol subsidy programs
- cross-channel sponsorship discovery

### Default UI model

The Explorer should use a client-derived **effective sponsor** for primary display.

Primary display rule:

- show `Sponsored by <identity>`

Detail rule:

- expose canonical `gas sponsor` and `fee sponsor` in secondary UI when they differ

Recommended collapsing behavior:

- if gas sponsor and fee sponsor are the same, display a single sponsor identity
- if sponsor and credited actor are the same, display `Self-sponsored` or omit the extra sponsor line in compact contexts
- if sponsor differs from the credited actor, make the subsidy explicit

This keeps default screens readable while preserving the canonical fields introduced by this spec.

Explorer rollout note:

- sponsor-enabled UI should remain feature-flagged until sponsor backfill and verification are complete

### Screen-by-screen expansion

### 1. Tag detail

Expand the TAG header to show:

- credited creator
- channel
- sponsor

Interpretation:

- for TAG creation, sponsor is the canonical TAG sponsor field already modeled as `creationGasPaidBy`

Recommended presentation:

- `Created by <creator>`
- `Sponsored by <sponsor>`
- `Via <channel>`

When creator and sponsor differ, the UI should make that distinction explicit because it is a direct example of ETS separating authorship from payment.

### 2. Activity feed and tagging record cards

This is the highest-value sponsorship surface in the Explorer.

Each record should communicate both:

- who tagged the target
- who sponsored the operation

Recommended compact presentation:

- `by <tagger> • sponsored by <effective sponsor>`

Expanded presentation:

- `Tagger: <tagger>`
- `Gas sponsor: <gas sponsor>`
- `Fee sponsor: <fee sponsor>` when non-null

Special cases:

- if the record is self-sponsored, show `Self-sponsored`
- if the fee sponsor is null for remove-only operations, avoid implying that a fee was paid

This is the most important place to surface sponsor because relay and channel-mediated flows are where credited actor and paying actor diverge most often.

### 3. User detail

Extend the user profile to support sponsor as a role.

Header updates:

- add `Sponsor` as a role badge when `isSponsor = true`

Stats updates:

- add sponsor metrics alongside current activity and earnings metrics
- include:
  - `Tags Sponsored`
  - `Records Gas Sponsored`
  - `Records Fee Sponsored`
  - `Total Gas Sponsored`
  - `Total Tagging Fees Sponsored`

Content organization:

- retain existing tabs for created tags, tagging records, and channels
- optionally add sponsor-specific tabs later if data volume justifies them, such as:
  - `Sponsored Tags`
  - `Sponsored Records`

The user page is the natural home for sponsorship aggregates because sponsor is modeled as a role on the address-participant entity.

### 4. Channel detail

Channel pages should show sponsorship explicitly, not only publishing activity.

Recommended additions:

- channel sponsorship totals in the summary stats
- a short explanation that the channel may be the fee sponsor for channel-mediated tagging flows
- optional breakdown of:
  - records published
  - records fee-sponsored
  - total tagging fees sponsored

This is especially important because current contract semantics make the channel contract the canonical fee sponsor for many tagging operations.

### 5. Tags listing

Do **not** add a permanent sponsor column in the initial table layout.

Reasoning:

- the table is already dense
- sponsor is usually secondary context on list pages
- full sponsor attribution is better handled on the detail page

Recommended lightweight additions:

- optional inline badge for tags where creator and sponsor differ
- optional sort/filter later, such as:
  - self-sponsored
  - channel-sponsored
  - externally sponsored

### 6. Users listing

Do not split `Users` and `Sponsors` into separate top-level routes.

Instead:

- continue to treat sponsors as users with an additional role
- consider later sort/filter options for sponsor-heavy participants
- consider later sponsor leaderboards only if sponsorship becomes a major discovery pattern

### Copy and labeling guidance

Use plain language that preserves the protocol distinction:

- `Creator` or `Tagger` for credited participant
- `Sponsored by` for default sponsor display
- `Gas sponsor` and `Fee sponsor` only in expanded or explanatory contexts

Avoid:

- implying sponsor is always the same as creator or tagger
- using legacy `fees paid` language as sponsor truth
- presenting fee sponsorship for remove-only operations where no ETS tagging fee exists

### Suggested implementation order

1. Add sponsor attribution to tag detail and activity cards.
2. Add sponsor role badge and sponsor aggregates to user detail.
3. Add channel sponsorship metrics to channel detail.
4. Add lightweight list-page filters or badges only after detail pages are clear.
5. Revisit whether a dedicated sponsorship discovery surface is warranted after real usage.

## Testing Plan

Add or update tests at four layers. Tests should use the **Matchstick** framework (existing test infrastructure at `apps/data-api/tests/`).

### Unit tests

- mapping helper tests for sponsor attribution decisions
- aggregate update tests for `User` sponsor counters
- tests for null handling on remove-only operations
- tests for exact-vs-estimated gas accounting behavior
- tests for `taggingFeeWei` computation using genuinely-new-tag-only counting
- tests for the correction pattern: verify that `handleTaggerSelfModified` correctly reverses channel aggregates and applies tagger aggregates

### Integration tests

- contracts -> emitted events -> subgraph entity assertions
- backfill and reindex tests over representative historical fixtures
- replay/idempotency tests to ensure sponsor aggregates do not double-count
- correction pattern ordering tests: simulate `TaggingRecordUpdated` followed by `TaggerSelfModified` in the same block and verify final state

### End-to-end tests

- Explorer tag detail shows creator vs sponsor correctly
- activity cards render self-sponsored vs subsidized cases correctly
- user detail sponsor aggregates match subgraph queries
- channel detail sponsorship totals match subgraph queries

### Performance tests

- large-channel fixture with many sponsored updates
- immutable-operation history queries remain paginated and bounded
- aggregate recomputation from immutable operations completes within acceptable runtime

### Representative scenario coverage

1. TAG creation where credited creator differs from transaction sender
2. direct channel tagging where:
   - tagger = gas sponsor
   - fee sponsor = channel (no value attached) or tagger (fee attached directly to the channel call)
3. `applyTagsFor(...)` where:
   - tagger differs from gas sponsor
   - fee sponsor = channel
4. `applyTagsForManyBestEffort(...)` where:
   - multiple taggers share the same channel fee sponsor
5. `taggerModifyTags(APPEND|REPLACE)` where:
   - gas sponsor = tagger
   - fee sponsor = tagger
   - correction pattern fires and corrects attribution
6. remove-only flows where:
   - no fee sponsor is recorded
7. APPEND where some tags already exist in the record:
   - verify `taggingFeeWei` reflects only genuinely new tags, not the full `tagIds` array
8. replay of the same block range does not double-count sponsor aggregates
9. historical backfill produces the same aggregates as live indexing
10. consumer queries do not materially regress when sponsor filters are enabled

## Resolved v1 Decisions

1. `User` should be re-documented now as an address participant in v1.
2. Remove-only updates should store `feeSponsorUser = null`.
3. `JobSucceeded` should remain internal-only in public API surfaces during Phase 1.
4. The correction pattern (default channel → tagger correction) is the recommended approach for handling `TaggerSelfModified` event ordering.
5. `taggingFeeWei` tracks ETS protocol fees only; plugin fees are excluded.
6. `@entity(immutable: true)` should be used for `TaggingRecordOperation`.
7. Supersession between OBSERVED and CORRECTED operations uses an explicit `correctsOperationId` linkage field, not inference from `(taggingRecord, transactionHash)` pairs.
8. `lastOperationId` on `TaggingRecord` uses `Bytes` type to match `TaggingRecordOperation.id`.
9. `tagCreationsSponsored` is maintained incrementally (no immutable operation entity for TAG creation in v1).

## Remaining Open Questions

1. Should a later schema-breaking release rename `User` to `Account` once sponsor and other role semantics are stable?
2. Should plugin-fee sponsorship be modeled separately from ETS protocol fee sponsorship in a later phase?

## Recommendation

Adopt the Phase 1 model now, with immutable sponsor operation history, explicit attribution rules, and a controlled migration plan.

It is consistent with the current contracts, captures sponsor as a real participant role, avoids unnecessary contract changes, preserves provenance across updates, and fixes the biggest semantic problem in the graph: sponsor-sensitive costs are currently attributed to the credited tagger instead of the paying participant.
