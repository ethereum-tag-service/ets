# Issue #558.5: TxFinalizer Activity

## Overview

```yaml
id: #558.5
status: NOT_STARTED
priority: HIGH
dependencies: ["#558.1", "#558.4"]
estimated: "1-2 days"
type: "Implementation"
objective: "Watch transaction receipts and finalize job status from JobSucceeded/JobFailed events"
epic: #558
phase: "Phase 5"
branch: feature/558.5-tx-finalizer
```

## Problem Statement

After the batcher submits a transaction, we need to:
- Wait for the transaction to be confirmed
- Parse `JobSucceeded` and `JobFailed` events from the receipt
- Update job status (CONFIRMED or FAILED_RETRY) based on per-job outcomes
- Handle transaction-level failures (revert, timeout)

## Deliverables

- [ ] Implement `finalizeBatchTransaction` activity
- [ ] Parse `JobSucceeded` and `JobFailed` logs
- [ ] Update job status based on event outcomes
- [ ] Handle transaction failures gracefully
- [ ] Integrate with batcher workflow
- [ ] Add retry logic for failed jobs (optional)

## Technical Approach

### Finalizer as Workflow or Activity?

**Decision: Activity** - The finalizer is a simple receipt-watching operation that fits the activity model. If we need long-running receipt watching, we can use Temporal's heartbeat mechanism.

### Implementation

```typescript
// apps/temporal-processor/src/activities/txFinalizer.ts

import { publicClient } from '../services/viem';
import { tagJobStore } from '../stores';
import { getTagcasterChannelAbi } from '../services/contracts';
import { decodeEventLog } from 'viem';
import { getComponentLogger } from '../utils/logger';

const logger = getComponentLogger('TxFinalizer');

export interface FinalizationResult {
  confirmed: string[];    // jobIds that succeeded
  failed: string[];       // jobIds that failed
  txStatus: 'success' | 'reverted' | 'timeout';
}

export async function finalizeBatchTransaction(
  txHash: string,
  jobIds: string[]
): Promise<FinalizationResult> {
  logger.info({ txHash, jobCount: jobIds.length }, 'Waiting for transaction receipt');

  try {
    // Wait for receipt with timeout
    const receipt = await publicClient.waitForTransactionReceipt({
      hash: txHash as `0x${string}`,
      timeout: 120_000, // 2 minutes
      confirmations: 1,
    });

    if (receipt.status === 'reverted') {
      // Entire transaction reverted - mark all jobs for retry
      logger.warn({ txHash }, 'Transaction reverted');
      await tagJobStore.markFailedRetry(jobIds, 'Transaction reverted');

      return {
        confirmed: [],
        failed: jobIds,
        txStatus: 'reverted',
      };
    }

    // Parse JobSucceeded and JobFailed events
    const { succeeded, failed } = parseJobEvents(receipt.logs);

    // Update job statuses
    if (succeeded.length > 0) {
      await tagJobStore.markConfirmed(succeeded, txHash);
      logger.info({ txHash, count: succeeded.length }, 'Jobs confirmed');
    }

    if (failed.length > 0) {
      await tagJobStore.markFailedRetry(failed, 'Job failed on-chain');
      logger.warn({ txHash, count: failed.length }, 'Jobs failed on-chain');
    }

    // Handle jobs not in any event (unexpected - log warning)
    const eventJobIds = new Set([...succeeded, ...failed]);
    const missing = jobIds.filter(id => !eventJobIds.has(id));
    if (missing.length > 0) {
      logger.warn({ txHash, missing }, 'Jobs missing from events - marking for retry');
      await tagJobStore.markFailedRetry(missing, 'Missing from transaction events');
    }

    return {
      confirmed: succeeded,
      failed: [...failed, ...missing],
      txStatus: 'success',
    };

  } catch (error) {
    // Timeout or network error
    logger.error({ txHash, error }, 'Failed to get transaction receipt');

    // Don't mark as failed - might still confirm
    // Let retry policy handle re-checking
    throw error;
  }
}

interface ParsedEvents {
  succeeded: string[];
  failed: string[];
}

function parseJobEvents(logs: Log[]): ParsedEvents {
  const abi = getTagcasterChannelAbi();
  const succeeded: string[] = [];
  const failed: string[] = [];

  for (const log of logs) {
    try {
      const event = decodeEventLog({
        abi,
        data: log.data,
        topics: log.topics,
      });

      if (event.eventName === 'JobSucceeded') {
        const jobId = event.args.jobId as string;
        succeeded.push(jobId);
      } else if (event.eventName === 'JobFailed') {
        const jobId = event.args.jobId as string;
        failed.push(jobId);
      }
    } catch {
      // Not our event - ignore
    }
  }

  return { succeeded, failed };
}
```

### Integration with Batcher

Two options for triggering finalization:

#### Option A: Fire-and-Forget Activity Chain

```typescript
// In TagBatcherWorkflow after submitBatch
const tx = await activities.submitBatch(batch);

await activities.markBatchSubmitted({
  batchId: batch.batchId,
  txHash: tx.hash,
  jobIds: batch.jobs.map(j => j.jobId),
});

// Fire-and-forget finalization (activity will retry on failure)
await activities.finalizeBatchTransaction(tx.hash, batch.jobs.map(j => j.jobId));
```

#### Option B: Separate Finalizer Workflow (Recommended)

```typescript
// apps/temporal-processor/src/workflows/TxFinalizerWorkflow.ts

export async function TxFinalizerWorkflow(params: {
  txHash: string;
  batchId: string;
  jobIds: string[];
}): Promise<FinalizationResult> {
  const result = await activities.finalizeBatchTransaction(
    params.txHash,
    params.jobIds
  );

  // Optional: requeue failed jobs with backoff
  if (result.failed.length > 0) {
    await activities.requeueFailedJobs(result.failed);
  }

  return result;
}

// In TagBatcherWorkflow
const tx = await activities.submitBatch(batch);

// Start finalizer as child workflow
await startChild(TxFinalizerWorkflow, {
  workflowId: `tx-finalizer-${tx.hash}`,
  args: [{
    txHash: tx.hash,
    batchId: batch.batchId,
    jobIds: batch.jobs.map(j => j.jobId),
  }],
});

// Batcher continues immediately - doesn't wait for confirmation
```

### Retry Activity for Failed Jobs

```typescript
// apps/temporal-processor/src/activities/txFinalizer.ts

const MAX_RETRY_ATTEMPTS = 3;

export async function requeueFailedJobs(jobIds: string[]): Promise<void> {
  for (const jobId of jobIds) {
    const job = await tagJobStore.getJob(jobId);
    if (!job) continue;

    if (job.attemptCount >= MAX_RETRY_ATTEMPTS) {
      // Too many failures - mark as final
      await tagJobStore.markFailedFinal(jobId, 'Max retry attempts exceeded');
      logger.warn({ jobId, attempts: job.attemptCount }, 'Job permanently failed');
    } else {
      // Reset to pending for retry
      await tagJobStore.resetForRetry([jobId]);
      logger.info({ jobId, attempts: job.attemptCount }, 'Job requeued for retry');
    }
  }
}
```

### Files to Create

| File | Purpose |
|------|---------|
| `apps/temporal-processor/src/activities/txFinalizer.ts` | Finalization activity |
| `apps/temporal-processor/src/workflows/TxFinalizerWorkflow.ts` | Finalizer workflow (Option B) |

### Files to Modify

| File | Change |
|------|--------|
| `apps/temporal-processor/src/workflows/TagBatcherWorkflow.ts` | Start finalizer after submission |
| `apps/temporal-processor/src/activities/index.ts` | Export finalizer activities |
| `apps/temporal-processor/src/worker.ts` | Register finalizer workflow |

## Acceptance Criteria

- [ ] Finalizer waits for transaction receipt
- [ ] `JobSucceeded` events parsed → jobs marked CONFIRMED
- [ ] `JobFailed` events parsed → jobs marked FAILED_RETRY
- [ ] Transaction reverts → all jobs marked FAILED_RETRY
- [ ] Missing events → jobs marked for retry with warning
- [ ] Retry logic respects max attempts
- [ ] Batcher doesn't block waiting for confirmation

## Dependencies

- **#558.1 Contract Methods**: Events `JobSucceeded` and `JobFailed` must exist
- **#558.4 TagBatcherWorkflow**: Triggers finalizer after submission

## Notes

- Using child workflow (Option B) decouples batch submission from confirmation
- Batcher throughput not limited by confirmation latency
- Failed jobs automatically requeue with backoff
- Max 3 attempts before permanent failure (configurable)

---

## Event Schema (from Contract)

```solidity
event JobSucceeded(
    bytes32 indexed jobId,
    address indexed tagger,
    uint256 fee,
    uint256 tagCount
);

event JobFailed(
    bytes32 indexed jobId,
    bytes reason
);
```

### Example Log Parsing

```typescript
// Successful job
{
  eventName: 'JobSucceeded',
  args: {
    jobId: '0xcast123...',
    tagger: '0xuser...',
    fee: 1000000000000000n,
    tagCount: 3n,
  }
}

// Failed job
{
  eventName: 'JobFailed',
  args: {
    jobId: '0xcast456...',
    reason: '0x...' // ABI-encoded revert reason
  }
}
```

Generated from Epic #558 - Tagcaster Level 0 Batching

---

## Validated Implementation Plan

_Validated 2026-01-24 via codebase analysis_

### Critical Corrections to Original Spec

**1. No Global `publicClient` Export**
- The spec assumes `import { publicClient } from '../services/viem'` but this doesn't exist
- Must create publicClient inline using established patterns from `targetEnrichmentActivities.ts:113-116`

**2. No Global `tagJobStore` Export**
- Must use `getTagJobStore()` singleton factory from `'../stores/index.js'`

**3. ABI Import Pattern**
- No `getTagcasterChannelAbi()` function exists
- Use: `import { ETSChannelABI } from '@ethereum-tag-service/contracts/abis'`

**4. Activity Policy Classification**
- Finalizer is a read-only RPC operation waiting for receipts
- Should use new `TX_RECEIPT_POLICY` with extended timeout (5 minutes)

### Verified Codebase Patterns

**Public Client Creation** (from `targetEnrichmentActivities.ts:113-116`):
```typescript
import { createPublicClient } from 'viem';
import { createFallbackTransport } from '../utils/rpcTransport.js';
import { getChain } from '../utils/chainConfig.js';
import { getConfig } from '../config/index.js';

const config = await getConfig();
const chain = getChain(config.blockchain.chainId);
const publicClient = createPublicClient({
  chain,
  transport: createFallbackTransport(config.blockchain.chainId, config.blockchain.rpcUrl),
});
```

**TagJobStore Access** (from `stores/index.ts:118`):
```typescript
import { getTagJobStore } from '../stores/index.js';
const store = getTagJobStore(); // Singleton pattern
```

**Activity Registration** (from `worker.ts:23-44`):
```typescript
const FARCASTER_ACTIVITIES = {
  resolveFarcasterUser,
  applyTagsForUser,
  enqueueTagJob,
  finalizeBatchTransaction, // Add here
  requeueFailedJobs,        // Add here
};
```

### Verified File Locations

| File | Status | Purpose |
|------|--------|---------|
| `apps/temporal-processor/src/activities/txFinalizer.ts` | CREATE | Finalization activities |
| `apps/temporal-processor/src/workflows/TxFinalizerWorkflow.ts` | CREATE | Finalizer workflow |
| `apps/temporal-processor/src/activities/index.ts` | MODIFY | Export finalizer activities |
| `apps/temporal-processor/src/worker.ts` | MODIFY | Register activities |
| `apps/temporal-processor/src/utils/activityPolicies.ts` | MODIFY | Add TX_RECEIPT_POLICY |

### Verified TagJobStore Interface (from `PostgresTagJobStore.ts`)

All required methods exist:
- `markConfirmed(jobIds, txHash)` - validates txHash matches stored value
- `markFailedRetry(jobIds, lastError)` - increments attemptCount automatically
- `markFailedFinal(jobId, lastError)` - marks permanently failed
- `getJob(jobId)` - retrieves job for retry logic
- `resetForRetry(jobIds)` - resets to PENDING status

### Implementation Sequence

**Phase 1: Add Activity Policy** (5 min)
- Append `TX_RECEIPT_POLICY` to `activityPolicies.ts`
- 5-minute timeout, 5 retries with exponential backoff

**Phase 2: Create txFinalizer.ts** (1 hour)
- `finalizeBatchTransaction(params)` - wait for receipt, parse events, update statuses
- `requeueFailedJobs(params)` - reset failed jobs with retry limit
- Use idempotency logging pattern from existing activities

**Phase 3: Export Activities** (5 min)
- Add `export * from "./txFinalizer.js"` to `activities/index.ts`

**Phase 4: Register in Worker** (10 min)
- Add `finalizeBatchTransaction` and `requeueFailedJobs` to `FARCASTER_ACTIVITIES`

**Phase 5: Create TxFinalizerWorkflow** (30 min)
- Child workflow pattern for fire-and-forget finalization
- Called from TagBatcherWorkflow (when #558.4 complete)

**Phase 6: Integration Tests** (1 hour)
- Mock receipt with JobSucceeded → verify markConfirmed
- Mock receipt with JobFailed → verify markFailedRetry
- Mock reverted tx → verify all jobs marked failed

### Key Implementation Details

**Activity Signature** (corrected from spec):
```typescript
export async function finalizeBatchTransaction(params: {
  txHash: string;
  jobIds: string[];
  idempotencyKey?: string;
}): Promise<FinalizationResult>
```

**TX_RECEIPT_POLICY**:
```typescript
export const TX_RECEIPT_POLICY: ActivityOptions = {
  startToCloseTimeout: "5 minutes",
  retry: {
    initialInterval: "2 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 5,
    maximumInterval: "30 seconds",
  },
};
```

### Risk Mitigation

1. **ETSChannelABI Availability**: Verify `ETSChannelABI` is exported from contracts package. If not, load from Ignition artifacts.

2. **Missing Events Edge Case**: Compare `jobIds` with parsed events, log CRITICAL error for mismatches, mark missing jobs as FAILED_RETRY.

3. **Long Receipt Wait**: 5-minute timeout + 5 retries = up to 25 minutes total wait time for network congestion.

### Success Criteria

- [x] Finalizer waits for transaction receipt (verified: `publicClient.waitForTransactionReceipt`)
- [x] `JobSucceeded` events parsed → jobs marked CONFIRMED
- [x] `JobFailed` events parsed → jobs marked FAILED_RETRY
- [x] Transaction reverts → all jobs marked FAILED_RETRY
- [x] Missing events → jobs marked for retry with warning
- [x] Retry logic respects max attempts (MAX_RETRY_ATTEMPTS = 3)
- [x] Batcher doesn't block waiting for confirmation (child workflow pattern)
