# Issue #558.4: TagBatcherWorkflow Implementation

## Overview

```yaml
id: #558.4
status: NOT_STARTED
priority: HIGH
dependencies: ["#558.1", "#558.2", "#558.3"]
estimated: "2-3 days"
type: "Implementation"
objective: "Implement singleton batcher workflow with adaptive batch sizing and preflight"
epic: #558
phase: "Phase 4"
branch: feature/558.4-tag-batcher-workflow
```

## Problem Statement

With jobs being enqueued by FarcasterTagWorkflow, we need a batcher workflow that:
- Continuously polls for pending jobs
- Assembles batches respecting tag budget (not cast count)
- Preflights batches with `estimateGas`
- Handles gas estimation failures via binary split
- Submits successful batches via `applyTagsForManyBestEffort`

## Deliverables

- [ ] Implement `TagBatcherWorkflow` (singleton, continuously running)
- [ ] Implement batch formation by tag budget
- [ ] Implement preflight + binary split algorithm
- [ ] Implement batch submission activity
- [ ] Mark jobs as SUBMITTED with batchId + txHash
- [ ] Add configuration for batch limits
- [ ] Handle edge cases (empty queue, single-job failures)

## Technical Approach

### Workflow Design: Continuous Singleton

The TagBatcherWorkflow runs continuously as a singleton, processing the job queue in a loop:

```typescript
// apps/temporal-processor/src/workflows/TagBatcherWorkflow.ts

import {
  proxyActivities,
  sleep,
  continueAsNew,
  workflowInfo,
} from '@temporalio/workflow';
import type { BatchTaggingActivities } from '../activities';

const activities = proxyActivities<BatchTaggingActivities>({
  startToCloseTimeout: '60s',
  retry: {
    maximumAttempts: 3,
    initialInterval: '1s',
    backoffCoefficient: 2,
  },
});

// Batch formation configuration
const MAX_TOTAL_TAGS = 60;     // Conservative start
const MAX_CASTS = 20;          // Cap batch cardinality
const FLUSH_MS = 1000;         // Flush interval
const MAX_EST_GAS = 6_000_000; // Gas limit for batch

export interface TagBatcherState {
  cycleCount: number;
  lastFlush: number;
}

export async function TagBatcherWorkflow(state: TagBatcherState = { cycleCount: 0, lastFlush: 0 }): Promise<void> {
  const maxCyclesBeforeContinueAsNew = 1000; // Prevent history growth

  while (state.cycleCount < maxCyclesBeforeContinueAsNew) {
    // Fetch pending jobs
    const jobs = await activities.fetchPendingJobs({ limit: 200 });

    if (jobs.length === 0) {
      // No work - sleep and retry
      await sleep(FLUSH_MS);
      state.cycleCount++;
      continue;
    }

    // Build batch by tag budget
    const batch = buildBatch(jobs, {
      maxTotalTags: MAX_TOTAL_TAGS,
      maxCasts: MAX_CASTS,
    });

    // Submit with preflight and split on failure
    await submitWithPreflightAndSplit(batch);

    // Brief pause between batches
    await sleep(100);
    state.cycleCount++;
  }

  // Continue as new to reset history
  await continueAsNew<typeof TagBatcherWorkflow>(state);
}

interface TagJob {
  jobId: string;
  tagger: string;
  targetURI: string;
  recordType: string;
  tags: string[];
  tagCount: number;
}

interface TagBatch {
  batchId: string;
  jobs: TagJob[];
  totalTags: number;
}

interface BatchConfig {
  maxTotalTags: number;
  maxCasts: number;
}

function buildBatch(jobs: TagJob[], cfg: BatchConfig): TagBatch {
  const picked: TagJob[] = [];
  let totalTags = 0;

  for (const job of jobs) {
    if (picked.length >= cfg.maxCasts) break;
    if (totalTags + job.tagCount > cfg.maxTotalTags && picked.length > 0) break;

    picked.push(job);
    totalTags += job.tagCount;
  }

  return {
    batchId: crypto.randomUUID(),
    jobs: picked,
    totalTags,
  };
}

async function submitWithPreflightAndSplit(batch: TagBatch): Promise<void> {
  const ok = await trySubmit(batch);
  if (ok) return;

  // Single job failed - mark it and return
  if (batch.jobs.length <= 1) {
    await activities.markJobFailed(
      batch.jobs[0].jobId,
      'estimateGas failed for single job'
    );
    return;
  }

  // Binary split and retry each half
  const mid = Math.floor(batch.jobs.length / 2);
  const leftJobs = batch.jobs.slice(0, mid);
  const rightJobs = batch.jobs.slice(mid);

  await submitWithPreflightAndSplit({
    batchId: crypto.randomUUID(),
    jobs: leftJobs,
    totalTags: sumTags(leftJobs),
  });

  await submitWithPreflightAndSplit({
    batchId: crypto.randomUUID(),
    jobs: rightJobs,
    totalTags: sumTags(rightJobs),
  });
}

async function trySubmit(batch: TagBatch): Promise<boolean> {
  // Preflight with estimateGas
  const est = await activities.estimateGasBatch(batch);

  if (!est.ok) return false;
  if (est.gas > MAX_EST_GAS) return false;

  // Submit transaction
  const tx = await activities.submitBatch(batch);

  // Mark jobs as submitted
  await activities.markBatchSubmitted({
    batchId: batch.batchId,
    txHash: tx.hash,
    jobIds: batch.jobs.map(j => j.jobId),
  });

  return true;
}

function sumTags(jobs: TagJob[]): number {
  return jobs.reduce((sum, j) => sum + j.tagCount, 0);
}
```

### Activities

```typescript
// apps/temporal-processor/src/activities/batchTagging.ts

import { tagJobStore } from '../stores';
import { getTagcasterChannel } from '../services/contracts';
import { publicClient, walletClient } from '../services/viem';

export interface EstimateResult {
  ok: boolean;
  gas?: bigint;
  error?: string;
}

export async function fetchPendingJobs(options: { limit: number }): Promise<TagJob[]> {
  return await tagJobStore.fetchPending(options);
}

export async function estimateGasBatch(batch: TagBatch): Promise<EstimateResult> {
  const channel = getTagcasterChannel();

  const rawInputs = batch.jobs.map(j => ({
    targetURI: j.targetURI,
    recordType: j.recordType,
    tagStrings: j.tags,
  }));

  const taggers = batch.jobs.map(j => j.tagger);
  const jobIds = batch.jobs.map(j => j.jobId as `0x${string}`);

  try {
    const gas = await publicClient.estimateContractGas({
      address: channel.address,
      abi: channel.abi,
      functionName: 'applyTagsForManyBestEffort',
      args: [rawInputs, taggers, jobIds],
    });

    return { ok: true, gas };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

export async function submitBatch(batch: TagBatch): Promise<{ hash: string }> {
  const channel = getTagcasterChannel();

  const rawInputs = batch.jobs.map(j => ({
    targetURI: j.targetURI,
    recordType: j.recordType,
    tagStrings: j.tags,
  }));

  const taggers = batch.jobs.map(j => j.tagger);
  const jobIds = batch.jobs.map(j => j.jobId as `0x${string}`);

  const hash = await walletClient.writeContract({
    address: channel.address,
    abi: channel.abi,
    functionName: 'applyTagsForManyBestEffort',
    args: [rawInputs, taggers, jobIds],
  });

  return { hash };
}

export async function markBatchSubmitted(params: {
  batchId: string;
  txHash: string;
  jobIds: string[];
}): Promise<void> {
  await tagJobStore.markSubmitted(params.jobIds, params.batchId, params.txHash);
}

export async function markJobFailed(jobId: string, reason: string): Promise<void> {
  await tagJobStore.markFailedRetry([jobId], reason);
}

export type BatchTaggingActivities = {
  fetchPendingJobs: typeof fetchPendingJobs;
  estimateGasBatch: typeof estimateGasBatch;
  submitBatch: typeof submitBatch;
  markBatchSubmitted: typeof markBatchSubmitted;
  markJobFailed: typeof markJobFailed;
  enqueueTagJob: typeof enqueueTagJob; // From 558.3
};
```

### Starting the Singleton

```typescript
// apps/temporal-processor/src/worker.ts

// Start batcher workflow as singleton on worker startup
async function startBatcherWorkflow() {
  const workflowId = 'tag-batcher-singleton';

  try {
    // Check if already running
    const handle = workflowClient.getHandle(workflowId);
    const description = await handle.describe();

    if (description.status.name === 'RUNNING') {
      logger.info('TagBatcherWorkflow already running');
      return;
    }
  } catch {
    // Workflow doesn't exist - start it
  }

  await workflowClient.start(TagBatcherWorkflow, {
    workflowId,
    taskQueue: 'ets-batching',
    args: [{ cycleCount: 0, lastFlush: Date.now() }],
  });

  logger.info('TagBatcherWorkflow started');
}
```

### Configuration

```typescript
// apps/temporal-processor/src/config/index.ts

export const config = {
  // ...existing config...

  batching: {
    maxTotalTags: parseInt(process.env.BATCH_MAX_TAGS || '60'),
    maxCasts: parseInt(process.env.BATCH_MAX_CASTS || '20'),
    flushIntervalMs: parseInt(process.env.BATCH_FLUSH_MS || '1000'),
    maxEstimatedGas: parseInt(process.env.BATCH_MAX_GAS || '6000000'),
  },
};
```

### Files to Create

| File | Purpose |
|------|---------|
| `apps/temporal-processor/src/workflows/TagBatcherWorkflow.ts` | Main workflow |
| `apps/temporal-processor/src/activities/batchTagging.ts` | Batch activities (extend from 558.3) |

### Files to Modify

| File | Change |
|------|--------|
| `apps/temporal-processor/src/worker.ts` | Start batcher singleton |
| `apps/temporal-processor/src/config/index.ts` | Add batching config |
| `apps/temporal-processor/src/activities/index.ts` | Export batch activities |

## Acceptance Criteria

- [ ] TagBatcherWorkflow runs continuously as singleton
- [ ] Batch formation respects tag budget (max 60 tags)
- [ ] Batch formation respects cast count (max 20)
- [ ] Preflight uses `estimateGas` before submission
- [ ] Binary split handles gas estimation failures
- [ ] Single-job failures are marked appropriately
- [ ] Jobs marked SUBMITTED with batchId and txHash
- [ ] `continueAsNew` prevents history growth
- [ ] Configuration externalized via env vars

## Dependencies

- **#558.1 Contract Methods**: `applyTagsForManyBestEffort` must be deployed
- **#558.2 TagJob Store**: Job persistence and status updates
- **#558.3 Workflow Enqueue Mode**: Jobs must be flowing into queue

## Notes

- Singleton pattern prevents duplicate processing
- `continueAsNew` at 1000 cycles keeps history manageable
- Binary split is elegant: no need to model gas per-tag
- Brief sleep (100ms) between batches prevents tight loops

---

## Test Scenarios

### Scenario: Normal Batch Processing

1. Enqueue 10 jobs with varying tag counts
2. Batcher forms batch respecting limits
3. Preflight succeeds
4. Submission succeeds
5. All jobs marked SUBMITTED

### Scenario: Preflight Failure with Split

1. Enqueue 5 jobs where one causes estimateGas to fail
2. Batcher attempts full batch - fails
3. Binary split into [0-2] and [3-4]
4. Left half succeeds
5. Right half: [3] fails, [4] succeeds
6. Job 3 marked FAILED_RETRY

### Scenario: Empty Queue

1. No jobs in queue
2. Batcher sleeps for FLUSH_MS
3. Repeats without errors

### Scenario: Single Job Failure

1. Enqueue 1 job that will fail estimateGas
2. Batcher tries batch of 1
3. Preflight fails
4. Job marked FAILED_RETRY (no split possible)

Generated from Epic #558 - Tagcaster Level 0 Batching

---

## Validated Implementation Plan

_Validated 2026-01-24 via codebase analysis_

### Critical Corrections to Original Spec

**1. Use `claimForBatch()` not `fetchPending()`**
- `fetchPending()` is NOT concurrent-safe (read-only, no locking)
- `claimForBatch()` uses `FOR UPDATE SKIP LOCKED` for atomic claiming
- Location: `PostgresTagJobStore.claimForBatch()` in `stores/PostgresTagJobStore.ts:68-135`

**2. No `crypto.randomUUID()` in Workflows**
- Workflows must be deterministic - `crypto.randomUUID()` is non-deterministic
- Use `uuid4()` from `@temporalio/workflow` instead
- Import: `import { uuid4 } from '@temporalio/workflow';`

**3. ABI Pattern - Inline Constants**
- The codebase uses inline ABI constants in activity files (see `tagcasterActivities.ts:26-63`)
- Add `applyTagsForManyBestEffort` ABI to `batchTaggingActivities.ts`

**4. Activity Policy Classification**
- `claimForBatch`, `markSubmitted`, `markFailedRetry`: `DB_WRITE_IDEMPOTENT_POLICY` (10s, 3 retries)
- `estimateGasBatch`: `RPC_READ_POLICY` (10s, 3 retries) - read-only gas estimation
- `submitBatch`: `ONCHAIN_TX_NON_IDEMPOTENT_POLICY` (5m, 1 attempt) - costs money, can't retry

**5. Transaction Execution Pattern**
- Use `executeWithRetry()` from `transactionManager.ts` for batch submission
- Pattern: simulate first, then execute with fresh nonce on each retry
- See `tagcasterActivities.ts:366-389` for reference

**6. Mutex for Nonce Serialization**
- Use `Mutex` from `async-mutex` to serialize transactions (single Tagcaster wallet)
- Pattern: `await taggingMutex.runExclusive(async () => { ... })`

### Verified File Locations

| File | Status | Purpose |
|------|--------|---------|
| `src/activities/batchTaggingActivities.ts` | EXISTS | Add new activities here |
| `src/stores/PostgresTagJobStore.ts` | EXISTS | `claimForBatch()` already implemented |
| `src/utils/activityPolicies.ts` | EXISTS | Policy constants |
| `src/utils/transactionManager.ts` | EXISTS | `executeWithRetry()` |
| `src/workflows/index.ts` | MODIFY | Export new workflow |
| `src/activities/index.ts` | EXISTS | Already exports batchTaggingActivities |
| `src/worker.ts` | MODIFY | Add activities to `FARCASTER_ACTIVITIES` |
| `src/config/index.ts` | MODIFY | Add batching config section |

### Implementation Sequence

**Phase 1: Add Batching Activities (1 hour)**

Extend `batchTaggingActivities.ts` with:
```typescript
// Add to existing file
export async function claimPendingJobs(params: {
  limit: number;
  batchId: string;
  idempotencyKey?: string;
}): Promise<TagJob[]>

export async function estimateGasBatch(params: {
  batch: TagBatch;
  idempotencyKey?: string;
}): Promise<EstimateResult>

export async function submitBatch(params: {
  batch: TagBatch;
  idempotencyKey?: string;
}): Promise<SubmitResult>

export async function markBatchSubmitted(params: {
  batchId: string;
  txHash: string;
  jobIds: string[];
}): Promise<void>

export async function markJobsFailed(params: {
  jobIds: string[];
  reason: string;
}): Promise<void>
```

**Phase 2: Add Configuration (15 min)**

Add to `config/index.ts`:
```typescript
// In Config interface
batching: {
  maxTotalTags: number;
  maxCasts: number;
  pollIntervalMs: number;
  maxEstimatedGas: bigint;
};

// In createConfig()
batching: {
  maxTotalTags: parseInt(process.env.BATCH_MAX_TAGS || '60', 10),
  maxCasts: parseInt(process.env.BATCH_MAX_CASTS || '20', 10),
  pollIntervalMs: parseInt(process.env.BATCH_POLL_MS || '1000', 10),
  maxEstimatedGas: BigInt(process.env.BATCH_MAX_GAS || '6000000'),
},
```

**Phase 3: Create TagBatcherWorkflow (1.5 hours)**

Create `workflows/tagBatcherWorkflow.ts`:
- Continuous polling loop with `continueAsNew` every 1000 cycles
- Use `uuid4()` for batchId generation
- Binary split algorithm for gas estimation failures
- Single-job failures marked as `FAILED_RETRY`

**Phase 4: Register in Worker (30 min)**

1. Add activities to `FARCASTER_ACTIVITIES` in `worker.ts`
2. Export workflow from `workflows/index.ts`
3. No singleton startup logic needed - workflow started by listener or manually

**Phase 5: Tests (1 hour)**

Create `tests/unit/workflows/tagBatcherWorkflow.test.ts`:
- Test batch formation logic (tag budget, cast limit)
- Test binary split algorithm
- Test `continueAsNew` at cycle limit

### ABI for applyTagsForManyBestEffort

```typescript
const ETSChannelBatchABI = [
  {
    name: "applyTagsForManyBestEffort",
    type: "function",
    stateMutability: "payable",
    inputs: [
      {
        name: "_rawInput",
        type: "tuple[]",
        components: [
          { name: "targetURI", type: "string" },
          { name: "tagStrings", type: "string[]" },
          { name: "recordType", type: "string" },
        ],
      },
      { name: "_taggers", type: "address[]" },
      { name: "_jobIds", type: "bytes32[]" },
    ],
    outputs: [],
  },
  // ...existing owner, taggingFee functions
] as const;
```

### Contract Fee Calculation

The contract calculates fees per-job using `computeTaggingFeeFromRawInput()`. The channel must have sufficient balance pre-funded. Fee calculation happens in the contract loop, so we need to ensure the channel has enough ETH before calling.

### Revised Estimate

**Original**: 2-3 days
**Revised**: 1.5-2 days (less complexity than expected - `claimForBatch()` already exists)

### Success Criteria

- [ ] Activities added with correct policies
- [ ] Workflow uses `uuid4()` for deterministic batch IDs
- [ ] Workflow uses `claimForBatch()` for atomic job claiming
- [ ] Binary split works when estimateGas fails
- [ ] `continueAsNew` prevents history growth
- [ ] Configuration externalized via env vars
- [ ] Unit tests passing
