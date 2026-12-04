# ETS Project Roadmap - Machine-Optimized Structure

## PROJECT_META

```yaml
epic_branch: 528-tag-coins-epic
main_branch: stage
github_epic: #528
project_name: TAG Coins Implementation
last_updated: 2025-11-13
```

## ACTIVE_WORK

```yaml
status: IDLE
issue_ref: null
title: null
branch: null
started_date: null
last_updated: 2026-01-24
context_path: null
resume_action: null
```

## RECENTLY_COMPLETED

| Issue | Title | Completed | PR |
|-------|-------|-----------|-----|
| #558.6 | Observability & Metrics | 2026-01-24 | #605 |
| #558.5 | TxFinalizer Activity | 2026-01-24 | #604 |
| #558.4 | TagBatcherWorkflow Implementation | 2026-01-24 | #603 |
| #558.3 | FarcasterTagWorkflow Enqueue Mode | 2026-01-24 | #602 |
| #558.2 | TagJob Store (Postgres) | 2026-01-24 | #602 |

_Full details in [ARCHIVE.md](ARCHIVE.md)_

## CRITICAL_PATH

```yaml
priority_chain:
  - id: #552
    blocks: ["#544", "Staging deployment", "Production deployment", "All downstream features"]
    reason: "Clanker migration enables proper dev→staging→production workflow and on-chain atomic coin creation"
    estimated: "3-4 weeks"
    status: COMPLETED

  - id: #544
    blocks: ["#553"]
    reason: "Explorer UI connects to ETS Subgraph for trading data"
    estimated: "2-3 weeks"
    status: COMPLETED

  - id: #553
    blocks: ["Production-ready Explorer", "Public launch"]
    reason: "Finalizes Explorer MVP with Channels, detail pages, unified dashboard"
    estimated: "4-6 weeks"
    status: COMPLETED
    pr: "#547"
    completed_date: 2025-12-21

current_bottleneck: "#547.3 Distributed Deduplication"
current_status: "TODO"
next_unblocked: ["#547.5 Hub Failover"]
epic_path: "#547"
note: "Epic #558 COMPLETED (PR #605). Next: Continue TP Production Scaling epic #547."
completed: "#558.6 Observability & Metrics (PR #605, 2026-01-24), #558.5 TxFinalizer Activity (PR #604, 2026-01-24), #558.4 TagBatcherWorkflow Implementation (PR #603, 2026-01-24), #558.3 FarcasterTagWorkflow Enqueue Mode (PR #602, 2026-01-24), #558.2 TagJob Store (PR #602, 2026-01-24), #558.1.4 Fat Events Migration (PR #601, 2026-01-23), #558.1.3 OZ Inspector Remediation (PR #600, 2026-01-23), #558.1.2 Fee Policy Cleanup (PR #599, 2026-01-22), #558.1.1 Contract Hardening (PR #598, 2026-01-22), #558.1 Contract Batch Methods (PR #596, 2026-01-22), #547.11 Wallet Pool (PR #595, 2026-01-20), #547.10 Lazy Clanker Deployment (PR #592, 2026-01-17), #547.9 Activity Policies (PR #590, 2026-01-16), #547.8 Queue Partitioning (PR #589, 2026-01-16), #547.7 Temporal Determinism (PR #588, 2026-01-16), #547.2 Distributed Checkpoint (PR #587, 2026-01-14)"
```

## DEPENDENCIES

```yaml
technical_dependencies:
  - from: EVENT_PROCESSOR
    to: OFFCHAIN_API
    status: VALIDATED
    notes: "Happy path working with GitHub URLs"
    last_verified: 2025-08-22

  - from: CLANKER_COINS
    to: TEMPORAL_PROCESSOR
    status: WORKING
    notes: "E2E tested on live Base Sepolia - async Clanker deployment via TP"
    last_verified: 2025-12-12

  - from: CONTRACTS
    to: CLANKER_ADDRESS_HELPER
    status: WORKING
    notes: "ClankerAddressHelper deployed on Base Sepolia and localhost"
    environment: all

  - from: EVENT_PROCESSOR
    to: ARWEAVE
    status: VALIDATED
    notes: "Via offchain-api proxy"
    last_success: 2025-08-22

architectural_decisions:
  - date: 2025-10-01
    decision: "Operational Toggle Strategy for Local vs Cloud TP"
    impact:
      - "Only ONE Temporal Processor instance runs per blockchain at a time"
      - "Task queues (local-staging vs cloud-staging) provide organizational clarity, not isolation"
      - "Conflicts prevented operationally: turn off cloud TP when testing locally, turn off local TP when deploying to cloud"
      - "Hot-swap workflow: stop cloud → test local → stop local → deploy → start cloud"
    rationale: "Both local and cloud TPs watch the same blockchain events - simultaneous operation would cause duplicate enrichment. Operational control is simpler and more reliable than distributed coordination."
    implementation: "Manual on/off control during development, future: checkpoint-based deduplication for safety (#539.10)"
    alternative_considered: "Checkpoint-based coordination where both workers check shared state before processing - adds complexity, deferred to #539.10"

  - date: 2025-10-01
    decision: "Task Queue Switching Strategy for Multi-Environment Control"
    impact:
      - "Use different Temporal task queues for local vs cloud processing"
      - "Enables hot-swapping between local debugging and cloud deployment"
      - "Queue naming: ets-workflows-{location}-{environment}"
      - "Supports progressive deployment: local → local-staging → cloud-staging → production"
    rationale: "Provides organizational clarity and workflow isolation within Temporal"
    implementation: "Documentation-only approach for MVP, configuration via environment variables"
    clarification: "Task queues organize work, but do NOT prevent duplicate blockchain event processing - that requires operational control (see Operational Toggle Strategy)"

  - date: 2025-10-01
    decision: "Documentation-First Configuration Management"
    impact:
      - "No unified configuration system for MVP"
      - "Clear deployment guides for each environment"
      - "Manual configuration with documented steps"
      - "Can upgrade to scripted/unified approach post-MVP"
    rationale: "Avoid over-engineering for MVP, focus on clear documentation"
    implementation: "docs/deployment/BASE-SEPOLIA-DEPLOYMENT.md and CHANGE-MANAGEMENT.md"

  - date: 2025-08-26
    decision: "Gelato Web3 Functions Migration (EPIC #537)"
    impact:
      - "Replace custom Event Processor infrastructure with Gelato serverless functions"
      - "Eliminate Docker orchestration, server maintenance, and gRPC debugging"
      - "Reduce 6-service distributed system to 4-service + Gelato managed functions"
      - "Built-in multi-chain support and managed reliability"
      - "Simple local testing with 'npx w3f test' workflow"
    rationale: "Operational simplicity over infrastructure control - focus on business logic"
    implementation: "Gelato Web3 Functions (replaces apps/temporal-processor and apps/event-processor)"

  - date: 2025-08-23
    decision: "Temporal Workflow Migration (EPIC #536) - DEPRECATED"
    status: "ABANDONED - pivot to Gelato"
    rationale: "95% complete but operational complexity too high for long-term maintenance"

  - date: 2025-08-23
    decision: "Refactored project management to ROADMAP.md with dependencies"
    impact:
      - "Replaced ISSUE-STATUS.md with machine-optimized ROADMAP.md"
      - "Added CRITICAL_PATH and DEPENDENCIES tracking"
      - "Integrated dependency analysis into /commit workflow"
      - "Commands now maintain project state automatically"
    implementation: "docs/roadmap/ROADMAP.md"

  - date: 2025-08-22
    decision: "Event Processor replaces Airnode for target enrichment"
    impact:
      - "Removed need for oracle infrastructure"
      - "Simplified #532 requirements"
      - "Event Processor now handles both TAG creation and target enrichment"
    discussion: "docs/session/ARCHITECTURE-DISCUSSION.md"

  - date: 2025-08-19
    decision: "Deterministic Zora coin addresses"
    impact:
      - "Eliminated predict→create→update pattern"
      - "Simplified TAG creation flow"
    implementation: "ETSToken.computeCoinAddress()"
```

## EPIC_HIERARCHY

### EPIC_528: TAG Coins Implementation

```yaml
id: #528
status: IN_PROGRESS
branch: 528-tag-coins-epic
phase: Phase 1 MVP
```

#### ISSUE_538: Major Contracts Package Refactoring ✅

```yaml
id: #538
status: COMPLETED
completed_date: 2025-09-15
spec_file: "docs/issues/ISSUE-538-CONTRACTS-REFACTORING.md"
objective: "Modernize contracts package with HD wallet architecture and viem integration"
```

#### ISSUE_529: Add TagCreated Event to ETS Core ✅

```yaml
id: #529
status: COMPLETED
completed_date: 2025-08-19
objective: "Event emission for TAG coin creation workflow"
sub_issues: "529.1-529.5 all COMPLETED - core contracts, relayer system, event processor, local dev, tests"
```

#### ISSUE_530: Research Zora Integration Strategy ✅

```yaml
id: #530
status: COMPLETED
completed_date: 2025-08-11
objective: "Unified symbol strategy and canonical metadata structure for Zora"
```

#### ISSUE_531: Develop Off-chain Event Processing Service ✅

```yaml
id: #531
status: COMPLETED
completed_date: 2025-08-12
objective: "IPFS metadata uploads with Zora API integration"
```

#### ISSUE_556: TAG Coin Image and Metadata for Clanker ✅

```yaml
id: #556
status: COMPLETED
completed_date: 2025-12-25
pr: "#551"
objective: "Generate branded images and set metadata for TAG coins via Clanker"
key_features:
  - "IdentityResolver (Farcaster → ENS → BaseName → identicon)"
  - "Arweave storage via Irys bundler"
  - "Post-deployment updateImage/updateMetadata workflow"
```

#### ISSUE_546: Tagcaster - Hashtags on Farcaster ✅

```yaml
id: #546
status: COMPLETED
completed_date: 2026-01-13
spec_file: "docs/issues/ISSUE-546-TAGCASTER.md"
objective: "Bridge Farcaster hashtags with ETS tagging infrastructure"
outcome: "Tagcaster live in production. Spawned #547 for scaling."
```

### EPIC_547: Temporal Processor Production Scaling

```yaml
id: #547
status: IN_PROGRESS
priority: CRITICAL
started_date: 2026-01-13
spec_file: "docs/epics/EPIC-547-TP-PRODUCTION-SCALING.md"
objective: "Transform TP from single-instance staging service to production-grade, horizontally scalable system"
current_phase: "Phase 7 complete (wallet pool), Phase 8 next (distributed deduplication)"
progress: "Phase 7/11 complete"
issues:
  - "#547.1: RPC Resilience ✅"
  - "#547.2: Distributed Checkpoint ✅"
  - "#547.7: Temporal Determinism ✅"
  - "#547.8: Queue Partitioning ✅"
  - "#547.9: Activity Policies ✅"
  - "#547.10: Lazy Clanker Deployment ✅"
  - "#547.11: Wallet Pool ✅"
  - "#547.3: Distributed Deduplication"
  - "#547.4: Event Listener Coordination"
  - "#547.5: Hub Failover"
  - "#547.6: Multi-Region Deployment"
```

### EPIC_557: Monorepo Cleanup & Organization

```yaml
id: #557
status: COMPLETED
priority: HIGH
started_date: 2026-01-18
completed_date: 2026-01-18
spec_file: "docs/issues/EPIC-557-MONOREPO-CLEANUP.md"
objective: "Clean, organized monorepo with enforceable rules, clear ownership, and fast developer workflows"
pr: "#593"
pr_url: "https://github.com/ethereum-tag-service/ets/pull/593"
```

### EPIC_558: Tagcaster Level 0 Batching

```yaml
id: #558
status: COMPLETED
priority: HIGH
started_date: 2026-01-21
completed_date: 2026-01-24
spec_file: "docs/epics/EPIC-558-TAGCASTER-BATCHING.md"
objective: "Batch Farcaster hashtag casts into fewer ETS transactions with adaptive sizing, per-cast idempotency, and best-effort processing"
total_duration: "4 days"
pr: "#605"
pr_url: "https://github.com/ethereum-tag-service/ets/pull/605"
issues:
  - "#558.1: Contract - applyTagsForMany & applyTagsForManyBestEffort ✅"
  - "#558.1.1: Contract Hardening (fee accounting, admin role, record ownership) ✅"
  - "#558.1.2: Fee Policy Cleanup (remove legacy percentage system) ✅"
  - "#558.1.3: OZ Inspector Remediation (locked ETH, storage gaps, code quality) ✅"
  - "#558.1.4: Fat Events Migration (eliminate eth_calls in subgraph) ✅"
  - "#558.2: TagJob Store (Postgres) ✅"
  - "#558.3: FarcasterTagWorkflow Update (Enqueue Mode) ✅"
  - "#558.4: TagBatcherWorkflow Implementation ✅"
  - "#558.5: TxFinalizer Activity ✅"
  - "#558.6: Observability & Metrics ✅"
```

### EPIC_537: Gelato Web3 Functions Migration

```yaml
id: #537
status: SUSPENDED
priority: LOW
objective: "Replace custom Event Processor with Gelato Web3 Functions"
suspension_reason: "Continuing with Temporal Processor development instead"
note: "Sub-issues 537.1-537.4 ready but deferred. Pivot to Temporal was more practical."
```

---

### EPIC_544: Explorer UI Refactor - MVP-Plus with Subgraph Indexing

```yaml
id: #544
status: COMPLETED
completed_date: 2025-12-20
spec_file: "docs/issues/544-explorer-trading-integration.md"
objective: "Build scalable Explorer with proper subgraph indexing for TAG coin trading data"
outcome: "MVP complete. Subgraph indexing ClankerFactory + UniswapV4 events. Explorer UI connected."
```

_Full implementation details in [544-explorer-trading-integration.md](../issues/544-explorer-trading-integration.md) and [ARCHIVE.md](ARCHIVE.md)_

### INFRASTRUCTURE: Development & Testing Infrastructure

```yaml
section: INFRASTRUCTURE
status: IN_PROGRESS
priority: HIGH
objective: "Maintain robust development and testing infrastructure for reliable local development and staging environments"
```

#### SUB_INFRA_001: Fix Base Mainnet Fork Contract State Reading

```yaml
id: #INFRA.001
status: IN_PROGRESS
priority: CRITICAL
completion: 20
dependencies: []
discovered_date: 2025-11-14
problem_statement: |
  Hardhat 2 fork of Base Mainnet fails to read contract state with error:
  "No known hardfork for execution on historical block 38147000 (relative to fork
  block number 38147000) in chain with id 8453. The node was not configured with
  a hardfork activation history."

  This prevents local development testing with staging contracts, blocking ability
  to verify admin roles, read configuration values, or test contract interactions
  on forked mainnet state.

root_cause: |
  Hardhat 2 lacks Base Mainnet (chain ID 8453) hardfork configuration in its
  internal database. Base is an OP Stack L2 that launched in August 2023, after
  Hardhat 2's last major update. When executing eth_call operations on the fork,
  Hardhat cannot determine which EVM rules were active at the forked block.

solution_selected: "Migrate to Anvil (Foundry) for fork testing"
solution_rationale: |
  - Anvil works out-of-the-box with Base Mainnet (no configuration needed)
  - 10-15x faster than Hardhat for fork operations
  - Native OP Stack support (Base is built on OP Stack)
  - Compatible with existing viem-based test scripts
  - Industry standard for L2 fork testing

deliverables:
  - "✅ Identified root cause (Hardhat missing Base hardfork config)"
  - "✅ Researched solutions (Anvil, Hardhat config, downgrade options)"
  - "⬜ Install Foundry/Anvil toolchain"
  - "⬜ Create start-anvil-fork.sh script with staging mnemonic"
  - "⬜ Test contract state reads work correctly"
  - "⬜ Update documentation with Anvil instructions"
  - "⬜ Keep Hardhat 2 fork as fallback option"

current_workaround: |
  Hardhat 2 fork in packages/contracts/fork/ directory works for:
  - Correct staging mnemonic accounts (0x552a0fb4...)
  - Contract existence verification (bytecode present)
  - ETH balance checks and transfers
  But FAILS for contract state reads (platformFee, admin roles, etc.)

alternative_solutions_evaluated:
  - "Hardhat 2 custom chains config - Uncertain, requires hardfork research"
  - "Downgrade to Hardhat 2.19.4 - Works but not future-proof"
  - "Upgrade fork to Hardhat 3 - May still have Base issues"
  - "Mine block workaround - Hacky, doesn't address root cause"

implementation_plan:
  1. Install Foundry: "curl -L https://foundry.paradigm.xyz | bash && foundryup"
  2. Create scripts/start-anvil-fork.sh with proper configuration
  3. Test with existing test-fork-contracts.ts script
  4. Document usage in README
  5. Standardize on hybrid approach (Hardhat for compilation, Anvil for testing)

estimated: "1-2 hours"
actual: "TBD"

technical_notes:
  - "Fork currently at block 38147000 (includes staging deployment)"
  - "Staging contracts deployed around block 38146750"
  - "Using Infura RPC for Base Mainnet forking"
  - "Port 8545 for compatibility with Graph Node and frontend"

success_criteria:
  - "Can read contract state (platformFee, tagMinStringLength, etc.)"
  - "Can verify admin roles via hasRole() calls"
  - "Existing test scripts work without modification"
  - "Performance improvement over Hardhat fork"

references:
  - "Hardhat issue #5511 - exact same problem"
  - "Foundry Anvil docs: https://book.getfoundry.sh/anvil/"
  - "Base Network info: https://docs.base.org/docs/network-information/"
```

---

## NEXT_UP

```yaml
queue:
  - id: "Wagmi Build Cleanup"
    title: "Modernize contracts build - remove wagmi or fix Ignition integration"
    status: READY
    priority: MEDIUM
    estimated: "1-2 days"
    urgency: "Required before baseSepolia subgraph deploy"

  - id: "CLI Documentation"
    title: "Document CLI usage and publish to npm"
    status: READY
```

_Backlog items moved to [BACKLOG.md](BACKLOG.md)_

## TECHNICAL_DECISIONS

```yaml
decisions:
  - date: 2025-09-15
    decision: "CLI authentication strategy - private key only"
    rationale: "Removed mnemonic support for security and simplicity"
    impact: "Uses Hardhat's default test accounts for consistency"
    implementation: "CLI configured with account[6] private key for local development"

  - date: 2025-09-13
    decision: "Dual deployment export strategy"
    rationale: "Wagmi CLI doesn't support Ignition; created parallel exports for CLI while maintaining wagmi for existing packages"
    workaround: "generate-ignition-exports.ts bridges gap for CLI usage"
    future_solution: "Create Wagmi plugin for Ignition or migrate to unified deployment format"

  - date: 2025-08-13
    decision: "Address-based architecture over tokenIds"
    rationale: "Cleaner, more intuitive"

  - date: 2025-08-15
    decision: "Deterministic Zora integration"
    rationale: "Eliminated predict→create→update pattern"

  - date: 2025-08-19
    decision: "MockZoraFactory deployment ordering"
    rationale: "Deploy-time configuration over post-deployment updates"

  - date: 2025-08-22
    decision: "TypeScript Node16 module resolution"
    rationale: "Required for workspace package imports"
```

## COMMIT_LOG

```yaml
recent_commits:
  - date: 2025-11-11
    message: "investigate: Deep dive into Base Sepolia pool initialization and swap failures"
    impact: "Critical discovery - ETSToken v0.0.1 vs v0.1.0 mismatch requires contract re-deployment"
    findings: |
      - Updated TP + Subgraph to NEW Zora addresses (0xaF88...)
      - Removed obsolete initializeTagCoinPool activity (NEW factory auto-initializes)
      - Discovered ETSToken v0.0.1 lacks Zora config functions
      - Analyzed swap failure: NativeTransferFailed wrapped in WrappedError
      - Root cause: Coin not registered in hook's poolCoins mapping
      - Created update-zora-config.ts script (blocked by missing ABI functions)
    next_steps: "Full contract suite re-deployment with v0.1.0 ETSToken"
  - hash: b4a91b7a
    message: "feat(cli): Complete ETS CLI implementation with all management commands"
    date: 2025-09-15
    impact: "Full CLI tool for contract management - relayers, roles, tags, targets, testdata"
  - hash: d36214f7
    message: "Add test-driven MVP framework for TAG Coins integration"
  - hash: fac188b4
    message: "COMPLETE: Event Processor logging infrastructure + OpenZeppelin dependency fixes"
  - hash: 82890f67
    message: "WIP: Event Processor integration debugging - 95% complete"
  - hash: 49869e7f
    message: "WIP: Integration test refactoring session - viem migration + workspace deps"
  - hash: 5133945a
    message: "COMPLETE: Hardhat tasks refactoring for Zora tag coin integration"
```

## QUICK_REFERENCE

```yaml
key_files:
  cli_main: packages/ets-cli/src/index.ts
  cli_relayer: packages/ets-cli/src/commands/relayer.ts
  cli_tags: packages/ets-cli/src/commands/tags.ts
  cli_targets: packages/ets-cli/src/commands/targets.ts
  cli_testdata: packages/ets-cli/src/commands/testdata.ts
  event_processor_handler: apps/event-processor/src/handlers/targetEnrichmentHandler.ts
  integration_test: test/integration/target-enrichment-v2.test.ts
  mock_zora_factory: packages/contracts/contracts/mocks/MockZoraFactory.sol
  ets_token: packages/contracts/contracts/ETSToken.sol
  local_stack_script: scripts/start-local-stack.sh

key_values:
  local_chain_id: 31337
  sepolia_chain_id: 11155111
  base_chain_id: 8453
  target_id_example: "0x69a5fe4fa2fa74049994ec57811568d00cd5b677d8fb85360c47dd01b27ad324"
```

## Archived Epics

The following completed epics have been moved to ROADMAP-ARCHIVE.md (saving 1,096 lines):

- EPIC_538: Major Contracts Package Refactoring (COMPLETED 2025-09-15)
- EPIC_539: Temporal Processor Implementation (COMPLETED 2025-09-29)
- EPIC_540: Environment Configuration Consolidation (COMPLETED 2025-10-21)
- EPIC_541: Temporal Processor Cloud Deployment (COMPLETED 2025-11-05)
- EPIC_542: MVP Incentive Mechanisms (COMPLETED 2025-11-08)
- EPIC_543: The Graph Subgraph Refactor (COMPLETED 2025-11-08)

See `docs/roadmap/ARCHIVE.md` for full details.
