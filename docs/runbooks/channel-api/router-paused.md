<!-- last-reviewed: 2026-05-01 -->
# Router Paused

## Signal
Alert: `ChannelApiRouterPausedRejects`
Trigger: `increase(channel_api_router_intent_reject_total{reason="router_paused"}[5m]) > 0`

## What It Means
The router is rejecting live traffic because it is paused. This alert is traffic-visible only; if no requests arrive, the pause may not be observable yet.

## Immediate Checks
1. Open `Channel API Router`.
2. Confirm `router_paused` rejects are growing and not mixed with other policy rejects.
3. Check whether the router pause was intentional for maintenance or incident response.
4. Inspect deployment logs or admin actions for the pause source.

## Mitigation
- If intentional, announce the maintenance window and suppress follow-on noise.
- If accidental, restore the router to the expected state and verify a fresh `tx_plan` request succeeds.
- Keep router-funded traffic paused if there is an unresolved balance, RPC, or reconciliation incident behind the pause.

## Follow-Up
- Record whether the pause was operator-initiated or a side effect of another failure.
- Keep the missing router state gauge on the backlog until the alert no longer depends on live traffic.
