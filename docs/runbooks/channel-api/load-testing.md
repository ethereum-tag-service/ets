<!-- last-reviewed: 2026-05-11 -->
# Channel API Load Testing

Use this runbook to gate Channel API v1 staging rollout with the k6 harness at
`scripts/load/channel-api.k6.ts`.

## Gate

The staging load run passes only when all of these are true:

- Sustained target: at least 200 rpm for 5 minutes.
- Burst target: at least 600 rpm for 60 seconds.
- `/channels/{channelRef}/tag` p95 API time is below 400 ms. This is API response time only, not chain finality time.
- Error rate is below 1% after excluding no traffic setup failures.
- The run includes sponsored `/tag`, router `/tx-plan`, hot-key idempotency contention, and verified `/operations/{id}/attest`.
- Watcher lag and stuck-operation gauges stay inside the current alert thresholds: `channel_api_operation_watcher_lag_seconds <= 60` and no sustained growth in `channel_api_operations_stuck_total{status=planned|external_submitted|submitted}`.

## Required Staging Topology

Run against the same shared-state shape expected for production:

- At least two Channel API instances.
- Shared Postgres with the `channel_api` schema migrated.
- Shared Redis enabled.
- Base Sepolia RPC configured.
- Operation watcher and finality tracker enabled.
- Submitter signer and treasury signer configured with staging-safe remote signer references, not raw mounted private keys.

When testing through a load balancer, set `CHANNEL_API_LOAD_TOPOLOGY=load-balancer` and still provide per-instance metrics URLs so the report can detect per-instance lag.

## Fixture File

Create the fixture outside the repository, for example `$HOME/.ets/channel-api-load-fixture.json`. Do not commit it.

The fixture contains real staging request bodies. The k6 script sends them but never prints them in stdout or report artifacts.

```json
{
  "channelRef": "0x0000000000000000000000000000000000000000",
  "sponsored": [
    {
      "idempotencyKeyPrefix": "sponsored-load",
      "body": {
        "request": {},
        "payload": {},
        "auth": {}
      }
    }
  ],
  "router": [
    {
      "idempotencyKeyPrefix": "router-load",
      "body": {
        "request": {},
        "payload": {}
      }
    }
  ],
  "hotKeys": {
    "sponsored": {
      "idempotencyKey": "shared-hot-key-1",
      "body": {
        "request": {},
        "payload": {},
        "auth": {}
      }
    }
  },
  "attestations": [
    {
      "operationId": "00000000-0000-0000-0000-000000000000",
      "idempotencyKeyPrefix": "attest-load",
      "body": {
        "txHash": "0x00"
      }
    }
  ]
}
```

Use enough unique signed sponsored fixtures for the configured request volume. Reusing a signed request outside the explicit hot-key scenario can measure replay failure instead of throughput.

The attestation fixtures should reference real router operations and matching router transaction hashes that the staging verifier can validate. Reusing a valid attestation is acceptable for the idempotent attestation path, but a rollout gate should include a pool large enough to avoid hiding saturation behind one hot operation.

## Command

Direct instance validation:

```bash
CHANNEL_API_BASE_URLS="https://channel-api-a.staging.example,https://channel-api-b.staging.example" \
CHANNEL_API_METRICS_URLS="https://channel-api-a.staging.example/metrics,https://channel-api-b.staging.example/metrics" \
CHANNEL_API_LOAD_FIXTURE="$HOME/.ets/channel-api-load-fixture.json" \
k6 run scripts/load/channel-api.k6.ts
```

Load-balancer validation:

```bash
CHANNEL_API_LOAD_TOPOLOGY=load-balancer \
CHANNEL_API_BASE_URLS="https://channel-api.staging.example" \
CHANNEL_API_METRICS_URLS="https://channel-api-a.staging.example/metrics,https://channel-api-b.staging.example/metrics" \
CHANNEL_API_LOAD_FIXTURE="$HOME/.ets/channel-api-load-fixture.json" \
k6 run scripts/load/channel-api.k6.ts
```

Useful overrides:

```bash
CHANNEL_API_LOAD_SUSTAINED_RPM=200
CHANNEL_API_LOAD_BURST_RPM=600
CHANNEL_API_LOAD_TAG_P95_API_MS=400
CHANNEL_API_LOAD_TRACK_FINALITY=1
CHANNEL_API_LOAD_FINALITY_SAMPLE_RATE=0.05
CHANNEL_API_LOAD_REPORT_BASENAME=channel-api-load-report
```

## Report Review

The run writes:

- `channel-api-load-report.json`
- `channel-api-load-report.md`

Review these sections before rollout:

- API latency: p50, p95, p99, max by route and phase.
- Throughput: sustained and burst request counts.
- Errors: count and rate by HTTP status class and Channel API error code.
- Backlog and lag: watcher lag and stuck-operation gauges from `/metrics`.
- Chain timing: confirmation and finalization samples when `CHANNEL_API_LOAD_TRACK_FINALITY=1`.
- Thresholds: every pass/fail expression used by k6.

Treat a passing k6 exit code as necessary but not sufficient. Also confirm Grafana dashboards show no sustained `submission_unknown`, Redis, Postgres, RPC, or signer health regressions during the same window.

## Sanitization Rules

Do not paste raw fixture contents, request signatures, delegation signatures, EIP-3009 authorizations, payer intent signatures, or complete request bodies into Slack, GitHub, beads, or Agent Mail.

Allowed evidence:

- report JSON and Markdown output
- operation IDs
- request hashes
- tx hashes
- aggregate status counts
- latency and throughput metrics
- sanitized error codes
