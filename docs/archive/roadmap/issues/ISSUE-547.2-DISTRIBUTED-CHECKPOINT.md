# Issue #547.2: Distributed Checkpoint

## Overview

```yaml
id: #547.2
status: IN_PROGRESS
priority: HIGH
dependencies: []
estimated: "2-3 days"
type: "Implementation"
objective: "Enable multi-worker checkpoint coordination"
epic: #547
phase: "Phase 2"
branch: feature/547.2-distributed-checkpoint
started_date: 2026-01-13
```

## Problem Statement

The TP currently uses file-based checkpoint storage that is:
- Not accessible from multiple workers
- Lost on container restart if volume not persisted
- Cannot support multi-region deployment

This blocks horizontal scaling and regional failover.

## Deliverables

- [ ] Choose storage: DynamoDB vs PostgreSQL
- [ ] Implement CheckpointStore interface
- [ ] Add conditional writes for race prevention
- [ ] Migrate from file-based to distributed
- [ ] Add monitoring for checkpoint operations

## Technical Approach

### Storage Options

**DynamoDB** (Recommended):
- Pros: Serverless, auto-scaling, built-in conditional writes
- Cons: AWS-specific, slight learning curve
- Cost: ~$0.25/month for our volume

**PostgreSQL** (Alternative):
- Pros: Already familiar, can use existing Supabase
- Cons: Connection pooling needed, manual scaling
- Cost: Already included in Supabase tier

### Structural Mapping (from Epic)

- **Module**: Checkpoint Store
- **Responsibility**: Persist and retrieve event processing checkpoint
- **Key files**:
  - `apps/temporal-processor/src/utils/checkpointStore.ts` (new)
  - `apps/temporal-processor/src/handlers/eventListener.ts` (modify)

### Files to Modify

| File | Change |
|------|--------|
| `apps/temporal-processor/src/utils/checkpoint.ts` | Refactor to use CheckpointStore interface; extract as FileCheckpointStore |
| `apps/temporal-processor/src/handlers/eventListener.ts` | Update to use new CheckpointStore interface via factory |
| `apps/temporal-processor/src/config/index.ts` | Add DynamoDB configuration (table name, region, endpoint) |
| `apps/temporal-processor/package.json` | Add `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb` |
| `apps/temporal-processor/fly.toml` | Add AWS environment variables |

### Files to Create

| File | Purpose |
|------|---------|
| `apps/temporal-processor/src/stores/CheckpointStore.ts` | Interface definition for checkpoint storage |
| `apps/temporal-processor/src/stores/DynamoDBCheckpointStore.ts` | DynamoDB implementation with conditional writes |
| `apps/temporal-processor/src/stores/FileCheckpointStore.ts` | Extracted file-based implementation (for dev/testing) |
| `apps/temporal-processor/src/stores/index.ts` | Store factory and exports |
| `apps/temporal-processor/scripts/setup-dynamodb.ts` | Script to create DynamoDB table |
| `apps/temporal-processor/scripts/migrate-checkpoint.ts` | Migration script from file to DynamoDB |

## Acceptance Criteria

- [ ] Checkpoint persists across worker restarts
- [ ] Checkpoint accessible from any region
- [ ] Conditional writes prevent race conditions
- [ ] Metrics show checkpoint read/write latency

## Dependencies

None - this is a foundation layer task (Layer 1 in Dependency Graph).

## Notes

Generated from Epic #547 - TP Production Scaling

---

## Implementation Plan

_Revised 2026-01-14 after deep analysis of checkpoint bugs_

### Key Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Storage | DynamoDB | Serverless, conditional writes, multi-region ready |
| Checkpoint granularity | **Per-stream** | Fixes shared-checkpoint bug, reduces contention |
| processedEvents | **Remove** | Unused today; dedup deferred to #547.3 |
| Multi-worker guard | **SINGLE_WORKER_MODE** | Prevents dual-processing until #547.4 |

### Bugs Fixed in This Issue

#### Bug 1: Shared Checkpoint Across Contracts

**Problem:** Single `lastProcessedBlock` shared between ETSTarget and ETSToken polling loops. If TagCreated advances to block 1000 and crashes before TargetCreated (at block 950) catches up, restart skips blocks 950-999 for TargetCreated.

**Fix:** Per-stream checkpoints. Each polling stream tracks its own block independently.

#### Bug 2: Per-Event Checkpoint Advancement

**Problem:** Each event handler calls `updateProcessedEvents()` immediately. If worker crashes mid-batch, later events in the batch may have advanced checkpoint past earlier failed events.

**Fix:** Batch update once per polling cycle. Only advance after ALL events in the batch succeed. Hold checkpoint at last fully-processed block if any event fails.

#### Bug 3: processedEvents Never Read

**Problem:** `CheckpointManager.hasProcessedEvent()` exists but is never called. The listener uses in-memory `Set` only. No cross-restart deduplication.

**Fix:** Remove `processedEvents` from checkpoint (dedup is #547.3 scope). Per-stream checkpoints + "don't advance past failures" provides crash safety.

### DynamoDB Table Schema (Per-Stream)

```
Table: ets-checkpoints
──────────────────────────────────────────────────────────────────
pk (S)              : "stream#{env}#{chainId}#{contract}#{event}"  [Partition Key]
lastProcessedBlock (N)
version (N)         : Monotonically increasing for conditional writes
lastUpdated (S)     : ISO timestamp
workerId (S)        : Worker that last updated (for debugging)

Example keys:
  "stream#production#8453#ETSTarget#TargetCreated"
  "stream#production#8453#ETSTarget#EnrichTargetRequested"
  "stream#production#8453#ETSToken#TagCreated"
```

**Why per-stream keys:**
- Fixes shared-checkpoint bug (each stream independent)
- Eliminates hot partition (writes distributed across keys)
- Simpler conditional writes (no cross-stream coordination)
- Enables independent scaling per event type

### Checkpoint Interface

```typescript
// src/stores/CheckpointStore.ts

export interface StreamCheckpoint {
  streamId: string;           // "ETSTarget:TargetCreated"
  lastProcessedBlock: bigint;
  version: number;
  lastUpdated: string;
  workerId?: string;
}

export interface CheckpointStore {
  /** Load checkpoint for a specific stream */
  load(streamId: string): Promise<StreamCheckpoint | null>;

  /**
   * Save checkpoint. Returns false on version conflict.
   * Caller must reload and retry on conflict.
   */
  save(checkpoint: StreamCheckpoint): Promise<boolean>;

  /** Clear checkpoint for a stream (used on chain reset) */
  clear(streamId: string): Promise<void>;

  /** Load all stream checkpoints (for status/monitoring) */
  loadAll(): Promise<StreamCheckpoint[]>;
}
```

### Atomic Update Rules

**Rule 1: Never advance past failures**
```typescript
// In polling loop
const logs = await fetchLogs(fromBlock, toBlock);
const results = await Promise.allSettled(logs.map(processEvent));

// Find highest block where ALL events up to that point succeeded
const successfulBlocks = results
  .map((r, i) => r.status === 'fulfilled' ? logs[i].blockNumber : null)
  .filter(Boolean);

// Only advance to contiguous success boundary
// "Contiguous" = every log from fromBlock through safeBlock succeeded;
// any failed log freezes the boundary before its block.
const safeBlock = findContiguousMax(successfulBlocks, fromBlock);
if (safeBlock > currentCheckpoint.lastProcessedBlock) {
  await checkpointStore.save({ ...checkpoint, lastProcessedBlock: safeBlock });
}
```

**Rule 2: Conditional writes prevent races**
```typescript
// DynamoDB conditional write
await dynamodb.put({
  TableName: 'ets-checkpoints',
  Item: checkpoint,
  ConditionExpression: 'attribute_not_exists(pk) OR version = :expected',
  ExpressionAttributeValues: { ':expected': checkpoint.version - 1 }
});
// On ConditionalCheckFailedException: reload, check if our write was superseded, retry if needed
```

**Rule 3: One update per polling cycle, not per event**
```typescript
// WRONG (current)
for (const log of logs) {
  await processEvent(log);
  await checkpoint.update(log.blockNumber);  // Per-event write
}

// CORRECT (new)
const results = await Promise.allSettled(logs.map(processEvent));
const safeBlock = calculateSafeBlock(logs, results);
await checkpoint.save({ lastProcessedBlock: safeBlock });  // One write per cycle
```

### Existing Patterns to Follow

| Pattern | Reference File | Usage |
|---------|----------------|-------|
| Service client singleton | `src/services/ArweaveUploader.ts` | Cached DynamoDB client |
| Component logger | `src/utils/logger.ts` | `getComponentLogger("DynamoDBCheckpointStore")` |
| Configuration | `src/config/index.ts` | Environment-based config |

### Implementation Sequence

#### Phase 1: Interface and FileCheckpointStore

1. **Create CheckpointStore interface** (`src/stores/CheckpointStore.ts`)
   - Define `StreamCheckpoint` type (no processedEvents)
   - Define `CheckpointStore` interface with per-stream methods

2. **Create FileCheckpointStore** (`src/stores/FileCheckpointStore.ts`)
   - Stores one JSON file per stream: `.checkpoint/{streamId}.json`
   - Implements same interface for local dev/testing
   - Version field for compatibility with DynamoDB semantics

3. **Create store factory** (`src/stores/index.ts`)
   - `createCheckpointStore(config)` returns FileCheckpointStore or DynamoDBCheckpointStore
   - Config selects based on `CHECKPOINT_STORE` env var

#### Phase 2: DynamoDB Implementation

4. **Add AWS SDK dependencies**
   ```bash
   cd apps/temporal-processor
   pnpm add @aws-sdk/client-dynamodb @aws-sdk/lib-dynamodb
   ```

5. **Implement DynamoDBCheckpointStore** (`src/stores/DynamoDBCheckpointStore.ts`)
   - Per-stream keys as defined in schema above
   - Conditional writes with version check
   - Retry with exponential backoff on `ConditionalCheckFailedException`
   - Metrics: track read/write latency, conflict count

6. **Add configuration** (`src/config/index.ts`)
   ```typescript
   checkpoint: {
     type: process.env.CHECKPOINT_STORE || 'file',  // 'file' | 'dynamodb'
     dynamodb: {
       tableName: process.env.DYNAMODB_CHECKPOINT_TABLE || 'ets-checkpoints',
       region: process.env.AWS_REGION || 'us-west-2',
       endpoint: process.env.DYNAMODB_ENDPOINT,  // For local DynamoDB
     },
   },
   singleWorkerMode: process.env.SINGLE_WORKER_MODE !== 'false',  // Default true until #547.4
   ```

#### Phase 3: EventListener Integration

7. **Refactor EventListener checkpoint usage** (`src/handlers/eventListener.ts`)

   **Changes:**
   - Replace `CheckpointManager` with `CheckpointStore` from factory
   - Define stream IDs: `ETSTarget:TargetCreated`, `ETSTarget:EnrichTargetRequested`, `ETSToken:TagCreated`
   - Each polling loop manages its own checkpoint
   - Batch updates: collect all events, process all, update checkpoint once
   - Don't advance past failures: calculate safe block boundary (hold at last fully-processed block)

   **New polling loop structure:**
   ```typescript
   async pollForTargetEvents() {
     const streamId = 'ETSTarget:TargetCreated';
     const checkpoint = await this.checkpointStore.load(streamId);
     const fromBlock = checkpoint?.lastProcessedBlock ?? this.startBlock;

     const logs = await this.fetchLogs(fromBlock, toBlock);
     const results = await Promise.allSettled(logs.map(this.processTargetEvent));

     const safeBlock = this.calculateSafeBlock(logs, results, fromBlock);
     if (safeBlock > fromBlock) {
       await this.checkpointStore.save({
         streamId,
         lastProcessedBlock: safeBlock,
         version: (checkpoint?.version ?? 0) + 1,
         lastUpdated: new Date().toISOString(),
       });
     }
   }
   ```

8. **Add SINGLE_WORKER_MODE guard**
   - On startup, log warning if `SINGLE_WORKER_MODE=true` (default)
   - In future (#547.4), this becomes the leader election check

9. **Remove old CheckpointManager** (`src/utils/checkpoint.ts`)
   - Delete file after migration verified
   - Update imports throughout

#### Phase 4: Scripts and Migration

10. **Create setup script** (`scripts/setup-dynamodb.ts`)
    - Creates DynamoDB table with per-stream schema
    - Sets up on-demand billing (no provisioned capacity needed at our scale)

11. **Create migration script** (`scripts/migrate-checkpoint.ts`)
    - Reads old single-checkpoint file
    - Creates per-stream checkpoints in DynamoDB
    - All streams start at same block: `min(oldCheckpointBlock, deploymentBlock)` unless `REPLAY_FROM_BLOCK` env var is set
    - Verifies migration success

#### Phase 5: Monitoring

12. **Add metrics logging**
    - Checkpoint read/write latency
    - Conditional write conflicts (should be 0 in single-worker mode)
    - Per-stream block lag (how far behind each stream is)

### Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Per-stream migration complexity | Medium | Conservative migration: all streams start at min block |
| DynamoDB latency | Low | One write per polling cycle, not per event |
| AWS credentials in Fly.io | Medium | Use `fly secrets` for credentials |
| Dual-processing before #547.4 | High | SINGLE_WORKER_MODE guard (default true) |
| Conditional write failures | Low | Should be 0 in single-worker mode; log if seen |

### Scope Boundaries

**In scope (547.2):**
- Per-stream checkpoint storage (DynamoDB + File)
- Batch updates per polling cycle
- Don't advance past failures (hold at last fully-processed block)
- SINGLE_WORKER_MODE guard
- Remove unused processedEvents

**Out of scope (deferred):**
- Cross-restart deduplication → #547.3
- Leader election for multi-worker → #547.4
- Multi-region replication → #547.6

### Verification Steps

1. **Local dev with FileCheckpointStore**
   - Start TP, process events, verify per-stream checkpoint files created
   - Kill mid-batch, restart, verify no events skipped

2. **Local dev with DynamoDB Local**
   - `docker run -p 8000:8000 amazon/dynamodb-local`
   - Set `CHECKPOINT_STORE=dynamodb DYNAMODB_ENDPOINT=http://localhost:8000`
   - Same tests as above

3. **Restart safety test**
   - Process 100 events across 10 blocks
   - Kill at block 5
   - Restart, verify processing resumes from block 5 (not block 10)

4. **Per-stream independence test**
   - Verify ETSTarget checkpoint can advance independently of ETSToken
   - Crash one stream's processing, verify other stream continues

5. **Migration test**
   - Create old-format checkpoint file
   - Run migration script
   - Verify per-stream checkpoints created correctly

### Critical Files

1. `apps/temporal-processor/src/utils/checkpoint.ts` - Current impl to replace
2. `apps/temporal-processor/src/handlers/eventListener.ts` - Primary consumer, needs refactor
3. `apps/temporal-processor/src/config/index.ts` - Add checkpoint config
4. `apps/temporal-processor/src/services/ArweaveUploader.ts` - Pattern reference
