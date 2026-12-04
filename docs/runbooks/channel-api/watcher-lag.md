<!-- last-reviewed: 2026-05-01 -->
# Watcher Lag

## Signal
Alert: `ChannelApiWatcherLagHigh`
Trigger: `channel_api_operation_watcher_lag_seconds > 60` for 5 minutes

## What It Means
The reconciliation watcher is falling behind chain reality. Confirmations, finalization, and stale-operation cleanup will all drift.

## Immediate Checks
1. Open `Channel API Finality`.
2. Check `channel_api_operation_watcher_lag_seconds` and `channel_api_operations_stuck_total`.
3. Inspect recent reconciliation logs for RPC timeouts, database backpressure, or queue starvation.
4. Confirm Redis and Postgres health before assuming an RPC problem.

## Mitigation
- Restore the slow dependency first: RPC, database, or Redis.
- If the watcher is stalled but the API is healthy, restart only the reconciliation worker path if the deployment supports it.
- Reduce ingress or pause router-funded traffic if lag is growing and balances are at risk.

## Follow-Up
- Capture lag duration, peak lag, and the dependency that caused it.
- Re-check `reorg-detected` and `stuck-operations` after recovery.
