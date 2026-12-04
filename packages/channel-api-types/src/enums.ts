import { z } from "zod";

export const channelActionValues = ["applyTags", "replaceTags", "removeTags", "quote"] as const;
export const attributionModeValues = ["asserted", "delegated", "self", "implicit-self"] as const;
export const fundingModeValues = ["router", "channel-sponsored"] as const;
export const provenanceTierValues = ["self-only", "consent-required", "any"] as const;
export const finalityStatusValues = ["pending", "confirmed", "finalized", "reorged"] as const;
export const indexStatusValues = ["indexed", "pending", "skipped"] as const;
export const operationKindValues = ["tx-plan", "tag"] as const;
export const operationStatusValues = [
  "planned",
  "received",
  "authorized",
  "submitted",
  "submission_unknown",
  "external_submitted",
  "observed",
  "confirmed",
  "finalized",
  "completed",
  "externally_completed",
  "reorged",
  "failed",
  "expired",
] as const;
export const tagResponseStatusValues = ["submitted", "confirmed", "finalized", "completed", "index_pending"] as const;
export const channelApiErrorCodeValues = [
  "BAD_REQUEST",
  "IDEMPOTENCY_CONFLICT",
  "CHANNEL_NOT_FOUND",
  "OPERATION_NOT_FOUND",
  "QUOTE_INVALID",
  "API_DISABLED",
  "FUNDING_MODE_DISABLED",
  "ATTRIBUTION_MODE_DISABLED",
  "ACTION_DISABLED",
  "CHANNEL_PAUSED",
  "SIGNATURE_INVALID",
  "SIGNATURE_EXPIRED",
  "SIGNATURE_REPLAYED",
  "SIGNER_NOT_AUTHORIZED",
  "SIGNER_EXPIRED",
  "SUBMITTER_NOT_AUTHORIZED",
  "SUBMITTER_EXPIRED",
  "SUBMITTER_INSUFFICIENT_FUNDS",
  "SUBMITTER_NONCE_CONFLICT",
  "DELEGATION_INVALID",
  "DELEGATION_EXPIRED",
  "DELEGATION_EPOCH_MISMATCH",
  "PROVENANCE_FLOOR_VIOLATED",
  "STALE_PLAN",
  "ATTESTATION_MISMATCH",
  "REQUEST_SIZE_EXCEEDED",
  "QUOTE_EXPIRED",
  "SUBMISSION_UNKNOWN",
  "SPEND_CAP_EXCEEDED",
  "FEE_CEILING_EXCEEDED",
  "CHANNEL_BALANCE_LOW",
  "SWAP_SLIPPAGE_EXCEEDED",
  "RATE_LIMITED",
  "ROUTER_PAUSED",
  "UPSTREAM_UNAVAILABLE",
  "ONCHAIN_REVERT",
  "INTERNAL",
] as const;

export const APPLY_ACTION = 0 as const;
export const REPLACE_ACTION = 1 as const;
export const REMOVE_ACTION = 2 as const;

/**
 * Encodes the Provenance Floor strength order for AttributionMode.
 * `self` and `implicit-self` share rank 2 because the protocol treats both as direct
 * tagger-consented evidence (constitution §"Provenance Floor Rule"). `delegated` is
 * tagger-pre-consented (rank 1), and `asserted` is the weakest claim (rank 0).
 *
 * Compare two modes via {@link meetsFloor} to enforce floor-preservation when modifying
 * an existing record's attribution mode.
 */
export const attributionRank: Record<AttributionMode, 0 | 1 | 2> = {
  asserted: 0,
  delegated: 1,
  self: 2,
  "implicit-self": 2,
};

/**
 * Returns true when `submitted` carries at least the floor's evidence strength.
 *
 * Per the Provenance Floor Rule, modifications must use a mode at least as strong as
 * the record's stored attribution. Use this helper anywhere the protocol or a consumer
 * service needs to assert that property — never re-implement the comparison inline.
 */
export function meetsFloor(submitted: AttributionMode, floor: AttributionMode): boolean {
  return attributionRank[submitted] >= attributionRank[floor];
}

export const authorizedTagActionSchema = z.union([
  z.literal(APPLY_ACTION),
  z.literal(REPLACE_ACTION),
  z.literal(REMOVE_ACTION),
]);
export const attributionModeClaimSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export const channelActionSchema = z.enum(channelActionValues);
export const attributionModeSchema = z.enum(attributionModeValues);
export const fundingModeSchema = z.enum(fundingModeValues);
export const provenanceTierSchema = z.enum(provenanceTierValues);
export const finalityStatusSchema = z.enum(finalityStatusValues);
export const indexStatusSchema = z.enum(indexStatusValues);
export const operationKindSchema = z.enum(operationKindValues);
export const operationStatusSchema = z.enum(operationStatusValues);
export const tagResponseStatusSchema = z.enum(tagResponseStatusValues);
export const channelApiErrorCodeSchema = z.enum(channelApiErrorCodeValues);

export type ChannelAction = z.infer<typeof channelActionSchema>;
export type AttributionMode = z.infer<typeof attributionModeSchema>;
export type FundingMode = z.infer<typeof fundingModeSchema>;
export type ProvenanceTier = z.infer<typeof provenanceTierSchema>;
export type FinalityStatus = z.infer<typeof finalityStatusSchema>;
export type IndexStatus = z.infer<typeof indexStatusSchema>;
export type OperationKind = z.infer<typeof operationKindSchema>;
export type OperationStatus = z.infer<typeof operationStatusSchema>;
export type TagResponseStatus = z.infer<typeof tagResponseStatusSchema>;
export type ChannelApiErrorCode = z.infer<typeof channelApiErrorCodeSchema>;
export type AuthorizedTagAction = z.infer<typeof authorizedTagActionSchema>;
export type AttributionModeClaim = z.infer<typeof attributionModeClaimSchema>;
