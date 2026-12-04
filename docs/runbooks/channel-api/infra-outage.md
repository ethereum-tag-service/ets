<!-- last-reviewed: 2026-05-01 -->
# Infrastructure Outage

## Signal
Alerts: `ChannelApiDown`, `ChannelApiPostgresErrors`, `ChannelApiRedisErrors`
Trigger: service scrape failure or sustained database / Redis errors

## What It Means
The API itself or one of its core dependencies is degraded enough to stop reliable planning, submission, or reconciliation.

## Immediate Checks
1. Open `Channel API Overview`.
2. Determine whether the outage is process-level, Postgres-only, Redis-only, or shared infrastructure.
3. Check deployment health, readiness endpoints, and container restarts.
4. Inspect recent application logs for connection errors or migration drift.

## Mitigation
- Restore the failed dependency before replaying traffic.
- If only Redis is degraded, expect reconciliation lag and request-path slowdowns rather than a full outage.
- If Postgres is degraded, stop replay attempts until writes are healthy again.

## Follow-Up
- Document the failed dependency and blast radius.
- Re-check `watcher-lag`, `stuck-operations`, and `submission-unknown-spike` after recovery.
