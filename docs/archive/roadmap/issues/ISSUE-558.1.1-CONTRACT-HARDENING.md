# Issue #558.1.1: Contract Hardening - Fee Accounting, Channel Admin, Record Ownership

## Overview

```yaml
id: #558.1.1
status: IN_PROGRESS
priority: CRITICAL
dependencies: ["#558.1"]
blocks: ["#558.2", "#558.3"]
estimated: "2-3 days"
type: "Bug Fix / Hardening"
objective: "Fix critical fee accounting bug, align channel admin roles, enforce record ownership invariants"
epic: #558
phase: "Phase 1.1"
branch: feature/558.1.1-contract-hardening
started_date: 2026-01-22
```

## Problem Statement

Three contract-level issues discovered during batch implementation review that are foundational for batching, sponsorship, and future tokenomics:

1. **Fee accounting bug (Critical)**: `_processTaggingFees` multiplies accruals by tag count
2. **Channel admin role mismatch**: `ETSChannel` uses wrong role constant
3. **Record ownership gap**: Any channel can mutate any record if composite key is known

## Deliverables

- [ ] Fix fee accounting in `ETS.sol` - accruals match `n * taggingFee` exactly
- [ ] Fix channel admin role check in `ETSChannel.sol` - use `CHANNEL_ADMIN_ROLE`
- [ ] Add record ownership guard - only originating channel can mutate its records
- [ ] Comprehensive tests for all three fixes
- [ ] Local fork tests against Tagcaster + batch flows

## Technical Approach

### 3.1 Fee Accounting Bug (Critical)

**Current behavior**: In `_processTaggingFees`, ETS loops over tagIds and calls `_processAccrued(...)`, but `_processAccrued` adds `msg.value` each iteration, multiplying accruals by `tagCount`.

**Desired invariant**:
- For `n` tags: `requiredFee == n * taggingFee`
- Platform/treasury accrual increases by exactly `requiredFee`, not `n * requiredFee`

**Fix approach** (recommended):
- In `_processAccrued`, increment by `taggingFee` per tag (not `msg.value`)
- Or: move "add total fee once" outside the loop, keep loop for per-tag hooks

**Required tests**:
```
For n=5 tags:
  ✓ requiredFee enforced correctly
  ✓ accrued bucket increases by 5 * taggingFee (not 25 * taggingFee)
  ✓ contract balance ≥ sum of accrued withdrawals
  ✓ withdraw logic remains balance-consistent
```

### 3.2 Channel Admin Role Mismatch

**Current behavior**: `ETSChannel.onlyChannelAdmin` checks `keccak256("RELAYER_ADMIN_ROLE")`, but `ETSAccessControls` defines and uses `CHANNEL_ADMIN_ROLE`.

**Fix approach**:
- Remove magic string usage in Channel
- Delegate to AccessControls API: `etsAccessControls.isChannelAdmin(msg.sender)`
- Preserve owner privileges (owner is always admin-equivalent)

**Required tests**:
```
✓ Address with CHANNEL_ADMIN_ROLE can pause/unpause/config Channel
✓ Address without role cannot
✓ Owner retains admin capabilities
```

### 3.3 Record Ownership Invariant

**Current behavior**: Any registered channel can call `appendTags/replaceTags/removeTags` if it supplies correct tagging record id and tagger address. No check that caller is the channel that created the record.

**v1 invariant**: Only the originating channel may mutate its tagging records.

**Fix approach**:
- Add guard in mutating functions:
  ```solidity
  require(taggingRecords[id].channel == msg.sender, NotAuthorizedChannel(...))
  ```
- Tighten any public method accepting `_channel` param: enforce `_channel == msg.sender`

**Required tests**:
```
✓ Channel A creates record → Channel A can append/replace/remove
✓ Channel B cannot mutate Channel A's record (revert)
✓ Tagger address mismatch still reverts as expected
```

## Contract Touchpoints

| File | Functions |
|------|-----------|
| `packages/contracts/contracts/ETS.sol` | `_processTaggingFees`, `_processAccrued`, `appendTags`, `replaceTags`, `removeTags` |
| `packages/contracts/contracts/channels/ETSChannel.sol` | `onlyChannelAdmin` modifier, admin-protected functions |

## Backwards Compatibility

| Change | Impact |
|--------|--------|
| Fee accounting fix | May change accrual expectations on fresh deploy; upgrade with care |
| Role mismatch fix | **Increases** usability - role-based users start working as intended |
| Record ownership enforcement | May break workflows relying on cross-channel edits; audit consumers |

## Rollout Plan

1. Implement fixes + tests
2. Run local fork tests against Tagcaster + batch flows
3. Deploy to testnet (Base Sepolia)
4. Validate:
   - Fee accrual totals
   - Withdraw behavior
   - Channel admin privileges
   - Record mutation restrictions

## Acceptance Criteria

- [ ] `n` tags increases accrued totals by exactly `n * taggingFee`
- [ ] Accrued amounts remain withdrawable under normal balance conditions
- [ ] `CHANNEL_ADMIN_ROLE` works as expected in Channel
- [ ] Only originating channel can mutate its records; cross-channel mutation reverts
- [ ] All existing tests pass
- [ ] New regression tests added for each fix

---

## Validated Implementation Plan

### Validation Summary

All three bugs have been **CONFIRMED** through codebase analysis. Below are verified findings with exact code locations.

---

### Bug #1: Fee Accounting Multiplication Error - CONFIRMED CRITICAL

**Location**: `packages/contracts/contracts/ETS.sol` (lines 606-626)

**Current Buggy Code**:
```solidity
function _processTaggingFees(uint256[] memory _tagIds) private {
    uint256 requiredFee = _computeTaggingFee(_tagIds.length);
    if (msg.value != requiredFee) revert WrongFeeSupplied(msg.value, requiredFee);
    address platform = etsAccessControls.getPlatformAddress();
    for (uint256 i; i < _tagIds.length; ++i) {
        _processAccrued(_tagIds[i], platform);  // ❌ Called n times
    }
}

function _processAccrued(uint256 /* _tagId */, address _platform) private {
    accrued[_platform] = accrued[_platform] + msg.value;  // ❌ Adds FULL msg.value each iteration!
}
```

**The Math Problem**:
- For `n = 5` tags with `taggingFee = 0.01 ether`:
  - `requiredFee = 5 * 0.01 = 0.05 ether` ✓
  - Loop runs 5 times, each adding `msg.value` (0.05 ether)
  - **Result**: `accrued[platform]` increases by `5 * 0.05 = 0.25 ether` ❌
  - **Expected**: Should increase by only `0.05 ether` ✓
- Current: `n² × taggingFee`, Expected: `n × taggingFee`

**Recommended Fix** (move accrual outside loop):
```solidity
function _processTaggingFees(uint256[] memory _tagIds) private {
    uint256 requiredFee = _computeTaggingFee(_tagIds.length);
    if (msg.value != requiredFee) revert WrongFeeSupplied(msg.value, requiredFee);
    address platform = etsAccessControls.getPlatformAddress();

    // MVP: Accrue full fee to platform once (not per tag)
    accrued[platform] = accrued[platform] + requiredFee;

    // Phase 2 TODO: Loop over _tagIds for per-tag market operations
}
```

---

### Bug #2: Channel Admin Role Mismatch - CONFIRMED

**Location**: `packages/contracts/contracts/channels/ETSChannel.sol` (lines 69-74)

**Current Buggy Code**:
```solidity
modifier onlyChannelAdmin() {
    if (!(_msgSender() == owner() || etsAccessControls.hasRole(keccak256("RELAYER_ADMIN_ROLE"), _msgSender()))) {
        //                                                       ^^^^^^^^^^^^^^^^^ WRONG ROLE
        revert CallerNotChannelAdmin(_msgSender());
    }
    _;
}
```

**Correct Role** (from `ETSAccessControls.sol` line 34):
```solidity
bytes32 public constant CHANNEL_ADMIN_ROLE = keccak256("CHANNEL_ADMIN_ROLE");
```

**Fix**:
```solidity
modifier onlyChannelAdmin() {
    if (!(_msgSender() == owner() || etsAccessControls.isChannelAdmin(_msgSender()))) {
        revert CallerNotChannelAdmin(_msgSender());
    }
    _;
}
```

**Functions Protected**: `pause()` (line 105), `unpause()` (line 111)

---

### Bug #3: Record Ownership Gap - CONFIRMED SECURITY ISSUE

**Location**: `packages/contracts/contracts/ETS.sol` (lines 285-344)

**Current Vulnerable Code** (appendTags example):
```solidity
function appendTags(
    uint256 _taggingRecordId,
    uint256[] memory _tagIds,
    address _tagger
) public payable nonReentrant onlyChannel {
    if (_tagIds.length == 0) revert NoTagsSupplied();
    if (taggingRecords[_taggingRecordId].tagger != _tagger)
        revert NotAuthorized(_tagger, taggingRecords[_taggingRecordId].tagger);
    // ❌ MISSING: Check that msg.sender == taggingRecords[_taggingRecordId].channel
    // ...
}
```

**Attack Scenario**: Channel B can mutate Channel A's records if it knows the composite key.

**Fix** - Add to `IETS.sol` interface:
```solidity
error NotAuthorizedChannel(address channel, address expected);
```

**Fix** - Add check to `appendTags`, `replaceTags`, `removeTags`:
```solidity
if (taggingRecords[_taggingRecordId].channel != _msgSender())
    revert NotAuthorizedChannel(_msgSender(), taggingRecords[_taggingRecordId].channel);
```

---

## Implementation Sequence

1. **Add custom error** to `IETS.sol`: `NotAuthorizedChannel(address, address)`
2. **Fix fee accounting** in `ETS.sol`: Move accrual outside loop
3. **Fix channel admin role** in `ETSChannel.sol`: Use `isChannelAdmin()`
4. **Add ownership guards** to `appendTags`, `replaceTags`, `removeTags`
5. **Write tests** for each fix
6. **Run existing test suite** to catch regressions

---

## Risk Analysis

| Bug | Severity | Breaking Change | Mitigation |
|-----|----------|-----------------|------------|
| Fee accounting | CRITICAL | No | Audit accrued vs balance before upgrade |
| Admin role | LOW | No (enables functionality) | Existing grants work immediately |
| Record ownership | MEDIUM | **YES** | Verify Temporal Processor doesn't use cross-channel mutations |

---

## Validation Timestamp

- **Validated**: 2026-01-22
- **Branch**: feature/558.1.1-contract-hardening
- **Status**: All bugs confirmed, ready to implement
