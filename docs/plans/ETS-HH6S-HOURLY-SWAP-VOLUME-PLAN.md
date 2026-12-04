# ETS-HH6S — Hourly TAG Coin Swap Volume Aggregation

**Bead:** `ets-hh6s`
**Status:** Planning
**Owners:** TBD (pilot to assign)
**Target environments:** local (Anvil 31337) → Base Sepolia (84532) → Base Mainnet (8453)

---

## 0. Project Framing (template fields)

- **Project:** ETS TAG Coin Hourly Swap Volume Aggregation
- **Users:** ETS Explorer, t4ag app, Tagcaster, protocol dashboards, subgraph consumers, and downstream partners that query `Tag.volumeEth` / `Platform.totalVolumeEth`.
- **Problem:** TAG coin trading volume is effectively unindexed today. The relevant subgraph fields (`Tag.volumeEth`, `Tag.tradeCount`, `Tag.lastTradeAt`, `Platform.totalVolumeEth`, `Platform.totalTradeCount`, `Platform.traderCount`) are disabled because:
  1. Direct subscription to Uniswap V4 `PoolManager.Swap` indexed **every** V4 swap chain-wide, producing a ~300-block subgraph sync lag.
  2. Per-swap on-chain relay (`reportSwap` per event) is unscalable on Base — 1 tx per swap is gas-prohibitive.
- **Constraints:**
  - Hourly cadence (configurable, default 3600s). MUST be idempotent, crash-safe, and replayable.
  - Gas budget: **< 0.001 ETH per hourly batch tx on Base mainnet** at median gas; target median **< 0.0003 ETH**.
  - Batch cap: **single tx per epoch, up to 2048 summaries**. Processor soft cap 2000 (headroom 2.5%). Exceeding the cap is a loud failure — no partial commits, no multi-tx epochs (see §3.1.1).
  - No silent data loss: missed/failed windows must be recovered from the last committed checkpoint. Unknown-pool swaps are treated as retryable failures (not silent drops) unless the subgraph has authoritatively confirmed the pool is non-ETS (see §2.3 subgraph-head gate).
  - No coupling to Farcaster / Tagcaster. Pure Layer-2 (core) concern.
  - Backward compatible with existing subgraph consumers (fields already exist; handler to be re-enabled).
- **Environment / stack:**
  - **Contract:** Solidity 0.8.12, Hardhat 3, Hardhat Ignition, OpenZeppelin AccessControl, UUPS proxy pattern.
  - **Processor:** TypeScript (Node 20.19.4), viem, Postgres (Drizzle ORM), existing job-queue + checkpoint infra in `apps/ets-core-processor`.
  - **Subgraph:** The Graph / AssemblyScript, Graph Studio (staging/prod), local graph-node for dev.
  - **Observability:** Prometheus on port 9091, Grafana (ETS Core Overview dashboard), Pino structured logs in `.stack/logs/ets-core-processor.log`.

---

## 1. Goals / Non-Goals

### 1.1 Goals (in-scope, launch-blocking)

1. **G1 — On-chain reporter contract.** Deploy a minimal `ETSSwapReporter` UUPS-upgradeable contract with `reportSwapBatch(SwapSummary[])`, guarded by `EVENT_PROCESSOR_ROLE`, emitting one `TagSwapReported` event per summary plus one `SwapBatchReported` epoch marker event.
2. **G2 — Off-chain hourly poller.** Add a supervised loop in `apps/ets-core-processor` that every hour:
   - Reads a block-range window [fromBlock, toBlock] aligned to epoch hour.
   - Calls `eth_getLogs` on the configured Uniswap V4 `PoolManager` for `Swap` events in that range.
   - Filters client-side against an in-memory set of known TAG pool IDs (sourced from the subgraph and/or contract state).
   - Aggregates volume per tag coin (ETH-denominated) and per direction (buy/sell).
   - Submits a single batched `reportSwapBatch` transaction.
   - Advances the checkpoint only after on-chain receipt `status === "success"`.
3. **G3 — Subgraph re-enablement.** Index `TagSwapReported` only (NOT `PoolManager.Swap`). Mapping writes **only monotonically additive** aggregates: `Tag.volumeEth`, `Tag.tradeCount`, `Tag.lastTradeAt`, `TagCoinMetrics.volumeTotalEth`, `TagCoinMetrics.buyCount`, `TagCoinMetrics.sellCount`, `TagCoinMetrics.tradeCount`, `TagCoinMetrics.lastTradeAt`, `TagCoinMetrics.firstTradeAt`, `Platform.totalVolumeEth`, `Platform.totalTradeCount`. Also writes one immutable `TagSwapEpoch` entity per (tag, epoch). **Rolling windows (`volume24hEth`, `trades24h`, `volume7dEth`) are computed by GraphQL consumers at query time from `TagSwapEpoch`** — the mapping does not update rolling fields because AssemblyScript has no deterministic "now - 24h" reference (see §3.3).
4. **G4 — Explorer read-through.** Existing Explorer queries against `volumeEth` / `tradeCount` start returning non-zero values with no UI code changes.
5. **G5 — No silent fallback.** Every failure path logs at `error`, increments a Prometheus counter, and surfaces to Grafana; the checkpoint is NEVER advanced past unreported data.
6. **G6 — Deployable to Base Sepolia and Base Mainnet** via Ignition module, with role grants scripted.

### 1.2 Non-Goals (explicitly deferred)

- Per-swap history records / order book view (deprecated `TagCoinSwap` entity stays commented out).
- Real-time swap tracking (< 1 minute).
- Price feeds, sqrtPrice history, candlestick data.
- Top-of-book depth / liquidity events.
- Fee reconciliation (already handled via `ClankerLpLocker.ClaimedRewards`).
- MEV / sandwich detection.
- Wallet-level trader leaderboards (`Platform.traderCount` from swap source is non-goal — keep disabled or backfill separately).

### 1.3 Explicit Trade-offs We Accept

- **Hourly latency** in dashboards. Acceptable because consumers query aggregates, not feeds.
- **Per-hour aggregate only.** If a TAG had 500 swaps in an hour, the subgraph records **one** `TagSwapReported` event for that TAG with summed volume, buy/sell counts, and trade count. Loss: we cannot reconstruct individual prices.
- **Subgraph is the authoritative poolId → tagId oracle.** The processor will not finalize an epoch until the subgraph has indexed `ClankerFactory.TokenCreated` events through at least `toBlock + SUBGRAPH_LAG_SAFETY`. If the subgraph is behind, the job defers (loud retry, no silent drop). This means new TAGs minted mid-epoch are captured in the correct epoch as long as the subgraph catches up before our retry budget expires.
- **Epoch deferral latency**: if the subgraph is lagging, a single epoch may be deferred up to `maxAttempts × backoff` (~1–2 hours). Under that, operator intervention is required. Acceptable because subgraph lag >1h is itself an operational incident.

---

## 2. Architecture

### 2.1 Component Diagram

```
┌────────────────────────────────────────────────────────────────────────┐
│                           Base (L2) chain                              │
│                                                                        │
│  Uniswap V4 PoolManager ─── emits Swap(id,...) for all V4 pools       │
│                                                                        │
│  ETSSwapReporter (NEW, UUPS proxy)                                    │
│    reportSwapBatch(SwapSummary[])  onlyEventProcessor                  │
│    emits: TagSwapReported, SwapBatchReported                           │
└────────────────────────────────────────────────────────────────────────┘
                           ▲ (1 tx / hour)
                           │                                              ┌──────────────┐
                           │                                              │  Graph Node  │
                           │                                              │              │
┌──────────────────────────┴─────────────────────────────────────────┐    │  Indexes:    │
│      apps/ets-core-processor  (hourly swap volume job loop)         │    │   TagSwap-   │
│                                                                     │    │   Reported   │
│  ┌──────────────┐   ┌────────────────┐   ┌──────────────────────┐   │    │   (new)      │
│  │ SwapVolume   │──▶│ Poller         │──▶│ Aggregator           │   │    │              │
│  │ Scheduler    │   │ (eth_getLogs)  │   │ (by poolId → tagId)  │   │    │   Updates:   │
│  │ (cron-ish)   │   └────────────────┘   └──────────┬───────────┘   │    │   Tag.       │
│  └──────────────┘   ▲                               │               │    │   volumeEth, │
│          │          │                               ▼               │    │   tradeCount,│
│          │          │         ┌─────────────────────────────────┐   │    │   Platform.  │
│          │          │         │ Reporter (viem writeContract)   │   │    │   totalVol-  │
│          │          │         │   wallet: ETS_PROCESSOR_KEY     │◀──┼────┤   umeEth     │
│          │          │         └────────────────┬────────────────┘   │    └──────────────┘
│          │          │                          │ receipt.success             ▲
│          │          │                          ▼                             │
│          │          │            ┌───────────────────────────────┐           │
│          │          └────────────┤ SwapVolumeCheckpointStore     │           │
│          │                       │  (Postgres, per-stream)       │           │
│          │                       │  streamId:                    │           │
│          │                       │  "ETSSwapReporter:hourly"     │           │
│          ▼                       └───────────────────────────────┘           │
│   Postgres jobs table                                                        │
│   (type="swap_volume_report",                                                │
│    id="swap-volume-report-<epochHour>")                                      │
└─────────────────────────────────────────────────────────────────────┘       │
                                                                              │
                               apps/data-api (subgraph)  ────────────────────┘
```

### 2.2 Components, Boundaries, Invariants

| Component | Responsibility | Boundary | Invariants |
|---|---|---|---|
| `ETSSwapReporter` (contract) | Emit canonical `TagSwapReported` events. | Stateless aside from `epochHour` monotonic guard. No token logic, no accounting. | **I1:** `epochHour` strictly increases per successful call; reverts on replay. **I2:** Only `EVENT_PROCESSOR_ROLE` may call `reportSwapBatch`. **I3:** Empty batch is rejected (`EmptyBatch()` revert). |
| `SwapVolumeScheduler` (processor) | Enqueue `swap_volume_report` jobs at epoch-hour boundaries. | Owns the cron tick. Never does RPC or writes. | **I4:** Job ID is deterministic: `swap-volume-report-<epochHour>`. Duplicate enqueue is idempotent via `ON CONFLICT DO NOTHING`. |
| `SwapVolumeJobHandler` (processor) | Execute full pipeline for one epoch hour. | Owns Poller → Aggregator → Reporter. Holds the processor-wallet mutex via existing wallet pool. | **I5:** Checkpoint advances ONLY after `reportSwapBatch` receipt `status="success"`. **I6:** On any step failure, job is marked `failed` with backoff; `recoverStuckJobs()` at startup re-queues. |
| `UniswapV4SwapPoller` (processor) | Fetch `Swap` logs for [fromBlock, toBlock]. | Stateless; retries chunked via `eventScanner.ts`. | **I7:** Returns a complete set or throws; no partial results. |
| `TagPoolRegistry` (processor) | In-memory map `poolId → {tagId, coinAddress, tagIsCurrency0}`. | Built from subgraph GraphQL `tags(where: {poolId_not: null})` query at job start and on-demand for unseen poolIds. **No contract-read fallback** (ETSToken has no `getPoolId` view; the subgraph is the canonical source). | **I8a:** Registry is rebuilt fresh at each job start — no TTL caching across jobs. **I8b:** If the subgraph-head gate (see `SubgraphHeadGate`) is satisfied and a poolId is still unknown to the registry after an on-demand subgraph query, the pool is authoritatively non-ETS → safe to drop. **I8c:** If the gate is NOT satisfied, the entire epoch defers (no swaps dropped). |
| `SubgraphHeadGate` (processor) | Verify subgraph has indexed past `toBlock + SUBGRAPH_LAG_SAFETY` before aggregating. | Queries `_meta { block { number } }` on the ETS subgraph. Defaults: `SUBGRAPH_LAG_SAFETY=5 blocks`. | **I8d:** If `subgraph.head < toBlock + SUBGRAPH_LAG_SAFETY`, the job fails with `SubgraphLagging` — checkpoint NOT advanced, retried next tick. Never silent. |
| `SwapAggregator` (processor) | Reduce swaps → `SwapSummary[]`. Sorts summaries by ascending `tagId` (required by contract). | Pure function, unit-testable, no IO. | **I9:** `sum(amountEthByTag) === sum(amountEth allSwaps)` within 1 wei rounding. `tradeCount == buyCount + sellCount` per summary. Output is sorted ascending by tagId with no duplicates. |
| `SwapReporter` (processor) | Build + sign + send `reportSwapBatch` tx. Before sending, reads `reporter.lastEpochHour()` and short-circuits if the epoch is already committed on-chain. | Uses existing `walletPool` + `executeWithRetry` (nonce retry). Enforces soft cap `SWAP_VOLUME_MAX_BATCH_SIZE` (default 2000). | **I10a:** Single tx per epoch — no batch splitting. Summaries > soft cap → throw `BatchSizeExceeded`, job fails loud. **I10b:** If on-chain `lastEpochHour >= epochHour` at pre-flight, skip the tx and treat epoch as already committed (prevents receipt-ambiguity deadlocks). |
| `SwapVolumeCheckpointStore` (processor) | Persist `{streamId, lastProcessedBlock, lastEpochHour, toBlockHash, chainId, reporterAddress, version}`. | Postgres table `swap_volume_checkpoints` (new). Uses optimistic concurrency. | **I11a:** Version is monotonically increasing; concurrent writers resolved via conditional update. **I11b:** On job start, re-read the hash of `lastProcessedBlock` from chain; if it differs from stored `toBlockHash`, a deep reorg has occurred → rewind checkpoint by `REORG_REWIND_BLOCKS` (default 64) and fail job loud. |
| Subgraph `ETSSwapReporter` mapping | Handle `TagSwapReported`, `SwapBatchReported`. | Pure subgraph AssemblyScript handler. | **I12a:** Tag aggregates are additive-only; no backfill / reprocess. **I12b:** One immutable `TagSwapEpoch` entity per (`tagId`, `epochHour`). If an entity already exists (should never happen; contract guarantees monotonicity), `log.warning` and skip — never double-apply. |

### 2.3 Data Flow (one epoch hour)

```
t=HH:00:00 UTC (epoch boundary)
  │
  ├─ SwapVolumeScheduler.tick()
  │    derives epochHour = floor(now / 3600)
  │    enqueues job: {
  │      type:    "swap_volume_report",
  │      id:      "swap-volume-report-<epochHour>",
  │      payload: { epochHour }
  │    }
  │
  ├─ SwapVolumeJobHandler.claim(job)
  │    1. loadCheckpoint() → { lastProcessedBlock, toBlockHash, lastEpochHour }
  │    2. verifyCheckpointIntegrity():
  │         // Deep-reorg detection (I11b)
  │         currentHash = publicClient.getBlock(lastProcessedBlock).hash
  │         if currentHash !== checkpoint.toBlockHash:
  │           rewindCheckpoint(REORG_REWIND_BLOCKS=64)
  │           throw ReorgDetected   // job fails, retry from rewound position
  │    3. resolveBlockRange(epochHour, checkpoint):
  │         fromBlock = checkpoint.lastProcessedBlock + 1
  │         epochBoundaryBlock = blockAtOrBefore(epochHour * 3600)
  │         finalizedBlock     = latestBlock - REORG_SAFETY_BLOCKS   // default 12 Base, 0 local
  │         toBlock            = min(epochBoundaryBlock, finalizedBlock)
  │         if toBlock < fromBlock:
  │           throw EpochNotYetFinalized   // job fails, retries on next tick
  │    4. pre-flight idempotency check (I10b):
  │         onchainLastEpoch = reporter.lastEpochHour()
  │         if onchainLastEpoch >= epochHour:
  │           // prior attempt succeeded on-chain; receipt was lost.
  │           // Capture the contract's view and advance checkpoint cleanly.
  │           metric: swap_volume_receipt_ambiguity_recovered_total += 1
  │           checkpoint.save({ lastProcessedBlock: toBlock,
  │                             toBlockHash: blockHash(toBlock),
  │                             lastEpochHour: epochHour, version: v+1 })
  │           return success
  │    5. subgraphHeadGate (I8d):
  │         subgraphHead = subgraph._meta.block.number
  │         if subgraphHead < toBlock + SUBGRAPH_LAG_SAFETY:
  │           throw SubgraphLagging   // job fails, retried until subgraph catches up
  │    6. registry = tagPoolRegistry.rebuild()   // fresh subgraph query every job
  │    7. logs = poller.fetchSwapLogs(fromBlock, toBlock, chunkSize=2000)
  │    8. tagSwaps = []
  │       for log in logs:
  │         entry = registry.get(log.poolId)
  │         if !entry:
  │           // authoritatively check subgraph once more (race: TAG minted at toBlock)
  │           entry = registry.onDemandLookup(log.poolId)  // single GraphQL query
  │         if entry:
  │           tagSwaps.push({ ...log, tagId: entry.tagId, tagIsCurrency0: entry.tagIsCurrency0 })
  │         else:
  │           // subgraph-head gate guarantees this poolId is non-ETS
  │           metric: swap_volume_swaps_dropped_total{reason="non_ets_pool"} += 1
  │    9. summaries = aggregator.aggregate(tagSwaps)   // sorted asc by tagId, deduplicated
  │   10. assert summaries.length <= SWAP_VOLUME_MAX_BATCH_SIZE (default 2000)
  │        else throw BatchSizeExceeded
  │   11. if summaries.length === 0:
  │         checkpoint.save({ lastProcessedBlock: toBlock,
  │                           toBlockHash: blockHash(toBlock),
  │                           lastEpochHour: epochHour, version: v+1 })
  │         metric: swap_volume_empty_epochs_total += 1
  │         return success
  │   12. receipt = reporter.reportSwapBatch(epochHour, summaries)
  │   13. if receipt.status === "success":
  │         checkpoint.save({ lastProcessedBlock: toBlock,
  │                           toBlockHash: blockHash(toBlock),
  │                           lastEpochHour: epochHour, version: v+1 })
  │         metric: swap_volume_batches_reported_total{status="success"} += 1
  │         log: info "reportSwapBatch success" { txHash, gasUsed }
  │       else:
  │         throw ReportTxReverted   // job fails, retried; step 4 will recover if replay succeeds
  │
  └─ Subgraph indexes TagSwapReported events on next block
       For each TagSwapReported:
         Tag.volumeEth            += amountEth
         Tag.tradeCount           += tradeCount
         Tag.lastTradeAt           = max(Tag.lastTradeAt, block.timestamp)
         TagCoinMetrics.volumeTotalEth += amountEth
         TagCoinMetrics.tradeCount     += tradeCount
         TagCoinMetrics.buyCount       += buyCount
         TagCoinMetrics.sellCount      += sellCount
         TagCoinMetrics.firstTradeAt   = firstTradeAt ?? block.timestamp
         TagCoinMetrics.lastTradeAt    = block.timestamp
         Platform.totalVolumeEth  += amountEth
         Platform.totalTradeCount += tradeCount
         new TagSwapEpoch(id=tagId-epochHour) { tag, epochHour, volumeEth, buy/sell/tradeCount, block, tx }

       Rolling-window fields (volume24hEth, trades24h, volume7dEth) are NOT written by the mapping
       — consumers derive them from TagSwapEpoch at query time (see §3.3).
```

---

## 3. Data Model / Schemas

### 3.1 Contract: `ETSSwapReporter.sol`

Location: `packages/contracts/contracts/ETSSwapReporter.sol`

```solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.12;

import { Initializable } from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import { UUPSUpgradeable } from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import { IETSAccessControls } from "./interfaces/IETSAccessControls.sol";

contract ETSSwapReporter is Initializable, UUPSUpgradeable {
    /// Maximum summaries per batch. Bound by calldata + loop gas. Must fit in one Base block.
    uint256 public constant MAX_BATCH_SIZE = 2048;

    /// @custom:storage-location erc7201:ets.swapreporter.main
    struct SwapReporterStorage {
        IETSAccessControls accessControls;
        uint48 lastEpochHour; // strictly monotonic, unix-hour-since-epoch
        uint32 version;       // bump on storage layout change
    }

    // bytes32(uint256(keccak256("ets.swapreporter.main")) - 1) & ~bytes32(uint256(0xff))
    bytes32 private constant _SLOT =
        0x7e72f6d7cf3f8e5b2ba7c0ef3a8f2c1c84a3b6c9b1c2d3e4f5a6b7c8d9e0f100;

    /// Per-TAG swap summary for a single reporter epoch.
    struct SwapSummary {
        uint256 tagId;        // sequential tag ID (matches subgraph Tag.id)
        uint128 volumeEthWei; // absolute ETH-side volume summed over window (wei)
        uint64  buyCount;     // number of buys (user receives TAG)
        uint64  sellCount;    // number of sells
        uint64  tradeCount;   // MUST == buyCount + sellCount (contract verifies)
    }

    event TagSwapReported(
        uint256 indexed tagId,
        uint48  indexed epochHour,
        uint128 volumeEthWei,
        uint64  buyCount,
        uint64  sellCount,
        uint64  tradeCount
    );

    event SwapBatchReported(
        uint48  indexed epochHour,
        uint32  batchSize,
        uint128 totalVolumeEthWei,
        uint64  totalTradeCount
    );

    error AccessDenied(address caller);
    error AddressCannotBeZero();
    error EmptyBatch();
    error BatchTooLarge(uint256 size, uint256 maxSize);
    error NonMonotonicEpoch(uint48 given, uint48 last);
    error ZeroTagId();
    error UnsortedOrDuplicateTagIds(uint256 prev, uint256 current);
    error InconsistentCounts(uint256 tagId, uint64 buyCount, uint64 sellCount, uint64 tradeCount);

    modifier onlyEventProcessor() {
        if (!_storage().accessControls.isEventProcessor(msg.sender)) revert AccessDenied(msg.sender);
        _;
    }

    modifier onlyAdmin() {
        if (!_storage().accessControls.isAdmin(msg.sender)) revert AccessDenied(msg.sender);
        _;
    }

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(address accessControls_) public initializer {
        if (accessControls_ == address(0)) revert AddressCannotBeZero();
        __UUPSUpgradeable_init();
        _storage().accessControls = IETSAccessControls(accessControls_);
    }

    function reportSwapBatch(uint48 epochHour, SwapSummary[] calldata summaries)
        external
        onlyEventProcessor
    {
        uint256 n = summaries.length;
        if (n == 0) revert EmptyBatch();
        if (n > MAX_BATCH_SIZE) revert BatchTooLarge(n, MAX_BATCH_SIZE);

        SwapReporterStorage storage s = _storage();
        if (epochHour <= s.lastEpochHour) revert NonMonotonicEpoch(epochHour, s.lastEpochHour);

        uint128 totalVolume;
        uint64  totalTrades;
        uint256 prevTagId;  // summaries must be strictly ascending by tagId

        for (uint256 i = 0; i < n; i++) {
            SwapSummary calldata x = summaries[i];

            if (x.tagId == 0) revert ZeroTagId();
            if (i > 0 && x.tagId <= prevTagId) {
                revert UnsortedOrDuplicateTagIds(prevTagId, x.tagId);
            }
            // tradeCount MUST equal buyCount + sellCount (fits in uint64 by construction in aggregator)
            if (uint256(x.tradeCount) != uint256(x.buyCount) + uint256(x.sellCount)) {
                revert InconsistentCounts(x.tagId, x.buyCount, x.sellCount, x.tradeCount);
            }

            emit TagSwapReported(
                x.tagId, epochHour, x.volumeEthWei, x.buyCount, x.sellCount, x.tradeCount
            );
            totalVolume += x.volumeEthWei;
            totalTrades += x.tradeCount;
            prevTagId = x.tagId;
        }

        s.lastEpochHour = epochHour;
        emit SwapBatchReported(epochHour, uint32(n), totalVolume, totalTrades);
    }

    function lastEpochHour() external view returns (uint48) { return _storage().lastEpochHour; }

    function _authorizeUpgrade(address) internal override onlyAdmin {}

    function _storage() private pure returns (SwapReporterStorage storage s) {
        bytes32 slot = _SLOT;
        assembly { s.slot := slot }
    }
}
```

**Notes:**
- Uses ERC-7201 namespaced storage to avoid future upgrade collisions.
- `uint48` epochHour is enough until the year ~10 million.
- `_disableInitializers()` in the constructor matches the ETS upgradeable hardening pattern (see `ETSAccessControls` / `ETSTarget`).
- Summaries must be supplied sorted strictly ascending by `tagId`, with no duplicates. The aggregator is responsible for this invariant; the contract enforces it as cheap O(n) verification.
- `tradeCount` is verified against `buyCount + sellCount` on-chain. The redundant field is kept for subgraph simplicity but the contract will not accept inconsistent data.

#### 3.1.1 Batch strategy (single-tx-per-epoch)

**Chosen strategy: one tx per epoch, up to 2048 summaries.**

- On-chain hard cap: `MAX_BATCH_SIZE = 2048` (public constant). Reverts `BatchTooLarge` above this.
- Processor soft cap: `SWAP_VOLUME_MAX_BATCH_SIZE = 2000` (env-configurable). Exceeding this throws `BatchSizeExceeded` in the processor before submission — job fails loud, alert fires, operator response required.
- **No multi-tx splitting.** Strict epoch monotonicity in the contract makes same-epoch multi-commit impossible, and retries post-partial-commit become ambiguous. The design explicitly trades breadth for unambiguous replay semantics.
- Aggregator collapses to **one summary per TAG per epoch**. Batch size = distinct traded TAGs per hour. Expected launch volume: 100–200 TAGs. 2048 provides >10× headroom.

**If we ever need more than 2048 per epoch** (years away at current pace), the v2 upgrade introduces multi-part commits: `reportSwapBatch(epochHour, partIndex, partCount, bool final, SwapSummary[])` with per-part idempotency keys stored in contract state. That's explicitly out of scope for this plan.

**Gas sanity check:** emit cost per `TagSwapReported` ≈ 2,500 gas (5 indexed topics + 32 bytes data packed). 2048 × 2,500 = ~5.1M gas + ~300K overhead → well under Base's 30M block gas limit. ets-hh6s.1 must produce a gas report at batch sizes 100 / 800 / 2048 to validate. Alert `TagSwapGasAnomaly` fires if p95 gas/tx exceeds 6M.

### 3.2 Postgres Schema Additions

Location: `apps/ets-core-processor/src/db/schema.ts` (additive migration).

```typescript
export const swapVolumeCheckpoints = pgTable(
  "swap_volume_checkpoints",
  {
    streamId: text("stream_id").primaryKey(), // e.g. "ETSSwapReporter:hourly"
    lastProcessedBlock: bigint("last_processed_block", { mode: "bigint" }).notNull(),
    toBlockHash: text("to_block_hash").notNull(),     // 0x-prefixed hex; used for deep-reorg detection (I11b)
    lastEpochHour: integer("last_epoch_hour").notNull(),
    chainId: integer("chain_id").notNull(),
    reporterAddress: text("reporter_address").notNull(),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
    workerId: text("worker_id"),
  },
);
```

Also reuse existing `jobs` table with new job type:
- `type = "swap_volume_report"`
- `id = "swap-volume-report-<epochHour>"` (deterministic)
- `payload = { epochHour: number, hint?: { fromBlock: string, toBlock: string } }`
- `maxAttempts = 10` (hourly job can tolerate longer retries without data loss)

### 3.3 Subgraph Schema Changes

Location: `apps/data-api/schema.graphql`.

**Re-enable, written additively by mapping:**
- `Tag.volumeEth`, `Tag.tradeCount`, `Tag.lastTradeAt`
- `TagCoinMetrics.volumeTotalEth`, `TagCoinMetrics.buyCount`, `TagCoinMetrics.sellCount`, `TagCoinMetrics.tradeCount`, `TagCoinMetrics.lastTradeAt`, `TagCoinMetrics.firstTradeAt`, `TagCoinMetrics.lastUpdated`
- `Platform.totalVolumeEth`, `Platform.totalTradeCount`

**Do NOT write from mapping** (rolling windows, computed at query time — see below):
- `TagCoinMetrics.volume24hEth`, `TagCoinMetrics.volume7dEth`, `TagCoinMetrics.trades24h`
- `TagCoinMetrics.price24hAgo`, `TagCoinMetrics.price7dAgo` (no price data in this architecture)

**Rationale:** AssemblyScript has no deterministic "now" reference — it only sees `block.timestamp` of the event being processed. A rolling-window update would require either (a) scanning all `TagSwapEpoch` entities on every event (O(n) per event, unbounded sync cost) or (b) a secondary clock event that's not emitted by our contract. Both are worse than computing at query time.

**Query-time derivation** (documented for consumers):
```graphql
# volume24hEth for a tag
{ tagSwapEpochs(where: { tag: $tagId, epochHour_gte: $epochNowMinus24 }) {
    volumeEth tradeCount } }
```

**Add** a new entity (immutable, one per tag per epoch):

```graphql
type TagSwapEpoch @entity(immutable: true) {
  "Composite ID: tagId-epochHour"
  id: ID!
  tag: Tag!
  epochHour: BigInt!
  volumeEth: BigDecimal!
  buyCount: BigInt!
  sellCount: BigInt!
  tradeCount: BigInt!
  blockNumber: BigInt!
  blockTimestamp: BigInt!
  txHash: Bytes!
}
```

**Add** `subgraph.yaml` data source for `ETSSwapReporter` (replacing the commented `UniswapV4PoolManager` block). Start block = deployment block of reporter contract.

**Mark as deprecated in schema (not written, retained for field-compat):**
- `User.tradeCount`, `User.tradeVolumeEth` — require per-swap data; keep at default `0` with GraphQL deprecation notice.
- `Platform.traderCount` — same; keep at default `0`.

**Do NOT re-enable** `TagCoinSwap` entity — architecture does not produce per-swap records.

**Handler guard rails (I12):**
- If `Tag.load(tagId)` returns null: `log.warning`, skip all writes, do NOT halt the subgraph.
- If `TagSwapEpoch` for `{tagId}-{epochHour}` already exists: `log.warning` and skip (contract monotonicity makes this impossible; the check is belt-and-suspenders).

### 3.4 Deployments registry

Add `etsSwapReporter` to `packages/contracts/src/deployments.ts` for every network. Generated by `scripts/build/generate-ignition-exports.ts` after Ignition deploy.

---

## 4. Security & Privacy Model

### 4.1 Threat Model

| # | Threat | Impact | Mitigation |
|---|---|---|---|
| T1 | Unauthorized caller invokes `reportSwapBatch` and writes garbage volume | Dashboards show false volume; loss of trust | `onlyEventProcessor` modifier; `EVENT_PROCESSOR_ROLE` granted to processor pool wallets only |
| T2 | Replay attack (processor retries after success) | Double-counted volume | Strict `epochHour` monotonicity in contract; deterministic job IDs in queue (`ON CONFLICT DO NOTHING`); checkpoint advanced only after receipt success |
| T3 | Chain reorg moves swap events in the window | Volume undercount or duplicate counting | `toBlock = min(epochBoundaryBlock, latestBlock - REORG_SAFETY_BLOCKS)` (default 12 on Base, 0 on local Hardhat). Store `toBlockHash` in checkpoint; on next job start, verify the hash still matches — if not, rewind `REORG_REWIND_BLOCKS` (default 64) and fail loud so operator can confirm. |
| T4 | Compromised `ETS_PROCESSOR_KEY` | Attacker can emit arbitrary volume events | Role scoped: `EVENT_PROCESSOR_ROLE` cannot upgrade contract, cannot change access controls. Admin can revoke role within 1 block. No funds at risk (reporter holds no balance). |
| T5 | RPC provider serves incomplete logs | Missed swaps silently dropped | Primary + fallback RPC (`createFallbackTransport`). If log-count from primary and fallback disagree beyond tolerance for a chunk, **fail loud** (reject window). |
| T6 | Subgraph hasn't indexed a freshly-minted TAG's `TokenCreated` → poolId unknown during our epoch | Missed volume for first-hour-traded TAGs | Subgraph-head gate: processor blocks epoch finalization until `subgraph.head >= toBlock + SUBGRAPH_LAG_SAFETY` (default 5 blocks). If gate fails, job defers (no silent drop). ETSToken has no `getPoolId` view, so subgraph is the single authoritative oracle — accepted as design trade-off. |
| T6b | Subgraph halt leaves processor indefinitely deferred | No volume reported until subgraph recovers | Alert `TagSwapSubgraphLaggingHigh` fires at 2h of deferrals. Kill-switch: if subgraph is unrecoverable, operator can set `SWAP_VOLUME_BYPASS_SUBGRAPH_GATE=true` (emergency flag, logged loudly, drops unknown-pool swaps with alert) — documented in runbook as last resort. |
| T7 | Large batch DOS (malicious `EVENT_PROCESSOR` key tries to brick reporter by looping) | Reporter gas exhaustion | Contract hard cap `summaries.length <= 2048`; processor soft cap 800 |
| T8 | Secret leak in logs (private key, env vars) | Key compromise | Existing Pino redaction config enforced; unit test asserts `ETS_PROCESSOR_KEY` never appears in logs |
| T9 | Accidental mainnet deploy from dev branch | Wrong address in `deployments.ts`; explorer breakage | Deploy gated by `HARDHAT_NETWORK` env var + Ignition parameter file per chain (existing pattern) |
| T10 | Subgraph handler crashes on malformed event (zero tagId) | Subgraph halt | Contract reverts on `tagId == 0`, inconsistent counts, and unsorted/duplicate tagIds. Handler also `log.warning` + early return on missing `Tag.load(tagId)` |
| T11 | Tx succeeds on-chain but processor loses receipt (RPC timeout, process killed after broadcast) | Retry hits `NonMonotonicEpoch`, job stalls forever | Pre-flight check: before every attempt, read `reporter.lastEpochHour()`. If `>= job.epochHour`, treat as already committed: update checkpoint from on-chain state and exit success. Metric `swap_volume_receipt_ambiguity_recovered_total` makes this visible. |

### 4.2 Secrets Handling

- `ETS_PROCESSOR_KEY` sourced from `.env.local` locally, from Fly.io secrets in staging/prod. Never in git.
- New env: `ETS_SWAP_REPORTER_ENABLED` (boolean, default `false` to gate rollout).
- No additional keys introduced. Reuses existing processor wallet pool (positions 10-12).

### 4.3 Privacy

- No PII. Event contains only `tagId`, `epochHour`, ETH volume, counts. Aggregate-only; per-user trade data is explicitly **not** produced.
- Raw swap logs touched only in processor memory for < 1 min per epoch; never persisted.

---

## 5. Performance Targets

All numbers are median under normal Base mainnet load, with Alchemy PAYG.

| Metric | Target | Hard ceiling |
|---|---|---|
| **Gas per `reportSwapBatch` tx** (100 summaries) | ≤ 800,000 gas | ≤ 2,000,000 gas |
| **Gas per `reportSwapBatch` tx** (2048 summaries, hard cap) | ≤ 5,500,000 gas | ≤ 8,000,000 gas |
| **Tx cost at 0.05 gwei Base gas, 100 summaries** | ≤ 0.00005 ETH | ≤ 0.0001 ETH |
| **Tx cost at worst-case 0.5 gwei, 2048 summaries** | ≤ 0.0028 ETH | ≤ 0.004 ETH (alert fires above 0.001 ETH for typical batches) |
| **Poller wall-time per hour** | ≤ 30 s for ~1 hour of Base blocks (~1800 blocks) | ≤ 2 min |
| **`eth_getLogs` chunk size** | 2000 blocks | 5000 blocks |
| **Subgraph-head gate latency** (subgraph lag check) | < 1 s per job | < 5 s |
| **Job end-to-end latency** (scheduler tick → subgraph indexed) | ≤ 5 min after epoch boundary | ≤ 15 min |
| **Subgraph handler cost per `TagSwapReported`** | ≤ 5 ms per event | ≤ 20 ms |
| **Memory in processor during batch aggregation** | ≤ 50 MB per epoch | ≤ 200 MB |
| **TagPoolRegistry size** | ≤ 10,000 entries | ≤ 100,000 (then paginate the subgraph query) |

Throughput: handler designed for **up to 10,000 V4 swaps per hour chain-wide** (Base produces ~1800 blocks/hour; P90 Swap density). Filtering to TAG pools reduces to ≤ 200 relevant swaps/hour in foreseeable launch state.

### 5.1 Instrumentation Plan

Prometheus metrics exposed on `:9091/metrics`:

| Metric | Type | Labels | Purpose |
|---|---|---|---|
| `swap_volume_scheduler_ticks_total` | counter | — | confirms scheduler heartbeat |
| `swap_volume_jobs_total` | counter | `status` = `enqueued|completed|failed|dead` | job health |
| `swap_volume_job_duration_seconds` | histogram | `phase` = `poll|aggregate|report|checkpoint` | step-level timing |
| `swap_volume_logs_fetched_total` | counter | `chunk_result` = `success|empty|error` | RPC health |
| `swap_volume_swaps_dropped_total` | counter | `reason` = `unknown_pool|missing_coin_address|bad_currency` | data quality signal |
| `swap_volume_tag_pool_registry_entries` | gauge | — | registry size |
| `swap_volume_tag_pool_registry_refreshes_total` | counter | `source` = `subgraph|contract` | cache health |
| `swap_volume_batches_reported_total` | counter | `status` = `success|failed|reverted` | tx outcome |
| `swap_volume_report_gas_wei` | histogram | — | gas budgeting |
| `swap_volume_summaries_per_batch` | histogram | — | batch sizing |
| `swap_volume_checkpoint_lag_seconds` | gauge | — | (now - lastEpochHour*3600); alerts at > 5400s |
| `swap_volume_rpc_fallback_used_total` | counter | — | primary-RPC-degraded signal |
| `swap_volume_subgraph_head_lag_blocks` | gauge | — | `toBlock - subgraph.head`; positive means subgraph is behind |
| `swap_volume_subgraph_gate_deferrals_total` | counter | — | counts epochs that failed the subgraph-head gate |
| `swap_volume_receipt_ambiguity_recovered_total` | counter | — | pre-flight detected on-chain success after lost receipt |
| `swap_volume_reorg_detected_total` | counter | `depth` = `shallow\|deep` | checkpoint hash mismatch at job start |
| `swap_volume_on_demand_pool_lookups_total` | counter | `result` = `resolved\|not_found` | registry miss that fell through to single-pool subgraph query |

Grafana: add one dashboard **"TAG Swap Reporter"** with:
- Checkpoint lag (SLO line at 1h 15m)
- Jobs completed vs failed (stacked bar)
- Gas used per tx
- Summaries per batch
- Swaps dropped (by reason)

Alerts (Prometheus Alertmanager):
- `TagSwapCheckpointLagHigh`: `swap_volume_checkpoint_lag_seconds > 5400` for 15m → page
- `TagSwapReportFailing`: `increase(swap_volume_batches_reported_total{status="failed"}[1h]) > 3` → page
- `TagSwapGasAnomaly`: `histogram_quantile(0.95, swap_volume_report_gas_wei) > 6_000_000` for 2h → warn
- `TagSwapSubgraphLaggingHigh`: `increase(swap_volume_subgraph_gate_deferrals_total[2h]) > 1` AND `swap_volume_subgraph_head_lag_blocks > 300` → page (subgraph catastrophically behind)
- `TagSwapReorgDetected`: `increase(swap_volume_reorg_detected_total{depth="deep"}[6h]) > 0` → page (manual verification required)
- `TagSwapReceiptAmbiguityRecovered`: `increase(swap_volume_receipt_ambiguity_recovered_total[24h]) > 2` → warn (infra issue worth investigating)

### 5.2 Structured Logging

Every log line includes at minimum: `jobId`, `epochHour`, `fromBlock`, `toBlock`, `phase`, `tagId?`, `txHash?`.

Mandatory log events:
- `info` "scheduler tick" on each fire
- `info` "job claimed" when processor picks up job
- `info` "block range resolved" with from/to/latestBlock/safetyMargin
- `info` "logs fetched" with count
- `warn` "swap dropped" with reason + poolId + txHash
- `info` "aggregation complete" with summaryCount + totalVolumeEth
- `info` "reportSwapBatch submitted" with txHash + gasEstimate
- `info` "reportSwapBatch success" with txHash + gasUsed + blockNumber
- `error` "reportSwapBatch failed" with error + attempt
- `info` "checkpoint advanced" with old → new
- `warn` "empty epoch" when no TAG swaps observed

---

## 6. Error Handling, Retries, and No-Silent-Fallback Philosophy

### 6.1 Core rule

> **The checkpoint is the single source of truth for what has been reported. It advances ONLY after the on-chain receipt is confirmed successful. Anything else is a failure that must retry until maxAttempts, then go to `dead` and surface to humans.**

### 6.2 Failure Matrix

| Failure point | Action | Silent? |
|---|---|---|
| Scheduler can't reach DB | Supervisor restarts with backoff; metric `scheduler_errors_total` | No |
| `eth_getLogs` RPC error | `eventScanner` retries each chunk up to 3× exponential; whole job fails if chunk exhausted | No — error metric + log |
| Primary RPC returns truncated logs | Cross-check log count with fallback RPC for sampled chunks; fail loud on mismatch > 1% | No |
| Fallback RPC also down | Job fails; next hourly tick retries; alert fires on `TagSwapCheckpointLagHigh` | No |
| Deep reorg detected at job start (checkpoint `toBlockHash` ≠ current block hash at `lastProcessedBlock`) | Rewind checkpoint by `REORG_REWIND_BLOCKS` (64); throw `ReorgDetected`; job fails loud; `swap_volume_reorg_detected_total{depth="deep"}` → page | No |
| TagPoolRegistry subgraph query fails at job start | Job fails immediately with `RegistryUnavailable`; retried next tick; metric `swap_volume_tag_pool_registry_refreshes_total{source="subgraph",status="error"}` | No — **no contract-read fallback** (ETSToken has no `getPoolId` view; subgraph is the single source of truth) |
| Subgraph-head gate fails (`subgraph.head < toBlock + SUBGRAPH_LAG_SAFETY`) | Job throws `SubgraphLagging`; checkpoint NOT advanced; retried next tick; `swap_volume_subgraph_gate_deferrals_total` increments | No — alert `TagSwapSubgraphLaggingHigh` at 2h |
| Unknown poolId in swap log, on-demand subgraph lookup confirms non-ETS | Drop swap + increment `swap_volume_swaps_dropped_total{reason="non_ets_pool"}` + `debug` log. Job proceeds (gate guarantees this is safe). | Observable: count in dashboard; alert if `> 5%` of fetched swaps dropped in 24h |
| Unknown poolId, on-demand lookup returns a TAG (registry was stale) | Add to registry, include in aggregation, continue. `swap_volume_on_demand_pool_lookups_total{result="resolved"}++` | No |
| Aggregator produces batch > `SWAP_VOLUME_MAX_BATCH_SIZE` | Processor throws `BatchSizeExceeded` before tx submit; job fails; alert fires; operator bumps config or investigates TAG growth | No |
| Aggregator output fails invariant check (not sorted, duplicate tagId, or `tradeCount != buyCount+sellCount`) | Throw in processor before submit; job fails; bug | No |
| `reportSwapBatch` simulation reverts | Job fails; structured log includes decoded revert reason (incl. custom error name) | No |
| `reportSwapBatch` tx reverts on-chain | Job fails; retried next attempt; do NOT advance checkpoint | No |
| Tx broadcast succeeded on-chain but receipt lost (RPC timeout, process crashed) | Next attempt reads `reporter.lastEpochHour()`; if `>= epochHour`, checkpoint advances from on-chain state; `swap_volume_receipt_ambiguity_recovered_total++` | No — alert fires if recovery happens often |
| Reorg between simulate and send (shallow) | `executeWithRetry` retries with fresh nonce; if receipt eventually confirms success, proceed | No — diff-nonce log |
| Job attempts exhausted (`dead`) | Page on-call; checkpoint does not advance; operator follows runbook (inspect `error`, fix root cause, reset job, or rewind checkpoint) | No — on-call sees dead-letter job |
| Subgraph halt on handler error | Contract enforces `tagId != 0`, monotonic epoch, consistent counts, sorted unique tagIds. Handler `log.warning` + early return on Tag.load miss or duplicate `TagSwapEpoch` (impossible by contract, defensive check). | No — subgraph indexing status visible |

### 6.3 No Silent Fallback Enforcement

- **No `try { ... } catch { return 0 }`** in any activity. All caught errors rethrow after logging, or increment a named metric and return an explicit sentinel.
- **No `|| fallback` for missing data** — throw and fail loud.
- **No `setTimeout` retry hacks** — use the existing Postgres job queue.
- **No disabled/commented error paths.**

Code review checklist item: "Does this code silently swallow an error? If yes, reject."

---

## 7. Test Plan

### 7.1 Unit tests

Location: `apps/ets-core-processor/src/**/*.test.ts` (Vitest; `pnpm test` in processor package).

| Module | Tests |
|---|---|
| `SwapAggregator` | (a) empty input → empty output; (b) single swap → single summary; (c) many swaps same TAG → one summary with summed volume + counts; (d) multi-TAG → one summary per TAG; (e) `tagIsCurrency0` true/false correctly selects ETH side; (f) conservation-of-volume property test (fast-check, 1000 random inputs) |
| `TagPoolRegistry` | (a) builds from subgraph response; (b) falls back to contract on subgraph error; (c) marks stale after TTL; (d) lookup by poolId hex-case-insensitive |
| `SwapReporter` | (a) splits batch at MAX_BATCH; (b) gas estimate below cap → one tx; (c) gas cap exceeded → throws loud `BatchSizeExceeded`; (d) nonce retry propagation via `executeWithRetry` mock |
| `SwapVolumeCheckpointStore` | (a) write-then-read; (b) optimistic concurrency reject on stale version; (c) `detectChainReset` returns true when `lastProcessedBlock > currentBlock` or chainId changes |
| `resolveBlockRange` | (a) fromBlock = checkpoint + 1; (b) toBlock honors safety margin; (c) empty range (fromBlock > toBlock) returns no-op flag |
| `swapVolumeJobHandler` | (a) happy path mocks poller + reporter + checkpoint; (b) reporter failure does NOT advance checkpoint; (c) empty epoch advances checkpoint and logs "empty epoch" |

Logging expectations for unit tests: each handler test asserts at least one structured log line is emitted via a Pino destination stub (existing test helper).

### 7.2 Contract tests

Location: `packages/contracts/test/ETSSwapReporter.test.ts`.

| Case | Expected |
|---|---|
| Deployer can initialize | Success; `lastEpochHour() == 0` |
| Non-processor caller | Revert `AccessDenied` |
| Processor calls with empty batch | Revert `EmptyBatch` |
| Processor calls with epochHour=0 | Revert `NonMonotonicEpoch` (last=0, given=0) |
| First valid call | `lastEpochHour` advances; N `TagSwapReported` events; 1 `SwapBatchReported` event; total-volume assertion in `SwapBatchReported` matches sum |
| Second call with same epochHour | Revert `NonMonotonicEpoch` |
| Second call with epochHour+1 | Success; monotonic advance |
| Summary with `tagId=0` | Revert `ZeroTagId`; no state change; no events emitted |
| Batch of 2048 summaries | Success; within block gas limit |
| Batch of 2049 summaries | Revert (hard cap) |
| Upgrade by non-admin | Revert `AccessDenied` |
| Upgrade by admin | Success; storage preserved (slot test on `lastEpochHour`) |

Run with `eval "$(fnm env)" && fnm use 22 && pnpm test` in `packages/contracts`.

### 7.3 Subgraph tests

Location: `apps/data-api/tests/ETSSwapReporter.test.ts` (Matchstick).

| Case | Expected |
|---|---|
| `TagSwapReported` for known tagId | `Tag.volumeEth += amountEth`; `Tag.tradeCount += tradeCount`; `Tag.lastTradeAt = block.timestamp`; `TagCoinMetrics.volumeTotalEth += amountEth`; `Platform.totalVolumeEth += amountEth`; new `TagSwapEpoch` entity created |
| `TagSwapReported` for unknown tagId | `log.warning`; no entity writes |
| Two reports same epoch different tags | Both apply additively |
| Replay of same event (shouldn't happen) | Not guarded at subgraph (contract prevents); documented assumption |

### 7.4 Integration tests

Location: `packages/contracts/test/integration/swap-reporter-e2e.test.ts`.

Full loop on Hardhat local:
1. Deploy all ETS contracts + `ETSSwapReporter` via Ignition fixture.
2. Grant `EVENT_PROCESSOR_ROLE` to a test wallet.
3. Build a synthetic `SwapSummary[]` of 100 entries.
4. Call `reportSwapBatch(epochHour=100000, summaries)`.
5. Assert events emitted with expected volumes.
6. Call again with `epochHour=100001`; assert success.
7. Call again with `epochHour=100000`; assert `NonMonotonicEpoch`.

### 7.5 End-to-end test on Anvil fork

Location: `scripts/e2e/swap-volume-e2e.sh`.

1. `pnpm anvil:fork:baseSepolia` (fork at recent block).
2. Deploy reporter to fork; grant role to processor wallet.
3. Mint a fresh TAG via existing `mintTagCoin` flow (produces a real Clanker pool).
4. Execute 5 buys + 3 sells on the pool via a scripted Universal Router call.
5. Start `apps/ets-core-processor` with `ETS_SWAP_REPORTER_ENABLED=true` and `SWAP_VOLUME_EPOCH_HOUR_OVERRIDE=<current_hour>`.
6. Trigger scheduler tick manually (exposed test endpoint).
7. Wait for job completion (poll jobs table).
8. Assert on-chain: `lastEpochHour` advanced; `TagSwapReported` fired with expected aggregate.
9. Start local graph-node, deploy subgraph, replay blocks, assert Tag.volumeEth > 0 via GraphQL query.

E2E logging expectation: full job trace appears in `.stack/logs/ets-core-processor.log` with `jobId` correlation; grep by `jobId` returns ≥ 10 structured log lines spanning scheduler → poll → aggregate → report → checkpoint.

### 7.6 Canary on Base Sepolia

Before mainnet:
1. Deploy reporter to Base Sepolia.
2. Run for **7 consecutive days** with `ETS_SWAP_REPORTER_ENABLED=true`.
3. Acceptance: zero `dead` jobs; median `swap_volume_checkpoint_lag_seconds < 4000`; gas per tx within target.
4. Subgraph volume matches on-chain log-sum within rounding (spot check via `scripts/verify/reconcile-swap-volume.ts`).

---

## 8. Rollout Plan

### 8.1 Feature Flags

- `ETS_SWAP_REPORTER_ENABLED` (processor env, default `false`) — gates the entire scheduler + handler.
- `SWAP_VOLUME_EPOCH_INTERVAL_SECONDS` (default 3600) — supports future cadence changes without redeploy.
- `SWAP_VOLUME_MAX_BATCH_SIZE` (default 2000; contract hard cap 2048).
- `SWAP_VOLUME_REORG_SAFETY_BLOCKS` (default 12 Base mainnet / 12 Base Sepolia / 0 local Hardhat).
- `SWAP_VOLUME_REORG_REWIND_BLOCKS` (default 64) — how far to rewind checkpoint on deep-reorg detection.
- `SWAP_VOLUME_SUBGRAPH_LAG_SAFETY_BLOCKS` (default 5) — subgraph must be indexed at least this far past `toBlock` before the epoch can finalize.
- `SWAP_VOLUME_BYPASS_SUBGRAPH_GATE` (default `false`) — **EMERGENCY ONLY**. Disables the subgraph-head gate. Use during subgraph catastrophe; logs a loud warning every tick; drops unknown-pool swaps with alert.
- Subgraph: no runtime flag; behavior gated by deploy-version.

### 8.2 Migration Steps

Phased rollout; **each phase must observe 48h of green metrics before the next**.

| Phase | Action | Gate |
|---|---|---|
| 0 | Plan merged; beads cut | PR approved |
| 1 | Contract deployed to Base Sepolia (proxy + implementation); role granted to processor pool wallets | `verify-contracts.ts` passes |
| 2 | Subgraph v0.0.24 deployed (adds `ETSSwapReporter` data source + re-enables volume fields); start block = reporter deploy block | Graph Studio sync completes to head |
| 3 | Processor deployed with `ETS_SWAP_REPORTER_ENABLED=false` | Service restarts healthy |
| 4 | Canary: flip `ETS_SWAP_REPORTER_ENABLED=true` on Sepolia | 48h green metrics |
| 5 | Contract deployed to Base Mainnet | `deployments.ts` regenerated; PR merged |
| 6 | Subgraph v0.0.24 deployed to mainnet Graph Studio | sync to head |
| 7 | Processor flipped ON in mainnet | 48h green metrics; announce |

### 8.3 Backwards compatibility

- Subgraph: fields `volumeEth`, `tradeCount` etc. were already present but always `0` / `null`. Re-enabling populates them additively. **No consumer breakage.**
- Explorer / t4ag: queries are unchanged; values transition from zero to positive.
- Contract: new contract; no upgrade to existing contracts.
- Processor: new job type; does not interact with `target_enrichment`.

### 8.4 Rollback

**Ordered procedure — follow this order to avoid dead-letter churn:**

1. **Disable feature flag first.** Set `ETS_SWAP_REPORTER_ENABLED=false` on the processor (Fly secret or local env) and restart. Scheduler stops enqueuing; existing in-flight job (at most one) drains within ~15 min.
2. **Wait for in-flight job to complete or fail** (observe `swap_volume_jobs_total` settle).
3. **Only if on-chain kill-switch is required** (e.g., compromised processor key, malicious batch discovered): revoke `EVENT_PROCESSOR_ROLE` from the processor pool wallets via `ETSAccessControls.revokeRole`. Ordering matters: doing this while the processor is enabled would cause every job to revert → dead-letter churn + alert storm.
4. **To fully revert the subgraph:** redeploy the previous subgraph version. Aggregates on existing entities will not reset (additive-only), but future `TagSwapReported` events will be ignored.
5. **Contract stays deployed** (harmless; holds no funds; upgradeable later).

**Re-enabling after rollback:** reverse order — grant role first (if revoked), then flip flag to `true`. The pre-flight idempotency check (§2.3 step 4) handles any in-progress state cleanly.

### 8.5 Runbook

Location: `docs/runbooks/swap-volume-reporter.md` (to be created in a child bead).

Required sections:
- "Alert: TagSwapCheckpointLagHigh" → steps: check processor logs, check RPC health, check dead-letter jobs
- "How to replay a missed epoch" → manual job enqueue with specific `epochHour`
- "How to fix a stuck `dead` job" → inspect `error` column, fix root cause, reset `attempt_count` and `status='pending'`

---

## 9. Task Breakdown (Dependency Graph)

Each task below is suitable as a child bead of `ets-hh6s`. Parallelizable tasks are grouped.

Legend: `[P]` = parallel-safe with siblings; `[S]` = sequential after deps.

### Level 0 — foundations (parallel)

- **ets-hh6s.1 [P]  Contract: `ETSSwapReporter` + interface + tests**
  - Files: `packages/contracts/contracts/ETSSwapReporter.sol`, `.../interfaces/IETSSwapReporter.sol`, `packages/contracts/test/ETSSwapReporter.test.ts`
  - Deps: none
  - Exit: all contract unit tests pass; gas report produced

- **ets-hh6s.2 [P]  Contract: Ignition module + parameters**
  - Files: `packages/contracts/ignition/modules/ETSSwapReporter.ts`, `ignition/parameters/{localhost,baseSepolia,base}-*.json`
  - Deps: ets-hh6s.1 (only for ABI shape; can develop in parallel)
  - Exit: `pnpm deploy:localhost` deploys reporter + grants role; exports generated

- **ets-hh6s.3 [P]  Subgraph: schema + mapping + data source**
  - Files: `apps/data-api/schema.graphql`, `apps/data-api/src/mappings/ETSSwapReporter.ts`, `apps/data-api/subgraph.yaml` (and `subgraph.yaml.mustache`), `apps/data-api/tests/ETSSwapReporter.test.ts`
  - Deps: none (can use placeholder address)
  - Exit: Matchstick tests green; `graph codegen` clean

- **ets-hh6s.4 [P]  Processor: Postgres migration for `swap_volume_checkpoints`**
  - Files: `apps/ets-core-processor/src/db/schema.ts`, `apps/ets-core-processor/drizzle/migrations/XXXX_swap_volume_checkpoints.sql`
  - Deps: none
  - Exit: migration applied in local Postgres; schema loads

### Level 1 — processor pipeline (mostly parallel after interface stubs)

**Gate: L1 may start once L0 has landed type stubs + ABI exports (a lightweight "ets-hh6s.0 interfaces" PR that runs in parallel with L0 implementations).**

- **ets-hh6s.5 [P]  Processor: `TagPoolRegistry` service + `SubgraphHeadGate`**
  - Deps: ets-hh6s.3 (subgraph schema for query shape — stub types sufficient)
  - Exit: unit tests for registry rebuild + on-demand lookup + subgraph-head gate

- **ets-hh6s.6 [P]  Processor: `SwapAggregator` (pure)**
  - Deps: ets-hh6s.1 (SwapSummary struct — ABI stub sufficient)
  - Exit: unit tests including sort/dedup invariant + conservation-of-volume property test

- **ets-hh6s.7 [P]  Processor: `UniswapV4SwapPoller` wrapper around `eventScanner`**
  - Deps: none (wraps existing `eventScanner.ts`)
  - Exit: mocked RPC integration test

- **ets-hh6s.8 [P]  Processor: `SwapReporter` activity (viem writeContract + pre-flight `lastEpochHour` read)**
  - Deps: ets-hh6s.1 (contract ABI stub), ets-hh6s.2 (address may be placeholder until deploy)
  - Exit: mocked viem client test covering (a) normal submit, (b) pre-flight detects on-chain commit and short-circuits, (c) batch > MAX throws `BatchSizeExceeded`

- **ets-hh6s.9 [P]  Processor: `SwapVolumeCheckpointStore` + reorg-rewind**
  - Deps: ets-hh6s.4
  - Exit: optimistic-concurrency tests + reorg-hash-mismatch rewind test

- **ets-hh6s.10 [S]  Processor: `swapVolumeJobHandler` + wiring into `JOB_HANDLERS`**
  - Files: `src/processor.ts` (extend), `src/activities/swapVolumeActivities.ts` (new)
  - Deps: ets-hh6s.5 / .6 / .7 / .8 / .9 (all must be mergeable; their test suites cover their own surface, the handler wires them together)
  - Exit: handler unit tests green including subgraph-gate defer, reorg rewind, receipt-ambiguity recovery, and happy path

- **ets-hh6s.11 [P with .10]  Processor: `SwapVolumeScheduler` (hourly tick + deterministic enqueue)**
  - Files: `src/services/swapVolumeScheduler.ts`
  - Deps: only the job-type constant from ets-hh6s.10 (can use a temporary constant during dev)
  - Exit: fake-clock tests assert tick fires exactly on hour and enqueue is idempotent

- **ets-hh6s.12 [P with .10/.11]  Processor: metrics + logging**
  - Files: `src/utils/metrics.ts` (extend)
  - Deps: none (metrics are additive; wired by .10/.11 as they land)
  - Exit: `/metrics` exposes all new counters/gauges; dashboards show series

### Level 2 — integration (sequential after L1)

- **ets-hh6s.13 [S]  E2E on Anvil fork**
  - Deps: ets-hh6s.10, ets-hh6s.11, ets-hh6s.12
  - Exit: `scripts/e2e/swap-volume-e2e.sh` green

- **ets-hh6s.14 [S]  Deploy to Base Sepolia + grant roles**
  - Deps: ets-hh6s.2
  - Exit: contract verified on Basescan; role granted; reporter address in `deployments.ts`

- **ets-hh6s.15 [S]  Deploy subgraph v0.0.24 to Sepolia Graph Studio**
  - Deps: ets-hh6s.14, ets-hh6s.3
  - Exit: synced to head; spot check query

- **ets-hh6s.16 [S]  Enable processor on Sepolia (canary)**
  - Deps: ets-hh6s.15, ets-hh6s.13
  - Exit: 48h of green metrics

### Level 3 — mainnet (sequential after L2)

- **ets-hh6s.17 [S]  Base Mainnet deploy (contract)**
  - Deps: ets-hh6s.16 complete
  - Exit: verified; role granted; deployments.ts updated

- **ets-hh6s.18 [S]  Base Mainnet subgraph deploy**
  - Deps: ets-hh6s.17
  - Exit: synced

- **ets-hh6s.19 [S]  Enable processor on mainnet**
  - Deps: ets-hh6s.18
  - Exit: 48h green; close epic

### Level 4 — polish (parallel, post-launch)

- **ets-hh6s.20 [P]  Runbook**
  - Files: `docs/runbooks/swap-volume-reporter.md`
- **ets-hh6s.21 [P]  Grafana dashboard JSON**
  - Files: `infrastructure/grafana/dashboards/tag-swap-reporter.json`
- **ets-hh6s.22 [P]  Reconciliation script**
  - Files: `scripts/verify/reconcile-swap-volume.ts`
- **ets-hh6s.23 [P]  Alertmanager rules**
  - Files: `infrastructure/alerts/swap-volume-alerts.yml`

### Dependency Graph (ASCII)

```
 L0  (parallel)           L1  (parallel after interface stubs)                L2/L3
 ──────────────           ──────────────────────────────────                   ──────
 .1  contract  ─┬──► stubs ──┬──► .5  registry ──┐
 .2  ignition  ─┤            ├──► .6  aggregator ┤
 .3  subgraph  ─┤            ├──► .7  poller    ─┼──► .10 handler ──┐
 .4  postgres  ─┘            ├──► .8  reporter  ─┤                  │
                             └──► .9  checkpoint ┘                  │
                                  .11 scheduler  ───────────────────┤
                                  .12 metrics    ───────────────────┤
                                                                    ▼
                                  .13 e2e ──► .14 sepolia deploy ──► .15 subgraph ──►
                                  .16 canary ──► .17 mainnet deploy ──► .18 subgraph ──► .19 enable

 L4 polish (parallel, any time after .16):  .20 runbook   .21 grafana
                                             .22 reconcile  .23 alerts
```

---

## 10. Open Questions (to resolve before kickoff)

1. **Block-range selection for reorg safety on Base.** 12 blocks = ~24 s for shallow reorgs + `REORG_REWIND_BLOCKS=64` (~128 s) for deep-reorg recovery. Confirm these bounds against historical Base reorg data before mainnet canary.
2. **Reporter contract — standalone vs method on existing contract.** Plan chose standalone (clean separation, easy kill-switch, no upgrade risk to ETS core). Confirm.
3. **Subgraph start block.** Must be the reporter deploy block, NOT genesis — otherwise initial sync scans everything before the contract existed. Confirm with graph-node.
4. **Retroactive backfill.** This plan produces volume only from reporter deploy onward. Historical swaps (pre-deploy) are not backfilled. Confirm OK for launch.
5. **`subgraph._meta.block.number` reliability.** We depend on this reading to gate epoch finalization. Confirm Graph Studio returns monotonic values and handles reorgs cleanly (historical gotcha on self-hosted graph-nodes).
6. **Rolling-window queries at scale.** Consumers (Explorer, t4ag) need to derive `volume24hEth` from `TagSwapEpoch` at query time. Validate Graph Studio query performance with 30 days × 200 TAGs × 24 epochs = ~144K entities.

**Resolved during plan review (previously open):**
- ~~Batch cap sanity~~ — resolved: contract hard cap 2048, processor soft cap 2000. Batch size == distinct TAGs traded per epoch (~200 at launch, >10× headroom).
- ~~ETSToken fallback for pool lookup~~ — resolved: removed. Subgraph is the single authoritative source; subgraph-head gate makes this safe.
- ~~`Platform.traderCount` disposition~~ — resolved: leave in schema at default `0`, mark deprecated in comments.

---

## 11. Acceptance Criteria (from the PRD, mapped to this plan)

| PRD AC | Addressed by |
|---|---|
| 1. TAG coin trading volume appears in subgraph (non-zero for traded coins) | §3.3, ets-hh6s.3/.15/.18 |
| 2. Platform-level aggregate volume reflects all TAG coin trades | §3.3, same |
| 3. Hourly batch report costs < 0.001 ETH on Base mainnet (typical batches) | §5 targets, ets-hh6s.1 gas report at 100/800/2048 sizes |
| 4. Explorer displays volume data without code changes | §3.3 (existing fields re-enabled, additive writes; rolling windows computed from `TagSwapEpoch` at query time) |
| 5. Processor handles 1000+ swap summaries per batch without failure | §3.1.1: contract hard cap 2048, processor soft cap 2000 (both > 1000). Single-tx-per-epoch enforced. ets-hh6s.1 gas tests + ets-hh6s.8 soft-cap tests verify behavior at boundary. |
| 6. Missing or failed hourly reports do not lose data (next poll catches up) | §6 (checkpoint-after-success invariant), pre-flight on-chain idempotency check (§2.3 step 4), deep-reorg rewind (I11b), subgraph-head gate deferral (I8d), §8.5 runbook |
