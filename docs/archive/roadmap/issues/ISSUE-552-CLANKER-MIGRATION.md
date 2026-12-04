# Issue #552: Clanker Migration - TAG Coin Factory Refactor

## Overview

```yaml
id: #552
status: IN_PROGRESS
priority: CRITICAL
branch: 552-clanker-migration
phase: Infrastructure Migration
dependencies: []
estimated: "3-4 weeks"
objective: "Replace Zora with Clanker for TAG coin minting, enabling on-chain atomic coin creation and proper staging environment"
architecture_change: "Off-chain Temporal minting → On-chain atomic CREATE2 minting"
blocks: ["#544 Explorer UI", "Staging deployment", "Production deployment", "All downstream features"]
progress: "70% - Core integration complete"
rationale: |
  1. DevOps Improvement: Clanker supports Base Sepolia for proper dev → staging → production workflow
  2. Architectural Simplification: CREATE2 allows on-chain coin minting directly from ETSToken.sol
  3. Decentralization Win: Removes off-chain minting requirement - coins created atomically with tags
research_branch: "feature/clanker-evaluation"
```

---

## Sub-Issues

### SUB_552.1: Contract Integration - ETSToken.sol + Clanker ✅

```yaml
id: #552.1
status: COMPLETED
priority: CRITICAL
completion: 100
branch: feature/552.1-contracts-clanker
started_date: 2025-12-04
completed_date: 2025-12-10
pr: "#543"
dependencies: []
estimated: "1 week"
objective: "Integrate Clanker CREATE2 minting directly into ETSToken.sol"
deliverables:
  - "Merge ClankerAddressHelper.sol logic into ETSToken.sol"
  - "Replace IZoraFactory.coinAddress() with Clanker CREATE2 computation"
  - "Add _deployTagCoin() internal function for atomic minting"
  - "Update createTag() to deploy coin in same transaction"
  - "Document ETS incentive model mapping to Clanker configuration"
  - "Refactor all contract tests to use Clanker"
  - "Validate: create tagging record + Clanker token in one tx via ets-cli"
key_files:
  - "packages/contracts/contracts/ETSToken.sol"
  - "packages/contracts/contracts/interfaces/IClanker.sol"
  - "packages/contracts/contracts/interfaces/IClankerToken.sol"
  - "packages/contracts/test/ETSToken.test.ts"
success_criteria:
  - "All existing tests pass with Clanker substituted for Zora"
  - "New test: atomic tag creation + coin deployment"
  - "CLI command deploys coin on-chain"
```

### SUB_552.2: Temporal Processor - Decommission Zora ✅

```yaml
id: #552.2
status: COMPLETED
priority: HIGH
completion: 100
branch: stage
started_date: 2025-12-10
completed_date: 2025-12-19
dependencies: ["#552.1"]
estimated: "3-4 days"
actual: "Completed as part of #544"
objective: "Remove Zora coin minting from TP"
deliverables:
  - "Remove deployTagCoinOnZora() activity" ✅
  - "Remove fetchPoolConfig() Zora API calls" ✅
  - "Clean up Zora-related config and types" ✅
achievements:
  - "All Zora code removed from apps/temporal-processor/src/"
  - "Only CHANGELOG.md retains historical Zora references"
  - "Current implementation uses deployClankerToken() via ClankerAddressHelper"
  - "Zora cleanup was completed as part of #544 Clanker integration"
deferred_to_future_issue:
  title: "Custom TAG Coin Metadata & Images"
  scope:
    - "ETS-branded token image template"
    - "ENS resolution for creator name/avatar"
    - "Channel name integration in token image"
    - "Token number display"
    - "Decentralized storage (IPFS/Arweave)"
    - "TP activity for pre/post-mint metadata update via Clanker API"
success_criteria:
  - "TP no longer attempts Zora coin minting" ✅
  - "No Zora references in source code" ✅
  - "Clanker deployment working via ClankerAddressHelper" ✅
```

### SUB_552.3: Subgraph - Track Clanker Events ✅

```yaml
id: #552.3
status: COMPLETED
priority: HIGH
completion: 100
branch: feature/552.3-subgraph-clanker-events
started_date: 2025-12-12
completed_date: 2025-12-19
dependencies: ["#552.1"]
estimated: "2-3 days"
actual: "7 days"
objective: "Update subgraph to index Clanker factory events instead of Zora"
pr: "#545"
merge_commit: "f6c64d00"
deliverables:
  - "Add Clanker factory as data source in subgraph.yaml"
  - "Create ClankerFactory.ts mapping for token creation events"
  - "Remove or deprecate ZoraFactory.ts mapping"
  - "Update TAG entity status transitions for Clanker events"
  - "Maintain TagCoin template for ERC20 transfer tracking (reusable)"
  - "Test on local graph-node with Clanker events"
achievements:
  - "Phase 2A: Removed dead Zora code (409 lines deleted)"
  - "Phase 2B: Validated seed-trades with Clanker V4 pools"
  - "Phase 2C: ClaimedRewards indexing for creator/channel/platform earnings"
  - "Phase 2D: UniswapV4PoolManager Swap events for trading data"
  - "Phase 2E: Platform aggregates (tagCount, mintedTagCount, totalVolumeEth, earnings)"
  - "Phase 2F: Simplified Tag ID to coin address, fixed TaggingRecord linkage"
  - "Bug fix: V4 currency ordering (WETH vs TAG address comparison)"
key_files:
  - "apps/data-api/schema.graphql"
  - "apps/data-api/src/mappings/ClankerFactory.ts"
  - "apps/data-api/src/mappings/ClankerLpLocker.ts"
  - "apps/data-api/src/mappings/UniswapV4PoolManager.ts"
  - "apps/data-api/src/entities/Tag.ts"
  - "apps/data-api/src/entities/Platform.ts"
success_criteria:
  - "Subgraph indexes Clanker token creation events" ✅
  - "TAG entities update from PENDING → MINTED on Clanker events" ✅
  - "ERC20 transfer tracking continues working" ✅
  - "Trading volume and swap events indexed" ✅
  - "Platform aggregates for Explorer dashboard" ✅
```

### SUB_552.4: Test Data & Dev Stack Updates (Local MockClankerFactory)

```yaml
id: #552.4
status: NOT_STARTED
priority: MEDIUM
completion: 0
dependencies: ["#552.1", "#552.3"]
estimated: "1-2 days"
objective: "Update dev stack scripts for Clanker-based local development with MockClankerFactory"
deliverables:
  - "Create MockClankerFactory contract for local development"
  - "Update stack-manager.sh seed command for Clanker"
  - "Update stack-manager.sh seed-trades for Clanker coins"
  - "Replace MockZoraFactory deployment with MockClankerFactory"
  - "Update .env.template with Clanker configuration"
  - "Test full local stack with Clanker integration"
key_files:
  - "packages/contracts/contracts/mocks/MockClankerFactory.sol (new)"
  - "scripts/stack/stack-manager.sh"
  - "scripts/stack/modules/seed.sh"
  - "packages/contracts/ignition/modules/ETSToken.ts"
  - ".env.template"
success_criteria:
  - "./stack-manager.sh start all --profile dev-full works with MockClankerFactory"
  - "./stack-manager.sh seed creates test tags with Clanker coins"
  - "Local development cycle fully functional (no network dependency)"
```

### SUB_552.5: Base Sepolia Integration (Follow-up)

```yaml
id: #552.5
status: NOT_STARTED
priority: LOW
completion: 0
dependencies: ["#552.4"]
estimated: "1 day"
objective: "Extend Clanker integration to work on Base Sepolia testnet"
deliverables:
  - "Configure real Clanker factory address for Base Sepolia"
  - "Update deployment scripts for testnet"
  - "Test tag creation on Base Sepolia with real Clanker"
  - "Document staging deployment process"
success_criteria:
  - "Tags created on Base Sepolia deploy real Clanker coins"
  - "Staging environment fully functional"
```

### SUB_552.6: ClankerToken Bytecode Management ✅

```yaml
id: #552.6
status: COMPLETED
priority: MEDIUM
completion: 100
dependencies: ["#552.1"]
estimated: "0.5 days"
completed_at: "2025-01-11"
commit: "4eb14196"
objective: "Store and manage ClankerToken creation bytecode for dev lifecycle"
deliverables:
  - "✅ ClankerToken bytecode stored at external-bytecode/ClankerToken.bytecode.hex"
  - "✅ configure-ets.ts auto-loads bytecode from file"
  - "✅ Sets bytecode on ClankerAddressHelper if not already configured"
  - "✅ No manual bytecode steps in deployment workflow"
success_criteria:
  - "✅ ClankerAddressHelper deployment includes bytecode automatically"
  - "✅ No manual bytecode extraction needed for local/staging/production"
```

### SUB_552.7: Clanker Address Registry in Config Package ✅

```yaml
id: #552.7
status: COMPLETED
priority: MEDIUM
completion: 100
dependencies: ["#552.1"]
estimated: "0.5 days"
completed_at: "2025-01-11"
commit: "4eb14196"
objective: "Centralize Clanker contract addresses in @ethereum-tag-service/config"
source: "https://github.com/clanker-devco/v4-contracts"
deliverables:
  - "✅ packages/config/src/clanker.ts with all v4.0 addresses"
  - "✅ CLANKER_ADDRESSES for Base Mainnet and Base Sepolia"
  - "✅ CLANKER_HOOK_CONFIG with pool parameters"
  - "✅ Ignition module updated to use config package"
  - "✅ getClankerAddresses() and isClankerChain() helpers"
success_criteria:
  - "✅ Single source of truth for Clanker addresses"
  - "✅ Environment-aware address resolution via CLANKER_CHAIN or ORIGINATING_CHAIN_ID"
  - "✅ Type-safe configuration with ClankerAddresses interface"
```

### SUB_552.8: Finalize TAG Coin Context Schema

```yaml
id: #552.8
status: NOT_STARTED
priority: MEDIUM
completion: 0
dependencies: ["#552.1"]
estimated: "1-2 days"
objective: "Define production-ready context schema for Clanker token deployments"
background: |
  The `context` field in ClankerToken is IMMUTABLE after deployment.
  Currently set to "ETS" as a simple identifier.
  Clanker SDK uses JSON format as convention (not requirement).
  Need to consult Clanker team for best practices before production.
proposed_schema: |
  {
    "interface": "ETS",
    "platform": "<channel>",
    "messageId": "<tagId>",
    "id": "<creator address or fid>"
  }
deliverables:
  - "Consult Clanker team on context field best practices"
  - "Define ETS-specific context schema (simple string vs JSON)"
  - "Update ClankerAddressHelper.sol with finalized context format"
  - "Expand deployClankerToken() signature if needed for dynamic context"
  - "Update TP to pass structured context at deployment time (if applicable)"
  - "Document context schema in contracts README"
questions_to_resolve:
  - "Does Clanker team recommend JSON or simple string?"
  - "What fields are useful for discovery/analytics on their platform?"
  - "Should context include channel/creator info for cross-platform attribution?"
current_state: "context: 'ETS' (simple string, deployed via ClankerAddressHelper)"
```

### SUB_552.9: RewardConfig and lockerData ABI Encoding Fix ✅

```yaml
id: #552.9
status: COMPLETED
priority: HIGH
completion: 100
dependencies: ["#552.1"]
estimated: "1 day"
completed_at: "2025-12-09"
commit: "bd40d1b5"
objective: "Fix lockerData ABI encoding for Clanker v4 ClankerLpLockerFeeConversion locker"
background: |
  The RewardConfig feature (commit 5418f51e) added multi-recipient reward distribution
  (platform/creator/channel splits) but broke TAG coin deployment due to incorrect
  lockerData ABI encoding. Clanker's ClankerLpLockerFeeConversion expects data
  encoded as LpFeeConversionInfo struct, not raw array.
root_cause: |
  _buildLockerData() was using: abi.encode(feePreferences)  // Just the array
  But Clanker expects: abi.encode(LpFeeConversionInfo({feePreference: feePreferences}))
deliverables:
  - "✅ Created IClankerLpLockerFeeConversion.sol interface with FeeIn enum and LpFeeConversionInfo struct"
  - "✅ Fixed _buildLockerData() to properly encode struct per Clanker documentation"
  - "✅ Added originatingChainId: 84532 to baseSepolia deploy config (fixed OnlyOriginatingChain error)"
  - "✅ Fixed integration test assertions (address case sensitivity, machineName includes '#')"
  - "✅ All 8 integration tests pass on Anvil fork of Base Sepolia"
key_files:
  - "packages/contracts/contracts/interfaces/IClankerLpLockerFeeConversion.sol (new)"
  - "packages/contracts/contracts/helpers/ClankerAddressHelper.sol"
  - "packages/contracts/scripts/deployment/deploy.ts"
  - "packages/contracts/test/integration/ClankerIntegration.test.ts"
documentation_source: "https://clanker.gitbook.io/clanker-documentation/references/core-contracts/v4/fee-management-contracts/clankerlplockerfeeconversion"
success_criteria:
  - "✅ TAG coin deployment succeeds with RewardConfig (verified on fork)"
  - "✅ Multi-recipient reward splits work (60/30/10 tested)"
  - "✅ All integration tests pass"
next_step: "Deploy to live Base Sepolia for final validation"
```

### SUB_552.10: Fix Base Sepolia Deployment Block for Temporal Processor

```yaml
id: #552.10
status: NOT_STARTED
priority: HIGH
completion: 0
dependencies: ["#552.2"]
estimated: "15 minutes"
objective: "Fix TP scanning from block 0 on live Base Sepolia"
background: |
  TP is scanning from block 0 on live Base Sepolia because DEPLOYMENT_BLOCKS["baseSepolia"]
  falls back to 0n when no .fork-block file exists. This causes extremely slow startup
  as it processes millions of irrelevant blocks.
root_cause: |
  In apps/temporal-processor/src/config/index.ts line 29:
  baseSepolia: forkBlock ?? 0n  // Falls back to 0 when no .fork-block file
deliverables:
  - "Set baseSepolia fallback to 34864745n (actual deployment block from Dec 11, 2025)"
key_files:
  - "apps/temporal-processor/src/config/index.ts"
fix: |
  Change line 29 from:
    baseSepolia: forkBlock ?? 0n, // Anvil fork of Base Sepolia
  To:
    baseSepolia: forkBlock ?? 34864745n, // Live Base Sepolia deployment block (Dec 11, 2025)
success_criteria:
  - "TP starts scanning from block ~34864745 on live Base Sepolia"
  - "No .fork-block file required for live network operation"
future_enhancement: |
  Consider --start-block flag for flexible block targeting:
    pnpm stack start temporal-processor --start-block 34864745
    pnpm stack start temporal-processor --start-block 1h  # relative time
    pnpm stack start temporal-processor --start-block now  # current block
  Deferred - quick fix is sufficient for current testing needs.
```

---

## Progress Summary

| Sub-Issue | Status | Description |
|-----------|--------|-------------|
| 552.1 | ✅ COMPLETED | Contract Integration |
| 552.2 | ✅ COMPLETED | TP Zora Decommission |
| 552.3 | ✅ COMPLETED | Subgraph Clanker Events |
| 552.4 | ⏳ NOT_STARTED | MockClankerFactory Dev Stack |
| 552.5 | ⏳ NOT_STARTED | Base Sepolia Integration |
| 552.6 | ✅ COMPLETED | Bytecode Management |
| 552.7 | ✅ COMPLETED | Address Registry |
| 552.8 | ⏳ NOT_STARTED | Context Schema |
| 552.9 | ✅ COMPLETED | lockerData ABI Fix |
| 552.10 | ⏳ NOT_STARTED | TP Block Fix |

**Overall: 6/10 complete (60%)**
