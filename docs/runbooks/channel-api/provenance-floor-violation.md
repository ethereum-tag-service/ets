<!-- last-reviewed: 2026-05-01 -->
# Provenance Floor Violation

## Signal
Alert: `ChannelApiProvenanceFloorViolation`
Trigger: `increase(channel_api_provenance_floor_violations_total[5m]) > 0`

## What It Means
The API observed a request whose provenance guarantees did not meet policy. Every occurrence is ticket-worthy because it touches protocol integrity.

## Immediate Checks
1. Open `Channel API Provenance`.
2. Correlate the violation with route, attribution mode, and request logs.
3. Confirm whether the violation was rejected cleanly or reached a later path unexpectedly.
4. Inspect any recent policy or capabilities changes.

## Mitigation
- Block or roll back the policy change that allowed the bad request shape.
- If the violation is isolated to a caller, suspend that flow until the request is corrected.
- Validate that no downstream operation was accepted under the bad provenance assumptions.

## Follow-Up
- Capture the offending request shape and policy revision.
- Open a follow-up bead if the violation needs a richer metric dimension than a singleton counter.
