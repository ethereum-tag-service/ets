import { keccak256 } from "viem";
import { z } from "zod";
import type { ChannelApiErrorCode } from "./enums.js";
import { hexSchema, targetDataVersionSchema } from "./primitives.js";
import type { Hex32 } from "./primitives.js";
import { tagExecutionInputSchema, tagExecutionPayloadSchema } from "./request.js";

export { targetDataVersionSchema };

/** Hex transport of the exact envelope bytes; `"0x"` for empty (spec §3.1). */
export const targetDataSchema = hexSchema;

/**
 * Target-data envelope constants and validation for the autonomous target-data
 * protocol (docs/architecture/AUTONOMOUS-TARGET-DATA-SPEC.md, "the spec").
 *
 * The envelope is the `(targetDataVersion, targetData)` pair carried by every
 * tagging input (spec §3). Bytes are the protocol object; the `0x`-prefixed hex
 * string is only transport (spec §3.1). The protocol signs and hashes the exact
 * bytes supplied — nothing in this module may reserialize, normalize, or
 * otherwise rewrite them (spec §4.2).
 */

/** Wire version reserved for "no observation"; valid iff `targetData` is empty (spec §3.2, §7). */
export const TARGET_DATA_VERSION_EMPTY = 0 as const;
/** Wire version identifying the ETS Target Metadata v0 JSON schema (ADR-002). */
export const TARGET_DATA_VERSION_METADATA_V0 = 1 as const;
/** Consensus cap: target-data bytes per tagging input (spec §9). */
export const MAX_TARGET_DATA_BYTES_PER_INPUT = 2048 as const;
/** Consensus cap: summed target-data bytes per transaction (spec §9). */
export const MAX_TARGET_DATA_BYTES_PER_TX = 16384 as const;
/** Consensus cap: tagging inputs per transaction (spec §9). */
export const MAX_TAGGING_INPUTS_PER_TX = 10 as const;

/**
 * Shape-only schema for the envelope. Deliberately does NOT enforce the
 * version-0-iff-empty invariant or the byte caps: fixtures and contract tests
 * must be able to build invalid envelopes that the contract rejects (spec §10).
 * Enforce invariants with {@link validateTargetDataEnvelope} /
 * {@link validateTargetDataBatch} before signing.
 */
export const targetDataEnvelopeSchema = z.object({
  targetDataVersion: targetDataVersionSchema,
  targetData: targetDataSchema,
});

/**
 * Since the `ets-ount.5`/`.7` cutover the spec-§3.1 extended input IS the wire
 * input: `tagExecutionInputSchema` carries the envelope fields. The
 * `extended*` names remain the spec's canonical names for the same schemas
 * (the Solidity parity tests and the pinned fixtures use them); they are the
 * identical schema objects, not a second encoding path.
 */
export const extendedTagExecutionInputSchema = tagExecutionInputSchema;

export const extendedTagExecutionPayloadSchema = tagExecutionPayloadSchema;

export type TargetDataEnvelope = z.infer<typeof targetDataEnvelopeSchema>;
export type ExtendedTagExecutionInput = z.infer<typeof extendedTagExecutionInputSchema>;
export type ExtendedTagExecutionPayload = z.infer<typeof extendedTagExecutionPayloadSchema>;

/** Wire form of "this input makes no observation" (spec §7). */
export const EMPTY_TARGET_DATA_ENVELOPE: TargetDataEnvelope = {
  targetDataVersion: TARGET_DATA_VERSION_EMPTY,
  targetData: "0x",
};

/** Byte length of the envelope bytes behind a hex transport string. */
export function targetDataByteLength(targetData: string): number {
  return (targetDataSchema.parse(targetData).length - 2) / 2;
}

/**
 * `keccak256` over the exact envelope bytes — the `targetDataHash` the
 * observation event exposes (spec §5.1). Hashes bytes, never a reserialized
 * form; semantically identical JSON with different bytes hashes differently by
 * design (spec §4.2).
 */
export function hashTargetData(targetData: string): Hex32 {
  return keccak256(targetDataSchema.parse(targetData)) as Hex32;
}

/**
 * Client-side mirrors of the frozen ETS Core error conditions (spec §10).
 * Field names and semantics match the Solidity custom errors one to one so a
 * pre-signing rejection names exactly the revert the contract would produce.
 */
export type TargetDataViolation =
  | { error: "InvalidTargetDataEnvelope"; inputIndex: number; version: number; length: number }
  | { error: "TargetDataSizeExceeded"; inputIndex: number; length: number }
  | { error: "TargetDataBatchSizeExceeded"; totalLength: number }
  | { error: "TooManyTaggingInputs"; count: number };

/**
 * Channel API error code for each violation, consistent with the existing
 * selector-mapping conventions in `errors.ts`: envelope-invariant violations
 * are malformed requests (`BAD_REQUEST`, like `NoTagsSupplied`/`InvalidAction`)
 * and all three cap violations are request-size failures
 * (`REQUEST_SIZE_EXCEEDED`, like `TagsPerRecordLimitExceeded`).
 */
export const targetDataViolationErrorCodes = {
  InvalidTargetDataEnvelope: "BAD_REQUEST",
  TargetDataSizeExceeded: "REQUEST_SIZE_EXCEEDED",
  TargetDataBatchSizeExceeded: "REQUEST_SIZE_EXCEEDED",
  TooManyTaggingInputs: "REQUEST_SIZE_EXCEEDED",
} as const satisfies Record<TargetDataViolation["error"], ChannelApiErrorCode>;

/**
 * Validates one envelope against the per-input invariants the contract
 * enforces: version-0-iff-empty (spec §3.2, §7) and the 2,048-byte cap
 * (spec §9). Returns every violation; an empty array means the envelope is
 * contract-valid (its bytes may still be garbage — that is a consumer concern,
 * see `metadataV0.ts`).
 */
export function validateTargetDataEnvelope(envelope: TargetDataEnvelope, inputIndex = 0): TargetDataViolation[] {
  const { targetDataVersion, targetData } = targetDataEnvelopeSchema.parse(envelope);
  const length = targetDataByteLength(targetData);
  const violations: TargetDataViolation[] = [];

  if (targetDataVersion === TARGET_DATA_VERSION_EMPTY ? length !== 0 : length === 0) {
    violations.push({ error: "InvalidTargetDataEnvelope", inputIndex, version: targetDataVersion, length });
  }
  if (length > MAX_TARGET_DATA_BYTES_PER_INPUT) {
    violations.push({ error: "TargetDataSizeExceeded", inputIndex, length });
  }

  return violations;
}

/**
 * Validates a transaction's worth of envelopes against every consensus cap of
 * spec §9: per-input invariants plus the 10-input and 16,384-byte transaction
 * aggregates. A version-0 envelope contributes 0 bytes and still counts as one
 * input.
 */
export function validateTargetDataBatch(envelopes: readonly TargetDataEnvelope[]): TargetDataViolation[] {
  const violations: TargetDataViolation[] = [];

  if (envelopes.length > MAX_TAGGING_INPUTS_PER_TX) {
    violations.push({ error: "TooManyTaggingInputs", count: envelopes.length });
  }

  let totalLength = 0;
  envelopes.forEach((envelope, inputIndex) => {
    violations.push(...validateTargetDataEnvelope(envelope, inputIndex));
    totalLength += targetDataByteLength(envelope.targetData);
  });

  if (totalLength > MAX_TARGET_DATA_BYTES_PER_TX) {
    violations.push({ error: "TargetDataBatchSizeExceeded", totalLength });
  }

  return violations;
}
