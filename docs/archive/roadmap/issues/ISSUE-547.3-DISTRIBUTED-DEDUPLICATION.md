# Issue #547.3: Distributed Deduplication

## Overview

```yaml
id: #547.3
status: NOT_STARTED
priority: HIGH
dependencies: []
estimated: "1-2 days"
type: "Implementation"
objective: "Prevent duplicate event processing after restart"
epic: #547
phase: "Phase 3"
```

## Problem Statement

The TP currently uses in-memory event deduplication:
- Lost on worker restart, causing duplicate processing
- Cannot be shared between workers
- No TTL for old entries (memory growth)

After Fly.io networking issues on Jan 12-13, duplicate event processing was observed.

## Deliverables

- [ ] Set up Redis (Upstash or Fly.io)
- [ ] Implement DeduplicationStore with TTL
- [ ] Replace in-memory Set
- [ ] Add metrics for dedup hits/misses

## Technical Approach

### Redis Options

**Upstash** (Recommended):
- Pros: Serverless, pay-per-request, global replication
- Cons: External dependency
- Cost: ~$0.20/month for our volume

**Fly.io Redis**:
- Pros: Same network, lower latency
- Cons: Single-region by default
- Cost: Included in compute

### Structural Mapping (from Epic)

- **Module**: Deduplication Store
- **Responsibility**: Track processed events with TTL
- **Key files**:
  - `apps/temporal-processor/src/utils/deduplicationStore.ts` (new)
  - `apps/temporal-processor/src/handlers/eventListener.ts` (modify)

### Files to Modify

_To be determined by `/ets-plan-issue`_

### Files to Create

_To be determined by `/ets-plan-issue`_

## Acceptance Criteria

- [ ] No duplicate processing after worker restart
- [ ] Dedup state shared across workers
- [ ] TTL prevents unbounded memory growth (24h expiry)
- [ ] Metrics show hit rate

## Dependencies

None - this is a foundation layer task (Layer 1). Can be built in parallel with #547.2.

## Notes

_Generated from Epic #547 - TP Production Scaling_
