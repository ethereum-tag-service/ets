# Epic #558: Tagcaster Level 0 Batching

## Overview

```yaml
id: #558
status: NOT_STARTED
priority: HIGH
estimated: "8-12 days"
objective: "Batch Farcaster hashtag casts into fewer ETS transactions with adaptive sizing, per-cast idempotency, and best-effort processing"
created: 2026-01-21
author: Claude / Michael
```

## Problem Statement

Tagcaster consumes Farcaster cast events and writes hashtag tagging records to ETS via an ETS Channel (sponsored by Tagcaster). The current architecture is "1 cast → 1 tx", which becomes throughput-limited by serialized tx submission and a single signer/nonce stream.

### Current Architecture Limitations

- **One transaction per cast**: Every Farcaster cast triggers an individual blockchain transaction
- **Single signer bottleneck**: Serialized nonce management limits throughput
- **High per-cast gas costs**: Early protocol conditions amplify gas due to new tags, targets, and tagging records
- **No batch-level failure isolation**: A single revert fails the entire operation

### Why This Matters

1. **Throughput**: Current 100-200 casts/hour workload is manageable, but batching adds robustness and forward scalability
2. **Cost Efficiency**: Amortizing transaction overhead across multiple casts reduces per-cast costs
3. **Reliability**: Best-effort processing allows partial success when individual casts fail
4. **Idempotency**: Per-cast tracking ensures restart safety without duplicate tagging

## Target Users

- **ETS Platform Team**: Need efficient, scalable event processing
- **Farcaster Users**: Expect reliable hashtag tagging
- **Tagcaster Channel**: Reduced operational costs through batching

## Success Criteria

- [ ] New contract methods `applyTagsForMany` and `applyTagsForManyBestEffort` deployed
- [ ] TagJob store persists jobs with idempotent upsert on castHash
- [ ] FarcasterTagWorkflow enqueues jobs instead of direct submission
- [ ] TagBatcherWorkflow assembles batches by tag budget (max 60 tags, 20 casts)
- [ ] Preflight + binary split handles gas estimation failures gracefully
- [ ] TxFinalizer parses JobSucceeded/JobFailed events and updates job status
- [ ] Metrics track jobs/min, batches/min, success/fail ratio, confirmation latency
- [ ] No duplicate tagging on worker restart (castHash idempotency)

---

## Functional Decomposition

_What capabilities does this epic deliver?_

### Capability: Multi-Tagger Batch Tagging

Submit multiple tagging records for different taggers in a single transaction.

#### Feature: applyTagsForMany

- **Description**: Batch multiple raw inputs with their corresponding taggers
- **Inputs**: `rawInputs[]`, `taggers[]` (parallel arrays)
- **Outputs**: All tagging records created atomically
- **Behavior**: Requires equal array lengths, loops through and calls internal `_applyTags`

#### Feature: applyTagsForManyBestEffort

- **Description**: Process batch with per-job success/failure isolation
- **Inputs**: `rawInputs[]`, `taggers[]`, `jobIds[]` (castHash as bytes32)
- **Outputs**: `JobSucceeded`/`JobFailed` events per job
- **Behavior**: Uses try/catch to continue processing on individual failures

### Capability: Job Persistence & Idempotency

Track individual tagging jobs across workflow restarts.

#### Feature: TagJob Store

- **Description**: Postgres table for job tracking with idempotent upsert
- **Inputs**: TagJob with castHash as primary key
- **Outputs**: Job status, batch assignment, tx confirmation
- **Behavior**: Upsert on jobId (castHash) ensures no duplicates

### Capability: Adaptive Batch Formation

Assemble efficient batches respecting gas limits.

#### Feature: Tag Budget Batching

- **Description**: Batch by total tag count, not cast count
- **Inputs**: Pending jobs ordered by creation time
- **Outputs**: Batches with ≤60 total tags, ≤20 casts
- **Behavior**: Gas variability dominated by total tags + novelty

#### Feature: Preflight + Binary Split

- **Description**: Handle gas estimation failures gracefully
- **Inputs**: Batch of jobs
- **Outputs**: Submitted batches or marked failures
- **Behavior**: On preflight failure, split batch in half recursively

### Capability: Transaction Finalization

Monitor submitted transactions and update job status.

#### Feature: Receipt Watching

- **Description**: Wait for transaction confirmation
- **Inputs**: txHash, jobIds
- **Outputs**: Updated job status (CONFIRMED/FAILED_RETRY)
- **Behavior**: Parse JobSucceeded/JobFailed logs for best-effort mode

---

## Structural Decomposition

_How does this map to code?_

### Module: ETSTagcasterChannel Contract

- **Maps to capability**: Multi-Tagger Batch Tagging
- **Responsibility**: On-chain batch tagging with optional best-effort mode
- **Key files**:
  - `packages/contracts/contracts/channels/ETSTagcasterChannel.sol` (modify)
  - `packages/contracts/test/ETSTagcasterChannel.test.ts` (modify)

### Module: TagJob Store

- **Maps to capability**: Job Persistence & Idempotency
- **Responsibility**: Persist and query tagging jobs
- **Key files**:
  - `apps/temporal-processor/src/stores/TagJobStore.ts` (new)
  - `apps/temporal-processor/drizzle/schema.ts` (modify)
  - `apps/temporal-processor/drizzle/migrations/` (new migration)

### Module: Batcher Workflow

- **Maps to capability**: Adaptive Batch Formation
- **Responsibility**: Assemble and submit batches with preflight
- **Key files**:
  - `apps/temporal-processor/src/workflows/TagBatcherWorkflow.ts` (new)
  - `apps/temporal-processor/src/activities/batchTagging.ts` (new)

### Module: TxFinalizer

- **Maps to capability**: Transaction Finalization
- **Responsibility**: Watch receipts and parse job events
- **Key files**:
  - `apps/temporal-processor/src/activities/txFinalizer.ts` (new)

---

## Dependency Graph

_What must exist before we can build each part?_

```
Layer 1:            558.1 (Contract Batch Methods) ✅
                         ↓
Layer 1.1:          558.1.1 (Contract Hardening)
                         ↓
Layer 2 (parallel): 558.2 (TagJob Store)
                         ↓
Layer 3:            558.3 (Workflow Update) ←─┘
                         ↓
Layer 4:            558.4 (BatcherWorkflow) ←─ 558.1
                         ↓
Layer 5:            558.5 (TxFinalizer) ←───── 558.1
                         ↓
Layer 6:            558.6 (Observability)
```

### Layer 1 (Foundation)

- **Contract Batch Methods (558.1)**: No dependencies ✅ COMPLETED

### Layer 1.1 (Contract Hardening)

- **Contract Hardening (558.1.1)**: Depends on 558.1; fixes fee accounting, admin role, record ownership

### Layer 2

- **TagJob Store (558.2)**: Depends on 558.1.1 (hardened contracts must be deployed first)

### Layer 3

- **Workflow Enqueue Mode (558.3)**: Depends on TagJob Store (558.2)

### Layer 4

- **TagBatcherWorkflow (558.4)**: Depends on Contract (558.1), TagJob Store (558.2), Workflow Update (558.3)

### Layer 5

- **TxFinalizer (558.5)**: Depends on Contract (558.1), BatcherWorkflow (558.4)

### Layer 6

- **Observability (558.6)**: Depends on BatcherWorkflow (558.4), TxFinalizer (558.5)

---

## Data Structures

### TagJob

```typescript
type TagJobStatus =
  | "PENDING"
  | "SUBMITTED"
  | "CONFIRMED"
  | "FAILED_RETRY"
  | "FAILED_FINAL";

type TagJob = {
  jobId: string;          // castHash (hex string)
  castHash: string;       // same as jobId
  fid: number;
  tagger: string;         // resolved ETH address
  targetURI: string;      // Farcaster cast URL
  recordType: string;     // e.g. "CAST"
  tags: string[];         // normalized, de-duped
  tagCount: number;

  status: TagJobStatus;
  batchId?: string;
  txHash?: string;
  attemptCount: number;

  createdAt: string;
  updatedAt: string;
  lastError?: string;
};
```

### TagBatch

```typescript
type TagBatch = {
  batchId: string;
  jobs: TagJob[];
  totalTags: number;
};
```

### Batch Configuration

```typescript
const MAX_TOTAL_TAGS = 60;     // conservative start
const MAX_CASTS = 20;          // cap batch cardinality
const FLUSH_MS = 1000;         // flush every 1s
const MAX_EST_GAS = 6_000_000; // tune after week 1
```

---

## Implementation Roadmap

### Phase 1: Contract Methods (558.1) ✅

**Goal**: Enable multi-tagger batching on-chain

**Effort**: 2-3 days

**Deliverables**:
- [ ] Add `applyTagsForMany(rawInputs[], taggers[])`
- [ ] Add `applyTagsForManyBestEffort(rawInputs[], taggers[], jobIds[])`
- [ ] Add `JobSucceeded` and `JobFailed` events
- [ ] Tests: mixed taggers, best-effort continues after revert, insufficient balance handling

### Phase 2: TagJob Store (558.2)

**Goal**: Persistent job tracking with idempotency

**Effort**: 1-2 days

**Deliverables**:
- [ ] Create `tag_jobs` table schema (Drizzle migration)
- [ ] Implement TagJobStore with idempotent upsert
- [ ] Add status transitions and batch assignment
- [ ] Add indexes for pending job queries

### Phase 3: Workflow Enqueue Mode (558.3)

**Goal**: FarcasterTagWorkflow enqueues jobs instead of direct submission

**Effort**: 1 day

**Entry Criteria**: Phase 2 complete

**Deliverables**:
- [ ] Update FarcasterTagWorkflow to build TagJob
- [ ] Call `enqueueTagJob(job)` and exit (MVP)
- [ ] Maintain workflow idempotency via `farcaster-tag-{castHash}` workflowId

### Phase 4: TagBatcherWorkflow (558.4)

**Goal**: Assemble and submit batches with adaptive sizing

**Effort**: 2-3 days

**Entry Criteria**: Phase 1, 2, 3 complete

**Deliverables**:
- [ ] Implement singleton TagBatcherWorkflow
- [ ] Fetch pending jobs ordered by createdAt
- [ ] Build batches by tag budget (max 60 tags, 20 casts)
- [ ] Implement preflight + binary split algorithm
- [ ] Submit via `applyTagsForManyBestEffort`
- [ ] Mark jobs as SUBMITTED with batchId + txHash

### Phase 5: TxFinalizer (558.5)

**Goal**: Watch receipts and finalize job status

**Effort**: 1-2 days

**Entry Criteria**: Phase 1, 4 complete

**Deliverables**:
- [ ] Wait for transaction receipt
- [ ] Parse JobSucceeded/JobFailed logs
- [ ] Mark jobs CONFIRMED or FAILED_RETRY
- [ ] Requeue failed jobs with backoff (optional)

### Phase 6: Observability (558.6)

**Goal**: Metrics and alerts for production monitoring

**Effort**: 1 day

**Entry Criteria**: Phase 4, 5 complete

**Deliverables**:
- [ ] Metrics: jobs/min, batches/min, estimateGas distribution
- [ ] Metrics: success/fail ratio, confirmation latency
- [ ] Alerts: submitted tx stuck > X minutes
- [ ] Alerts: repeated failures for same jobId

---

## Issues

_Generated on 2026-01-21_

| Issue | Title | Phase | Status | Spec File |
|-------|-------|-------|--------|-----------|
| 558.1 | Contract: applyTagsForMany & applyTagsForManyBestEffort | Phase 1 | COMPLETED | [ISSUE-558.1](../issues/ISSUE-558.1-CONTRACT-BATCH-METHODS.md) |
| 558.1.1 | Contract Hardening (fee, admin, ownership) | Phase 1.1 | NOT_STARTED | [ISSUE-558.1.1](../issues/ISSUE-558.1.1-CONTRACT-HARDENING.md) |
| 558.2 | TagJob Store (Postgres) | Phase 2 | NOT_STARTED | [ISSUE-558.2](../issues/ISSUE-558.2-TAGJOB-STORE.md) |
| 558.3 | FarcasterTagWorkflow Update (Enqueue Mode) | Phase 3 | NOT_STARTED | [ISSUE-558.3](../issues/ISSUE-558.3-WORKFLOW-ENQUEUE-MODE.md) |
| 558.4 | TagBatcherWorkflow Implementation | Phase 4 | NOT_STARTED | [ISSUE-558.4](../issues/ISSUE-558.4-TAG-BATCHER-WORKFLOW.md) |
| 558.5 | TxFinalizer Activity | Phase 5 | NOT_STARTED | [ISSUE-558.5](../issues/ISSUE-558.5-TX-FINALIZER.md) |
| 558.6 | Observability & Metrics | Phase 6 | NOT_STARTED | [ISSUE-558.6](../issues/ISSUE-558.6-OBSERVABILITY.md) |

---

## Non-Goals (Level 0)

Per the PRD, these are explicitly out of scope for this epic:

- Account Abstraction / Paymaster integration
- Multi-signer operator pools (Level 1)
- Perfect offline per-cast gas prediction models

---

## Risks & Mitigations

**Risk**: Gas estimation varies widely based on new tags/targets

- **Impact**: Medium
- **Mitigation**: Preflight + binary split handles this naturally; tune MAX_EST_GAS after week 1

**Risk**: Batch submission fails atomically (non-best-effort mode)

- **Impact**: High
- **Mitigation**: Use best-effort mode; individual failures don't revert batch

**Risk**: Job store becomes bottleneck

- **Impact**: Low
- **Mitigation**: PostgreSQL handles 100-200 jobs/hour easily; add indexes as needed

**Risk**: Duplicate tagging on restart

- **Impact**: Medium
- **Mitigation**: jobId = castHash provides natural idempotency at workflow + DB layers

---

## Open Questions

- [ ] What's the optimal flush interval (currently 1s)?
- [ ] Should we retry FAILED_RETRY jobs with exponential backoff?
- [ ] What's the right threshold for FAILED_FINAL (max attempts)?
- [ ] Do we need best-effort mode initially, or can we start with atomic batches?

---

## Technical Reference

### Key Constraint: Single-Tagger `applyTagsFor`

The current channel method supports batching `rawInputs[]` but only for a _single_ tagger per call:

```solidity
applyTagsFor(TaggingRecordRawInput[] rawInputs, address payable tagger)
```

Tagcaster needs "many casts → many taggers", so meaningful batching requires the new `applyTagsForMany` method.

### Contract Events (Proposed)

```solidity
event JobSucceeded(bytes32 indexed jobId, address indexed tagger, uint256 fee, uint256 tagCount);
event JobFailed(bytes32 indexed jobId, bytes reason);
```

These events make results machine-readable without parsing revert strings.

### Related Files

- `packages/contracts/contracts/channels/ETSTagcasterChannel.sol` - Channel contract
- `apps/temporal-processor/src/workflows/FarcasterTagWorkflow.ts` - Current workflow
- `apps/temporal-processor/src/activities/farcasterTagging.ts` - Current activities

---

## References

- [Tagcaster Level 0 Batching PRD](../../Downloads/Tagcaster_Level0_Batching_PDR.md)
- [Epic #547: TP Production Scaling](./EPIC-547-TP-PRODUCTION-SCALING.md)
- [Issue #546: Tagcaster Implementation](../issues/ISSUE-546-TAGCASTER.md)
