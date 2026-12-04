<!-- last-reviewed: 2026-05-01 -->
# Stuck Operations

## Signal
Alert: `ChannelApiStuckOperations`
Trigger: `sum(channel_api_operations_stuck_total{status=~"planned|external_submitted|submitted|submission_unknown"}) > 100`

## What It Means
The ledger has accumulated operations that are not progressing through submission or reconciliation. This usually points to watcher lag, dependency failure, or malformed external submissions.

## Immediate Checks
1. Open `Channel API Finality`.
2. Break down `channel_api_operations_stuck_total` by status.
3. Inspect a sample of the oldest operations in each stuck state.
4. Correlate with `watcher-lag`, `infra-outage`, and `submission-unknown-spike`.

## Mitigation
- Fix the dependency blocking forward progress before replaying operations.
- Prefer targeted reconciliation or queue replay over mass retries.
- If `submission_unknown` dominates, verify receipts first to avoid duplicate settlement.

## Follow-Up
- Record the dominant stuck state and oldest age.
- Add a bead if a new terminal or transitional state needs dedicated instrumentation.
