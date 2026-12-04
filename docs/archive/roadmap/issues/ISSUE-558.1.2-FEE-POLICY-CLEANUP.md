# Issue #558.1.2: Fee Policy Cleanup - Remove Legacy Percentage System

## Overview

```yaml
id: #558.1.2
status: PLANNED
priority: MEDIUM
dependencies: ["#558.1.1"]
blocks: []
estimated: "1-2 days"
type: "Cleanup / Code Removal"
objective: "Completely remove deprecated percentage-based fee distribution system"
epic: #558
phase: "Phase 1.1"
branch: feature/558.1.2-fee-policy-cleanup
```

## Problem Statement

After issue #558.1.1 fixed the critical fee accounting bug, the ETS contracts now correctly allocate 100% of tagging fees to the platform treasury. However, the codebase still contains legacy percentage-based fee distribution code that is:

1. **Deprecated and unused**: The `setPercentages()` function ignores its parameters and always emits `PercentagesSet(100, 0)`
2. **Storage waste**: `platformPercentage` and `channelPercentage` storage variables exist but serve no purpose
3. **Interface pollution**: Events, errors, and function signatures remain in the public API
4. **Downstream complexity**: Subgraph, SDK, and CLI reference these unused fields
5. **Misleading**: Suggests configurable fee distribution when the system is intentionally simple (100% to treasury)

**Goal**: Complete removal of the percentage-based fee system to simplify the codebase and eliminate confusion about fee distribution policy.

## Current State Analysis

### Contract Layer (ETS.sol)

**Storage Variables** (lines 50, 53):
```solidity
uint256 public platformPercentage;
uint256 public channelPercentage;
```

**Deprecated Function** (lines 133-141):
```solidity
function setPercentages(uint256 /* _platformPercentage */, uint256 /* _channelPercentage */) public onlyAdmin {
    // MVP: Function deprecated - all fees go to platform
    emit PercentagesSet(100, 0);
}
```

**Event** (IETS.sol): `event PercentagesSet(uint256 platformPercentage, uint256 channelPercentage);`

**Error** (IETS.sol): `error PercentagesMustNotBeOver100(uint256 platformPercentage, uint256 channelPercentage);`

### Downstream Dependencies

| Layer | Files | Usage |
|-------|-------|-------|
| **Subgraph** | schema.graphql, GlobalSettings.ts, ETS.ts, getTaggingFee.ts | Indexes percentages, calculates fee splits |
| **SDK** | EtsClient.ts, AuctionHouseClient.ts, CoreClient.ts, types/index.ts | `platformPercentage()` methods |
| **CLI** | info.ts | Displays percentage values |
| **Deployment** | ETSCore.ts, settings.ts, *.json parameters | Initialization with percentages |

## Technical Approach

### Phase 1: Contract Layer Cleanup

**Remove from ETS.sol**:
1. Delete `platformPercentage` storage variable
2. Delete `channelPercentage` storage variable
3. Delete `setPercentages()` function entirely
4. Update `initialize()` function signature - remove percentage parameters

**Update IETS.sol interface**:
1. Mark `PercentagesSet` event as deprecated (keep for backwards compatibility with indexers)
2. Delete `PercentagesMustNotBeOver100` error

### Phase 2: Deployment Layer Cleanup

**Update files**:
- `ignition/modules/ETSCore.ts` - Remove percentage parameters
- `config/settings.ts` - Remove 4 percentage fields
- `ignition/parameters/*.json` (5 files) - Remove percentage fields
- `test/fixtures/ignitionFixture.ts` - Remove percentage parameters

### Phase 3: Subgraph Layer Cleanup

**Update files**:
- `schema.graphql` - Remove percentage fields from GlobalSettings
- `src/mappings/ETS.ts` - Delete `handlePercentagesSet()` handler
- `src/entities/GlobalSettings.ts` - Remove percentage initialization and contract calls
- `src/utils/getTaggingFee.ts` - Simplify to 100% platform logic
- `templates/subgraph.yaml.mustache` - Remove event handler

### Phase 4: SDK Layer Cleanup

**Remove from sdk-core**:
- `"platformPercentage"` from type definitions
- `platformPercentage()` methods from EtsClient, AuctionHouseClient, CoreClient

### Phase 5: CLI Layer Cleanup

**Update info.ts**:
- Remove percentage display
- Show: "Fee Distribution: 100% to Platform (MVP)"

### Phase 6: Test Layer Cleanup

**Update tests**:
- Delete percentage test suite from ETSCore-Setup.test.ts
- Remove unused percentage reads from ETSCore-Financial.test.ts
- Update ignition-layer4.test.ts and ETSUpgradeable.test.ts

## Files to Modify

### Contracts Package (10 files)

| File | Changes |
|------|---------|
| `contracts/ETS.sol` | Remove storage vars, delete function, update initialize |
| `contracts/interfaces/IETS.sol` | Deprecate event, delete error |
| `ignition/modules/ETSCore.ts` | Remove percentage parameters |
| `config/settings.ts` | Remove percentage fields |
| `ignition/parameters/*.json` (5 files) | Remove percentage fields |
| `test/fixtures/ignitionFixture.ts` | Remove percentage parameters |
| `test/ETSCore-Setup.test.ts` | Delete percentage test suite |
| `test/ETSCore-Financial.test.ts` | Remove unused percentage reads |
| `test/ignition-layer4.test.ts` | Remove percentage parameters |
| `test/ETSUpgradeable.test.ts` | Remove percentage parameters |

### Subgraph Package (5 files)

| File | Changes |
|------|---------|
| `schema.graphql` | Remove percentage fields |
| `src/mappings/ETS.ts` | Delete handler |
| `src/entities/GlobalSettings.ts` | Remove percentage code |
| `src/utils/getTaggingFee.ts` | Simplify logic |
| `templates/subgraph.yaml.mustache` | Remove event handler |

### SDK Package (4 files)

| File | Changes |
|------|---------|
| `src/types/index.ts` | Remove type |
| `src/clients/EtsClient.ts` | Delete method |
| `src/clients/AuctionHouseClient.ts` | Delete method |
| `src/clients/CoreClient.ts` | Delete method |

### CLI Package (1 file)

| File | Changes |
|------|---------|
| `src/commands/info.ts` | Update output |

**Total**: ~20 files modified, ~200 lines deleted

## Testing Requirements

### Unit Tests
- Contract initialization works without percentage parameters
- Removed `setPercentages()` function causes revert when called via ABI
- Fee accrual remains correct (100% to platform)

### Integration Tests
- Full deployment succeeds on localhost
- Tagging operations work correctly
- Subgraph compiles and deploys

### SDK/CLI Tests
- TypeScript compilation succeeds
- CLI info command shows simplified output

## Acceptance Criteria

- [ ] `platformPercentage` and `channelPercentage` storage removed from ETS.sol
- [ ] `setPercentages()` function deleted from ETS.sol
- [ ] `initialize()` signature simplified (no percentage params)
- [ ] `PercentagesSet` event marked deprecated in IETS.sol
- [ ] `PercentagesMustNotBeOver100` error deleted from IETS.sol
- [ ] All parameter JSON files updated
- [ ] Subgraph schema removes percentage fields
- [ ] SDK methods deleted
- [ ] CLI shows simplified fee policy message
- [ ] All existing tests pass (with updates)
- [ ] Full deployment succeeds on localhost
- [ ] Fee accrual works correctly (100% to platform)

## Risk Analysis

| Risk | Severity | Mitigation |
|------|----------|------------|
| External indexers break | Medium | Keep event as deprecated, announce in changelog |
| Subgraph historical queries fail | Low | Document schema change |
| SDK consumers break | Medium | Semver major bump, migration guide |
| UUPS upgrade fails | Critical | Test on fork first |

## Rollout Plan

1. **Local**: Implement all changes, run test suite
2. **Base Sepolia**: Deploy contracts, subgraph
3. **Staging**: Monitor fee accrual
4. **Production**: UUPS upgrade, monitor

---

**Created**: 2026-01-22
**Branch**: feature/558.1.2-fee-policy-cleanup
**Status**: Specification Complete - Ready for Implementation
