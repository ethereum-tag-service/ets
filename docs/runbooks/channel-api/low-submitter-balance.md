<!-- last-reviewed: 2026-05-01 -->
# Low Submitter Balance

## Signal
Alerts: `ChannelApiSubmitterBalanceLowWarning`, `ChannelApiSubmitterBalanceLowCritical`
Trigger: `channel_api_submitter_balance_wei` falls below the warning or critical thresholds

## What It Means
The broadcaster or submitter wallet is approaching the point where transaction submission will fail.

## Immediate Checks
1. Open `Channel API Top Channels` and `Channel API Onchain`.
2. Identify the affected submitter address from the metric labels.
3. Check whether submission latency, `submission_unknown`, or revert volume is also elevated.
4. Confirm the wallet is not intentionally drained or rotated.

## Mitigation
- Refill the submitter wallet immediately if the address is active.
- If the wallet is no longer supposed to be used, rotate configuration and restart the service cleanly.
- Pause router-funded traffic if the balance is critical and refill is delayed.

## Follow-Up
- Capture the drained address and refill amount.
- Review gas-spend assumptions if this alert becomes noisy.
