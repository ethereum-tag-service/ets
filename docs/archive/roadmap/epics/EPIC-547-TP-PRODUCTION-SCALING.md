# Epic #547: Temporal Processor Production Scaling & Resilience

## Overview

```yaml
id: #547
status: IN_PROGRESS
priority: HIGH
estimated: "10-14 days"
objective: "Transform TP from single-instance staging service to production-grade, horizontally scalable system"
created: 2026-01-13
author: Claude / Michael
```

## Problem Statement

The Temporal Processor (TP) is the critical off-chain component that bridges ETS smart contracts with external services. It processes blockchain events and executes workflows for TAG coin deployment, target enrichment, and Farcaster tagging.

### Current Architecture Limitations

The TP currently operates as a **single Fly.io machine** in the **SJC region** with:
- File-based checkpoint storage (not distributed)
- In-memory event deduplication (lost on restart)
- Single RPC provider dependency (now fixed)
- Single Farcaster Hub subscription
- No multi-worker coordination

### Observed Failures (January 12-13, 2026)

| Metric | Value | Impact |
|--------|-------|--------|
| Running workflows | 541 | Massive backlog, hours of delay |
| Failed workflows | 131 | Lost operations requiring manual retry |
| Activity backlog age | ~21 hours | User-facing delays |
| Root cause | Fly.io SJC networking issues | All external connections failed |

### Why This Matters

1. **User Experience**: Farcaster users expect near-instant tagging. Multi-hour delays make ETS appear broken.
2. **Reliability**: A single regional networking issue takes down the entire service.
3. **Scalability**: Current architecture cannot scale horizontally.
4. **Data Integrity**: In-memory deduplication lost on restart causes duplicate processing.

## Target Users

- **ETS Platform Team**: Need reliable, scalable event processing
- **Farcaster Users**: Expect real-time hashtag tagging
- **Tag Creators**: Need reliable TAG coin deployment

## Success Criteria

- [ ] TP deployed to 2+ Fly.io regions
- [ ] Checkpoint stored in distributed database
- [ ] Deduplication state persisted in Redis
- [ ] Event listener uses leader election
- [ ] Hub failover configured with 2+ endpoints
- [ ] Deterministic workflows + idempotent activities
- [ ] Task queues partitioned by workflow type
- [ ] Queue depth stays < 50 during normal operation
- [ ] Regional failover tested and documented
- [ ] No duplicate event processing after worker restart
- [ ] P95 workflow completion < 5 minutes

---

## Functional Decomposition

_What capabilities does this epic deliver?_

### Capability: Distributed State Management

Shared state accessible by any worker in any region.

#### Feature: Distributed Checkpoint

- **Description**: Store event processing checkpoint in distributed database
- **Inputs**: Block number, worker ID, timestamp
- **Outputs**: Last processed block, conflict resolution
- **Behavior**: Conditional writes prevent race conditions

#### Feature: Distributed Deduplication

- **Description**: Track processed events across worker restarts
- **Inputs**: Transaction hash, log index
- **Outputs**: Boolean (already processed)
- **Behavior**: TTL-based expiry (24h)

### Capability: Multi-Region Resilience

Automatic failover when region becomes unavailable.

#### Feature: Multi-Region Deployment

- **Description**: Deploy TP to multiple Fly.io regions
- **Inputs**: Fly.io configuration
- **Outputs**: Workers in 2+ regions
- **Behavior**: Automatic failover on region failure

#### Feature: Worker Coordination

- **Description**: Coordinate which worker handles event listening
- **Inputs**: Worker heartbeat, leader lease
- **Outputs**: Single active event listener
- **Behavior**: Leader election with TTL lease

### Capability: External Service Resilience

Failover for external dependencies.

#### Feature: Hub Failover

- **Description**: Multiple Farcaster Hub endpoints
- **Inputs**: Hub connection attempt
- **Outputs**: Connected Hub client
- **Behavior**: Try endpoints in order until success

---

## Structural Decomposition

_How does this map to code?_

### Module: Checkpoint Store

- **Maps to capability**: Distributed State Management
- **Responsibility**: Persist and retrieve event processing checkpoint
- **Key files**:
  - `apps/temporal-processor/src/utils/checkpointStore.ts` (new)
  - `apps/temporal-processor/src/handlers/eventListener.ts` (modify)

### Module: Deduplication Store

- **Maps to capability**: Distributed State Management
- **Responsibility**: Track processed events with TTL
- **Key files**:
  - `apps/temporal-processor/src/utils/deduplicationStore.ts` (new)
  - `apps/temporal-processor/src/handlers/eventListener.ts` (modify)

### Module: Leader Election

- **Maps to capability**: Multi-Region Resilience
- **Responsibility**: Coordinate single event listener across workers
- **Key files**:
  - `apps/temporal-processor/src/utils/leaderElection.ts` (new)
  - `apps/temporal-processor/src/worker.ts` (modify)

### Module: Hub Client

- **Maps to capability**: External Service Resilience
- **Responsibility**: Connect to Farcaster Hub with failover
- **Key files**:
  - `apps/temporal-processor/src/handlers/farcasterListener.ts` (modify)

---

## Dependency Graph

_What must exist before we can build each part?_

### Foundation Layer (Phase 0)

No dependencies - already complete.

- **RPC Fallback**: ✅ Alchemy → Infura → Public Base RPC

### Layer 1 (Can be parallel)

- **Checkpoint Store**: Depends on nothing (foundation)
- **Temporal Determinism & Idempotency**: Depends on nothing (foundation)
- **Queue Partitioning**: Depends on nothing (foundation)
- **Activity Policies**: Depends on nothing (foundation)

### Layer 2 (Throughput Relief)

- **Lazy Clanker Deployment**: Depends on determinism + queue partitioning
- **Wallet Pool**: Depends on activity policies

### Layer 3

- **Deduplication Store**: Depends on Checkpoint Store
- **Hub Failover**: Depends on nothing (foundation)

### Layer 4

- **Leader Election**: Depends on Checkpoint Store, Deduplication Store

### Layer 5

- **Multi-Region Deployment**: Depends on Leader Election (all Layer 1-4)

---

## Implementation Roadmap

### Phase 1: RPC Resilience ✅ COMPLETED

**Goal**: Eliminate RPC single point of failure

**Status**: ✅ Implemented 2026-01-13

**Deliverables**:
- [x] Fallback transport: Alchemy → Infura → Public Base RPC
- [x] Worker concurrency: 1 → 3
- [x] Per-wallet mutex serialization
- [x] Shared `chainConfig.ts` utility

**Exit Criteria**: RPC failures don't cause total outage

### Phase 2: Distributed Checkpoint ✅ COMPLETED

**Goal**: Enable multi-worker checkpoint coordination

**Effort**: 2-3 days

**Entry Criteria**: None (foundation)

**Deliverables**:
- [ ] Choose storage: DynamoDB vs PostgreSQL
- [ ] Implement CheckpointStore interface
- [ ] Add conditional writes for race prevention
- [ ] Migrate from file-based to distributed
- [ ] Add monitoring for checkpoint operations

**Exit Criteria**: Checkpoint persists across worker restarts and regions

### Phase 3: Temporal Determinism & Idempotency

**Goal**: Ensure workflows are deterministic and side effects are idempotent

**Effort**: 2-3 days

**Entry Criteria**: None

**Deliverables**:
- [ ] Add idempotency keys for all side-effecting activities
- [ ] Ensure workflow code is deterministic (no non-deterministic data in workflows)
- [ ] Add workflow-level guards for duplicate events
- [ ] Add documentation for deterministic workflow patterns

**Exit Criteria**: Replay-safe workflows with no duplicate side effects

### Phase 4: Queue Partitioning

**Goal**: Isolate throughput and prevent queue contention

**Effort**: 1-2 days

**Entry Criteria**: Phase 3 complete

**Deliverables**:
- [ ] Split task queues by workflow type
- [ ] Dedicated worker pools per queue
- [ ] Per-queue concurrency settings

**Exit Criteria**: Independent queues for tag coins, enrichment, and Farcaster workflows

### Phase 5: Activity Policies

**Goal**: Standardize retry and timeout behavior

**Effort**: 1 day

**Entry Criteria**: Phase 3 complete

**Deliverables**:
- [ ] Activity timeout defaults by class (RPC, HTTP, on-chain tx)
- [ ] Bounded retry policies with exponential backoff
- [ ] Metrics for retry rates and timeouts

**Exit Criteria**: Predictable activity retries with bounded failure windows

### Phase 6: Lazy Clanker Deployment

**Goal**: Reduce workflow volume by deferring coin deployment

**Effort**: 2-3 days

**Entry Criteria**: Phase 3 and Phase 4 complete

**Deliverables**:
- [ ] Define deployment threshold (e.g., N tag uses)
- [ ] Track tag usage count for promotion eligibility
- [ ] Deploy clanker on threshold crossing
- [ ] Update subgraph status for "PENDING" tags

**Exit Criteria**: Tag coin workflows triggered only after threshold

### Phase 7: Wallet Pool

**Goal**: Increase safe on-chain throughput with multiple wallets

**Effort**: 1-2 days

**Entry Criteria**: Phase 5 complete

**Deliverables**:
- [ ] Wallet pool config with round-robin selection
- [ ] Per-wallet mutex for nonce safety
- [ ] Health checks + balance monitoring

**Exit Criteria**: Concurrent on-chain activities without nonce contention

### Phase 8: Distributed Deduplication

**Goal**: Prevent duplicate event processing after restart

**Effort**: 1-2 days

**Entry Criteria**: Phase 2 complete

**Deliverables**:
- [ ] Set up Redis (Upstash or Fly.io)
- [ ] Implement DeduplicationStore with TTL
- [ ] Replace in-memory Set
- [ ] Add metrics for dedup hits/misses

**Exit Criteria**: No duplicate event processing after worker restart

### Phase 9: Event Listener Coordination

**Goal**: Single event listener across all workers

**Effort**: 2-3 days

**Entry Criteria**: Phase 2 and Phase 8 complete

**Deliverables**:
- [ ] Implement leader election with distributed lock
- [ ] Add lease renewal and expiry handling
- [ ] Modify worker startup to check leadership
- [ ] Add monitoring for leader transitions

**Exit Criteria**: Only one worker polls blockchain at a time

### Phase 10: Hub Failover

**Goal**: Resilient Farcaster Hub connection

**Effort**: 1 day

**Entry Criteria**: None (can parallel)

**Deliverables**:
- [ ] Configure multiple Hub endpoints (Neynar, Pinata)
- [ ] Implement connection failover logic
- [ ] Add reconnection on disconnect
- [ ] Add monitoring for Hub health

**Exit Criteria**: Hub failure doesn't stop hashtag processing

### Phase 11: Multi-Region Deployment

**Goal**: Geographic redundancy with automatic failover

**Effort**: 1 day

**Entry Criteria**: Phase 9 complete (leader election working)

**Deliverables**:
- [ ] Update fly.toml for multi-region
- [ ] Deploy to SJC + IAD (or EWR)
- [ ] Test regional failover
- [ ] Document failover behavior

**Exit Criteria**: Regional outage triggers automatic failover < 2 min

### Phase 12: Transaction Batching (DEFERRED)

**Goal**: Cost optimization at scale

**Status**: 🔲 Deferred - not blocking production

**Deliverables**:
- [ ] Batch `enrichTarget()` calls
- [ ] 5-second collection window
- [ ] Estimated savings: ~$43/day at scale

---

## Issues

_Generated via `/ets-generate-issues 547` on 2026-01-13_

| Issue | Title | Phase | Status | Spec File |
|-------|-------|-------|--------|-----------|
| 547.1 | RPC Resilience | Phase 1 | ✅ COMPLETED | - |
| 547.2 | Distributed Checkpoint | Phase 2 | ✅ COMPLETED | [ISSUE-547.2](../issues/ISSUE-547.2-DISTRIBUTED-CHECKPOINT.md) |
| 547.7 | Temporal Determinism | Phase 3 | NOT_STARTED | [ISSUE-547.7](../issues/ISSUE-547.7-TEMPORAL-DETERMINISM.md) |
| 547.8 | Queue Partitioning | Phase 4 | NOT_STARTED | [ISSUE-547.8](../issues/ISSUE-547.8-QUEUE-PARTITIONING.md) |
| 547.9 | Activity Policies | Phase 5 | NOT_STARTED | [ISSUE-547.9](../issues/ISSUE-547.9-ACTIVITY-POLICIES.md) |
| 547.10 | Lazy Clanker Deployment | Phase 6 | NOT_STARTED | [ISSUE-547.10](../issues/ISSUE-547.10-LAZY-CLANKER-DEPLOYMENT.md) |
| 547.11 | Wallet Pool | Phase 7 | NOT_STARTED | [ISSUE-547.11](../issues/ISSUE-547.11-WALLET-POOL.md) |
| 547.3 | Distributed Deduplication | Phase 8 | NOT_STARTED | [ISSUE-547.3](../issues/ISSUE-547.3-DISTRIBUTED-DEDUPLICATION.md) |
| 547.4 | Event Listener Coordination | Phase 9 | NOT_STARTED | [ISSUE-547.4](../issues/ISSUE-547.4-EVENT-LISTENER-COORDINATION.md) |
| 547.5 | Hub Failover | Phase 10 | NOT_STARTED | [ISSUE-547.5](../issues/ISSUE-547.5-HUB-FAILOVER.md) |
| 547.6 | Multi-Region Deployment | Phase 11 | NOT_STARTED | [ISSUE-547.6](../issues/ISSUE-547.6-MULTI-REGION-DEPLOYMENT.md) |

---

## Risks & Mitigations

**Risk**: DynamoDB/Redis adds latency

- **Impact**: Low
- **Mitigation**: Latency < 10ms for these operations

**Risk**: Leader election flaps

- **Impact**: Medium
- **Mitigation**: Lease TTL tuning, jitter on renewal

**Risk**: Multi-region cost increase

- **Impact**: Low (~$10-20/month extra)
- **Mitigation**: Acceptable for reliability gains

**Risk**: Migration data loss

- **Impact**: High
- **Mitigation**: Careful cutover with backfill capability

---

## Open Questions

- [x] DynamoDB vs PostgreSQL for checkpoint? → Research needed
- [x] Upstash vs Fly.io Redis? → Research needed
- [ ] What's the optimal leader lease TTL?
- [ ] Do we need partition-based event listening for higher throughput?

---

## Technical Reference

### What Temporal Cloud Provides (Free)

Before adding complexity, understand what Temporal Cloud already handles:

1. **Workflow durability**: Workflows survive worker crashes
2. **Activity deduplication**: If activity succeeds but response lost, Temporal doesn't re-execute
3. **Task queue durability**: Tasks persist; any worker can pick them up
4. **Automatic retry**: Failed activities retry with exponential backoff

**Key insight**: We don't need workflow coordination - Temporal handles this. We need:
- Event listener coordination (who polls blockchain)
- Checkpoint distribution (where to resume)
- Deduplication state (which events processed)

### Workflow Analysis

| Workflow | Trigger | Wallet | Latency Target |
|----------|---------|--------|----------------|
| TAG Coin Creation | TagCreated event | ETSClanker (pos 3) | < 60s |
| Tagging Record | TaggingRecordCreated | N/A | Immediate |
| Target Enrichment | TargetCreated | EventProcessor (pos 2) | < 5 min |
| Farcaster Tagging | Hub subscription | ETSTagcaster (pos 4) | < 2 min |

### Related Files

- `apps/temporal-processor/src/worker.ts` - Worker configuration
- `apps/temporal-processor/src/handlers/eventListener.ts` - Event detection
- `apps/temporal-processor/src/utils/rpcTransport.ts` - RPC fallback
- `apps/temporal-processor/src/utils/chainConfig.ts` - Chain configuration

---

## References

- [Temporal Cloud Documentation](https://docs.temporal.io/cloud)
- [Fly.io Multi-Region](https://fly.io/docs/reference/regions/)
- [DynamoDB Conditional Writes](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Expressions.ConditionExpressions.html)
- [Upstash Redis](https://upstash.com/docs/redis/overall/getstarted)
### Capability: Workflow Correctness & Isolation

Deterministic orchestration, reliable retries, and isolated queues.

#### Feature: Temporal Determinism & Idempotency

- **Description**: Enforce deterministic workflows and idempotent activities
- **Inputs**: Event IDs, workflow IDs, activity retries
- **Outputs**: Safe replays without side effects
- **Behavior**: Use deterministic workflow code + idempotency keys for side effects

#### Feature: Queue Partitioning

- **Description**: Split task queues by workflow type
- **Inputs**: Workflow type and activity class
- **Outputs**: Isolated throughput per queue
- **Behavior**: Dedicated workers per queue + per-activity concurrency caps

#### Feature: Activity Policies

- **Description**: Standardize timeouts and retry policies
- **Inputs**: Activity type, expected latency
- **Outputs**: Predictable failure handling
- **Behavior**: Bounded retries with exponential backoff + timeouts

### Capability: Throughput Relief

Reduce workflow volume and increase safe concurrency.

#### Feature: Lazy Clanker Deployment

- **Description**: Deploy clanker only after tag usage threshold
- **Inputs**: Tag usage count
- **Outputs**: Fewer clanker workflows
- **Behavior**: Promote tag to coin when threshold met

#### Feature: Wallet Pool

- **Description**: Add wallet pool for concurrent on-chain actions
- **Inputs**: Wallet pool configuration
- **Outputs**: Higher throughput with nonce safety
- **Behavior**: Round-robin wallet selection + per-wallet mutex

### Module: Workflow Correctness

- **Maps to capability**: Workflow Correctness & Isolation
- **Responsibility**: Deterministic workflow orchestration + idempotent activities
- **Key files**:
  - `apps/temporal-processor/src/workflows/*` (modify)
  - `apps/temporal-processor/src/activities/*` (modify)
  - `apps/temporal-processor/src/utils/idempotency.ts` (new)

### Module: Queue Partitioning

- **Maps to capability**: Workflow Correctness & Isolation
- **Responsibility**: Dedicated queues and worker pools per workflow type
- **Key files**:
  - `apps/temporal-processor/src/worker.ts` (modify)
  - `apps/temporal-processor/src/config/index.ts` (modify)

### Module: Wallet Pool

- **Maps to capability**: Throughput Relief
- **Responsibility**: Concurrency-safe wallet selection for on-chain actions
- **Key files**:
  - `apps/temporal-processor/src/utils/walletPool.ts` (new)
  - `apps/temporal-processor/src/activities/*` (modify)
