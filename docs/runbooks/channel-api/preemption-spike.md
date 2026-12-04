<!-- last-reviewed: 2026-05-01 -->
# Preemption Spike

## Signal
Alert: `ChannelApiPreemptionSpike`
Trigger: `increase(channel_api_requests_total{status="externally_completed"}[15m]) > 5`

## What It Means
The system is returning more `externally_completed` responses than expected. This is the current aggregate proxy for broadcaster preemption or envelope leakage until a dedicated counter lands.

## Immediate Checks
1. Open `Channel API Router` and `Channel API Onchain`.
2. Confirm the spike is not explained by a controlled migration or external submitter test.
3. Compare the spike with attestation mismatches, submission ambiguity, and router execution outcomes.
4. Inspect whether the same channels or request classes are involved repeatedly.

## Mitigation
- Stop the external actor or rollout that is preempting normal settlement if it is unintended.
- If preemption is expected, document it and suppress alert noise for the maintenance window.
- Treat mixed `externally_completed` and `submission_unknown` spikes as a high-risk reconciliation incident.

## Follow-Up
- Record whether the event was benign preemption, envelope leakage, or an attack surface concern.
- Keep the dedicated `externally_completed` counter on the backlog until this alert stops relying on request status labels.
