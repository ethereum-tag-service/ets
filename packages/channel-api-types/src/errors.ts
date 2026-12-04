import { toFunctionSelector } from "viem";
import type { ChannelApiErrorCode } from "./enums.js";
import { type ChannelApiError, channelApiErrorSchema } from "./response.js";

export type ChannelApiErrorSelector = `0x${string}`;

export interface ContractErrorMapping {
  readonly signature: string;
  readonly selector: ChannelApiErrorSelector;
  readonly code: ChannelApiErrorCode;
}

interface CreateChannelApiErrorInput {
  code: ChannelApiErrorCode;
  requestId: string;
  message?: string;
  reason?: Record<string, unknown>;
  operationId?: string;
}

const selectorRegex = /0x[a-fA-F0-9]{8,}/;

export const defaultChannelApiErrorMessages: Record<ChannelApiErrorCode, string> = {
  BAD_REQUEST: "The request body or route parameters are invalid.",
  IDEMPOTENCY_CONFLICT: "The idempotency key was already used with a different request body.",
  CHANNEL_NOT_FOUND: "The requested channel could not be resolved.",
  OPERATION_NOT_FOUND: "The requested operation could not be resolved.",
  QUOTE_INVALID: "The request could not be quoted.",
  API_DISABLED: "The channel API is disabled for this channel.",
  FUNDING_MODE_DISABLED: "The requested funding mode is disabled for this channel.",
  ATTRIBUTION_MODE_DISABLED: "The requested attribution mode is disabled for this channel.",
  ACTION_DISABLED: "The requested action is not enabled for this route or channel.",
  CHANNEL_PAUSED: "The channel is paused or locked.",
  SIGNATURE_INVALID: "The supplied authorization signature is invalid.",
  SIGNATURE_EXPIRED: "The signed request has expired.",
  SIGNATURE_REPLAYED: "The signed request has already been consumed.",
  SIGNER_NOT_AUTHORIZED: "The recovered signer is not authorized for this channel.",
  SIGNER_EXPIRED: "The recovered signer authorization has expired.",
  SUBMITTER_NOT_AUTHORIZED: "The caller is not authorized to submit this request.",
  SUBMITTER_EXPIRED: "The caller's submitter authorization has expired.",
  SUBMITTER_INSUFFICIENT_FUNDS: "The submitter wallet does not have enough funds to broadcast this request.",
  SUBMITTER_NONCE_CONFLICT: "The submitter wallet encountered a nonce conflict while broadcasting this request.",
  DELEGATION_INVALID: "The supplied delegation is invalid for this request.",
  DELEGATION_EXPIRED: "The supplied delegation has expired.",
  DELEGATION_EPOCH_MISMATCH: "The supplied delegation was revoked by a tagger epoch bump.",
  PROVENANCE_FLOOR_VIOLATED: "The requested mutation would weaken the stored provenance floor.",
  STALE_PLAN: "The request policy revision is stale.",
  ATTESTATION_MISMATCH: "The attested router transaction does not match the planned operation.",
  REQUEST_SIZE_EXCEEDED: "The request exceeds one or more channel request-size limits.",
  QUOTE_EXPIRED: "The quote or plan expired before submission completed.",
  SUBMISSION_UNKNOWN: "Submission outcome is ambiguous; recover with the operation id.",
  SPEND_CAP_EXCEEDED: "The request would exceed the channel spend window cap.",
  FEE_CEILING_EXCEEDED: "The request would exceed the allowed fee ceiling.",
  CHANNEL_BALANCE_LOW: "The channel balance is too low to fund the requested write.",
  SWAP_SLIPPAGE_EXCEEDED: "The router swap would exceed the permitted slippage or max input.",
  RATE_LIMITED: "The request was rate limited.",
  ROUTER_PAUSED: "The settlement router is paused.",
  UPSTREAM_UNAVAILABLE: "A required upstream dependency is unavailable.",
  ONCHAIN_REVERT: "The onchain call reverted with a typed contract error.",
  INTERNAL: "The service failed with an internal error.",
};

/**
 * Frozen ETS Core target-data errors (AUTONOMOUS-TARGET-DATA-SPEC.md §10),
 * mapped ahead of the `ets-ount.5` contract implementation so the Channel API
 * can MAP these reverts — never repair, resize, or re-sign a failing payload.
 * Codes follow the existing conventions: the envelope-invariant violation is a
 * malformed request (`BAD_REQUEST`, like `NoTagsSupplied`) and all three cap
 * violations are request-size failures (`REQUEST_SIZE_EXCEEDED`, like
 * `TagsPerRecordLimitExceeded`).
 */
export const targetDataContractErrorEntries = [
  ["InvalidTargetDataEnvelope(uint256,uint16,uint256)", "BAD_REQUEST"],
  ["TargetDataSizeExceeded(uint256,uint256)", "REQUEST_SIZE_EXCEEDED"],
  ["TargetDataBatchSizeExceeded(uint256)", "REQUEST_SIZE_EXCEEDED"],
  ["TooManyTaggingInputs(uint256)", "REQUEST_SIZE_EXCEEDED"],
] as const satisfies readonly (readonly [string, ChannelApiErrorCode])[];

const contractErrorCodeEntries = [
  ["ApiDisabled(address)", "API_DISABLED"],
  ["AttributionModeDisabled(address,uint8)", "ATTRIBUTION_MODE_DISABLED"],
  ["AttributionModeNotConfigurable(uint8)", "ONCHAIN_REVERT"],
  ["CallerNotChannelOwner()", "ONCHAIN_REVERT"],
  ["ChannelNotInstalled(address)", "ONCHAIN_REVERT"],
  ["FeeCeilingExceeded(address,uint256,uint256)", "FEE_CEILING_EXCEEDED"],
  ["FundingModeDisabled(address,uint8)", "FUNDING_MODE_DISABLED"],
  ["FundingModeNotConfigurable(uint8)", "ONCHAIN_REVERT"],
  ["RecordCountLimitExceeded(address,uint32,uint32)", "REQUEST_SIZE_EXCEEDED"],
  ["RequestHashAlreadyConsumed(address,bytes32)", "SIGNATURE_REPLAYED"],
  ["SignerExpired(address,address,uint64,uint64)", "SIGNER_EXPIRED"],
  ["SignerNotAuthorized(address,address)", "SIGNER_NOT_AUTHORIZED"],
  ["SpendCapExceeded(address,uint256,uint256,uint256,uint256)", "SPEND_CAP_EXCEEDED"],
  ["StalePolicyRevision(address,uint64,uint64)", "STALE_PLAN"],
  ["SubmitterExpired(address,address,uint8,uint64,uint64)", "SUBMITTER_EXPIRED"],
  ["SubmitterNotAuthorized(address,address,uint8)", "SUBMITTER_NOT_AUTHORIZED"],
  ["TagsPerRecordLimitExceeded(address,uint32,uint32)", "REQUEST_SIZE_EXCEEDED"],
  ["TotalTagsLimitExceeded(address,uint32,uint32)", "REQUEST_SIZE_EXCEEDED"],
  ["UnauthorizedCaller(address,address)", "ONCHAIN_REVERT"],
  ["ValidUntilCannotBeZero()", "ONCHAIN_REVERT"],
  ["AccessGateDenied(address,address)", "ONCHAIN_REVERT"],
  ["AddressCannotBeZero()", "ONCHAIN_REVERT"],
  ["AmountCannotBeZero()", "ONCHAIN_REVERT"],
  ["CallerNotChannelAdmin(address)", "ONCHAIN_REVERT"],
  ["ChannelApiPolicyCannotBeZero()", "ONCHAIN_REVERT"],
  ["ChannelApiPolicyNotConfigured()", "ONCHAIN_REVERT"],
  ["DelegationEpochMismatch(address,uint256,uint256)", "DELEGATION_EPOCH_MISMATCH"],
  ["DelegationExpired(uint256,uint256)", "DELEGATION_EXPIRED"],
  ["DelegationInvalid()", "DELEGATION_INVALID"],
  ["DuplicateInReorder()", "BAD_REQUEST"],
  ["ETHTransferFailed()", "ONCHAIN_REVERT"],
  ["InputsHashMismatch(bytes32,bytes32)", "SIGNATURE_INVALID"],
  ["InsufficientBalance()", "CHANNEL_BALANCE_LOW"],
  ["InsufficientFunds(uint256,uint256)", "CHANNEL_BALANCE_LOW"],
  ["InvalidAction(uint8)", "BAD_REQUEST"],
  ["InvalidAttributionModeClaim(uint8)", "BAD_REQUEST"],
  ["InvalidHookType(uint8)", "ONCHAIN_REVERT"],
  ["NoTagsSupplied()", "BAD_REQUEST"],
  ["PluginAlreadyInstalled(address)", "ONCHAIN_REVERT"],
  ["PluginArrayLengthMismatch(uint8)", "ONCHAIN_REVERT"],
  ["PluginInterfaceNotSupported(address,uint8)", "ONCHAIN_REVERT"],
  ["PluginNotInstalled(address)", "ONCHAIN_REVERT"],
  ["ProvenanceFloorViolated(uint256,uint8,uint8)", "PROVENANCE_FLOOR_VIOLATED"],
  ["RequestActionMismatch(uint8,uint8)", "BAD_REQUEST"],
  ["RequestChainIdMismatch(uint256,uint256)", "SIGNATURE_INVALID"],
  ["RequestChannelMismatch(address,address)", "SIGNATURE_INVALID"],
  ["RequestExpired(uint256,uint256)", "SIGNATURE_EXPIRED"],
  ["RequestFeeCeilingExceeded(uint256,uint256)", "FEE_CEILING_EXCEEDED"],
  ["SignatureInvalid()", "SIGNATURE_INVALID"],
  ["SignerExpired(address,uint64,uint64)", "SIGNER_EXPIRED"],
  ["SignerNotAuthorized(address)", "SIGNER_NOT_AUTHORIZED"],
  ["SubmitterEmergencyDisabled(address,address)", "SUBMITTER_NOT_AUTHORIZED"],
  ["SubmitterExpired(address,uint64,uint64)", "SUBMITTER_EXPIRED"],
  ["SubmitterNotAuthorized(address)", "SUBMITTER_NOT_AUTHORIZED"],
  ["UnpausingNotPermitted()", "ONCHAIN_REVERT"],
  ["UnsupportedDelegationVersion(uint16)", "DELEGATION_INVALID"],
  ["UnsupportedRequestVersion(uint16)", "BAD_REQUEST"],
  ["ChannelApiPolicyMismatch(address,address)", "ATTESTATION_MISMATCH"],
  ["MaxUsdcInMismatch(uint256,uint256)", "SWAP_SLIPPAGE_EXCEEDED"],
  ["NonceMismatch(address,uint256,uint256)", "ATTESTATION_MISMATCH"],
  ["PayerIntentChainIdMismatch(uint256,uint256)", "ATTESTATION_MISMATCH"],
  ["PayerIntentChannelMismatch(address,address)", "ATTESTATION_MISMATCH"],
  ["PayerIntentExpired(uint256,uint256)", "QUOTE_EXPIRED"],
  ["PayerIntentPayerMismatch(address,address)", "ATTESTATION_MISMATCH"],
  ["PayerSignatureInvalid()", "SIGNATURE_INVALID"],
  ["RequestHashMismatch(bytes32,bytes32)", "ATTESTATION_MISMATCH"],
  ["RequestSignatureRequired()", "SIGNATURE_INVALID"],
  ["RouterPaused()", "ROUTER_PAUSED"],
  ["RouterSubmitterExpired(address,address,uint64,uint64)", "SUBMITTER_EXPIRED"],
  ["RouterSubmitterNotAuthorized(address,address)", "SUBMITTER_NOT_AUTHORIZED"],
  ["SwapPathHashMismatch(bytes32,bytes32)", "ATTESTATION_MISMATCH"],
  ["UnsupportedRequestAction(uint8)", "ACTION_DISABLED"],
  ["UnsupportedRouterExecutionIntentVersion(uint16)", "BAD_REQUEST"],
  ["UsdcAuthorizationTargetMismatch(address,address)", "ATTESTATION_MISMATCH"],
  ["AuthorizationAlreadyUsed(address,bytes32)", "SIGNATURE_REPLAYED"],
  ...targetDataContractErrorEntries,
] as const satisfies readonly (readonly [string, ChannelApiErrorCode])[];

export const contractErrorMappings: readonly ContractErrorMapping[] = contractErrorCodeEntries.map(
  ([signature, code]) => ({
    signature,
    selector: toFunctionSelector(signature).toLowerCase() as ChannelApiErrorSelector,
    code,
  }),
);

export const contractErrorSelectorMap = new Map(contractErrorMappings.map((entry) => [entry.selector, entry] as const));

export const offchainOnlyChannelApiErrorCodes = [
  "BAD_REQUEST",
  "IDEMPOTENCY_CONFLICT",
  "CHANNEL_NOT_FOUND",
  "OPERATION_NOT_FOUND",
  "QUOTE_INVALID",
  "CHANNEL_PAUSED",
  "SUBMISSION_UNKNOWN",
  "RATE_LIMITED",
  "SUBMITTER_INSUFFICIENT_FUNDS",
  "SUBMITTER_NONCE_CONFLICT",
  "UPSTREAM_UNAVAILABLE",
  "INTERNAL",
] as const satisfies readonly ChannelApiErrorCode[];

export function createChannelApiError({
  code,
  requestId,
  message,
  reason,
  operationId,
}: CreateChannelApiErrorInput): ChannelApiError {
  return channelApiErrorSchema.parse({
    code,
    message: message ?? defaultChannelApiErrorMessages[code],
    reason,
    requestId,
    operationId,
  });
}

export class ChannelApiErrorException extends Error {
  readonly channelApiError: ChannelApiError;

  constructor(channelApiError: ChannelApiError) {
    super(channelApiError.message);
    this.name = "ChannelApiErrorException";
    this.channelApiError = channelApiError;
  }
}

export function isChannelApiErrorException(error: unknown): error is ChannelApiErrorException {
  return error instanceof ChannelApiErrorException;
}

export function throwChannelApiError(input: CreateChannelApiErrorInput): never {
  throw new ChannelApiErrorException(createChannelApiError(input));
}

export function extractChannelApiErrorSelector(value: unknown): ChannelApiErrorSelector | null {
  if (typeof value === "string") {
    const match = value.match(selectorRegex);
    return match ? (match[0].slice(0, 10).toLowerCase() as ChannelApiErrorSelector) : null;
  }

  if (!value || typeof value !== "object") {
    return null;
  }

  const record = value as Record<string, unknown>;
  for (const key of ["data", "details", "shortMessage", "message"]) {
    const selector = extractChannelApiErrorSelector(record[key]);
    if (selector) return selector;
  }

  return extractChannelApiErrorSelector(record.cause);
}

export function getContractErrorMapping(selector: string): ContractErrorMapping | null {
  return contractErrorSelectorMap.get(selector.toLowerCase() as ChannelApiErrorSelector) ?? null;
}

export function mapContractErrorSelectorToChannelApiError(
  selector: string,
  requestId: string,
  options: Omit<CreateChannelApiErrorInput, "code" | "requestId"> = {},
): ChannelApiError | null {
  const mapping = getContractErrorMapping(selector);
  if (!mapping) return null;

  return createChannelApiError({
    code: mapping.code,
    requestId,
    message: options.message,
    operationId: options.operationId,
    reason: {
      selector: mapping.selector,
      signature: mapping.signature,
      ...(options.reason ?? {}),
    },
  });
}

export function mapContractErrorToChannelApiError(
  error: unknown,
  requestId: string,
  options: Omit<CreateChannelApiErrorInput, "code" | "requestId"> = {},
): ChannelApiError | null {
  const selector = extractChannelApiErrorSelector(error);
  if (!selector) return null;
  return mapContractErrorSelectorToChannelApiError(selector, requestId, options);
}
