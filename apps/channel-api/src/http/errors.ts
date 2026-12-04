import type { ChannelApiErrorCode } from "@ethereum-tag-service/channel-api-types";

export function getStatusCodeForChannelApiError(code: ChannelApiErrorCode): number {
  switch (code) {
    case "BAD_REQUEST":
    case "QUOTE_INVALID":
    case "REQUEST_SIZE_EXCEEDED":
    case "SIGNATURE_INVALID":
    case "SIGNATURE_EXPIRED":
    case "SIGNATURE_REPLAYED":
      return 400;
    case "CHANNEL_NOT_FOUND":
    case "OPERATION_NOT_FOUND":
      return 404;
    case "API_DISABLED":
    case "FUNDING_MODE_DISABLED":
    case "ATTRIBUTION_MODE_DISABLED":
    case "ACTION_DISABLED":
    case "CHANNEL_PAUSED":
    case "SIGNER_NOT_AUTHORIZED":
    case "SIGNER_EXPIRED":
    case "SUBMITTER_NOT_AUTHORIZED":
    case "SUBMITTER_EXPIRED":
    case "DELEGATION_INVALID":
    case "DELEGATION_EXPIRED":
    case "DELEGATION_EPOCH_MISMATCH":
    case "PROVENANCE_FLOOR_VIOLATED":
      return 403;
    case "QUOTE_EXPIRED":
      return 410;
    case "STALE_PLAN":
    case "IDEMPOTENCY_CONFLICT":
    case "ATTESTATION_MISMATCH":
    case "SUBMISSION_UNKNOWN":
    case "SPEND_CAP_EXCEEDED":
    case "FEE_CEILING_EXCEEDED":
    case "CHANNEL_BALANCE_LOW":
    case "SWAP_SLIPPAGE_EXCEEDED":
      return 409;
    case "RATE_LIMITED":
      return 429;
    case "ROUTER_PAUSED":
    case "SUBMITTER_INSUFFICIENT_FUNDS":
    case "SUBMITTER_NONCE_CONFLICT":
    case "UPSTREAM_UNAVAILABLE":
      return 503;
    case "ONCHAIN_REVERT":
      return 502;
    case "INTERNAL":
      return 500;
  }

  return 500;
}
