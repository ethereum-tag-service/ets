<!-- last-reviewed: 2026-05-01 -->
# Attestation Mismatch

## Signal
Alert: `ChannelApiAttestationMismatch`
Trigger: `increase(channel_api_attestation_mismatch_total[15m]) > 0`

## What It Means
Observed onchain or broadcaster attestations do not match what the router expected. This can indicate signer drift, serialization mismatch, or tampering.

## Immediate Checks
1. Open `Channel API Onchain`.
2. Pull the affected operation and compare expected attestation fields to the observed envelope.
3. Check whether a signer rotation, policy revision, or serialization change landed recently.
4. Correlate with `preemption-spike` if external completion also increased.

## Mitigation
- Stop the affected submission path until the mismatch source is understood.
- Roll back recent signer or envelope-format changes if they line up with the incident.
- Avoid manually forcing completion unless the onchain payload is verified safe.

## Follow-Up
- Capture the expected and observed attestation payloads.
- Add test coverage for the exact mismatch class before re-enabling risky changes.
