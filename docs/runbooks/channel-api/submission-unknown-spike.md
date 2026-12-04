<!-- last-reviewed: 2026-05-01 -->
# Submission Unknown Spike

## Signal
Alert: `ChannelApiSubmissionUnknownSpike`
Trigger: `increase(channel_api_submission_unknown_total[5m]) > 0`

## What It Means
The API submitted work but could not prove whether the transaction landed. Treat each event as potentially onchain until the operation ledger and receipt history say otherwise.

## Immediate Checks
1. Open `Channel API Overview` and `Channel API Onchain`.
2. Correlate the spike with request logs using `requestId`, `operationId`, `requestHash`, and any `txHash`.
3. Inspect the operation row for `status`, `finalityStatus`, and any stored submission metadata.
4. Query the chain or RPC provider for the transaction hash before replaying traffic.

## Mitigation
- Let the watcher reconcile if a transaction hash exists.
- Pause retries for the affected request until the ledger state is known.
- If the ambiguity is provider-driven, fail over RPC or reduce router-funded traffic until confirmations stabilize.

## Follow-Up
- Record the provider, request IDs, and whether the operation later reconciled as `confirmed`, `completed`, or `externally_completed`.
- If spikes coincide with `preemption-spike`, treat the broadcaster path as suspect.
