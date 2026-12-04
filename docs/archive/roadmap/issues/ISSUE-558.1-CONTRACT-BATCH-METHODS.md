# Issue #558.1: Contract - applyTagsForMany & applyTagsForManyBestEffort

## Overview

```yaml
id: #558.1
status: IN_PROGRESS
priority: HIGH
dependencies: []
estimated: "2-3 days"
type: "Implementation"
objective: "Enable multi-tagger batch tagging on ETSChannel"
epic: #558
phase: "Phase 1"
branch: feature/558.1-contract-batch-methods
started_date: 2026-01-21
```

## Problem Statement

The current `applyTagsFor` method only supports a single tagger per call:

```solidity
applyTagsFor(TaggingRecordRawInput[] rawInputs, address payable tagger)
```

Tagcaster needs to batch multiple casts from different users into a single transaction. This requires new contract methods that accept parallel arrays of `rawInputs` and `taggers`.

Additionally, a best-effort mode is needed to prevent one bad cast from reverting the entire batch.

## Deliverables

- [ ] Implement `applyTagsForMany(rawInputs[], taggers[])`
- [ ] Implement `applyTagsForManyBestEffort(rawInputs[], taggers[], jobIds[])`
- [ ] Add `JobSucceeded` and `JobFailed` events
- [ ] Write comprehensive tests
- [ ] Update ABI exports

## Technical Approach

### New Method: applyTagsForMany

```solidity
/// @notice Apply tags for multiple taggers in a single transaction
/// @param rawInputs Array of tagging record inputs
/// @param taggers Array of tagger addresses (must match rawInputs length)
function applyTagsForMany(
    IETS.TaggingRecordRawInput[] calldata rawInputs,
    address payable[] calldata taggers
) external payable onlyOwner whenNotPaused {
    require(rawInputs.length == taggers.length, "Array length mismatch");

    for (uint256 i = 0; i < rawInputs.length; i++) {
        uint256 taggingFee = ets.computeTaggingFeeFromRawInput(rawInputs[i], IETSTarget.TargetType.ETS_OFFCHAIN);
        _applyTags(rawInputs[i], taggers[i], address(this), taggingFee);
    }
}
```

**Behavior**:
- Requires equal array lengths
- Loops through and calls existing internal `_applyTags`
- Channel pays ETS core from channel balance (sponsorship)
- Reverts entirely if any individual tagging fails

### New Method: applyTagsForManyBestEffort

```solidity
/// @notice Apply tags for multiple taggers with best-effort processing
/// @param rawInputs Array of tagging record inputs
/// @param taggers Array of tagger addresses
/// @param jobIds Array of job identifiers (e.g., castHash as bytes32)
function applyTagsForManyBestEffort(
    IETS.TaggingRecordRawInput[] calldata rawInputs,
    address payable[] calldata taggers,
    bytes32[] calldata jobIds
) external payable onlyOwner whenNotPaused {
    require(rawInputs.length == taggers.length, "Array length mismatch");
    require(rawInputs.length == jobIds.length, "JobIds length mismatch");

    for (uint256 i = 0; i < rawInputs.length; i++) {
        uint256 taggingFee = ets.computeTaggingFeeFromRawInput(
            rawInputs[i],
            IETSTarget.TargetType.ETS_OFFCHAIN
        );

        // Check channel balance
        if (address(this).balance < taggingFee) {
            emit JobFailed(jobIds[i], "Insufficient channel balance");
            continue;
        }

        // Try to apply tags, emit success/failure event
        try ets.applyTagsWithRawInput{value: taggingFee}(
            rawInputs[i],
            taggers[i],
            address(this)
        ) {
            emit JobSucceeded(
                jobIds[i],
                taggers[i],
                taggingFee,
                rawInputs[i].tagStrings.length
            );
        } catch (bytes memory reason) {
            emit JobFailed(jobIds[i], reason);
        }
    }
}
```

**Behavior**:
- Continues processing on individual failures
- Emits `JobSucceeded` or `JobFailed` for each job
- Allows machine-readable result parsing without revert string inspection

### New Events

```solidity
/// @notice Emitted when a job succeeds in best-effort batch processing
event JobSucceeded(
    bytes32 indexed jobId,
    address indexed tagger,
    uint256 fee,
    uint256 tagCount
);

/// @notice Emitted when a job fails in best-effort batch processing
event JobFailed(
    bytes32 indexed jobId,
    bytes reason
);
```

### Files to Modify

| File | Change |
|------|--------|
| `packages/contracts/contracts/channels/ETSTagcasterChannel.sol` | Add new methods and events |
| `packages/contracts/test/ETSTagcasterChannel.test.ts` | Add comprehensive tests |
| `packages/contracts/ignition/modules/ETSTagcasterChannel.ts` | No changes needed (methods added to existing contract) |

## Test Cases

### Test: Mixed Taggers in One Batch

```typescript
it("should apply tags for multiple taggers in one batch", async function() {
    const rawInputs = [
        { targetURI: "uri1", tagStrings: ["tag1"], recordType: "CAST" },
        { targetURI: "uri2", tagStrings: ["tag2"], recordType: "CAST" },
    ];
    const taggers = [tagger1.address, tagger2.address];

    await channel.applyTagsForMany(rawInputs, taggers);

    // Verify both tagging records created with correct taggers
});
```

### Test: Best-Effort Continues After Revert

```typescript
it("should continue processing after individual failure", async function() {
    const rawInputs = [
        { targetURI: "valid", tagStrings: ["tag1"], recordType: "CAST" },
        { targetURI: "", tagStrings: ["tag2"], recordType: "CAST" }, // Invalid
        { targetURI: "valid2", tagStrings: ["tag3"], recordType: "CAST" },
    ];
    const taggers = [tagger1.address, tagger2.address, tagger3.address];
    const jobIds = [castHash1, castHash2, castHash3];

    const tx = await channel.applyTagsForManyBestEffort(rawInputs, taggers, jobIds);
    const receipt = await tx.wait();

    // Verify: 2 JobSucceeded, 1 JobFailed
    const succeeded = receipt.logs.filter(isJobSucceeded);
    const failed = receipt.logs.filter(isJobFailed);
    expect(succeeded.length).to.equal(2);
    expect(failed.length).to.equal(1);
});
```

### Test: Insufficient Channel Balance

```typescript
it("should emit JobFailed when channel balance insufficient", async function() {
    // Drain channel balance
    await channel.withdraw(await ethers.provider.getBalance(channel.address));

    const tx = await channel.applyTagsForManyBestEffort(rawInputs, taggers, jobIds);
    const receipt = await tx.wait();

    // All jobs should fail with "Insufficient channel balance"
    const failed = receipt.logs.filter(isJobFailed);
    expect(failed.length).to.equal(rawInputs.length);
});
```

### Test: Array Length Mismatch

```typescript
it("should revert on rawInput/tagger length mismatch", async function() {
    const rawInputs = [input1, input2];
    const taggers = [tagger1.address]; // Mismatch

    await expect(
        channel.applyTagsForMany(rawInputs, taggers)
    ).to.be.revertedWithCustomError(channel, "RawInputTaggerLengthMismatch");
});

it("should revert on rawInput/jobIds length mismatch", async function() {
    const rawInputs = [input1, input2];
    const taggers = [tagger1.address, tagger2.address];
    const jobIds = [jobId1]; // Mismatch

    await expect(
        channel.applyTagsForManyBestEffort(rawInputs, taggers, jobIds)
    ).to.be.revertedWithCustomError(channel, "RawInputJobIdLengthMismatch");
});
```

## Acceptance Criteria

- [ ] `applyTagsForMany` creates tagging records for multiple taggers atomically
- [ ] `applyTagsForMany` does NOT emit `TagsRelayedFor` (multiple taggers make it confusing)
- [ ] `applyTagsForManyBestEffort` continues processing on individual failures
- [ ] `JobSucceeded` emitted with correct jobId, tagger, fee, tagCount
- [ ] `JobFailed` emitted with jobId and machine-decodable reason (encoded selector)
- [ ] Array length validation with specific errors (`RawInputTaggerLengthMismatch`, `RawInputJobIdLengthMismatch`)
- [ ] Insufficient balance handled gracefully in best-effort mode (break early, encoded reason)
- [ ] All tests passing
- [ ] ABI updated and exported

## Dependencies

None - this is a foundation layer task (Layer 1 in Dependency Graph).

## Notes

- Contract changes are minimal - new methods on ETSTagcasterChannel only
- ETS core contracts remain unchanged
- Channel already computes per-record fee on-chain via `ets.computeTaggingFeeFromRawInput()`
- Channel already pays ETS core from channel balance (sponsorship model)

---

## Implementation Notes

### Gas Considerations

- Each job in a batch requires:
  - Fee computation: ~5k gas
  - ETS core call: 50k-200k gas (varies by new tags/targets)
  - Event emission: ~3k gas
- Best-effort mode adds try/catch overhead: ~2k gas per job
- Estimated total: 60-210k gas per job in batch

### Security Considerations

- `onlyOwner` modifier ensures only channel owner can call batch methods
- `whenNotPaused` allows emergency stop
- Channel balance check prevents out-of-funds failures in best-effort mode
- No new attack vectors introduced (same authorization as existing methods)

Generated from Epic #558 - Tagcaster Level 0 Batching

---

## Validated Implementation Plan

_Validated: 2026-01-21_
_Updated: 2026-01-21 (Review round 2: Error ergonomics, event cleanup, machine-decodable reasons)_

### Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Target Contract | ETSChannel.sol (not new contract) | Tagcaster uses vanilla ETSChannel via factory |
| Error Style | Specific errors per array mismatch | Better debugging when TP wired wrong |
| Balance Exhaustion | Break early (not continue) | Saves gas, more predictable batches |
| Fee Payment | Channel's pre-funded balance | Keeps TP simple, matches sponsorship model |
| Modifiers | `onlyOwner`, `whenNotPaused`, `nonReentrant` | Defensive security (ReentrancyGuard already initialized) |
| JobFailed reason | `bytes` with encoded selector | Machine-decodable, future-proof |
| Event in `applyTagsForMany` | No `TagsRelayedFor` emission | Multiple taggers make event confusing; rely on ETS core events |

### Critical Corrections to Original Spec

**1. Target Contract is WRONG**
- **Spec says**: `ETSTagcasterChannel.sol` (doesn't exist)
- **Reality**: Add methods to base `ETSChannel.sol`
- **Path**: `packages/contracts/contracts/channels/ETSChannel.sol`
- **Reason**: Tagcaster uses a regular ETSChannel instance created via ETSChannelFactory. There is no specialized Tagcaster contract.

**2. Fee Calculation Signature is WRONG**
- **Spec shows**: `ets.computeTaggingFeeFromRawInput(rawInputs[i], IETSTarget.TargetType.ETS_OFFCHAIN)`
- **Actual signature**: `ets.computeTaggingFeeFromRawInput(rawInput, channel, tagger, action)`
- **Correct usage**:
```solidity
(uint256 taggingFee, uint256 tagCount) = ets.computeTaggingFeeFromRawInput(
    _rawInput[i],
    address(this),    // channel
    _taggers[i],      // tagger
    IETS.TaggingAction.APPEND
);
```
- **Source**: `packages/contracts/contracts/interfaces/IETS.sol` lines 372-377

**3. Best-Effort Balance Handling is WRONG**
- **Spec shows**: `continue` on insufficient balance (processes remaining jobs)
- **Reality**: `break` on insufficient balance (stops batch early)
- **Reason**: Continuing just emits guaranteed failures, wasting gas and making batches unpredictable

### Verified Patterns from Codebase

**ReentrancyGuard Setup** (ETSChannel.sol):
- Line 28: `import { ReentrancyGuardUpgradeable } from "@openzeppelin/contracts-upgradeable/security/ReentrancyGuardUpgradeable.sol";`
- Line 39: Contract inherits from `ReentrancyGuardUpgradeable`
- Line 92: `__ReentrancyGuard_init()` called in `initialize()`
- **Verdict**: Safe to add `nonReentrant` modifier to new methods.

**Existing `applyTagsFor` Implementation** (ETSChannel.sol:175-184):
```solidity
function applyTagsFor(
    IETS.TaggingRecordRawInput[] calldata _rawInput,
    address payable _taggerAddress
) public payable onlyOwner whenNotPaused {
    uint256 taggingFee = ets.taggingFee();
    for (uint256 i; i < _rawInput.length; ++i) {
        _applyTags(_rawInput[i], _taggerAddress, address(this), taggingFee);
    }
    emit TagsRelayedFor(msg.sender, _taggerAddress, _rawInput.length);
}
```

**Internal `_applyTags` Pattern** (ETSChannel.sol:246-268):
```solidity
function _applyTags(
    IETS.TaggingRecordRawInput calldata _rawInput,
    address payable _tagger,
    address _channel,
    uint256 _taggingFee
) internal {
    uint256 valueToSendForTagging = 0;
    if (_taggingFee > 0) {
        uint256 actualTagCount = 0;
        (valueToSendForTagging, actualTagCount) = ets.computeTaggingFeeFromRawInput(
            _rawInput,
            _channel,
            _tagger,
            IETS.TaggingAction.APPEND
        );
        if (address(this).balance < valueToSendForTagging)
            revert InsufficientFunds(valueToSendForTagging, address(this).balance);
    }

    ets.applyTagsWithRawInput{ value: valueToSendForTagging }(_rawInput, _tagger, _channel);
}
```

### Corrected Files to Modify

| File | Path | Change |
|------|------|--------|
| IETSChannel.sol | `packages/contracts/contracts/channels/interfaces/IETSChannel.sol` | Add error, events, and function signatures |
| ETSChannel.sol | `packages/contracts/contracts/channels/ETSChannel.sol` | Implement new methods |
| ETSChannel.test.ts | `packages/contracts/test/ETSChannel.test.ts` | Add comprehensive test suites |

### Corrected Implementation

**Add to IETSChannel interface** (after existing errors ~line 25):
```solidity
error RawInputTaggerLengthMismatch();
error RawInputJobIdLengthMismatch();
```

**Add to IETSChannel interface** (after existing events ~line 48):
```solidity
/**
 * @dev Emitted when a batch job succeeds in best-effort mode.
 *
 * @param jobId Unique identifier for the job (e.g., Farcaster cast hash).
 * @param tagger Address attributed as the tagger.
 * @param fee Tagging fee paid for this job.
 * @param tagCount Number of tags applied in this job.
 */
event JobSucceeded(
    bytes32 indexed jobId,
    address indexed tagger,
    uint256 fee,
    uint256 tagCount
);

/**
 * @dev Emitted when a batch job fails in best-effort mode.
 *
 * @param jobId Unique identifier for the job.
 * @param reason Encoded revert reason from ETS core or balance failure.
 */
event JobFailed(
    bytes32 indexed jobId,
    bytes reason
);
```

**Add to IETSChannel interface** (after `applyTagsFor` ~line 199):
```solidity
/**
 * @notice Apply tags for multiple taggers in a single atomic transaction.
 *
 * @dev This method processes all inputs atomically - if any single tagging operation fails,
 * the entire transaction reverts. Channel pays tagging fees from its pre-funded balance.
 * Only callable by channel owner.
 *
 * @param _rawInput Array of tagging record inputs containing target URIs and tag strings.
 * @param _taggers Array of tagger addresses (must match _rawInput length).
 */
function applyTagsForMany(
    IETS.TaggingRecordRawInput[] calldata _rawInput,
    address payable[] calldata _taggers
) external payable;

/**
 * @notice Apply tags for multiple taggers with best-effort processing.
 *
 * @dev Continues processing even when individual jobs fail. Emits JobSucceeded or JobFailed
 * events for each job. Breaks early when channel balance is exhausted. Channel pays tagging
 * fees from its pre-funded balance. Only callable by channel owner.
 *
 * @param _rawInput Array of tagging record inputs containing target URIs and tag strings.
 * @param _taggers Array of tagger addresses (must match _rawInput length).
 * @param _jobIds Array of unique job identifiers (must match _rawInput length).
 */
function applyTagsForManyBestEffort(
    IETS.TaggingRecordRawInput[] calldata _rawInput,
    address payable[] calldata _taggers,
    bytes32[] calldata _jobIds
) external payable;
```

**Add to ETSChannel implementation** (after `applyTagsFor` ~line 184):
```solidity
/// @inheritdoc IETSChannel
function applyTagsForMany(
    IETS.TaggingRecordRawInput[] calldata _rawInput,
    address payable[] calldata _taggers
) public payable onlyOwner whenNotPaused nonReentrant {
    if (_rawInput.length != _taggers.length) revert RawInputTaggerLengthMismatch();

    uint256 taggingFee = ets.taggingFee();
    for (uint256 i; i < _rawInput.length; ++i) {
        _applyTags(_rawInput[i], _taggers[i], address(this), taggingFee);
    }
    // Note: No TagsRelayedFor emission - multiple taggers make it confusing.
    // Rely on underlying ETS core events for tracking.
}

/// @inheritdoc IETSChannel
function applyTagsForManyBestEffort(
    IETS.TaggingRecordRawInput[] calldata _rawInput,
    address payable[] calldata _taggers,
    bytes32[] calldata _jobIds
) public payable onlyOwner whenNotPaused nonReentrant {
    if (_rawInput.length != _taggers.length) revert RawInputTaggerLengthMismatch();
    if (_rawInput.length != _jobIds.length) revert RawInputJobIdLengthMismatch();

    for (uint256 i; i < _rawInput.length; ++i) {
        (uint256 taggingFee, uint256 tagCount) = ets.computeTaggingFeeFromRawInput(
            _rawInput[i],
            address(this),
            _taggers[i],
            IETS.TaggingAction.APPEND
        );

        // Break early when balance exhausted - remaining jobs can't succeed
        if (address(this).balance < taggingFee) {
            emit JobFailed(
                _jobIds[i],
                abi.encodeWithSelector(InsufficientFunds.selector, taggingFee, address(this).balance)
            );
            break;
        }

        try ets.applyTagsWithRawInput{value: taggingFee}(
            _rawInput[i],
            _taggers[i],
            address(this)
        ) {
            emit JobSucceeded(_jobIds[i], _taggers[i], taggingFee, tagCount);
        } catch (bytes memory reason) {
            emit JobFailed(_jobIds[i], reason);
        }
    }
}
```

### Implementation Sequence

**Phase 1: Interface Updates**
1. Add `RawInputTaggerLengthMismatch` and `RawInputJobIdLengthMismatch` errors to `IETSChannel.sol` (after line 25)
2. Add `JobSucceeded` and `JobFailed` events to `IETSChannel.sol` (after line 48)
3. Add function signatures to `IETSChannel.sol` (after line 199)
4. Compile: `cd packages/contracts && pnpm compile` (requires Node v22)

**Phase 2: Implementation**
1. Add `applyTagsForMany` to `ETSChannel.sol` (after line 184)
2. Add `applyTagsForManyBestEffort` to `ETSChannel.sol` (after the first method)
3. Compile: `pnpm compile`

**Phase 3: Testing**
1. Add test suites to `test/ETSChannel.test.ts` (after line 878)
2. Run tests: `pnpm test test/ETSChannel.test.ts` (requires Node v22)
3. Fix any issues discovered

**Phase 4: ABI Export**
1. Run: `tsx scripts/build/generate-ignition-exports.ts`
2. Run: `pnpm build`
3. Verify ABI includes new methods and events

### Test Cases

| Test | Method | Expected Behavior |
|------|--------|-------------------|
| Multiple taggers atomic success | `applyTagsForMany` | All records created, no `TagsRelayedFor` (rely on ETS events) |
| rawInput/tagger length mismatch | `applyTagsForMany` | Reverts with `RawInputTaggerLengthMismatch` |
| rawInput/jobIds length mismatch | `applyTagsForManyBestEffort` | Reverts with `RawInputJobIdLengthMismatch` |
| Insufficient balance (atomic) | `applyTagsForMany` | Reverts with `InsufficientFunds` |
| Insufficient balance (best-effort) | `applyTagsForManyBestEffort` | Emits `JobFailed` with encoded selector, breaks early |
| Mixed success/failure | `applyTagsForManyBestEffort` | Correct `JobSucceeded`/`JobFailed` per job |
| Paused channel | Both | Reverts (Pausable) |
| Non-owner caller | Both | Reverts (Ownable) |
| Empty arrays | Both | No-op, succeeds |
| Decode JobFailed reason | `applyTagsForManyBestEffort` | Can decode `InsufficientFunds(required, available)` from bytes |

### Edge Cases & Risks

1. **Gas Limit Risk**: Large batches may hit block gas limit. Recommended max: 20 casts per batch.

2. **Balance Draining**: Best-effort mode breaks early when balance exhausted. Remaining jobs need resubmission.

3. **Fee Calculation Timing**: Each job computes fee individually (may differ based on existing tags/targets).

### No Changes Needed

- ETS.sol (core contract)
- ETSTarget.sol
- Ignition deployment modules (methods added to existing proxy)
- ETSChannelFactory (creates vanilla ETSChannel instances with new methods available)

### Post-Implementation Verification

```bash
# Requires Node v22 for Hardhat 3
cd packages/contracts
bash -c "source ~/.nvm/nvm.sh && nvm use 22 && pnpm compile"
bash -c "source ~/.nvm/nvm.sh && nvm use 22 && pnpm test test/ETSChannel.test.ts"
tsx scripts/build/generate-ignition-exports.ts
pnpm build
cat dist/abis/ETSChannel.json | jq '.[] | select(.name=="applyTagsForMany")'
cat dist/abis/ETSChannel.json | jq '.[] | select(.name=="JobSucceeded")'
```
