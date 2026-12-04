import type { ChannelApiErrorCode } from "@ethereum-tag-service/channel-api-types";
import { Counter, Gauge, Histogram, Registry } from "./prometheus.js";

export type ChannelApiRouteMetric =
  | "channels"
  | "capabilities"
  | "quote"
  | "tx_plan"
  | "tag"
  | "operations_get"
  | "operations_attest"
  | "health"
  | "ready"
  | "metrics"
  | "llms"
  | "openapi"
  | "x402"
  | "unknown";

export const channelApiMetricsRegistry = new Registry();

const requestDurationBuckets = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10] as const;

const requestsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_requests_total",
  "Total Channel API requests by route, funding mode, attribution mode, and status",
  ["route", "funding_mode", "attribution_mode", "status"] as const,
);

const requestDurationSeconds = new Histogram(
  channelApiMetricsRegistry,
  "channel_api_request_duration_seconds",
  "Channel API request and stage duration in seconds",
  ["route", "stage"] as const,
  requestDurationBuckets,
);

const onchainRevertTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_onchain_revert_total",
  "Total Channel API onchain reverts by selector and funding mode",
  ["error_selector", "funding_mode"] as const,
);

const routerExecutionsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_router_executions_total",
  "Total observed Channel API router execution outcomes",
  ["status"] as const,
);

const routerIntentRejectTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_router_intent_reject_total",
  "Total router intent rejections by reason",
  ["reason"] as const,
);

const attributionResolvedTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_attribution_resolved_total",
  "Total resolved Channel API attribution modes",
  ["mode"] as const,
);

const delegationRejectsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_delegation_rejects_total",
  "Total Channel API delegation rejects by reason",
  ["reason"] as const,
);

const provenanceFloorViolationsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_provenance_floor_violations_total",
  "Total Channel API provenance floor violations",
  [] as const,
);

const stalePlanRejectsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_stale_plan_rejects_total",
  "Total Channel API stale plan rejects",
  [] as const,
);

const attestationMismatchTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_attestation_mismatch_total",
  "Total Channel API attestation mismatches",
  [] as const,
);

const finalityTransitionsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_finality_transitions_total",
  "Total Channel API finality state transitions",
  ["from", "to"] as const,
);

const quoteExpiryTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_quote_expiry_total",
  "Total Channel API quote expiry events",
  [] as const,
);

const submissionUnknownTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_submission_unknown_total",
  "Total Channel API ambiguous submission outcomes",
  [] as const,
);

const tagFailuresTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_tag_failures_total",
  "Total Channel API tag failures by error code and submission stage",
  ["code", "stage"] as const,
);

const discoveryRequestsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_discovery_requests_total",
  "Total Channel API discovery requests by route and validation outcome",
  ["route", "validation_outcome"] as const,
);

const x402EventsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_x402_events_total",
  "Total Channel API x402 events by event type and outcome",
  ["event", "outcome"] as const,
);

const operationWatcherLagSeconds = new Gauge(
  channelApiMetricsRegistry,
  "channel_api_operation_watcher_lag_seconds",
  "Current Channel API operation watcher lag in seconds",
  [] as const,
);

const operationsStuckTotal = new Gauge(
  channelApiMetricsRegistry,
  "channel_api_operations_stuck_total",
  "Current number of stuck Channel API operations by status",
  ["status"] as const,
);

const dbErrorsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_db_errors_total",
  "Total Channel API database errors",
  [] as const,
);

const reconciliationErrorsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_reconciliation_errors_total",
  "Total Channel API reconciliation operation-processing errors by category",
  ["category"] as const,
);

const reconciliationRunFailuresTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_reconciliation_run_failures_total",
  "Total Channel API reconciliation run failures",
  [] as const,
);

const redisErrorsTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_redis_errors_total",
  "Total Channel API Redis errors",
  [] as const,
);

const balancePollerFailuresTotal = new Counter(
  channelApiMetricsRegistry,
  "channel_api_balance_poller_failures_total",
  "Total Channel API balance poller failures",
  [] as const,
);

const submitterBalanceWei = new Gauge(
  channelApiMetricsRegistry,
  "channel_api_submitter_balance_wei",
  "Observed Channel API submitter balance in wei",
  ["address"] as const,
);

const channelBalanceWei = new Gauge(
  channelApiMetricsRegistry,
  "channel_api_channel_balance_wei",
  "Observed Channel API channel balance in wei grouped by tier",
  ["channel_tier"] as const,
);

export type ChannelApiTagFailureStage = "submit" | "submit_pre_send";

export function incrementChannelApiRequest(labels: {
  route: ChannelApiRouteMetric;
  fundingMode: string;
  attributionMode: string;
  status: string;
}): void {
  requestsTotal.inc({
    route: labels.route,
    funding_mode: labels.fundingMode,
    attribution_mode: labels.attributionMode,
    status: labels.status,
  });
}

export function observeChannelApiRequestDuration(
  route: ChannelApiRouteMetric,
  stage: string,
  durationSeconds: number,
): void {
  requestDurationSeconds.observe({ route, stage }, durationSeconds);
}

export function recordChannelApiOnchainRevert(errorSelector: string, fundingMode: string): void {
  onchainRevertTotal.inc({ error_selector: errorSelector, funding_mode: fundingMode });
}

export function recordChannelApiRouterExecution(status: string): void {
  routerExecutionsTotal.inc({ status });
}

export function recordChannelApiRouterIntentReject(reason: string): void {
  routerIntentRejectTotal.inc({ reason });
}

export function recordChannelApiAttributionResolved(mode: string): void {
  attributionResolvedTotal.inc({ mode });
}

export function recordChannelApiDelegationReject(reason: string): void {
  delegationRejectsTotal.inc({ reason });
}

export function recordChannelApiProvenanceFloorViolation(): void {
  provenanceFloorViolationsTotal.inc({});
}

export function recordChannelApiStalePlanReject(): void {
  stalePlanRejectsTotal.inc({});
}

export function recordChannelApiAttestationMismatch(): void {
  attestationMismatchTotal.inc({});
}

export function recordChannelApiFinalityTransition(from: string, to: string): void {
  finalityTransitionsTotal.inc({ from, to });
}

export function recordChannelApiQuoteExpiry(): void {
  quoteExpiryTotal.inc({});
}

export function recordChannelApiSubmissionUnknown(): void {
  submissionUnknownTotal.inc({});
}

export function recordChannelApiTagFailure(code: ChannelApiErrorCode, stage: ChannelApiTagFailureStage): void {
  tagFailuresTotal.inc({ code, stage });
}

export function recordChannelApiDiscoveryRequest(route: "openapi" | "x402" | "llms", validationOutcome: string): void {
  discoveryRequestsTotal.inc({ route, validation_outcome: validationOutcome });
}

export function recordChannelApiPaymentRequiredEmitted(route: string): void {
  x402EventsTotal.inc({ event: "payment_required_emitted", outcome: route });
}

export function recordChannelApiMalformedX402PaymentHeader(headerName: string): void {
  x402EventsTotal.inc({ event: "malformed_payment_header", outcome: headerName.toLowerCase() });
}

export function recordChannelApiDirectTransferMisuse(outcome: string): void {
  x402EventsTotal.inc({ event: "direct_transfer_misuse", outcome });
}

export function setChannelApiWatcherLagSeconds(seconds: number): void {
  operationWatcherLagSeconds.set({}, Math.max(0, seconds));
}

export function setChannelApiStuckOperations(status: string, count: number): void {
  operationsStuckTotal.set({ status }, Math.max(0, count));
}

export function recordChannelApiDbError(): void {
  dbErrorsTotal.inc({});
}

export function recordChannelApiReconciliationError(category: string): void {
  reconciliationErrorsTotal.inc({ category });
}

export function recordChannelApiReconciliationRunFailure(): void {
  reconciliationRunFailuresTotal.inc({});
}

export function recordChannelApiRedisError(): void {
  redisErrorsTotal.inc({});
}

export function recordChannelApiBalancePollerFailure(): void {
  balancePollerFailuresTotal.inc({});
}

export function setChannelApiSubmitterBalance(address: string, balanceWei: bigint): void {
  submitterBalanceWei.set({ address }, Number(balanceWei));
}

export function setChannelApiChannelBalance(tier: "top10" | "active" | "other", balanceWei: bigint): void {
  channelBalanceWei.set({ channel_tier: tier }, Number(balanceWei));
}

export function resetChannelApiMetrics(): void {
  channelApiMetricsRegistry.reset();
}
