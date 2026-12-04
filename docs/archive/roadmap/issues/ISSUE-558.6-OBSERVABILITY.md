# Issue #558.6: Observability & Metrics

## Overview

```yaml
id: #558.6
status: IN_PROGRESS
priority: MEDIUM
dependencies: ["#558.4", "#558.5"]
estimated: "1.5 days"
type: "Implementation"
objective: "Document batching architecture with metric emission points, then implement metrics and alerts"
epic: #558
phase: "Phase 6"
branch: feature/558.6-observability
```

## Problem Statement

The batching system introduces new failure modes and performance characteristics that need monitoring:
- Job queue depth and throughput
- Batch formation efficiency
- Gas estimation accuracy
- Transaction confirmation latency
- Failure rates and patterns

Without observability, production issues will be invisible until users complain.

## Deliverables

### Phase A: Architecture Documentation (Prerequisite)
- [x] Create batching flow sequence diagram (Mermaid)
- [x] Annotate diagram with metric emission points
- [x] Document metric-to-component mapping table

### Phase B: Metrics Implementation
- [x] Add job queue metrics (depth, throughput)
- [x] Add batch formation metrics (size, tag count)
- [x] Add transaction metrics (gas used, confirmation time)
- [x] Add success/failure metrics
- [x] Add Prometheus `/metrics` endpoint on port 9091
- [x] Add `/health` endpoint for liveness checks
- [x] Create alert rules reference file (not deployed)

## Technical Approach

### Phase A: Architecture Documentation

Before implementing metrics, we need documentation that connects each metric to its source in the system architecture. This serves as a "Rosetta Stone" for operators interpreting dashboards.

#### Batching Flow Diagram

Create a Mermaid sequence diagram showing the complete data flow:

> **Note**: Diagram uses shorthand metric names (e.g., `ets_jobs_enqueued++`). Actual Prometheus metrics use `_total` suffix for counters per naming convention (e.g., `ets_jobs_enqueued_total`).

```mermaid
sequenceDiagram
    participant FC as Farcaster Event
    participant FTW as FarcasterTagWorkflow
    participant TJS as TagJobStore
    participant TBW as TagBatcherWorkflow
    participant ETSc as ETSChannel Contract
    participant TFW as TxFinalizerWorkflow

    FC->>FTW: Cast with hashtags
    FTW->>FTW: Resolve tagger address
    FTW->>TJS: enqueueTagJob()
    Note over TJS: 📊 ets_jobs_enqueued++<br/>Status: PENDING

    loop Every flush interval
        TBW->>TJS: fetchPendingJobs()
        TBW->>TBW: Form batch (≤60 tags, ≤20 jobs)
        Note over TBW: 📊 ets_batch_size.observe()<br/>📊 ets_batch_tags.observe()

        TBW->>ETSc: estimateGas()
        Note over TBW: 📊 ets_tx_gas_estimated.observe()

        alt Gas OK
            TBW->>ETSc: applyTagsForManyBestEffort()
            TBW->>TJS: markSubmitted(jobIds, txHash)
            Note over TJS: 📊 ets_batches_submitted++<br/>Status: SUBMITTED
        else Gas Failed
            TBW->>TBW: Binary split batch
            Note over TBW: 📊 ets_batch_splits++
        end
    end

    TBW->>TFW: startChild(txHash, jobIds)
    TFW->>ETSc: waitForTransactionReceipt()
    Note over TFW: 📊 ets_tx_confirmation_time.observe()

    alt Transaction Success
        TFW->>TFW: Parse JobSucceeded/JobFailed events
        TFW->>TJS: markConfirmed(succeededIds)
        Note over TJS: 📊 ets_jobs_completed++<br/>Status: CONFIRMED
        TFW->>TJS: markFailedRetry(failedIds)
        Note over TJS: 📊 ets_jobs_failed++<br/>Status: FAILED_RETRY
    else Transaction Reverted
        Note over TFW: 📊 ets_tx_reverted++
        TFW->>TJS: markFailedRetry(allJobIds)
    end

    opt Retry Logic
        TFW->>TJS: requeueFailedJobs()
        alt Under max attempts
            Note over TJS: Status: PENDING (retry)
        else Max attempts exceeded
            TJS->>TJS: markFailedFinal()
            Note over TJS: 📊 ets_jobs_failed_final++<br/>Status: FAILED_FINAL
        end
    end
```

#### Metric-to-Component Mapping

| Metric | Component | Emission Point | What It Means |
|--------|-----------|----------------|---------------|
| `ets_jobs_enqueued` | TagJobStore | `enqueue()` | New cast received and queued |
| `ets_jobs_pending` | MetricsWorker | Periodic poll | Backlog size (processing capacity) |
| `ets_jobs_completed` | TagJobStore | `markConfirmed()` | Successfully tagged on-chain |
| `ets_jobs_failed` | TagJobStore | `markFailedRetry()` | Failed but will retry |
| `ets_jobs_failed_final` | TagJobStore | `markFailedFinal()` | Permanently failed after max retries |
| `ets_batches_submitted` | batchTagging | `submitBatch()` | Batch sent to chain |
| `ets_batch_size` | batchTagging | `submitBatch()` | Jobs per batch (efficiency) |
| `ets_batch_tags` | batchTagging | `submitBatch()` | Tags per batch (gas correlation) |
| `ets_batch_splits` | batchTagging | Binary split logic | Gas estimation failures |
| `ets_tx_gas_estimated` | batchTagging | `estimateGas()` | Pre-flight gas estimate |
| `ets_tx_gas_used` | txFinalizer | Receipt parsing | Actual gas consumed |
| `ets_tx_confirmation_time` | txFinalizer | Receipt received | Chain latency |
| `ets_tx_reverted` | txFinalizer | Receipt status check | Transaction failures |

#### File Location

```
docs/architecture/sequences/tagcaster-batching-flow.md
```

This diagram lives alongside other architecture documentation and serves as the canonical reference for the batching system's data flow and metric emission points.

---

### Phase B: Metrics Implementation

### Metrics to Track

#### Job Queue Metrics

| Metric | Type | Description |
|--------|------|-------------|
| `ets_jobs_enqueued_total` | Counter | Jobs enqueued |
| `ets_jobs_pending` | Gauge | Current pending job count |
| `ets_jobs_completed_total` | Counter | Jobs confirmed |
| `ets_jobs_failed_total` | Counter | Jobs failed (retryable) |
| `ets_jobs_failed_final_total` | Counter | Jobs permanently failed |

#### Batch Metrics

| Metric | Type | Description |
|--------|------|-------------|
| `ets_batches_submitted_total` | Counter | Batches submitted |
| `ets_batch_size` | Histogram | Jobs per batch |
| `ets_batch_tags` | Histogram | Total tags per batch |
| `ets_batch_splits_total` | Counter | Binary splits due to gas failures |

#### Transaction Metrics

| Metric | Type | Description |
|--------|------|-------------|
| `ets_tx_gas_estimated` | Histogram | Estimated gas per batch |
| `ets_tx_gas_used` | Histogram | Actual gas used per batch |
| `ets_tx_confirmation_time_ms` | Histogram | Time to confirmation |
| `ets_tx_reverted_total` | Counter | Reverted transactions |

> **Naming Convention**: Prometheus-style with underscores. Counters use `_total` suffix per [Prometheus naming best practices](https://prometheus.io/docs/practices/naming/).

### Implementation

```typescript
// apps/temporal-processor/src/utils/metrics.ts

import { Counter, Gauge, Histogram } from 'prom-client';

// Job metrics
export const jobsEnqueued = new Counter({
  name: 'ets_jobs_enqueued_total',
  help: 'Total jobs enqueued',
});

export const jobsPending = new Gauge({
  name: 'ets_jobs_pending',
  help: 'Current pending job count',
});

export const jobsCompleted = new Counter({
  name: 'ets_jobs_completed_total',
  help: 'Total jobs confirmed',
});

export const jobsFailed = new Counter({
  name: 'ets_jobs_failed_total',
  help: 'Total jobs failed (retryable)',
});

export const jobsFailedFinal = new Counter({
  name: 'ets_jobs_failed_final_total',
  help: 'Total jobs permanently failed',
});

// Batch metrics
export const batchesSubmitted = new Counter({
  name: 'ets_batches_submitted_total',
  help: 'Total batches submitted',
});

export const batchSize = new Histogram({
  name: 'ets_batch_size',
  help: 'Jobs per batch',
  buckets: [1, 2, 5, 10, 15, 20],
});

export const batchTags = new Histogram({
  name: 'ets_batch_tags',
  help: 'Total tags per batch',
  buckets: [5, 10, 20, 30, 40, 50, 60],
});

export const batchSplits = new Counter({
  name: 'ets_batch_splits_total',
  help: 'Binary splits due to gas estimation failure',
});

// Transaction metrics
export const txGasEstimated = new Histogram({
  name: 'ets_tx_gas_estimated',
  help: 'Estimated gas per batch',
  buckets: [500000, 1000000, 2000000, 4000000, 6000000, 8000000],
});

export const txGasUsed = new Histogram({
  name: 'ets_tx_gas_used',
  help: 'Actual gas used per batch',
  buckets: [500000, 1000000, 2000000, 4000000, 6000000, 8000000],
});

export const txConfirmationTime = new Histogram({
  name: 'ets_tx_confirmation_time_ms',
  help: 'Transaction confirmation time in milliseconds',
  buckets: [1000, 5000, 10000, 30000, 60000, 120000],
});

export const txReverted = new Counter({
  name: 'ets_tx_reverted_total',
  help: 'Total reverted transactions',
});
```

### Instrumentation Points

#### In TagJobStore

```typescript
// apps/temporal-processor/src/stores/PostgresTagJobStore.ts

import * as metrics from '../utils/metrics.js';

export class PostgresTagJobStore implements TagJobStore {
  async enqueue(job: TagJobInput): Promise<boolean> {
    const created = await this._enqueue(job);
    if (created) {
      metrics.jobsEnqueued.inc();
    }
    return created;
  }

  async markConfirmed(jobIds: string[], txHash: string): Promise<void> {
    await this._markConfirmed(jobIds, txHash);
    metrics.jobsCompleted.inc(jobIds.length);
  }

  async markFailedRetry(jobIds: string[], reason: string): Promise<void> {
    await this._markFailedRetry(jobIds, reason);
    metrics.jobsFailed.inc(jobIds.length);
  }

  async markFailedFinal(jobId: string, reason: string): Promise<void> {
    await this._markFailedFinal(jobId, reason);
    metrics.jobsFailedFinal.inc();
  }
}
```

#### In TagBatcherWorkflow Activities

```typescript
// apps/temporal-processor/src/activities/batchTaggingActivities.ts

import * as metrics from '../utils/metrics.js';

export async function submitBatch(batch: TagBatch): Promise<{ hash: string }> {
  const startTime = Date.now();

  const hash = await _submitBatch(batch);

  // Record metrics
  metrics.batchesSubmitted.inc();
  metrics.batchSize.observe(batch.jobs.length);
  metrics.batchTags.observe(batch.totalTags);

  return { hash };
}

export async function estimateGasBatch(batch: TagBatch): Promise<EstimateResult> {
  const result = await _estimateGas(batch);

  if (result.ok && result.gas) {
    metrics.txGasEstimated.observe(Number(result.gas));
  }

  return result;
}

// In binary split logic
async function submitWithPreflightAndSplit(batch: TagBatch): Promise<void> {
  const ok = await trySubmit(batch);
  if (ok) return;

  if (batch.jobs.length > 1) {
    metrics.batchSplits.inc();
    // ... split and recurse
  }
}
```

#### In TxFinalizer

```typescript
// apps/temporal-processor/src/activities/txFinalizer.ts

import * as metrics from '../utils/metrics.js';

export async function finalizeBatchTransaction(
  txHash: string,
  jobIds: string[]
): Promise<FinalizationResult> {
  const startTime = Date.now();

  const receipt = await publicClient.waitForTransactionReceipt({...});

  // Record confirmation time
  metrics.txConfirmationTime.observe(Date.now() - startTime);

  if (receipt.status === 'reverted') {
    metrics.txReverted.inc();
  }

  if (receipt.gasUsed) {
    metrics.txGasUsed.observe(Number(receipt.gasUsed));
  }

  // ... rest of finalization
}
```

### Periodic Queue Depth Update

The queue depth polling runs as part of the metrics server startup (not a separate worker file):

```typescript
// In apps/temporal-processor/src/server.ts

import * as metrics from './utils/metrics.js';
import { getTagJobStore } from './stores/index.js';

async function updateQueueDepthMetrics(): Promise<void> {
  const store = getTagJobStore();
  const pendingCount = await store.countByStatus('PENDING');
  const submittedCount = await store.countByStatus('SUBMITTED');

  metrics.jobsPending.set(pendingCount);
  // Optional: track submitted as separate gauge if needed
}

export function startMetricsServer(): void {
  // ... Express app setup ...

  // Start periodic queue depth updates
  setInterval(updateQueueDepthMetrics, 10_000);
  logger.info('Queue depth metrics polling started (10s interval)');
}
```

### Prometheus Endpoint

> **Port**: 9091 per `fly.toml` configuration (lines 39-41)

```typescript
// apps/temporal-processor/src/server.ts

import { register } from 'prom-client';
import express from 'express';
import { getComponentLogger } from './utils/logger.js';

const logger = getComponentLogger('MetricsServer');
const METRICS_PORT = 9091;

export function startMetricsServer(): void {
  const app = express();

  app.get('/metrics', async (_req, res) => {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  });

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.listen(METRICS_PORT, () => {
    logger.info({ port: METRICS_PORT }, 'Metrics server listening');
  });
}
```

### Bootstrap Integration

The metrics server must be started from `src/index.ts` **before** the Temporal worker (which blocks):

```typescript
// apps/temporal-processor/src/index.ts (add to main())

import { startMetricsServer } from './server.js';

async function main() {
  // ... existing setup ...

  // Start metrics server (non-blocking)
  startMetricsServer();
  logger.info('✅ Metrics server started on port 9091');

  // Start Temporal worker (blocks until shutdown)
  await startWorker();
}
```

**Shutdown handling**: The metrics server uses Express's default graceful shutdown. No explicit cleanup needed since the process exits when SIGTERM is received.

### Alert Conditions

| Alert | Condition | Severity |
|-------|-----------|----------|
| High Queue Depth | `ets_jobs_pending > 100` for 5m | Warning |
| Queue Backlog | `ets_jobs_pending > 500` for 5m | Critical |
| High Failure Rate | `rate(ets_jobs_failed[5m]) > 0.1` | Warning |
| Stuck Transaction | `ets_tx_confirmation_time_ms > 120000` | Critical |
| Frequent Splits | `rate(ets_batch_splits[5m]) > 1` | Warning |
| Permanent Failures | `increase(ets_jobs_failed_final[1h]) > 10` | Critical |

### Alert Configuration (Reference)

> **Deployment Note**: Alert rules are stored in-repo as documentation/reference. Fly.io's built-in Prometheus scrapes `/metrics` automatically. For alerting, either:
> 1. Use Fly.io's alerting features (requires Fly.io Pro plan)
> 2. Export metrics to external Prometheus/Grafana via push gateway
> 3. Use application-level alerting via logging + log aggregation alerts
>
> The rules below serve as reference for any alerting system.

```yaml
# alerts/batching.yml (reference - not auto-loaded)

groups:
  - name: ets-batching
    rules:
      - alert: HighJobQueueDepth
        expr: ets_jobs_pending > 100
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "Job queue depth is high"
          description: "{{ $value }} pending jobs"

      - alert: JobQueueBacklog
        expr: ets_jobs_pending > 500
        for: 5m
        labels:
          severity: critical
        annotations:
          summary: "Critical job queue backlog"
          description: "{{ $value }} pending jobs - immediate attention required"

      - alert: StuckTransaction
        expr: histogram_quantile(0.95, ets_tx_confirmation_time_ms) > 120000
        for: 5m
        labels:
          severity: critical
        annotations:
          summary: "Transactions taking too long to confirm"
          description: "P95 confirmation time is {{ $value }}ms"

      - alert: FrequentBatchSplits
        expr: rate(ets_batch_splits_total[5m]) > 1
        for: 10m
        labels:
          severity: warning
        annotations:
          summary: "Frequent batch splits indicate gas estimation issues"
          description: "{{ $value }} splits per minute"
```

### Files to Create

| File | Purpose |
|------|---------|
| `docs/architecture/sequences/tagcaster-batching-flow.md` | Flow diagram + metric map (Phase A) |
| `apps/temporal-processor/src/utils/metrics.ts` | Metrics definitions (prom-client) |
| `apps/temporal-processor/src/server.ts` | HTTP server with `/metrics` and `/health` endpoints |
| `apps/temporal-processor/alerts/batching.yml` | Alert rules (reference doc, not auto-loaded) |

### Files to Modify

| File | Change |
|------|--------|
| `apps/temporal-processor/src/stores/PostgresTagJobStore.ts` | Add metric instrumentation |
| `apps/temporal-processor/src/activities/batchTaggingActivities.ts` | Add metric instrumentation |
| `apps/temporal-processor/src/activities/txFinalizer.ts` | Add metric instrumentation |
| `apps/temporal-processor/src/index.ts` | Start metrics server before worker |
| `apps/temporal-processor/package.json` | Add `prom-client` and `express` dependencies |

> **Note**: `fly.toml` already has metrics configured (port 9091, path `/metrics`) - no changes needed.

## Acceptance Criteria

### Phase A: Documentation
- [x] Batching flow sequence diagram created (Mermaid)
- [x] Metric emission points annotated on diagram
- [x] Metric-to-component mapping table complete
- [x] Documentation reviewed and merged before Phase B

### Phase B: Implementation
- [x] All metrics defined and exported in `src/utils/metrics.ts`
- [x] Metrics endpoint accessible at `localhost:9091/metrics`
- [x] Health endpoint accessible at `localhost:9091/health`
- [x] Job queue depth updates every 10 seconds via polling
- [x] Batch submission records size, tags, gas
- [x] Transaction confirmation records time, gas used
- [x] Alert reference file created at `alerts/batching.yml`

> **Alerting Scope**: Phase B creates a reference file with Prometheus alert rules. Actual alert deployment is **out of scope** - depends on external Prometheus/Grafana setup or Fly.io Pro plan. The reference file serves as documentation for future alerting configuration.

## Dependencies

- **#558.4 TagBatcherWorkflow**: Source of batch metrics
- **#558.5 TxFinalizer**: Source of transaction metrics

## Notes

- **Phase A informs Phase B**: The flow diagram serves as a reference during implementation, ensuring metrics are placed at the correct emission points
- **Documentation as artifact**: The diagram becomes an operational reference for interpreting dashboards and debugging issues
- Prometheus is the standard for Temporal/Fly.io deployments
- Consider Grafana dashboard for visualization (future)
- Metric cardinality kept low (no per-job labels)
- Alert thresholds should be tuned after week 1

Generated from Epic #558 - Tagcaster Level 0 Batching

---

## Validated Implementation Plan

_Validated 2026-01-24 via codebase analysis_

### Verification Summary

| Category | Status | Notes |
|----------|--------|-------|
| File paths | ✅ Valid | All referenced files verified and corrected in spec |
| TagJobStore methods | ✅ Valid | `enqueue`, `markConfirmed`, `markFailedRetry`, `markFailedFinal` all exist |
| TxFinalizer activities | ✅ Valid | `finalizeBatchTransaction`, `requeueFailedJobs` implemented |
| Dependencies | ❌ Missing | `prom-client` and `express` not installed |
| Metrics endpoint | ✅ Planned | Bootstrap via `src/server.ts` → `src/index.ts` integration documented |
| Queue depth method | ❌ Missing | `countByStatus()` needs implementation |
| fly.toml config | ✅ Ready | Port 9091, path `/metrics` already configured (lines 39-41) |
| Alert rules | ✅ Clarified | Reference doc only - Fly.io handles Prometheus scraping |

### Critical Prerequisites for Phase B

Before implementing metrics, these must be added:

#### 1. Add `countByStatus()` Method

**Interface file**: `apps/temporal-processor/src/stores/TagJobStore.ts`
**Implementation file**: `apps/temporal-processor/src/stores/PostgresTagJobStore.ts`

```typescript
// Add to TagJobStore.ts interface (after existing method signatures)
countByStatus(status: TagJobStatus): Promise<number>;

// Add to PostgresTagJobStore.ts (implements the interface)
async countByStatus(status: TagJobStatus): Promise<number> {
  const [result] = await getDb()
    .select({ count: sql<number>`count(*)` })
    .from(tagJobs)
    .where(eq(tagJobs.status, status));

  return result?.count ?? 0;
}
```

> **Note**: `TagJobStatus` is already defined in `TagJobStore.ts` as `'PENDING' | 'SUBMITTED' | 'CONFIRMED' | 'FAILED_RETRY' | 'FAILED_FINAL'`.

#### 2. Install Dependencies

```bash
cd apps/temporal-processor
pnpm add prom-client express
pnpm add -D @types/express
```

#### 3. Create Metrics Server

**New file**: `apps/temporal-processor/src/server.ts`

> **Note**: The temporal-processor currently has **no HTTP server** - only Temporal workers and event listeners. This will be the first HTTP server, running on port 9091 (fly.toml already configured). No port conflict risk.

### File Paths (Verified)

All file paths in the spec have been corrected and verified against the codebase.

Base path: `apps/temporal-processor/`

| File | Exists | Notes |
|------|--------|-------|
| `src/stores/TagJobStore.ts` | ✅ | Interface - add `countByStatus()` method |
| `src/stores/PostgresTagJobStore.ts` | ✅ | Implementation - implement `countByStatus()` |
| `src/activities/batchTaggingActivities.ts` | ✅ | Batch submission - add metric instrumentation |
| `src/activities/txFinalizer.ts` | ✅ | Transaction finalization - add metric instrumentation |
| `src/index.ts` | ✅ | Entry point - add `startMetricsServer()` call |
| `fly.toml` | ✅ | Port 9091 pre-configured (no changes needed) |

### Implementation Sequence

**Phase A (Documentation):**
1. Create `docs/architecture/sequences/tagcaster-batching-flow.md`
2. Include Mermaid diagram with metric emission points
3. Include metric-to-component mapping table
4. Commit and verify renders correctly

**Phase B (Implementation):**
1. Add `countByStatus()` to `TagJobStore.ts` interface and `PostgresTagJobStore.ts` implementation
2. Install `prom-client` and `express` dependencies
3. Create `src/utils/metrics.ts` with all metric definitions
4. Create `src/server.ts` with `/metrics` and `/health` endpoints
5. Instrument `PostgresTagJobStore.ts` methods
6. Instrument `txFinalizer.ts` activities
7. Add periodic queue depth polling (setInterval in server startup)
8. Update `src/index.ts` to start metrics server before worker
9. Create `alerts/batching.yml` with Prometheus alert rules (reference doc)
10. Test locally:
    - `curl localhost:9091/metrics` → returns Prometheus-formatted metrics
    - `curl localhost:9091/health` → returns `{"status":"ok"}`
    - Verify `alerts/batching.yml` exists and contains valid YAML

### Revised Estimate

**1.5 days → 2 days**

Reasoning: Additional infrastructure work (HTTP server setup, missing `countByStatus()` method, background polling worker) adds ~0.5 days.
