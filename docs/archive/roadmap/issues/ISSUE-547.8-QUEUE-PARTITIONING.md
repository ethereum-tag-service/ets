# Issue #547.8: Queue Partitioning

## Overview

```yaml
id: #547.8
status: IN_PROGRESS
priority: HIGH
dependencies: ["#547.7"]
estimated: "1-2 days"
type: "Implementation"
objective: "Split task queues by workflow type and isolate worker pools"
epic: #547
phase: "Phase 4"
branch: feature/547.8-queue-partitioning
started_date: 2026-01-16
```

## Problem Statement

All workflows share the same task queue and worker pool, which causes backlog coupling. High-latency workflows (clanker deploy, enrichment) can starve other workflows and inflate queue depth.

## Deliverables

- [ ] Dedicated task queues per workflow type
- [ ] Dedicated worker pools per queue
- [ ] Per-queue concurrency configuration
- [ ] Documentation for queue mapping

## Technical Approach

### Architecture Decision: Single Process, Multiple Workers

Create 3 Temporal Workers within a single process, each listening to a dedicated task queue. This approach:
- Keeps deployment simple (1 Fly.io machine)
- Provides queue isolation (backlogs don't affect each other)
- Can evolve to multi-process later if needed
- Works with existing per-wallet mutex architecture

### Queue Design

| Queue Name | Workflow | Wallet | Concurrency |
|------------|----------|--------|-------------|
| `ets-tag-coin-{env}` | TagCreatedWorkflow | ETSClanker (HD#3) | 1 activity |
| `ets-enrich-target-{env}` | TargetEnrichmentWorkflow | EventProcessor (HD#2) | 1 activity |
| `ets-farcaster-{env}` | FarcasterTagWorkflow | Tagcaster (HD#4) | 1 activity |

**Rationale for 1 activity concurrency per queue**:
- Each queue uses a single wallet type
- Per-wallet mutex already serializes transactions
- Setting concurrency to 1 avoids unnecessary queuing within Temporal
- Workflows can still run concurrently (separate setting)

---

## Current State Reference

### Existing Workflow Start Locations

Workflows are currently started with `this.config.temporal.taskQueue` (single shared queue):

| File | Line Numbers | Workflow | Current Code Pattern |
|------|--------------|----------|---------------------|
| `eventListener.ts` | 1302-1320, 1603-1620 | TagCreatedWorkflow | `taskQueue: this.config.temporal.taskQueue` |
| `eventListener.ts` | 1134-1147, 1222-1236, 1439-1452, 1525-1538 | TargetEnrichmentWorkflow | `taskQueue: this.config.temporal.taskQueue` |
| `castProcessor.ts` | 168-173 | FarcasterTagWorkflow | `taskQueue: this.config.taskQueue` |

### Current Worker Setup (worker.ts:95-109)

```typescript
// Current: Single worker with ALL activities
const activities = {
  fetchTargetMetadata,
  callEnrichTargetOnChain,
  deployClankerToken,
  generateTagImage,
  uploadToArweave,
  updateClankerTokenMetadata,
  resolveFarcasterUser,
  applyTagsForUser,
};

worker = await Worker.create({
  taskQueue: config.temporal.taskQueue,  // Single queue: "ets-workflows-{env}"
  workflowsPath: join(__dirname, "workflows"),  // All workflows
  activities,  // All activities
  maxConcurrentActivityTaskExecutions: 3,  // Shared across all activity types
});
```

### Current Config Pattern (config/index.ts:204-212)

Environment variable pattern for concurrency:
```typescript
const temporal = {
  // ...
  maxConcurrentActivities: Number.parseInt(process.env.MAX_CONCURRENT_ACTIVITIES || "10", 10),
  maxConcurrentWorkflows: Number.parseInt(process.env.MAX_CONCURRENT_WORKFLOWS || "100", 10),
};
```

---

## Implementation Plan

### Step 1: Add Queue Configuration to Config

**File**: `apps/temporal-processor/src/config/index.ts`

**Reference**: Follow existing pattern at lines 204-212 for env var parsing.

Add new interface and configuration for task queues:

```typescript
// New types for queue configuration (add after line 106)
export interface TaskQueueConfig {
  name: string;
  maxConcurrentActivities: number;
  maxConcurrentWorkflows: number;
}

export interface TaskQueuesConfig {
  tagCoin: TaskQueueConfig;
  enrichTarget: TaskQueueConfig;
  farcaster: TaskQueueConfig;
}

// Add to Config interface (line 43-106)
interface Config {
  // ... existing fields ...
  taskQueues: TaskQueuesConfig;
}
```

**Environment Variables** (follow existing naming pattern):
```typescript
// Add to createConfig() after temporal config (around line 212)
const taskQueues: TaskQueuesConfig = {
  tagCoin: {
    name: `ets-tag-coin-${env.name}`,
    maxConcurrentActivities: Number.parseInt(
      process.env.TAG_COIN_MAX_CONCURRENT_ACTIVITIES || "1", 10
    ),
    maxConcurrentWorkflows: Number.parseInt(
      process.env.TAG_COIN_MAX_CONCURRENT_WORKFLOWS || "50", 10
    ),
  },
  enrichTarget: {
    name: `ets-enrich-target-${env.name}`,
    maxConcurrentActivities: Number.parseInt(
      process.env.ENRICH_TARGET_MAX_CONCURRENT_ACTIVITIES || "1", 10
    ),
    maxConcurrentWorkflows: Number.parseInt(
      process.env.ENRICH_TARGET_MAX_CONCURRENT_WORKFLOWS || "50", 10
    ),
  },
  farcaster: {
    name: `ets-farcaster-${env.name}`,
    maxConcurrentActivities: Number.parseInt(
      process.env.FARCASTER_MAX_CONCURRENT_ACTIVITIES || "1", 10
    ),
    maxConcurrentWorkflows: Number.parseInt(
      process.env.FARCASTER_MAX_CONCURRENT_WORKFLOWS || "50", 10
    ),
  },
};
```

### Step 2: Create Multi-Worker Startup in worker.ts

**File**: `apps/temporal-processor/src/worker.ts`

**What Changes**:
- Split the single `activities` object (lines 12-21) into 3 per-queue activity sets
- Replace single worker creation (lines 95-109) with 3 workers
- `workflowsPath` stays **shared** (all workers point to same workflows directory - Temporal ignores workflows not routed to that queue)

**Refactored Code**:

```typescript
import { type Config, type TaskQueueConfig, getConfig } from "./config/index.js";

// Activity sets per queue (replaces single activities object at lines 12-21)
// Each set contains ONLY the activities used by that queue's workflows
const TAG_COIN_ACTIVITIES = {
  deployClankerToken,
  generateTagImage,
  uploadToArweave,
  updateClankerTokenMetadata,
};

const ENRICH_TARGET_ACTIVITIES = {
  fetchTargetMetadata,
  callEnrichTargetOnChain,
};

const FARCASTER_ACTIVITIES = {
  resolveFarcasterUser,
  applyTagsForUser,
};

// Store all workers for cleanup (replaces single worker at line 26)
let workers: Worker[] = [];
let connection: NativeConnection | null = null;

// Helper to create a worker for a specific queue
async function createQueueWorker(
  connection: NativeConnection,
  config: Config,
  queueConfig: TaskQueueConfig,
  activities: Record<string, unknown>,
  queueLabel: string,
): Promise<Worker> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = dirname(__filename);

  logger.info(
    {
      queue: queueConfig.name,
      activityCount: Object.keys(activities).length,
      activities: Object.keys(activities),
      maxConcurrentActivities: queueConfig.maxConcurrentActivities,
      maxConcurrentWorkflows: queueConfig.maxConcurrentWorkflows,
    },
    `Creating ${queueLabel} worker`,
  );

  return Worker.create({
    connection,
    namespace: config.temporal.namespace,
    taskQueue: queueConfig.name,
    workflowsPath: join(__dirname, "workflows"),  // Shared - Temporal ignores unmatched workflows
    activities,
    identity: `${config.temporal.workerId}-${queueLabel}`,
    maxConcurrentActivityTaskExecutions: queueConfig.maxConcurrentActivities,
    maxConcurrentWorkflowTaskExecutions: queueConfig.maxConcurrentWorkflows,
  });
}

// Updated startWorker (replaces lines 52-134)
export async function startWorker() {
  await cleanupWorker();  // Clean up existing instances

  try {
    logger.info("Starting Temporal workers (multi-queue mode)...");

    const config = await getConfig();

    // Create connection (shared by all workers)
    const connectionOptions: any = {
      address: config.temporal.serverUrl,
    };

    if (config.temporal.isCloud) {
      if (config.temporal.apiKey) {
        connectionOptions.tls = true;
        connectionOptions.apiKey = config.temporal.apiKey;
      } else {
        throw new Error("Temporal Cloud requires TEMPORAL_API_KEY");
      }
    }

    connection = await NativeConnection.connect(connectionOptions);

    // Create workers for each queue
    const tagCoinWorker = await createQueueWorker(
      connection,
      config,
      config.taskQueues.tagCoin,
      TAG_COIN_ACTIVITIES,
      "tag-coin",
    );
    const enrichTargetWorker = await createQueueWorker(
      connection,
      config,
      config.taskQueues.enrichTarget,
      ENRICH_TARGET_ACTIVITIES,
      "enrich-target",
    );
    const farcasterWorker = await createQueueWorker(
      connection,
      config,
      config.taskQueues.farcaster,
      FARCASTER_ACTIVITIES,
      "farcaster",
    );

    workers = [tagCoinWorker, enrichTargetWorker, farcasterWorker];

    logger.info(
      {
        queues: [
          config.taskQueues.tagCoin.name,
          config.taskQueues.enrichTarget.name,
          config.taskQueues.farcaster.name,
        ],
        workerCount: workers.length,
      },
      "All workers created, starting...",
    );

    // Run all workers concurrently (blocks until shutdown)
    await Promise.all(workers.map((w) => w.run()));

    logger.info("All Temporal workers started successfully");
  } catch (err) {
    logger.error({ error: err }, "Failed to start workers");
    process.exit(1);
  }
}

// Updated cleanup (replaces lines 29-50)
export async function cleanupWorker() {
  for (const worker of workers) {
    logger.info({ identity: worker.options.identity }, "Shutting down worker...");
    try {
      worker.shutdown();
    } catch (error) {
      logger.error({ error }, "Error shutting down worker");
    }
  }
  workers = [];

  if (connection) {
    logger.info("Closing connection...");
    try {
      await connection.close();
      connection = null;
    } catch (error) {
      logger.error({ error }, "Error closing connection");
    }
  }
}
```

### Step 3: Route Workflows to Correct Queues

**File**: `apps/temporal-processor/src/handlers/eventListener.ts`

**Changes Required** (search for `this.config.temporal.taskQueue` and replace):

| Location | Workflow | Change To |
|----------|----------|-----------|
| Line 1135, 1440 | TargetEnrichmentWorkflow | `this.config.taskQueues.enrichTarget.name` |
| Line 1223, 1526 | TargetEnrichmentWorkflow | `this.config.taskQueues.enrichTarget.name` |
| Line 1303, 1604 | TagCreatedWorkflow | `this.config.taskQueues.tagCoin.name` |

**Example change at line 1303**:
```typescript
// Before:
await this.temporalClient.workflow.start("TagCreatedWorkflow", {
  taskQueue: this.config.temporal.taskQueue,  // Line 1304
  workflowId,
  // ...
});

// After:
await this.temporalClient.workflow.start("TagCreatedWorkflow", {
  taskQueue: this.config.taskQueues.tagCoin.name,  // Route to dedicated queue
  workflowId,
  // ...
});
```

---

**File**: `apps/temporal-processor/src/handlers/castProcessor.ts`

**Change at line 170**:
```typescript
// Before (line 170):
taskQueue: this.config.taskQueue,

// After:
taskQueue: this.config.taskQueue,  // Already receives queue from config
```

The `CastProcessorConfig.taskQueue` already exists (line 41). Update the caller to pass the farcaster queue.

---

**File**: `apps/temporal-processor/src/handlers/farcasterListener.ts`

**Change at lines 71-74**:
```typescript
// Before:
const processorConfig: CastProcessorConfig = {
  taskQueue: this.config.temporal.taskQueue,
  tagcasterOperatorAddress,
};

// After:
const processorConfig: CastProcessorConfig = {
  taskQueue: this.config.taskQueues.farcaster.name,  // Route to dedicated queue
  tagcasterOperatorAddress,
};
```

### Step 4: Update Environment Configuration

**File**: `.env.template`

Add new section after line 47 (Temporal Cloud section):

```bash
# ========================================
# SECTION 6: Queue Partitioning (Optional)
# ========================================
# Per-queue concurrency overrides (defaults are optimized for single-wallet isolation)
# TAG_COIN_MAX_CONCURRENT_ACTIVITIES=1
# TAG_COIN_MAX_CONCURRENT_WORKFLOWS=50
# ENRICH_TARGET_MAX_CONCURRENT_ACTIVITIES=1
# ENRICH_TARGET_MAX_CONCURRENT_WORKFLOWS=50
# FARCASTER_MAX_CONCURRENT_ACTIVITIES=1
# FARCASTER_MAX_CONCURRENT_WORKFLOWS=50
```

---

## Files to Modify

| File | Change |
|------|--------|
| `apps/temporal-processor/src/config/index.ts` | Add `TaskQueueConfig`, `TaskQueuesConfig` interfaces; add `taskQueues` to Config; add env var parsing |
| `apps/temporal-processor/src/worker.ts` | Split activities into 3 sets; create 3 workers; update cleanup |
| `apps/temporal-processor/src/handlers/eventListener.ts` | Replace `this.config.temporal.taskQueue` with queue-specific names (6 locations) |
| `apps/temporal-processor/src/handlers/farcasterListener.ts` | Line 72: Change `taskQueue` to `config.taskQueues.farcaster.name` |
| `.env.template` | Add Section 6 documenting queue concurrency env vars |

---

## Acceptance Criteria

- [ ] Each workflow type runs on its own queue
- [ ] Worker concurrency is configurable per queue
- [ ] Queue backlog in one workflow does not block others
- [ ] Queue names are documented and enforced in config
- [ ] Temporal UI shows distinct task queues with active workers

---

## Verification Steps

### Local Testing

1. **Start local Temporal**: `./scripts/stack/stack-manager.sh start all --profile dev-full`
2. **Deploy contracts**: `cd packages/contracts && pnpm deploy:localhost`
3. **Start processor**: `cd apps/temporal-processor && pnpm dev`
4. **Verify in Temporal UI** (http://localhost:8233):
   - Navigate to "Task Queues" in left sidebar
   - 3 task queues visible: `ets-tag-coin-local`, `ets-enrich-target-local`, `ets-farcaster-local`
   - Click each queue → "Workers" tab → 1 active worker with correct identity

### Functional Testing

1. **Trigger TagCreated event**:
   ```bash
   # From packages/contracts directory
   pnpm hardhat run scripts/test/create-tag.ts --network localhost
   ```
   → Verify workflow appears in `ets-tag-coin-local` queue in Temporal UI

2. **Trigger TargetCreated event**:
   ```bash
   pnpm hardhat run scripts/test/create-target.ts --network localhost
   ```
   → Verify workflow appears in `ets-enrich-target-local` queue

3. **Send Farcaster cast** (if TAGCASTER_ENABLED=true):
   → Verify workflow appears in `ets-farcaster-local` queue

### Isolation Testing

Use the load generator script to prove queue isolation:

**Create test script**: `apps/temporal-processor/scripts/test-queue-isolation.ts`

```typescript
/**
 * Queue Isolation Test
 *
 * 1. Floods the tag-coin queue with slow activities
 * 2. Triggers a target enrichment workflow
 * 3. Verifies target workflow completes while tag-coin queue is still processing
 */
import { Client, Connection } from "@temporalio/client";

async function main() {
  const connection = await Connection.connect({ address: "localhost:7233" });
  const client = new Client({ connection, namespace: "default" });

  console.log("Step 1: Flooding tag-coin queue with 10 TagCreated workflows...");
  const tagWorkflows = [];
  for (let i = 0; i < 10; i++) {
    const handle = await client.workflow.start("TagCreatedWorkflow", {
      taskQueue: "ets-tag-coin-local",
      workflowId: `isolation-test-tag-${Date.now()}-${i}`,
      args: [{
        tagId: `${9999 + i}`,
        originalInput: `#isolationtest${i}`,
        displayVersion: `#IsolationTest${i}`,
        machineName: `isolationtest${i}`,
        creator: "0x0000000000000000000000000000000000000001",
        channel: "test",
        transactionHash: `0x${"0".repeat(64)}`,
        blockNumber: "0",
        chainId: 31337,
        timestamp: new Date().toISOString(),
        workflowId: `isolation-test-tag-${Date.now()}-${i}`,
      }],
    });
    tagWorkflows.push(handle);
    console.log(`  Started workflow: ${handle.workflowId}`);
  }

  console.log("\nStep 2: Starting target enrichment workflow on separate queue...");
  const startTime = Date.now();
  const targetHandle = await client.workflow.start("TargetEnrichmentWorkflow", {
    taskQueue: "ets-enrich-target-local",
    workflowId: `isolation-test-target-${Date.now()}`,
    args: [{
      targetId: "99999",
      targetURI: "https://example.com/test",
      createdBy: "0x0000000000000000000000000000000000000001",
      blockNumber: "0",
      transactionHash: `0x${"0".repeat(64)}`,
      workflowId: `isolation-test-target-${Date.now()}`,
    }],
  });

  console.log("\nStep 3: Waiting for target workflow to complete...");
  await targetHandle.result();
  const elapsed = Date.now() - startTime;

  console.log(`\n✅ Target workflow completed in ${elapsed}ms`);
  console.log("   (Tag-coin queue may still be processing - check Temporal UI)");

  // Check how many tag workflows are still running
  const pendingTagWorkflows = await Promise.all(
    tagWorkflows.map(async (h) => {
      const desc = await h.describe();
      return desc.status.name === "RUNNING" ? 1 : 0;
    })
  );
  const stillRunning = pendingTagWorkflows.reduce((a, b) => a + b, 0);

  console.log(`\n📊 Tag workflows still running: ${stillRunning}/10`);
  if (stillRunning > 0 && elapsed < 5000) {
    console.log("✅ PASS: Target workflow completed while tag-coin queue was backlogged");
  } else if (stillRunning === 0) {
    console.log("⚠️  All tag workflows completed - increase activity duration for better test");
  }

  await connection.close();
}

main().catch(console.error);
```

**Run isolation test**:
```bash
cd apps/temporal-processor
npx tsx scripts/test-queue-isolation.ts
```

**Expected Result**: Target workflow completes in < 5 seconds while tag-coin workflows are still processing.

---

## Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| Process memory increases with 3 workers | Monitor via Fly.io metrics; workers are lightweight (~20MB each) |
| Workflow registration mismatch | Each queue registers all workflows via `workflowsPath`; Temporal ignores unmatched |
| Activity routing to wrong queue | Activities are registered per-worker; wrong queue = "activity not found" error (fail-fast) |
| Breaking existing deployments | Queue names are new; no migration needed for existing workflows |

---

## Future Considerations

- **Multi-process deployment**: If memory becomes an issue, can split into separate Fly.io machines per queue using `ENABLED_QUEUES` env var filter
- **Dynamic scaling**: Could add auto-scaling based on queue depth metrics
- **Activity-only workers**: For high-throughput, could have workflow-only and activity-only workers
