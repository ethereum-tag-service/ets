<!-- last-reviewed: 2026-05-01 -->
# Low Channel Balance

## Signal
Alerts: `ChannelApiChannelBalanceLowWarning`, `ChannelApiChannelBalanceLowCritical`
Trigger: `channel_api_channel_balance_wei` falls below the warning or critical thresholds

## What It Means
One of the bounded channel tiers is nearing depletion. This is a gauge-based proxy until fee-burn thresholds are exported directly.

## Immediate Checks
1. Open `Channel API Top Channels`.
2. Confirm which `channel_tier` is low and whether the drop is persistent.
3. Compare recent request volume by `funding_mode` and route.
4. Verify there is no concurrent router pause or submitter balance incident.

## Mitigation
- Refill the affected channels using the standard treasury workflow.
- If refill cannot happen immediately, rate-limit or pause router-funded plans.
- Prefer addressing `top10` depletion first because it reflects the highest-value lanes.

## Follow-Up
- Record the balance before refill and the traffic mix that consumed it.
- If this fires repeatedly, prioritize the fee-burn metric gap tracked in observability backlog.
