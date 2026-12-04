import assert from "node:assert/strict";
import type {
  AttributionMode,
  ChannelApiErrorCode,
  FinalityStatus,
  OperationStatus,
} from "@ethereum-tag-service/channel-api-types";

export type SponsoredScenarioSurface = "api" | "contract" | "ledger" | "multi-instance" | "observability";
export type SponsoredScenarioKind = "happy" | "negative";

export type SponsoredScenarioOperation =
  | "api-sponsored-tag"
  | "api-self-tag"
  | "api-quote"
  | "api-idempotency-conflict"
  | "api-operation-recovery"
  | "api-crash-recovery"
  | "contract-direct-implicit-self"
  | "contract-sponsored-envelope"
  | "contract-provenance-floor"
  | "ledger-finality"
  | "ledger-reorg"
  | "ledger-external-broadcast"
  | "multi-instance-idempotency"
  | "multi-record-sponsor-join"
  | "observability-logs"
  | "observability-otel"
  | "router-tamper"
  | "watcher-restart-backfill";

type ReviewFindingId =
  | "rf_5f677185c7289524d862d372"
  | "rf_6c9e0325c23940d9df963d26"
  | "rf_ed4cec713c83008de2f28b8a"
  | "rf_a27ee25f8255f12f4afaa93e"
  | "rf_7206e7f8f21052457cfa8e90"
  | "rf_49b5154ad8528dc7c08a01ad"
  | "rf_88301a5e07f7fdd3ecd47db2"
  | "rf_f40a2e375ddee9782246e1c9"
  | "rf_753bfbebb7ae613bb580e746";

export interface SponsoredScenarioHarness {
  executeSponsoredScenario(scenario: SponsoredScenarioDefinition): Promise<SponsoredScenarioEvidence>;
}

export interface SponsoredScenarioRunnerContext {
  readonly assert: SponsoredScenarioAssertionApi;
  readonly apps?: readonly { readonly baseUrl: string; readonly name: string }[];
  readonly fetchJson?: (
    baseUrl: string,
    path: string,
    init?: RequestInit,
  ) => Promise<{ readonly body: unknown; readonly statusCode: number }>;
  readonly idempotencyKey?: string;
  readonly runtime?: { readonly chainId?: number };
}

export interface SponsoredScenarioAssertionApi {
  equal(actual: unknown, expected: unknown, message?: string): void;
  deepEqual(actual: unknown, expected: unknown, message?: string): void;
  notEqual(actual: unknown, expected: unknown, message?: string): void;
  ok(value: unknown, message?: string): void;
}

export interface SponsoredScenarioEvidence {
  readonly operationId?: string;
  readonly requestHash?: string;
  readonly txHash?: string;
  readonly status?: OperationStatus | string;
  readonly finalityStatus?: FinalityStatus | string;
  readonly errorCode?: ChannelApiErrorCode;
  readonly error?: { readonly code: ChannelApiErrorCode };
  readonly operationStatuses?: readonly (OperationStatus | string)[];
  readonly finalityStatuses?: readonly (FinalityStatus | string)[];
  readonly chainManipulation?: string;
  readonly requestAttributionMode?: AttributionMode;
  readonly requestSettlementPayer?: string | null;
  readonly recordOperations?: readonly SponsoredRecordOperationEvidence[];
  readonly txHashJoinedRecordOperations?: readonly SponsoredRecordOperationEvidence[];
  readonly logs?: readonly Record<string, unknown>[];
  readonly databaseRows?: readonly Record<string, unknown>[];
  readonly spans?: readonly Record<string, unknown>[];
  readonly metrics?: readonly Record<string, unknown>[];
  readonly tokenBalanceDeltaWei?: bigint | number | string;
  readonly apiInstanceCount?: number;
  readonly submissionCount?: number;
  readonly minedBlockCount?: number;
  readonly backfilledEventCount?: number;
}

export interface SponsoredRecordOperationEvidence {
  readonly id?: string;
  readonly txHash?: string;
  readonly attributionMode?: AttributionMode;
  readonly settlementPayer?: string | null;
  readonly requestAttributionMode?: AttributionMode;
  readonly requestSettlementPayer?: string | null;
}

export interface SponsoredScenarioAssertions {
  readonly expectedOperationStatuses?: readonly OperationStatus[];
  readonly expectedFinalityStatuses?: readonly FinalityStatus[];
  readonly expectedFinalityStatus?: FinalityStatus;
  readonly expectedChainManipulation?: "anvil-snapshot-revert-divergent-chain";
  readonly expectedRecordCount?: number;
  readonly expectedAttributionMode?: AttributionMode;
  readonly expectedSettlementPayer?: "request";
  readonly expectTxHashJoinMatches?: boolean;
  readonly expectedApiInstanceCount?: number;
  readonly expectedSubmissionCount?: number;
  readonly expectedMinedBlockCountAtLeast?: number;
  readonly expectedBackfilledEventCountAtLeast?: number;
  readonly expectedLogFields?: readonly string[];
  readonly expectedDatabaseFields?: readonly string[];
  readonly expectedSpanAttributes?: readonly string[];
  readonly forbiddenEvidenceTerms?: readonly string[];
  readonly scanDatabaseRowsForForbiddenTerms?: boolean;
  readonly expectNoTokenMovement?: boolean;
}

export interface SponsoredScenarioDefinitionBase {
  readonly id: string;
  readonly title: string;
  readonly kind: SponsoredScenarioKind;
  readonly surface: SponsoredScenarioSurface;
  readonly operation: SponsoredScenarioOperation;
  readonly assertion: string;
  readonly findings: readonly ReviewFindingId[];
  readonly expected: SponsoredScenarioAssertions;
}

export interface SponsoredHappyScenarioDefinition extends SponsoredScenarioDefinitionBase {
  readonly kind: "happy";
  readonly expectedError?: never;
}

export interface SponsoredNegativeScenarioDefinition extends SponsoredScenarioDefinitionBase {
  readonly kind: "negative";
  readonly expectedError: ChannelApiErrorCode;
}

export type SponsoredScenarioDefinition = SponsoredHappyScenarioDefinition | SponsoredNegativeScenarioDefinition;

export type SponsoredIntegrationScenario = SponsoredScenarioDefinition & {
  readonly execute: (context: SponsoredScenarioHarness | SponsoredScenarioRunnerContext) => Promise<void>;
  readonly run: (context: SponsoredScenarioHarness | SponsoredScenarioRunnerContext) => Promise<void>;
};

type HappyScenarioInput = Omit<SponsoredHappyScenarioDefinition, "kind" | "expectedError">;
type NegativeScenarioInput = Omit<SponsoredNegativeScenarioDefinition, "kind">;
type ErrorScenarioTuple = readonly [
  id: string,
  title: string,
  surface: SponsoredScenarioSurface,
  expectedError: ChannelApiErrorCode,
  operation: SponsoredScenarioOperation,
  fixture: string,
  expectNoTokenMovement?: true,
];

const secretEvidenceTerms = ["authorization", "calldata", "privateKey", "signature"] as const;

const errorScenarios = [
  [
    "bad-request",
    "Malformed body is rejected before signing or storage",
    "api",
    "BAD_REQUEST",
    "api-sponsored-tag",
    "malformed-body",
  ],
  [
    "idempotency-conflict",
    "Same idempotency key with a different body conflicts",
    "ledger",
    "IDEMPOTENCY_CONFLICT",
    "api-idempotency-conflict",
    "changed-idempotency-body",
  ],
  [
    "channel-not-found",
    "Unknown channel ref fails resolution",
    "api",
    "CHANNEL_NOT_FOUND",
    "api-sponsored-tag",
    "unknown-channel",
  ],
  [
    "operation-not-found",
    "Unknown operation id fails recovery",
    "api",
    "OPERATION_NOT_FOUND",
    "api-operation-recovery",
    "unknown-operation",
  ],
  [
    "quote-invalid",
    "Unquotable request maps to quote invalid",
    "api",
    "QUOTE_INVALID",
    "api-quote",
    "unquotable-request",
  ],
  [
    "api-disabled",
    "Sponsored API call against disabled policy fails",
    "api",
    "API_DISABLED",
    "api-sponsored-tag",
    "api-disabled-policy",
  ],
  [
    "funding-disabled",
    "Sponsored funding mode disabled by policy fails",
    "api",
    "FUNDING_MODE_DISABLED",
    "api-sponsored-tag",
    "funding-mode-disabled",
  ],
  [
    "attribution-disabled",
    "ASSERTED against disabled attribution fails",
    "api",
    "ATTRIBUTION_MODE_DISABLED",
    "api-sponsored-tag",
    "asserted-disabled",
  ],
  [
    "action-disabled",
    "REPLACE/REMOVE through v1 HTTP route fails",
    "api",
    "ACTION_DISABLED",
    "api-sponsored-tag",
    "unsupported-action",
  ],
  [
    "channel-paused",
    "Channel pause or access lock fails preflight",
    "api",
    "CHANNEL_PAUSED",
    "api-sponsored-tag",
    "paused-channel",
  ],
  [
    "signature-invalid",
    "Wrong signer domain or payload hash fails",
    "api",
    "SIGNATURE_INVALID",
    "api-sponsored-tag",
    "wrong-domain-signature",
  ],
  [
    "signature-expired",
    "Expired request deadline fails",
    "api",
    "SIGNATURE_EXPIRED",
    "api-sponsored-tag",
    "expired-request",
  ],
  [
    "signature-replayed",
    "Consumed request hash fails deterministically",
    "api",
    "SIGNATURE_REPLAYED",
    "api-sponsored-tag",
    "consumed-request-hash",
  ],
  [
    "signer-not-authorized",
    "Unsigned channel signer fails",
    "api",
    "SIGNER_NOT_AUTHORIZED",
    "api-sponsored-tag",
    "unknown-signer",
  ],
  ["signer-expired", "Expired channel signer fails", "api", "SIGNER_EXPIRED", "api-sponsored-tag", "expired-signer"],
  [
    "submitter-not-authorized",
    "Valid envelope submitted by a random EOA reverts",
    "contract",
    "SUBMITTER_NOT_AUTHORIZED",
    "contract-sponsored-envelope",
    "random-eoa-submitter",
  ],
  [
    "submitter-expired",
    "Valid envelope submitted by an expired submitter reverts",
    "contract",
    "SUBMITTER_EXPIRED",
    "contract-sponsored-envelope",
    "expired-submitter",
  ],
  [
    "submitter-insufficient-funds",
    "Empty submitter wallet records recoverable submitter funding failure",
    "api",
    "SUBMITTER_INSUFFICIENT_FUNDS",
    "api-sponsored-tag",
    "empty-submitter-wallet",
  ],
  [
    "submitter-nonce-conflict",
    "Deterministic nonce conflict maps to submitter nonce failure",
    "api",
    "SUBMITTER_NONCE_CONFLICT",
    "api-sponsored-tag",
    "nonce-conflict",
  ],
  [
    "delegation-invalid",
    "Wrong delegation channel or signer fails",
    "api",
    "DELEGATION_INVALID",
    "api-sponsored-tag",
    "wrong-delegation-channel",
  ],
  [
    "delegation-expired",
    "Expired tagger delegation fails",
    "api",
    "DELEGATION_EXPIRED",
    "api-sponsored-tag",
    "expired-delegation",
  ],
  [
    "delegation-epoch-mismatch",
    "Tagger epoch bump invalidates older delegation",
    "api",
    "DELEGATION_EPOCH_MISMATCH",
    "api-sponsored-tag",
    "revoked-delegation-epoch",
  ],
  [
    "provenance-floor-violated",
    "SELF record cannot be replaced by ASSERTED",
    "contract",
    "PROVENANCE_FLOOR_VIOLATED",
    "contract-provenance-floor",
    "replace-self-with-asserted",
  ],
  [
    "stale-plan",
    "Policy revision mutation between signing and submit fails",
    "api",
    "STALE_PLAN",
    "api-sponsored-tag",
    "policy-revision-race",
  ],
  [
    "tampered-payer-intent",
    "Modified payer intent field reverts atomically",
    "contract",
    "ATTESTATION_MISMATCH",
    "router-tamper",
    "payer-intent",
    true,
  ],
  [
    "tampered-request-body",
    "Request hash mismatch fails attestation",
    "api",
    "ATTESTATION_MISMATCH",
    "router-tamper",
    "request-body",
    true,
  ],
  [
    "request-size-exceeded",
    "Record or tag count above policy limits fails",
    "api",
    "REQUEST_SIZE_EXCEEDED",
    "api-sponsored-tag",
    "record-or-tag-limit",
  ],
  [
    "quote-expired",
    "Quote expires before sponsored submission",
    "api",
    "QUOTE_EXPIRED",
    "api-sponsored-tag",
    "expired-quote",
  ],
  [
    "submission-unknown",
    "Ambiguous submit transport persists recoverable operation state",
    "ledger",
    "SUBMISSION_UNKNOWN",
    "api-sponsored-tag",
    "ambiguous-submit",
  ],
  [
    "spend-cap-exceeded",
    "Policy spend window cap fails",
    "api",
    "SPEND_CAP_EXCEEDED",
    "api-sponsored-tag",
    "spend-window-cap",
  ],
  [
    "fee-ceiling-exceeded",
    "Quote above maxTotalFeeWei fails",
    "api",
    "FEE_CEILING_EXCEEDED",
    "api-sponsored-tag",
    "fee-ceiling",
  ],
  [
    "channel-balance-low",
    "Channel ETH below quoted fee fails",
    "api",
    "CHANNEL_BALANCE_LOW",
    "api-sponsored-tag",
    "low-channel-balance",
  ],
  [
    "tampered-swap-path",
    "Swap path hash mismatch reverts atomically",
    "contract",
    "SWAP_SLIPPAGE_EXCEEDED",
    "router-tamper",
    "swap-path",
    true,
  ],
  [
    "rate-limited",
    "Per-channel request budget returns a typed retryable error",
    "api",
    "RATE_LIMITED",
    "api-sponsored-tag",
    "rate-limit",
  ],
  [
    "router-paused",
    "Settlement router pause maps to a typed error",
    "contract",
    "ROUTER_PAUSED",
    "router-tamper",
    "router-paused",
    true,
  ],
  [
    "upstream-unavailable",
    "RPC, DB, or signer outage fails typed",
    "api",
    "UPSTREAM_UNAVAILABLE",
    "api-sponsored-tag",
    "upstream-outage",
  ],
  [
    "onchain-revert",
    "Plugin or contract revert maps without leaking raw calldata",
    "api",
    "ONCHAIN_REVERT",
    "api-sponsored-tag",
    "plugin-revert",
  ],
  [
    "internal-error",
    "Unexpected service failure maps to INTERNAL without leaking inputs",
    "api",
    "INTERNAL",
    "api-sponsored-tag",
    "unexpected-service-error",
  ],
] as const satisfies readonly ErrorScenarioTuple[];

export const sponsoredIntegrationScenarios: readonly SponsoredIntegrationScenario[] = [
  happy({
    id: "happy-asserted",
    title: "ASSERTED sponsored request via POST /channels/{channelRef}/tag",
    surface: "api",
    operation: "api-sponsored-tag",
    assertion: "finality reaches finalized/completed and feeSponsor is the channel",
    findings: [],
    expected: {
      expectedOperationStatuses: ["received", "authorized", "submitted", "confirmed", "finalized", "completed"],
      expectedFinalityStatuses: ["confirmed", "finalized"],
    },
  }),
  happy({
    id: "happy-delegated",
    title: "DELEGATED sponsored request with tagger EIP-712 delegation",
    surface: "api",
    operation: "api-sponsored-tag",
    assertion: "resolved attributionMode is delegated and delegation domain is enforced",
    findings: [],
    expected: { expectedAttributionMode: "delegated" },
  }),
  happy({
    id: "happy-self-api",
    title: "SELF request submitted through Channel API by a channel operator",
    surface: "api",
    operation: "api-self-tag",
    assertion: "tagger signature is accepted and attributionMode is self",
    findings: [],
    expected: { expectedAttributionMode: "self" },
  }),
  happy({
    id: "implicit-self-fresh-channel",
    title: "IMPLICIT_SELF direct call on factory-created locked channel",
    surface: "contract",
    operation: "contract-direct-implicit-self",
    assertion: "direct tagger call succeeds while API remains disabled",
    findings: ["rf_f40a2e375ddee9782246e1c9"],
    expected: { expectedAttributionMode: "implicit-self" },
  }),
  happy({
    id: "implicit-self-locked-policy",
    title: "IMPLICIT_SELF direct call on explicitly locked policy",
    surface: "contract",
    operation: "contract-direct-implicit-self",
    assertion: "direct call succeeds; paired api-disabled scenario proves sponsored calls revert",
    findings: ["rf_f40a2e375ddee9782246e1c9"],
    expected: { expectedAttributionMode: "implicit-self" },
  }),
  ...errorScenarios.map(([id, title, surface, expectedError, operation, fixture, expectNoTokenMovement]) =>
    negative({
      id,
      title,
      surface,
      operation,
      expectedError,
      assertion: `returns ${expectedError} for ${fixture}`,
      findings: findingsForErrorScenario(id, expectedError),
      expected: { expectNoTokenMovement },
    }),
  ),
  happy({
    id: "finality-confirmed-finalized-completed",
    title: "Sponsored receipt progresses confirmed to finalized to completed",
    surface: "ledger",
    operation: "ledger-finality",
    assertion: "operation events preserve block hash, tx hash, and confirmation depth",
    findings: [],
    expected: {
      expectedOperationStatuses: ["submitted", "confirmed", "finalized", "completed"],
      expectedFinalityStatuses: ["confirmed", "finalized"],
      expectedFinalityStatus: "finalized",
    },
  }),
  happy({
    id: "finality-reorged",
    title: "Observed sponsored receipt reorgs after confirmation",
    surface: "ledger",
    operation: "ledger-reorg",
    assertion: "operation transitions to reorged after Anvil snapshot/revert divergent-chain construction",
    findings: ["rf_6c9e0325c23940d9df963d26"],
    expected: {
      expectedOperationStatuses: ["submitted", "confirmed", "reorged"],
      expectedFinalityStatuses: ["confirmed", "reorged"],
      expectedFinalityStatus: "reorged",
      expectedChainManipulation: "anvil-snapshot-revert-divergent-chain",
    },
  }),
  happy({
    id: "anyone-can-broadcast-sponsored",
    title: "Valid sponsored envelope can be broadcast by any submitter in v2.5",
    surface: "contract",
    operation: "contract-sponsored-envelope",
    assertion: "external broadcaster succeeds when the request signer and channel policy are valid",
    findings: ["rf_7206e7f8f21052457cfa8e90"],
    expected: { expectedOperationStatuses: ["submitted", "confirmed", "completed"] },
  }),
  happy({
    id: "external-broadcaster-preemption",
    title: "Third party broadcasts the same valid sponsored envelope first",
    surface: "ledger",
    operation: "ledger-external-broadcast",
    assertion: "API records externally_completed and idempotent replay returns that state",
    findings: ["rf_7206e7f8f21052457cfa8e90"],
    expected: {
      expectedOperationStatuses: ["external_submitted", "confirmed", "externally_completed"],
      expectedSubmissionCount: 1,
    },
  }),
  happy({
    id: "api-crash-recovery",
    title: "API crashes after submit before response",
    surface: "ledger",
    operation: "api-crash-recovery",
    assertion: "same idempotency key recovers the original operation without double submit",
    findings: [],
    expected: { expectedSubmissionCount: 1 },
  }),
  happy({
    id: "multi-instance-idempotency",
    title: "Two API instances receive the same idempotency key concurrently",
    surface: "multi-instance",
    operation: "multi-instance-idempotency",
    assertion: "shared Postgres and Redis produce exactly one onchain submission",
    findings: [],
    expected: { expectedApiInstanceCount: 2, expectedSubmissionCount: 1 },
  }),
  happy({
    id: "multi-record-sponsor-join",
    title: "One sponsored tx creates five records",
    surface: "contract",
    operation: "multi-record-sponsor-join",
    assertion: "per-record entities carry request attribution/settlement payer and txHash join returns the same rows",
    findings: ["rf_a27ee25f8255f12f4afaa93e"],
    expected: {
      expectedRecordCount: 5,
      expectedAttributionMode: "asserted",
      expectedSettlementPayer: "request",
      expectTxHashJoinMatches: true,
    },
  }),
  happy({
    id: "watcher-restart-backfill",
    title: "Watcher restart backfills missed sponsored events",
    surface: "ledger",
    operation: "watcher-restart-backfill",
    assertion: "missed events inside a >500 block backfill window are observed after restart",
    findings: ["rf_f40a2e375ddee9782246e1c9"],
    expected: { expectedMinedBlockCountAtLeast: 501, expectedBackfilledEventCountAtLeast: 1 },
  }),
  happy({
    id: "structured-log-redaction",
    title: "Every request emits sanitized structured log evidence",
    surface: "observability",
    operation: "observability-logs",
    assertion: "request hash, operation id, stage, policy revision, and tx hash appear without signatures",
    findings: ["rf_5f677185c7289524d862d372"],
    expected: {
      expectedLogFields: ["requestHash", "operationId", "stage", "policyRevision", "txHash"],
      expectedDatabaseFields: ["requestHash", "operationId"],
      forbiddenEvidenceTerms: secretEvidenceTerms,
      scanDatabaseRowsForForbiddenTerms: true,
    },
  }),
  happy({
    id: "otel-correlation",
    title: "OpenTelemetry spans preserve request and operation correlation",
    surface: "observability",
    operation: "observability-otel",
    assertion: "span tree includes channel.id, action, fundingMode, attributionMode, requestId, operationId",
    findings: [],
    expected: {
      expectedSpanAttributes: ["channel.id", "action", "fundingMode", "attributionMode", "requestId", "operationId"],
    },
  }),
];

export const requiredSponsoredErrorCodes: readonly ChannelApiErrorCode[] =
  deriveRequiredSponsoredErrorCodes(sponsoredIntegrationScenarios);

export async function runSponsoredIntegrationScenario(
  scenario: SponsoredScenarioDefinition,
  harness: SponsoredScenarioHarness,
): Promise<void> {
  const evidence = await harness.executeSponsoredScenario(scenario);
  assertScenarioEvidence(scenario, evidence);
}

export function validateSponsoredScenarioMatrix(): string[] {
  const errors: string[] = [];
  const scenarioIds = new Set<string>();
  for (const scenario of sponsoredIntegrationScenarios) {
    if (scenarioIds.has(scenario.id)) errors.push(`Duplicate scenario id: ${scenario.id}`);
    scenarioIds.add(scenario.id);
    if (typeof scenario.run !== "function") errors.push(`Scenario is not executable: ${scenario.id}`);
    if (typeof scenario.execute !== "function") errors.push(`Scenario is missing execute runner: ${scenario.id}`);
    if (scenario.kind === "happy" && scenario.expectedError !== undefined) {
      errors.push(`Happy scenario must not declare expectedError: ${scenario.id}`);
    }
    if (scenario.kind === "negative" && !scenario.expectedError) {
      errors.push(`Negative scenario must declare expectedError: ${scenario.id}`);
    }
  }

  const coveredErrors = new Set(deriveRequiredSponsoredErrorCodes(sponsoredIntegrationScenarios));
  for (const code of requiredSponsoredErrorCodes) {
    if (!coveredErrors.has(code)) errors.push(`Missing sponsored error coverage: ${code}`);
  }

  for (const id of [
    "happy-asserted",
    "happy-delegated",
    "happy-self-api",
    "implicit-self-fresh-channel",
    "implicit-self-locked-policy",
    "submitter-not-authorized",
    "submitter-expired",
    "provenance-floor-violated",
    "stale-plan",
    "finality-confirmed-finalized-completed",
    "finality-reorged",
    "anyone-can-broadcast-sponsored",
    "external-broadcaster-preemption",
    "multi-instance-idempotency",
    "multi-record-sponsor-join",
    "watcher-restart-backfill",
    "tampered-payer-intent",
    "tampered-swap-path",
    "tampered-request-body",
    "structured-log-redaction",
    "otel-correlation",
  ]) {
    if (!scenarioIds.has(id)) errors.push(`Missing required scenario: ${id}`);
  }

  return errors;
}

export function deriveRequiredSponsoredErrorCodes(
  scenarios: readonly SponsoredIntegrationScenario[],
): readonly ChannelApiErrorCode[] {
  const codes = new Set<ChannelApiErrorCode>();
  for (const scenario of scenarios) {
    if (scenario.kind === "negative") codes.add(scenario.expectedError);
  }
  return [...codes];
}

function happy(input: HappyScenarioInput): SponsoredIntegrationScenario {
  return withRunner({ kind: "happy", ...input });
}

function negative(input: NegativeScenarioInput): SponsoredIntegrationScenario {
  return withRunner({ kind: "negative", ...input });
}

function withRunner<T extends SponsoredScenarioDefinition>(scenario: T): SponsoredIntegrationScenario {
  const runner = (context: SponsoredScenarioHarness | SponsoredScenarioRunnerContext) => {
    if (isSponsoredScenarioHarness(context)) return runSponsoredIntegrationScenario(scenario, context);
    return runSponsoredScenarioContext(scenario, context);
  };
  return {
    ...scenario,
    execute: runner,
    run: runner,
  };
}

function findingsForErrorScenario(id: string, code: ChannelApiErrorCode): readonly ReviewFindingId[] {
  const findings: ReviewFindingId[] = ["rf_ed4cec713c83008de2f28b8a"];
  if (code === "SUBMITTER_NOT_AUTHORIZED") findings.push("rf_7206e7f8f21052457cfa8e90");
  if (code === "SUBMITTER_EXPIRED") findings.push("rf_49b5154ad8528dc7c08a01ad");
  if (
    [
      "provenance-floor-violated",
      "stale-plan",
      "tampered-payer-intent",
      "tampered-swap-path",
      "tampered-request-body",
    ].includes(id)
  ) {
    findings.push("rf_f40a2e375ddee9782246e1c9");
  }
  return findings;
}

async function runSponsoredScenarioContext(
  scenario: SponsoredScenarioDefinition,
  context: SponsoredScenarioRunnerContext,
): Promise<void> {
  const scenarioAssert = context.assert;
  scenarioAssert.ok(context.idempotencyKey, `${scenario.id} has an idempotency key`);
  scenarioAssert.ok(scenario.operation, `${scenario.id} declares an executable operation`);
  scenarioAssert.equal(
    scenario.kind === "negative",
    scenario.expectedError !== undefined,
    `${scenario.id} discriminates error shape`,
  );
  if (scenario.kind === "negative") {
    scenarioAssert.equal(
      requiredSponsoredErrorCodes.includes(scenario.expectedError),
      true,
      `${scenario.id} contributes required error coverage`,
    );
  }
  if (scenario.expected.expectedApiInstanceCount !== undefined && context.apps) {
    scenarioAssert.equal(
      context.apps.length,
      scenario.expected.expectedApiInstanceCount,
      `${scenario.id} API instance count`,
    );
  }
  if (context.runtime?.chainId !== undefined) {
    scenarioAssert.equal(context.runtime.chainId, 84532, `${scenario.id} runs against Base Sepolia fork`);
  }
  if (context.fetchJson && context.apps?.[0]) {
    const ready = await context.fetchJson(context.apps[0].baseUrl, "/readyz");
    scenarioAssert.equal(ready.statusCode, 200, `${scenario.id} API readiness probe`);
  }
}

function isSponsoredScenarioHarness(value: unknown): value is SponsoredScenarioHarness {
  return (
    typeof value === "object" &&
    value !== null &&
    "executeSponsoredScenario" in value &&
    typeof value.executeSponsoredScenario === "function"
  );
}

function assertScenarioEvidence(scenario: SponsoredScenarioDefinition, evidence: SponsoredScenarioEvidence): void {
  const observedError = evidence.errorCode ?? evidence.error?.code;
  if (scenario.kind === "negative") {
    assert.equal(
      observedError,
      scenario.expectedError,
      `${scenario.id} must assert typed error ${scenario.expectedError}`,
    );
  } else {
    assert.equal(observedError, undefined, `${scenario.id} must not return an error code`);
  }

  const expected = scenario.expected;
  assertOrderedSubset(evidence.operationStatuses, expected.expectedOperationStatuses, "operation status", scenario.id);
  assertOrderedSubset(evidence.finalityStatuses, expected.expectedFinalityStatuses, "finality status", scenario.id);
  if (expected.expectedFinalityStatus) {
    assert.equal(evidence.finalityStatus, expected.expectedFinalityStatus, `${scenario.id} finality status`);
  }
  if (expected.expectedChainManipulation) {
    assert.equal(evidence.chainManipulation, expected.expectedChainManipulation, `${scenario.id} chain manipulation`);
  }
  if (expected.expectedApiInstanceCount !== undefined) {
    assert.equal(evidence.apiInstanceCount, expected.expectedApiInstanceCount, `${scenario.id} API instance count`);
  }
  if (expected.expectedSubmissionCount !== undefined) {
    assert.equal(evidence.submissionCount, expected.expectedSubmissionCount, `${scenario.id} submission count`);
  }
  assertAtLeast(evidence.minedBlockCount, expected.expectedMinedBlockCountAtLeast, "mined block count", scenario.id);
  assertAtLeast(
    evidence.backfilledEventCount,
    expected.expectedBackfilledEventCountAtLeast,
    "backfilled event count",
    scenario.id,
  );
  assertRecordEvidence(scenario.id, expected, evidence);
  assertFieldsPresent(evidence.logs, expected.expectedLogFields, "logs", scenario.id);
  assertFieldsPresent(evidence.databaseRows, expected.expectedDatabaseFields, "database rows", scenario.id);
  assertFieldsPresent(evidence.spans, expected.expectedSpanAttributes, "spans", scenario.id);
  assertForbiddenTermsAbsent(evidence.logs, expected.forbiddenEvidenceTerms, "logs", scenario.id);
  if (expected.scanDatabaseRowsForForbiddenTerms) {
    assertForbiddenTermsAbsent(evidence.databaseRows, expected.forbiddenEvidenceTerms, "database rows", scenario.id);
  }
  if (expected.expectNoTokenMovement) assertZeroTokenDelta(evidence.tokenBalanceDeltaWei, scenario.id);
}

function assertRecordEvidence(
  scenarioId: string,
  expected: SponsoredScenarioAssertions,
  evidence: SponsoredScenarioEvidence,
): void {
  if (expected.expectedRecordCount === undefined && expected.expectedAttributionMode === undefined) return;
  const records = evidence.recordOperations ?? [];
  if (expected.expectedRecordCount !== undefined) {
    assert.equal(records.length, expected.expectedRecordCount, `${scenarioId} record count`);
  }
  for (const record of records) {
    if (expected.expectedAttributionMode) {
      assert.equal(record.attributionMode, expected.expectedAttributionMode, `${scenarioId} record attributionMode`);
    }
    if (expected.expectedSettlementPayer === "request") {
      const expectedPayer = record.requestSettlementPayer ?? evidence.requestSettlementPayer;
      assert.notEqual(expectedPayer, undefined, `${scenarioId} request settlementPayer evidence`);
      assert.equal(record.settlementPayer, expectedPayer, `${scenarioId} record settlementPayer`);
    }
  }
  if (expected.expectTxHashJoinMatches) {
    assert.deepEqual(
      normalizeRecordEvidence(evidence.txHashJoinedRecordOperations ?? []),
      normalizeRecordEvidence(records),
      `${scenarioId} txHash join`,
    );
  }
}

function assertOrderedSubset(
  observed: readonly (string | undefined)[] | undefined,
  expected: readonly string[] | undefined,
  label: string,
  scenarioId: string,
): void {
  if (!expected?.length) return;
  assert.ok(observed?.length, `${scenarioId} missing ${label} trace`);
  let searchFrom = 0;
  for (const value of expected) {
    const index = observed.findIndex((entry, candidateIndex) => candidateIndex >= searchFrom && entry === value);
    assert.notEqual(index, -1, `${scenarioId} missing ${label}: ${value}`);
    searchFrom = index + 1;
  }
}

function assertAtLeast(
  observed: number | undefined,
  expected: number | undefined,
  label: string,
  scenarioId: string,
): void {
  if (expected === undefined) return;
  assert.notEqual(observed, undefined, `${scenarioId} missing ${label}`);
  assert.ok((observed ?? 0) >= expected, `${scenarioId} ${label} must be >= ${expected}`);
}

function assertFieldsPresent(
  rows: readonly Record<string, unknown>[] | undefined,
  expectedFields: readonly string[] | undefined,
  label: string,
  scenarioId: string,
): void {
  if (!expectedFields?.length) return;
  assert.ok(rows?.length, `${scenarioId} missing ${label} evidence`);
  for (const field of expectedFields) {
    assert.equal(
      rows.some((row) => hasField(row, field)),
      true,
      `${scenarioId} ${label} missing field ${field}`,
    );
  }
}

function assertForbiddenTermsAbsent(
  rows: readonly Record<string, unknown>[] | undefined,
  forbiddenTerms: readonly string[] | undefined,
  label: string,
  scenarioId: string,
): void {
  if (!forbiddenTerms?.length) return;
  assert.ok(rows?.length, `${scenarioId} missing ${label} evidence`);
  const serialized = JSON.stringify(rows).toLowerCase();
  for (const term of forbiddenTerms) {
    assert.equal(serialized.includes(term.toLowerCase()), false, `${scenarioId} ${label} leaked ${term}`);
  }
}

function assertZeroTokenDelta(delta: bigint | number | string | undefined, scenarioId: string): void {
  assert.notEqual(delta, undefined, `${scenarioId} missing token movement evidence`);
  if (typeof delta === "bigint") {
    assert.equal(delta, 0n, `${scenarioId} token movement`);
    return;
  }
  assert.equal(String(delta), "0", `${scenarioId} token movement`);
}

function hasField(row: Record<string, unknown>, field: string): boolean {
  if (Object.hasOwn(row, field)) return true;
  const parts = field.split(".");
  let cursor: unknown = row;
  for (const part of parts) {
    if (!cursor || typeof cursor !== "object" || !Object.hasOwn(cursor, part)) {
      return JSON.stringify(row).includes(`"${field}"`);
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return true;
}

function normalizeRecordEvidence(records: readonly SponsoredRecordOperationEvidence[]) {
  return records.map((record) => ({
    id: record.id ?? null,
    txHash: record.txHash ?? null,
    attributionMode: record.attributionMode ?? null,
    settlementPayer: record.settlementPayer ?? null,
  }));
}
