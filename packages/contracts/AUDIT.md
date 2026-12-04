# Contracts Package Audit

**Date:** 2026-01-28
**Auditor:** Claude Opus 4.5
**Bead:** ets-l4n (Track 0: Contracts Package Audit)

## Executive Summary

The contracts package uses a hybrid generation system with hand-written and auto-generated exports. The package is functional but contains test fixtures in the distribution and has unused exports that should be cleaned up.

**Action Items (Completed in Track 0):**
1. ✅ Remove `mockZoraFactory*` exports from distribution (bead ets-9v9)
2. ✅ Delete `contracts/ETSChannelFactory.sol.bak` (bead ets-2hx)
3. ✅ Remove unused `./version` export (bead ets-2hx)
4. ✅ Remove `./contracts` and `./multiChainConfig` exports (bead ets-2hx)
5. ✅ Remove wagmi CLI and contracts.ts generation (bead ets-2hx)
6. ✅ Move `./utils` to config package (bead ets-33n)

---

## 1. Export Inventory

### Package Exports (from package.json) - Post Track 0

| Export Path | Source File | Type | Status |
|-------------|-------------|------|--------|
| `./deployments` | `dist/deployments.{js,cjs}` | Auto-generated | **Canonical** |
| `./abis` | `dist/abis.{js,cjs}` | Hand-written | **Canonical** |

**Removed in Track 0:**
- `./version` - Unused
- `./contracts` - sdk-core removed from monorepo
- `./multiChainConfig` - Internal only
- `./chainConfig/*` - Legacy fallback
- `./utils` - Moved to @ethereum-tag-service/config (chain-utils.ts)

### Hand-Written Source Files

| File | LOC | Exports | Notes |
|------|-----|---------|-------|
| `src/version.ts` | 3 | `version` | Unused - consider removing |
| `src/multiChainConfig.ts` | 29 | Types + chain configs | Only Base (8453) + localhost (31337) |
| `src/utils.ts` | 69 | `getChainById`, `getExplorerUrl`, `getAlchemyRpcUrl*` | Base-only Alchemy support |
| `src/abis.ts` | 42 | 6 ABIs + `getContractABI()` | Missing Relayer ABIs in helper |
| `src/deployments.ts` | 86 | `getDeployment`, `getContractAddress*` | Auto-generated from Ignition |

### Auto-Generated Source Files

| File | Generator | Source |
|------|-----------|--------|
| `src/contracts.ts` (3,274 lines) | Wagmi CLI + custom plugin | `src/chainConfig/*.json` |
| `src/deployments.ts` | `generate-ignition-exports.ts` | `ignition/deployments/` |

---

## 2. Consumer Usage Analysis

### By Package/App

| Consumer | Export | Specific Imports |
|----------|--------|------------------|
| **ets-cli** | `./deployments` | `getContractAddresses` |
| **ets-cli** | `./abis` | All 6 ABIs (dynamic import) |
| **config** | `./deployments` | `getContractAddresses` |
| **config** | `./abis` | All ABIs (dynamic import) |

**Note:** sdk-core and sdk-react-hooks were removed from the monorepo in Track 0. temporal-processor, a consumer at the time of this audit, was later deleted with the ETS Core processor (`ets-ount.12`).

### Import Pattern Distribution

| Pattern | Usage | Examples |
|---------|-------|----------|
| Dynamic imports | CLI | `await import("...abis")` |
| Static imports | Config | `import { getContractAddresses } from "...deployments"` |

---

## 3. Issues Found

### Critical: Test Mocks in Distribution

**Location:** `src/contracts.ts` lines 3184-3274

The following test fixtures are exported in the production distribution:
- `mockZoraFactoryAbi`
- `mockZoraFactoryAddress`
- `mockZoraFactoryConfig`

**Impact:** Bloats npm package, confuses consumers
**Action:** Modify `plugins/hardhat-deploy-env-aware.ts` to exclude `mock*` contracts
**Bead:** ets-9v9

### Medium: Backup File in Source

**Location:** `contracts/ETSChannelFactory.sol.bak`

Backup file should not be in repository.

**Action:** Delete file
**Bead:** ets-2hx

### Low: Unused Version Export

**Location:** `src/version.ts`

The `./version` export is not imported anywhere in the monorepo.

**Options:**
1. Remove export entirely
2. Document intended usage (external consumers)
3. Add usage in monorepo (e.g., logging, health endpoints)

### Low: Incomplete ABI Helper

**Location:** `src/abis.ts` - `getContractABI()` function

Missing contracts in helper:
- ETSRelayer
- ETSRelayerFactory
- ETSEnrichTarget

Direct ABI exports exist but helper function doesn't support them.

### Info: AUCTION_ORACLE_ROLE Deprecation

**Status:** In progress per `TECHNICAL-DEBT.md`
**Migration:** EVENT_PROCESSOR_ROLE added, old role pending removal
**Files:**
- `contracts/ETSAccessControls.sol` (lines 35, 148-159)
- `contracts/interfaces/IETSAccessControls.sol` (lines 115-121)
- `src/contracts.ts` (generated, contains role constant)
- `src/chainConfig/localhost.json` (deployment data)

**Action:** Complete migration per TECHNICAL-DEBT.md checklist
**Note:** Not blocking Track 0 - this is tracked separately

---

## 4. ChainConfig Analysis

**Location:** `src/chainConfig/`

| File | Status | Notes |
|------|--------|-------|
| `localhost.json` | Active | Only chainConfig file (138KB) |

The chainConfig system is legacy - `./deployments` is the preferred method for address resolution. The CLI uses chainConfig as a fallback.

---

## 5. Build Pipeline

```
1. tsx scripts/build/generate-ignition-exports.ts
   └─> Reads ignition/deployments/chain-*/
   └─> Generates src/deployments.ts

2. wagmi generate
   └─> Runs plugins/hardhat-deploy-env-aware.ts
   └─> Reads src/chainConfig/*.json
   └─> Generates src/contracts.ts

3. tsup src --dts
   └─> Compiles all TS to dist/ (CJS + ESM)

4. cp -R contracts/interfaces dist/interfaces
   └─> Copies Solidity interfaces for reference
```

---

## 6. Recommendations

### For Track 0 (Current Work)

| Priority | Action | Bead |
|----------|--------|------|
| P1 | Remove mockZora* from contracts.ts generation | ets-9v9 |
| P1 | Delete ETSChannelFactory.sol.bak | ets-2hx |
| P2 | Document exports and build process in README | ets-9ow |

### Future Improvements (Not Track 0)

| Priority | Action | Notes |
|----------|--------|-------|
| P2 | Add missing contracts to `getContractABI()` | Relayer, EnrichTarget |
| P3 | Decide on `./version` export | Remove or document |
| P3 | Complete AUCTION_ORACLE_ROLE removal | Per TECHNICAL-DEBT.md |
| P4 | Expand chain support in multiChainConfig | If multi-chain needed |

---

## 7. Export Dependency Graph

```
multiChainConfig.ts (types)
    │
    ├─► utils.ts (uses SupportedChainId, chains)
    │       │
    │       └─► imports etsTokenAddress from contracts.ts
    │
    └─► abis.ts (independent, uses hardhat artifacts)

contracts.ts (auto-generated)
    │
    └─► src/chainConfig/localhost.json (source data)

deployments.ts (auto-generated)
    │
    └─► ignition/deployments/chain-*/ (source data)
```

---

## Appendix: Full Export List from contracts.ts

### Contract Configs (ABI + Address)
- `etsConfig`, `etsAbi`, `etsAddress`
- `etsAccessControlsConfig`, `etsAccessControlsAbi`, `etsAccessControlsAddress`
- `etsTargetConfig`, `etsTargetAbi`, `etsTargetAddress`
- `etsTokenConfig`, `etsTokenAbi`, `etsTokenAddress`
- `etsEnrichTargetConfig`, `etsEnrichTargetAbi`, `etsEnrichTargetAddress`
- `etsRelayerConfig`, `etsRelayerAbi`, `etsRelayerAddress`
- `etsRelayerFactoryConfig`, `etsRelayerFactoryAbi`, `etsRelayerFactoryAddress`
- `mockZoraFactoryConfig`, `mockZoraFactoryAbi`, `mockZoraFactoryAddress` (**TO REMOVE**)
