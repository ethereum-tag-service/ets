<!-- last-reviewed: 2026-05-01 -->
# Reorg Detected

## Signal
Alert: `ChannelApiReorgDetected`
Trigger: `increase(channel_api_finality_transitions_total{to="reorged"}[5m]) > 0`

## What It Means
One or more operations lost chain inclusion or moved backward in finality. The watcher is correctly surfacing a reorg path that may require replay or cleanup.

## Immediate Checks
1. Open `Channel API Finality`.
2. Identify the affected operation IDs and prior `txHash` values.
3. Verify whether the reorg is isolated to one transaction or part of broader chain instability.
4. Check whether follow-on states are accumulating in `submission_unknown` or other stuck buckets.

## Mitigation
- Let the watcher re-drive reconciliation if the reorg path is functioning normally.
- Pause manual retries until the canonical chain tip is stable again.
- If the reorg path is broken, patch the watcher before replaying affected work.

## Follow-Up
- Record the chain segment, affected operations, and time-to-recovery.
- Review whether finality thresholds or user messaging need to change.
