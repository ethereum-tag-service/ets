<!-- last-reviewed: 2026-05-01 -->
# Delegation Epoch Spike

## Signal
Alert: `ChannelApiDelegationEpochMismatchSpike`
Trigger: `increase(channel_api_delegation_rejects_total{reason="epoch_mismatch"}[15m]) > 5`

## What It Means
Clients are presenting delegations for the wrong epoch, which usually means stale signing material, a rollout mismatch, or an environment boundary error.

## Immediate Checks
1. Open `Channel API Provenance`.
2. Compare epoch-mismatch rejects with other delegation reject reasons.
3. Inspect recent client or signer rollouts for stale delegation payloads.
4. Verify the server’s active epoch and chain configuration.

## Mitigation
- Invalidate stale delegation caches and refresh clients onto the current epoch.
- If the mismatch came from a deployment regression, roll back the signer or config change.
- Do not weaken epoch enforcement to clear the alert.

## Follow-Up
- Capture the caller population producing stale delegations.
- Consider adding client-facing diagnostics if this pattern repeats.
