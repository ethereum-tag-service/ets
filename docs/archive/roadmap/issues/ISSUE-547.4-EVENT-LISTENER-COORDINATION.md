# Issue #547.4: Event Listener Coordination

## Overview

```yaml
id: #547.4
status: NOT_STARTED
priority: HIGH
dependencies: ["#547.2", "#547.3"]
estimated: "2-3 days"
type: "Implementation"
objective: "Single event listener across all workers"
epic: #547
phase: "Phase 4"
```

## Problem Statement

With multiple TP workers, we need coordination to ensure:
- Only one worker polls the blockchain for events
- Leadership transfers cleanly when a worker fails
- No events are missed during transition

Without coordination, multiple workers would create duplicate workflows.

## Deliverables

- [ ] Implement leader election with distributed lock
- [ ] Add lease renewal and expiry handling
- [ ] Modify worker startup to check leadership
- [ ] Add monitoring for leader transitions

## Technical Approach

### Leader Election Strategy

Use distributed lock (Redis or DynamoDB) with:
- Lease TTL: 30s (needs tuning)
- Renewal interval: 10s
- Jitter on renewal to prevent thundering herd

### Structural Mapping (from Epic)

- **Module**: Leader Election
- **Responsibility**: Coordinate single event listener across workers
- **Key files**:
  - `apps/temporal-processor/src/utils/leaderElection.ts` (new)
  - `apps/temporal-processor/src/worker.ts` (modify)

### Files to Modify

_To be determined by `/ets-plan-issue`_

### Files to Create

_To be determined by `/ets-plan-issue`_

## Acceptance Criteria

- [ ] Only one worker polls blockchain at a time
- [ ] Leadership transfers within 60s of worker failure
- [ ] No events missed during transition
- [ ] Metrics show leader transitions

## Dependencies

- Depends on #547.2: Distributed Checkpoint (needs shared state mechanism)
- Depends on #547.3: Distributed Deduplication (uses same Redis/DynamoDB)

This is Layer 2 in the Dependency Graph.

## Notes

_Generated from Epic #547 - TP Production Scaling_
