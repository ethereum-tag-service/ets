<!-- last-verified: 2026-05-01 -->
# apps/ets-observatory — Public Interface Specification

Observability contracts for ETS dashboards, alert rules, runbooks, and Prometheus scrape targets.

## Stability

| Interface | Stability |
|-----------|-----------|
| Channel API dashboard set under `grafana/provisioning/dashboards/channel-api/` | **Stable** — dashboard names and metric families are operator-facing |
| Prometheus alert names, severities, and `runbook_url` targets in `prometheus/rules/channel-api-alerts.yml` | **Stable** — changes require runbook and dashboard review |
| Runbook URL convention under `docs/runbooks/channel-api/` | **Stable** |
| Prometheus scrape jobs and service labels in `prometheus/prometheus.yml` | **Stable** — consumed by local observability and alert queries |
| Dashboard layout details, colors, and panel positioning | Internal |

## Dashboard Set

| Dashboard | Purpose | Primary metrics | Supports alerts |
|-----------|---------|-----------------|-----------------|
| `Channel API Overview` | Service health, request rate, request latency, high-signal failure counters. | `up{job="channel-api"}`, `channel_api_operation_watcher_lag_seconds`, `channel_api_submission_unknown_total`, `channel_api_requests_total`, `channel_api_request_duration_seconds_bucket`, `channel_api_finality_transitions_total` | `ChannelApiDown`, `ChannelApiWatcherLagHigh`, `ChannelApiSubmissionUnknownSpike`, `ChannelApiReorgDetected` |
| `Channel API Finality` | Watcher lag, stuck-operation backlog, reorg visibility, submit-stage latency proxy. | `channel_api_operation_watcher_lag_seconds`, `channel_api_operations_stuck_total`, `channel_api_finality_transitions_total`, `channel_api_request_duration_seconds_bucket{route="tag",stage="submit"}` | `ChannelApiWatcherLagHigh`, `ChannelApiStuckOperations`, `ChannelApiReorgDetected`, `ChannelApiConfirmationTimeHigh` |
| `Channel API Onchain` | Router execution outcomes, quote-expiry pressure, attestation mismatches, revert breakdown, recovery-path latency. | `channel_api_router_executions_total`, `channel_api_submission_unknown_total`, `channel_api_quote_expiry_total`, `channel_api_attestation_mismatch_total`, `channel_api_onchain_revert_total`, `channel_api_request_duration_seconds_bucket{route="tag",stage="submit"}` | `ChannelApiSubmissionUnknownSpike`, `ChannelApiAttestationMismatch`, `ChannelApiConfirmationTimeHigh` |
| `Channel API Provenance` | Provenance-floor violations, delegation mismatch pressure, attribution mix. | `channel_api_provenance_floor_violations_total`, `channel_api_delegation_rejects_total`, `channel_api_attribution_resolved_total`, `channel_api_requests_total` grouped by `attribution_mode` | `ChannelApiProvenanceFloorViolation`, `ChannelApiDelegationEpochMismatchSpike` |
| `Channel API Router` | Router planning and broadcast outcomes, stale-plan pressure, externally-completed spikes, router intent rejects. | `channel_api_requests_total{status="externally_completed"}`, `channel_api_stale_plan_rejects_total`, `channel_api_router_intent_reject_total`, `channel_api_router_executions_total`, `channel_api_provenance_floor_violations_total`, `channel_api_attribution_resolved_total` | `ChannelApiPreemptionSpike`, `ChannelApiStalePlanRejectSpike`, `ChannelApiRouterPausedRejects`, `ChannelApiProvenanceFloorViolation` |
| `Channel API Top Channels` | Bounded proxy view for channel balance risk without per-channel Prometheus cardinality. | `channel_api_channel_balance_wei{channel_tier}`, `channel_api_requests_total` grouped by `funding_mode` and `route` | `ChannelApiChannelBalanceLowWarning`, `ChannelApiChannelBalanceLowCritical` |

### Bounded Channel-Tier Contract

- `channel_api_channel_balance_wei{channel_tier="top10"}` is the low-water mark of the ten highest `spendCapPerWindowWei` enabled channels.
- `channel_api_channel_balance_wei{channel_tier="active"}` is the low-water mark of the remaining enabled channels with nonzero `spentInCurrentWindow`.
- `channel_api_channel_balance_wei{channel_tier="other"}` is the low-water mark of the remaining enabled channels.
- Per-channel drill-down remains out of Prometheus scope; use the operation ledger, traces, structured logs, or subgraph analytics instead.

## Alert Rules Contract

| Alert | Severity | Runbook |
|-------|----------|---------|
| `ChannelApiDown` | critical | `docs/runbooks/channel-api/infra-outage.md` |
| `ChannelApiWatcherLagHigh` | critical | `docs/runbooks/channel-api/watcher-lag.md` |
| `ChannelApiPostgresErrors` | critical | `docs/runbooks/channel-api/infra-outage.md` |
| `ChannelApiRedisErrors` | critical | `docs/runbooks/channel-api/infra-outage.md` |
| `ChannelApiRouterPausedRejects` | critical | `docs/runbooks/channel-api/router-paused.md` |
| `ChannelApiSubmissionUnknownSpike` | critical | `docs/runbooks/channel-api/submission-unknown-spike.md` |
| `ChannelApiStuckOperations` | warning | `docs/runbooks/channel-api/stuck-operations.md` |
| `ChannelApiAttestationMismatch` | warning | `docs/runbooks/channel-api/attestation-mismatch.md` |
| `ChannelApiReorgDetected` | critical | `docs/runbooks/channel-api/reorg-detected.md` |
| `ChannelApiConfirmationTimeHigh` | warning | `docs/runbooks/channel-api/confirmation-time-spike.md` |
| `ChannelApiPreemptionSpike` | warning | `docs/runbooks/channel-api/preemption-spike.md` |
| `ChannelApiChannelBalanceLowWarning` | warning | `docs/runbooks/channel-api/low-channel-balance.md` |
| `ChannelApiChannelBalanceLowCritical` | critical | `docs/runbooks/channel-api/low-channel-balance.md` |
| `ChannelApiSubmitterBalanceLowWarning` | warning | `docs/runbooks/channel-api/low-submitter-balance.md` |
| `ChannelApiSubmitterBalanceLowCritical` | critical | `docs/runbooks/channel-api/low-submitter-balance.md` |
| `ChannelApiStalePlanRejectSpike` | warning | `docs/runbooks/channel-api/stale-plan-spike.md` |
| `ChannelApiProvenanceFloorViolation` | warning | `docs/runbooks/channel-api/provenance-floor-violation.md` |
| `ChannelApiDelegationEpochMismatchSpike` | warning | `docs/runbooks/channel-api/delegation-epoch-spike.md` |

## Runbook URL Convention

- Every Channel API alert annotation must use `https://github.com/ethereum-tag-service/ets/blob/main/docs/runbooks/channel-api/<runbook-id>.md`.
- `<runbook-id>` must match the filename under `docs/runbooks/channel-api/` with no extra directory nesting.
- New alert rules are incomplete until the matching runbook file exists and the `runbook_url` points at it exactly.

## Prometheus Scrape Targets Contract

| Job | Target | Labels | Metric allowlist |
|-----|--------|--------|------------------|
| `channel-api` | `host.docker.internal:3001` | `layer="api"`, `service="channel-api"` | `channel_api_.*`, `up`, `process_.*` |
| `prometheus` | `localhost:9090` | default self-scrape labels | Prometheus self-metrics |

Behavioral expectations:

- Local observability assumes a 15-second scrape interval and 15-second rule evaluation interval.
- Channel API metrics must remain low-cardinality; bounded gauge families like `channel_tier` are allowed, per-channel labels are not.
- Alert queries may depend on the `job="channel-api"` selector and the `service="channel-api"` label injected by the scrape job.

## Changed By

Update this spec when modifying:
- `apps/ets-observatory/prometheus/prometheus.yml` — scrape jobs, labels, target ports, or allowlists
- `apps/ets-observatory/prometheus/rules/channel-api-alerts.yml` — alert names, severities, PromQL, or runbook URLs
- `apps/ets-observatory/grafana/provisioning/dashboards/channel-api/*.json` — dashboard set membership or metric families
- `docs/runbooks/channel-api/*.md` — runbook inventory or URL naming
- `apps/channel-api/src/observability/metrics.ts` or `apps/channel-api/src/services/balance-poller/` — public metric families that dashboards or alerts consume
