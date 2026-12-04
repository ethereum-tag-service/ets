# Issue #547.5: Hub Failover

## Overview

```yaml
id: #547.5
status: NOT_STARTED
priority: MEDIUM
dependencies: []
estimated: "1 day"
type: "Implementation"
objective: "Resilient Farcaster Hub connection"
epic: #547
phase: "Phase 5"
```

## Problem Statement

The TP currently connects to a single Farcaster Hub:
- Hub downtime stops hashtag processing completely
- No automatic reconnection on disconnect
- No health monitoring

This creates a single point of failure for Tagcaster functionality.

## Deliverables

- [ ] Configure multiple Hub endpoints (Neynar, Pinata)
- [ ] Implement connection failover logic
- [ ] Add reconnection on disconnect
- [ ] Add monitoring for Hub health

## Technical Approach

### Hub Providers

**Primary**: Neynar Hub
- Most reliable, well-maintained

**Fallback**: Pinata Hub
- Good alternative, different infrastructure

**Last Resort**: Public Hubs
- Less reliable but available

### Structural Mapping (from Epic)

- **Module**: Hub Client
- **Responsibility**: Connect to Farcaster Hub with failover
- **Key files**:
  - `apps/temporal-processor/src/handlers/farcasterListener.ts` (modify)

### Files to Modify

_To be determined by `/ets-plan-issue`_

### Files to Create

_To be determined by `/ets-plan-issue`_

## Acceptance Criteria

- [ ] Hub failure triggers automatic failover < 30s
- [ ] Reconnection attempts on disconnect
- [ ] Metrics show Hub health and failover events
- [ ] Hashtag processing continues during Hub issues

## Dependencies

None - this is a foundation layer task (Layer 1). Can be built in parallel with #547.2 and #547.3.

## Notes

_Generated from Epic #547 - TP Production Scaling_
