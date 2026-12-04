<!-- last-reviewed: 2026-05-01 -->
# Stale Plan Spike

## Signal
Alert: `ChannelApiStalePlanRejectSpike`
Trigger: `increase(channel_api_stale_plan_rejects_total[15m]) > 5`

## What It Means
Clients are attempting to submit plans that no longer match current state. This usually reflects quote expiry, replayed plans, or plan generation / submission races.

## Immediate Checks
1. Open `Channel API Router`.
2. Correlate stale-plan rejects with request latency, quote expiries, and client releases.
3. Inspect a sample of failed plans for age and whether balances or policy changed between plan and submit.
4. Check for watcher lag that may be stretching the usable submission window.

## Mitigation
- Reduce client-side plan caching and force fresh plan generation where possible.
- Fix the underlying race before loosening stale-plan enforcement.
- If the issue is quote expiry, coordinate with `confirmation-time-spike` and `submission-unknown-spike`.

## Follow-Up
- Record whether the spike was caused by clients, routing policy churn, or backend latency.
- Prioritize richer plan-age telemetry if this remains hard to debug.
