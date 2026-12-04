import { targetDataViolationErrorCodes } from "@ethereum-tag-service/channel-api-types";
import type {
  AttributionModeClaim,
  AuthorizedTagRequest,
  ChannelApiError,
  ChannelApiErrorCode,
  Delegation,
  HexAddress,
  OperationResponse,
  TagExecutionInput,
  TagResponse,
  TargetDataViolation,
  toAuthorizedTagRequestTypedData,
} from "@ethereum-tag-service/channel-api-types";

/**
 * Typed data shape produced by `toAuthorizedTagRequestTypedData(request)`.
 *
 * Re-derived here so consumers can type their `signRequest` callback without
 * importing the canonicalize helper directly.
 */
export type AuthorizedTagRequestTypedData = ReturnType<typeof toAuthorizedTagRequestTypedData>;

/** Function the caller injects to sign an `AuthorizedTagRequest` typed-data envelope. */
export type SignAuthorizedTagRequest = (typedData: AuthorizedTagRequestTypedData) => Promise<`0x${string}`>;

/** Minimal subset of the global `fetch` signature the client uses. */
export type FetchLike = (input: string, init: FetchRequestInit) => Promise<FetchResponseLike>;

export interface FetchRequestInit {
  method: string;
  headers: Record<string, string>;
  body: string;
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

/** Information about a submitted batch, surfaced to caller-supplied hooks. */
export interface BatchInfo {
  tagger: HexAddress;
  recordCount: number;
  totalTags: number;
  request: AuthorizedTagRequest;
  idempotencyKey: string;
}

/**
 * Successful batch outcome. The Channel API returns `TagResponse` on `200`
 * and either `OperationResponse` or a `SUBMISSION_UNKNOWN` `ChannelApiError`
 * on `202` — callers should branch on `status`.
 */
export type BatchResult =
  | { status: "ok"; response: TagResponse; statusCode: number }
  | { status: "operation"; response: OperationResponse; statusCode: number };

/**
 * Local pre-signing rejection: the record's target-data envelope (or the
 * assembled batch) violates the frozen consensus invariants of
 * AUTONOMOUS-TARGET-DATA-SPEC.md §3.2/§9, or its version-1 bytes are not
 * valid Target Metadata v0 (ADR-002 "Shared clients"; `violations` is empty
 * and `code` is BAD_REQUEST). Nothing was signed or submitted. `code` is the
 * Channel API error code the equivalent contract revert maps to.
 */
export class TargetDataViolationError extends Error {
  readonly violations: readonly TargetDataViolation[];
  readonly code: ChannelApiErrorCode;

  constructor(violations: readonly TargetDataViolation[], message?: string) {
    const [first] = violations;
    super(message ?? (first ? `Target-data violation: ${first.error}` : "Target-data violation"));
    this.name = "TargetDataViolationError";
    this.violations = violations;
    this.code = first ? targetDataViolationErrorCodes[first.error] : "BAD_REQUEST";
  }
}

/** Error result returned to per-record promises when a batch submission fails. */
export class ChannelApiSubmitError extends Error {
  readonly statusCode: number;
  readonly apiError: ChannelApiError | undefined;

  constructor(message: string, statusCode: number, apiError?: ChannelApiError) {
    super(message);
    this.name = "ChannelApiSubmitError";
    this.statusCode = statusCode;
    this.apiError = apiError;
  }
}

export interface TagBatcherOptions {
  /** Base URL for the Channel API service, no trailing slash (e.g., `http://localhost:3010`). */
  channelApiUrl: string;

  /**
   * Channel reference used in the request path. May be a registered channel name
   * (e.g., `"ETSChannel"`) or a checksummed channel address.
   */
  channelRef: string;

  /** Resolved channel contract address (signed into `AuthorizedTagRequest.channel`). */
  channelAddress: HexAddress;

  /** Active deployment chain id (signed into `AuthorizedTagRequest.chainId`). */
  chainId: number;

  /** Attribution claim asserted for every batch submitted by this helper. */
  attributionModeClaim: AttributionModeClaim;

  /**
   * Fee ceiling (wei, decimal string) signed into every `AuthorizedTagRequest`.
   * The API still computes the actual fee from the policy plugin; this is a
   * client-controlled upper bound.
   */
  maxTotalFeeWei: string;

  /** Resolves the current policy revision (decimal string). May be sync or async. */
  getPolicyRevision: () => Promise<string> | string;

  /** Caller-supplied EIP-712 signer for `AuthorizedTagRequest`. */
  signRequest: SignAuthorizedTagRequest;

  /**
   * Pre-signed delegation envelope. Required when `attributionModeClaim = 1`
   * (delegated). Ignored otherwise.
   */
  delegation?: Delegation;

  /**
   * Signature over the delegation envelope. Required when
   * `attributionModeClaim = 1` (delegated). Ignored otherwise.
   */
  delegationSignature?: `0x${string}`;

  /** Injected `fetch`. Defaults to `globalThis.fetch`. */
  fetch?: FetchLike;

  /** Time window before an open per-tagger batch is auto-flushed (ms). Default: 250. */
  windowMs?: number;

  /**
   * Hard cap on records per envelope. Default and maximum: 10 — the
   * consensus cap on tagging inputs per transaction (spec §9).
   */
  maxRecordsPerBatch?: number;

  /**
   * Seconds from submission until the request's `deadline` field expires.
   * Default: 300 (5 minutes).
   */
  deadlineSeconds?: number;

  /** Override the idempotency-key generator. Default: `crypto.randomUUID`. */
  generateIdempotencyKey?: () => string;

  /** Override the per-batch `clientRequestId` generator. Default: `crypto.randomUUID`. */
  generateClientRequestId?: () => string;

  /** Called after a successful batch submission. Errors thrown here are swallowed. */
  onBatchSubmitted?: (info: BatchInfo, result: BatchResult) => void;

  /** Called after a failed batch submission. Errors thrown here are swallowed. */
  onBatchError?: (info: BatchInfo, error: Error) => void;
}

/**
 * Streaming batcher: callers push single records and receive a promise that
 * resolves when the record's batch is submitted.
 */
export interface TagBatcher {
  /**
   * Add a record. The promise resolves with the batch result once the batch
   * lands, or rejects with `ChannelApiSubmitError` on submission failure.
   *
   * Records from the same `tagger` are coalesced into one envelope; records
   * from different taggers run in separate envelopes.
   */
  add(tagger: HexAddress, input: TagExecutionInput): Promise<BatchResult>;

  /**
   * Force-flush every open per-tagger batch immediately. Returns when all
   * in-flight submissions settle.
   */
  flush(): Promise<void>;

  /**
   * Stop accepting new records, flush any open batches, then resolve once all
   * in-flight submissions settle. Subsequent `add()` calls reject.
   */
  close(): Promise<void>;
}
