import type { ChannelApiErrorCode } from "@ethereum-tag-service/channel-api-types";
import type { SponsoredScenarioSurface } from "./scenario-matrix.js";

export interface RouterIntegrationScenario {
  id: string;
  title: string;
  surface: SponsoredScenarioSurface;
  assertion: string;
  expectedError?: ChannelApiErrorCode;
}

const requiredRouterErrors = [
  "ATTESTATION_MISMATCH",
  "STALE_PLAN",
  "SUBMITTER_NOT_AUTHORIZED",
  "SWAP_SLIPPAGE_EXCEEDED",
  "FUNDING_MODE_DISABLED",
  "SUBMISSION_UNKNOWN",
] as const satisfies readonly ChannelApiErrorCode[];

const routerErrorScenarios = [
  ["tampered-payer-intent", "Modified payer intent field reverts atomically", "contract", "ATTESTATION_MISMATCH"],
  ["tampered-swap-path", "Swap path hash mismatch reverts atomically", "contract", "SWAP_SLIPPAGE_EXCEEDED"],
  ["tampered-request-body", "Request hash mismatch fails attestation", "api", "ATTESTATION_MISMATCH"],
  ["slippage-failure", "Exact-output swap above maxUsdcIn reverts", "contract", "SWAP_SLIPPAGE_EXCEEDED"],
  [
    "router-mode-disabled",
    "FundingMode.ROUTER disabled reverts channel applyTags",
    "contract",
    "FUNDING_MODE_DISABLED",
  ],
  [
    "router-submitter-unauthorized",
    "Settlement router missing from routerSubmitters reverts",
    "contract",
    "SUBMITTER_NOT_AUTHORIZED",
  ],
  ["stale-plan", "Policy revision mutation between tx-plan and router submit fails", "contract", "STALE_PLAN"],
  [
    "attest-unrelated-tx",
    "Attesting unrelated txHash returns 409 and leaves operation unchanged",
    "api",
    "ATTESTATION_MISMATCH",
  ],
  ["attest-decode-failure", "Attesting non-router calldata returns 409", "api", "ATTESTATION_MISMATCH"],
  ["attest-wrong-request", "Router tx for different requestHash returns 409", "api", "ATTESTATION_MISMATCH"],
  [
    "submission-unknown-recovery",
    "Transport ambiguity is recovered by GET or watcher correlation",
    "ledger",
    "SUBMISSION_UNKNOWN",
  ],
] as const satisfies readonly (readonly [string, string, SponsoredScenarioSurface, ChannelApiErrorCode])[];

export const routerIntegrationScenarios: readonly RouterIntegrationScenario[] = [
  {
    id: "tx-plan-happy",
    title: "POST /channels/{channelRef}/tx-plan persists a planned operation",
    surface: "api",
    assertion: "response includes requestHash, policyRevision, quote, router metadata, and signing templates",
  },
  {
    id: "router-attested-happy",
    title: "Router execution with POST /operations/{id}/attest",
    surface: "api",
    assertion: "operation transitions planned to external_submitted to confirmed to finalized to completed",
  },
  {
    id: "router-watcher-happy",
    title: "Router execution without attestation",
    surface: "ledger",
    assertion: "watcher correlates RequestAuthorized and reaches the same completed state",
  },
  {
    id: "multi-record-router-join",
    title: "One router tx creates five records",
    surface: "contract",
    assertion: "per-record attributionMode is self and settlementPayer is the payer",
  },
  ...routerErrorScenarios.map(([id, title, surface, expectedError]) => ({
    id,
    title,
    surface,
    expectedError,
    assertion: `returns ${expectedError}`,
  })),
  {
    id: "finality-reorged",
    title: "Confirmed router operation reorgs",
    surface: "ledger",
    assertion: "finality tracker transitions confirmed to reorged and alert metric fires",
  },
  {
    id: "watcher-restart-backfill",
    title: "Watcher restart backfills missed router events",
    surface: "ledger",
    assertion: "missed events inside the configured backfill window are observed after restart",
  },
  {
    id: "concurrent-attest-idempotent",
    title: "Concurrent valid attest calls for one operation",
    surface: "multi-instance",
    assertion: "exactly one link is created and the duplicate call is idempotent",
  },
  {
    id: "multi-instance-attest",
    title: "Two API instances attest the same router tx concurrently",
    surface: "multi-instance",
    assertion: "shared Postgres and Redis produce deterministic single state",
  },
  {
    id: "router-log-redaction",
    title: "Router structured logs redact signatures and payment authorizations",
    surface: "observability",
    assertion: "logs expose requestHash, operationId, policyRevision, txHash, and no secret material",
  },
  {
    id: "router-metrics-and-spans",
    title: "Router metrics and OTel spans carry correlation attributes",
    surface: "observability",
    assertion: "router execution, mismatch, and finality metrics emit with expected labels",
  },
];

export function validateRouterScenarioMatrix(): string[] {
  const errors: string[] = [];
  const scenarioIds = new Set<string>();
  for (const scenario of routerIntegrationScenarios) {
    if (scenarioIds.has(scenario.id)) errors.push(`Duplicate router scenario id: ${scenario.id}`);
    scenarioIds.add(scenario.id);
  }

  const coveredErrors = new Set(routerIntegrationScenarios.map((scenario) => scenario.expectedError).filter(Boolean));
  for (const code of requiredRouterErrors) {
    if (!coveredErrors.has(code)) errors.push(`Missing router error coverage: ${code}`);
  }

  for (const id of [
    "tx-plan-happy",
    "router-attested-happy",
    "router-watcher-happy",
    "multi-record-router-join",
    "finality-reorged",
    "watcher-restart-backfill",
    "concurrent-attest-idempotent",
    "multi-instance-attest",
    "router-log-redaction",
    "router-metrics-and-spans",
  ]) {
    if (!scenarioIds.has(id)) errors.push(`Missing required router scenario: ${id}`);
  }

  return errors;
}
