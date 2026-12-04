# Issue #558.1.4: Fat Events Migration

## Overview

Migrate from thin events (ID-only) to fat events (all data) following The Graph best practices to eliminate unnecessary eth_calls and improve subgraph indexing performance.

**Parent Epic:** #558 Staging Deploy & Hardening
**Priority:** High (performance critical)
**Estimated Scope:** Medium (4 events, 3 contracts, matching subgraph handlers)

## Problem Statement

The current ETS contract events emit minimal data (typically just entity IDs), forcing the subgraph to make expensive eth_calls to fetch the actual data. Per The Graph documentation:

> "eth_calls require making external calls to smart contracts... each call takes 100ms+ and runs serially"

### Current Anti-Pattern

```solidity
// Contract emits thin event
event TargetCreated(uint256 targetId);

// Subgraph must make eth_call to get actual data
const targetCall = contract.try_getTargetById(targetId);  // SLOW!
```

### Target Pattern

```solidity
// Contract emits fat event with all data
event TargetCreated(uint256 targetId, string targetURI, address createdBy);

// Subgraph uses event data directly - no eth_call needed
target.targetURI = event.params.targetURI;  // FAST!
```

## Scope

### Events to Migrate

| Event | Contract | Current | Add Fields |
|-------|----------|---------|------------|
| `TargetCreated` | ETSTarget | `targetId` | `targetURI`, `createdBy` |
| `TaggingRecordCreated` | ETS | `taggingRecordId` | `tagIds[]`, `targetId`, `recordType`, `channel`, `tagger` |
| `TaggingRecordUpdated` | ETS | `taggingRecordId, action` | `tagIds[]` |
| `ChannelAdded` | ETSAccessControls | `channel` | `name`, `owner`, `creator` |

### Files to Modify

**Contracts (packages/contracts/):**
- `contracts/interfaces/IETSTarget.sol` - Update event signature
- `contracts/ETSTarget.sol` - Emit fat event
- `contracts/interfaces/IETS.sol` - Update event signatures
- `contracts/ETS.sol` - Emit fat events
- `contracts/interfaces/IETSAccessControls.sol` - Update event signature
- `contracts/ETSAccessControls.sol` - Emit fat event

**Subgraph (apps/data-api/):**
- `src/generated/*/` - Regenerate after ABI changes
- `src/entities/Target.ts` - Remove eth_call, use event params
- `src/entities/TaggingRecord.ts` - Remove eth_calls, use event params
- `src/entities/Channel.ts` - Remove eth_calls, use event params
- `src/mappings/ETSTarget.ts` - Update handler
- `src/mappings/ETS.ts` - Update handlers (if exists)
- `src/mappings/ETSAccessControls.ts` - Update handler

## Detailed Changes

### 1. TargetCreated Event

**Current (IETSTarget.sol:94):**
```solidity
event TargetCreated(uint256 targetId);
```

**Proposed:**
```solidity
event TargetCreated(
    uint256 indexed targetId,
    string targetURI,
    address indexed createdBy
);
```

**Contract emit (ETSTarget.sol):**
```solidity
emit TargetCreated(_targetId, _targetURI, msg.sender);
```

**Subgraph handler update:**
```typescript
// Before: eth_call required
const targetCall = contract.try_getTargetById(targetId);
target.targetURI = targetCall.value.targetURI;

// After: use event params directly
target.targetURI = event.params.targetURI;
target.createdBy = event.params.createdBy.toHexString();
```

### 2. TaggingRecordCreated Event

**Current (IETS.sol:120):**
```solidity
event TaggingRecordCreated(uint256 taggingRecordId);
```

**Proposed:**
```solidity
event TaggingRecordCreated(
    uint256 indexed taggingRecordId,
    uint256[] tagIds,
    uint256 indexed targetId,
    string recordType,
    address channel,
    address indexed tagger
);
```

**Gas Impact:** Emitting array of tagIds costs ~2,100 gas per tag. For typical 3-tag record: ~6,300 gas. Acceptable tradeoff for indexing performance.

### 3. TaggingRecordUpdated Event

**Current (IETS.sol:128):**
```solidity
event TaggingRecordUpdated(uint256 taggingRecordId, TaggingAction action);
```

**Proposed:**
```solidity
event TaggingRecordUpdated(
    uint256 indexed taggingRecordId,
    TaggingAction action,
    uint256[] tagIds
);
```

Note: `tagIds` is the current state after the action, not the delta.

### 4. ChannelAdded Event

**Current (IETSAccessControls.sol:49):**
```solidity
event ChannelAdded(address channel);
```

**Proposed:**
```solidity
event ChannelAdded(
    address indexed channel,
    string name,
    address indexed owner,
    address indexed creator
);
```

Note: `isPaused` and `lockedByProtocol` omitted as they have their own events.

## eth_call Elimination Summary

| Entity | Before | After | Calls Eliminated |
|--------|--------|-------|------------------|
| Target | 2 calls (ensure + update) | 0 calls | 2 |
| TaggingRecord | 2 calls (ensure + update) | 0 calls | 2 |
| Channel | 5 calls per channel | 0 calls | 5 |
| **Total per entity creation** | **9 calls** | **0 calls** | **9** |

At 100ms+ per call, this saves ~1 second per tagging operation during indexing.

## Migration Strategy

### Phase 1: Contract Updates
1. Update interface files with new event signatures
2. Update contract implementations to emit fat events
3. Run contract tests to verify behavior unchanged
4. Deploy to localhost for testing

### Phase 2: Subgraph Updates
1. Regenerate ABIs: `pnpm codegen`
2. Update entity helpers to use event params instead of eth_calls
3. Keep eth_call fallback for historical data (pruned state)
4. Test against localhost deployment

### Phase 3: Deployment
1. Deploy contracts to staging (requires UUPS upgrade)
2. Redeploy subgraph
3. Verify indexing performance improvement
4. Monitor for any regressions

## Backward Compatibility

**Subgraph:** Must handle both old (thin) and new (fat) events during transition:
```typescript
export function handleTargetCreated(event: TargetCreated): void {
  // Check if fat event (has targetURI param)
  if (event.params.targetURI) {
    // Use event data directly
    target.targetURI = event.params.targetURI;
  } else {
    // Fallback to eth_call for historical events
    const contract = ETSTarget.bind(event.address);
    const targetCall = contract.try_getTargetById(targetId);
    // ...
  }
}
```

Note: With upgradeable contracts, all future events will be fat. The fallback is only needed for:
1. Historical blocks indexed before upgrade
2. Pruned testnet state

## Testing Requirements

- [ ] Contract unit tests pass with fat events
- [ ] Gas cost comparison (before/after)
- [ ] Subgraph indexes correctly with fat events
- [ ] Subgraph handles mixed old/new events during transition
- [ ] No data loss compared to eth_call approach
- [ ] Performance measurement (indexing time before/after)

## Success Criteria

1. Zero eth_calls for new Target, TaggingRecord, and Channel creation
2. Subgraph indexing time reduced by >50% for tagging operations
3. All existing functionality preserved
4. Tests passing

## References

- [The Graph: Avoid eth_calls](https://thegraph.com/docs/en/subgraphs/best-practices/avoid-eth-calls/)
- [Event-Driven Development](https://thegraph.com/blog/event-driven-development-unlocking-optimized-dapps-and-subgraphs/)
- [9 Optimization Tips](https://thegraph.com/blog/subgraph-optimization-tips/)
- ETS Subgraph Review skill: `.claude/commands/subgraph-review.md`

---

## Validated Implementation Plan

_Validated 2026-01-23 via codebase analysis_

### Verified Locations

**Event Signatures (Current):**
| Event | File | Line |
|-------|------|------|
| `TargetCreated(uint256)` | `IETSTarget.sol` | 94 |
| `TaggingRecordCreated(uint256)` | `IETS.sol` | 120 |
| `TaggingRecordUpdated(uint256, TaggingAction)` | `IETS.sol` | 128 |
| `ChannelAdded(address)` | `IETSAccessControls.sol` | 49 |

**Event Emit Locations:**
| Event | File | Line | Function |
|-------|------|------|----------|
| `TargetCreated` | `ETSTarget.sol` | 123 | `createTarget()` |
| `TaggingRecordCreated` | `ETS.sol` | 553 | `_createTaggingRecord()` |
| `TaggingRecordUpdated` (APPEND) | `ETS.sol` | 565 | `_appendTags()` |
| `TaggingRecordUpdated` (REMOVE) | `ETS.sol` | 579 | `_removeTags()` |
| `ChannelAdded` | `ETSAccessControls.sol` | 98 | `registerChannel()` |

**Subgraph Handlers:**
| Handler | File | Line |
|---------|------|------|
| `handleTargetCreated` | `mappings/ETSTarget.ts` | 67 |
| `handleTaggingRecordCreated` | `mappings/ETS.ts` | 39 |
| `handleTaggingRecordUpdated` | `mappings/ETS.ts` | 61 |
| `handleChannelAdded` | `mappings/ETSAccessControls.ts` | 41 |

**eth_call Locations (to eliminate):**
| Entity Helper | File | Line | Call |
|---------------|------|------|------|
| `ensureTarget` | `entities/Target.ts` | 13 | `try_getTargetById()` |
| `updateTarget` | `entities/Target.ts` | 55 | `try_getTargetById()` |
| `ensureTaggingRecord` | `entities/TaggingRecord.ts` | 15 | `try_getTaggingRecordFromId()` |
| `updateTaggingRecord` | `entities/TaggingRecord.ts` | 100 | `try_getTaggingRecordFromId()` |
| `ensureChannel` | `entities/Channel.ts` | 30 | `try_channelContractToName()` |
| `ensureChannel` | `entities/Channel.ts` | 39 | `try_isChannelLocked()` |
| `ensureChannel` | `entities/Channel.ts` | 53 | `try_getOwner()` |
| `ensureChannel` | `entities/Channel.ts` | 67 | `try_getCreator()` |
| `ensureChannel` | `entities/Channel.ts` | 80 | `try_isPaused()` |

### Critical Corrections

**1. REPLACE Action Clarification**

The `replaceTags()` function does NOT emit a dedicated REPLACE event. It internally calls:
- `_removeTags()` → emits `TaggingRecordUpdated(..., REMOVE)`
- `_appendTags()` → emits `TaggingRecordUpdated(..., APPEND)`

No changes needed for REPLACE handling.

**2. Channel Creator Parameter**

The `creator` field is NOT currently available in `registerChannel()`. The function signature must be updated:

```solidity
// Current (ETSAccessControls.sol:87):
function registerChannel(
    address _channel,
    string calldata _name,
    address _owner
) public onlyRole(CHANNEL_FACTORY_ROLE)

// Required:
function registerChannel(
    address _channel,
    string calldata _name,
    address _owner,
    address _creator  // NEW - passed from ChannelFactory
) public onlyRole(CHANNEL_FACTORY_ROLE)
```

Must also update `ChannelFactory.sol` to pass `_creator` when calling `registerChannel()`.

**3. Channel eth_calls - Partial Elimination**

Only 3 of 5 channel eth_calls can be eliminated via fat event:
- ✅ `try_channelContractToName()` → `event.params.name`
- ✅ `try_getOwner()` → `event.params.owner`
- ✅ `try_getCreator()` → `event.params.creator`
- ❌ `try_isChannelLocked()` → Keep (has dedicated `ChannelLockToggled` event)
- ❌ `try_isPaused()` → Keep (has dedicated event on channel contract)

Revised count: **7 eth_calls eliminated** (not 9).

### Implementation Sequence

**Phase 1: Contract Updates (4-6 hours)**

1. Update `IETSTarget.sol:94` - Add `targetURI`, `createdBy` to event
2. Update `ETSTarget.sol:123` - Emit fat event with all params
3. Update `IETS.sol:120,128` - Add fields to both events
4. Update `ETS.sol:553,565,579` - Emit fat events
5. Update `IETSAccessControls.sol:49` - Add `name`, `owner`, `creator`
6. Update `ETSAccessControls.sol:87-98` - Add `_creator` param, emit fat event
7. Update `ChannelFactory.sol` - Pass creator to `registerChannel()`
8. Run `pnpm compile` and `pnpm test`

**Phase 2: Subgraph Updates (3-4 hours)**

1. Run `pnpm codegen` to regenerate ABIs
2. Update `entities/Target.ts` - Check for fat event, use params or fallback
3. Update `entities/TaggingRecord.ts` - Check for fat event, use params or fallback
4. Update `entities/Channel.ts` - Check for fat event, use params or fallback
5. Update `templates/subgraph.yaml.mustache` - Update event signatures
6. Run `pnpm build`

**Phase 3: Testing (2-3 hours)**

1. Start local Hardhat node
2. Deploy contracts with fat events
3. Deploy subgraph locally
4. Test: new target creation (verify no eth_call)
5. Test: new tagging record (verify no eth_call)
6. Test: tag append/remove (verify tagIds array correct)
7. Test: channel registration (verify name/owner/creator from event)
8. Test: pruned state fallback (verify eth_call works when params missing)

**Phase 4: Deployment (1-2 hours)**

1. Deploy upgraded contracts to staging (UUPS upgrade)
2. Redeploy subgraph
3. Monitor indexing performance
4. Validate data integrity via GraphQL queries

### Success Metrics

- [ ] 7 eth_calls eliminated (Target: 2, TaggingRecord: 2, Channel: 3)
- [ ] All contract tests pass
- [ ] All subgraph integration tests pass
- [ ] Indexing ~700ms faster per tagging operation
- [ ] No data loss vs eth_call baseline
- [ ] Gas increase <10% per transaction
