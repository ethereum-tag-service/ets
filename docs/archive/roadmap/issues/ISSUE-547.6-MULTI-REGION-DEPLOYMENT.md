# Issue #547.6: Multi-Region Deployment

## Overview

```yaml
id: #547.6
status: NOT_STARTED
priority: HIGH
dependencies: ["#547.4"]
estimated: "1 day"
type: "Implementation"
objective: "Geographic redundancy with automatic failover"
epic: #547
phase: "Phase 6"
```

## Problem Statement

The TP currently runs in a single Fly.io region (SJC):
- Regional networking issues take down entire service
- No geographic redundancy
- No automatic failover capability

The January 12-13 outage was caused by SJC networking issues affecting all connections.

## Deliverables

- [ ] Update fly.toml for multi-region
- [ ] Deploy to SJC + IAD (or EWR)
- [ ] Test regional failover
- [ ] Document failover behavior

## Technical Approach

### Region Selection

**Primary**: SJC (San Jose)
- Current location, closest to Alchemy/Infura nodes

**Secondary**: IAD (Ashburn) or EWR (Newark)
- East coast redundancy
- Good connectivity to infrastructure

### Fly.io Multi-Region

```toml
# fly.toml
[processes]
  worker = "node dist/worker.js"

[[services]]
  internal_port = 8080
  protocol = "tcp"

[env]
  FLY_REGION = "${FLY_REGION}"
```

### Files to Modify

- `apps/temporal-processor/fly.toml` - Multi-region config
- `apps/temporal-processor/src/worker.ts` - Region-aware logging

### Files to Create

_To be determined by `/ets-plan-issue`_

## Acceptance Criteria

- [ ] Workers running in 2+ Fly.io regions
- [ ] Regional outage triggers failover < 2 min
- [ ] Leader election works across regions
- [ ] Failover behavior documented

## Dependencies

- Depends on #547.4: Event Listener Coordination (leader election must work first)

This is Layer 3 in the Dependency Graph - the final phase.

## Notes

_Generated from Epic #547 - TP Production Scaling_
