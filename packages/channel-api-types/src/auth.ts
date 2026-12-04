import { type Hex, isAddressEqual, recoverTypedDataAddress } from "viem";
import { hashAuthorizedTagRequest, toAuthorizedTagRequestTypedData, toDelegationTypedData } from "./canonicalize.js";
import type { AttributionMode } from "./enums.js";
import { throwChannelApiError } from "./errors.js";
import type { Hex32, HexAddress } from "./primitives.js";
import type { AuthorizationBundle, AuthorizedTagRequest, Delegation, TagRequestBody } from "./request.js";

export const resolvedFundingModeValues = ["direct", "router", "sponsored"] as const;

export type NumericLike = bigint | number | string;
export type ResolvedFundingMode = (typeof resolvedFundingModeValues)[number];

type AuthorizationLookup = ReadonlyMap<HexAddress, NumericLike> | Readonly<Record<string, NumericLike | undefined>>;

export interface AuthorizationSnapshot {
  policyPlugin: HexAddress;
  caller: HexAddress;
  currentTimestamp: NumericLike;
  taggerEpoch: NumericLike;
  signerValidUntilByAddress: AuthorizationLookup;
  routerSubmitterValidUntilByAddress?: AuthorizationLookup;
}

export interface ResolvedAuthorizedRequest {
  fundingMode: ResolvedFundingMode;
  attributionMode: AttributionMode;
  requestHash: Hex32;
  implicitSelf: boolean;
  recoveredSigner?: HexAddress;
  recoveredDelegationSigner?: HexAddress;
}

function parseNumericLike(value: NumericLike, fieldName: string): bigint {
  try {
    return typeof value === "bigint" ? value : BigInt(value);
  } catch (error) {
    throw new TypeError(`Invalid ${fieldName}: ${String(error)}`);
  }
}

function hasSignature(signature: Hex): boolean {
  return signature !== "0x";
}

function lookupValue(lookup: AuthorizationLookup | undefined, address: HexAddress): bigint | null {
  if (!lookup) return null;
  if (lookup instanceof Map) {
    const direct = lookup.get(address);
    if (direct !== undefined) return parseNumericLike(direct, address);

    for (const [candidate, value] of lookup.entries()) {
      if (isAddressEqual(candidate, address)) {
        return parseNumericLike(value, candidate);
      }
    }
    return null;
  }

  for (const [candidate, value] of Object.entries(lookup)) {
    if (value !== undefined && isAddressEqual(candidate as HexAddress, address)) {
      return parseNumericLike(value, candidate);
    }
  }

  return null;
}

function modeFromClaim(claim: AuthorizedTagRequest["attributionModeClaim"]): AttributionMode {
  switch (claim) {
    case 0:
      return "asserted";
    case 1:
      return "delegated";
    case 2:
      return "self";
    case 3:
      return "implicit-self";
    default:
      throw new RangeError(`Unsupported attributionModeClaim: ${String(claim)}`);
  }
}

async function recoverAuthorizedRequestSigner(request: AuthorizedTagRequest, signature: Hex, requestId: string) {
  try {
    return (await recoverTypedDataAddress({
      ...toAuthorizedTagRequestTypedData(request),
      signature,
    })) as HexAddress;
  } catch (error) {
    throwChannelApiError({
      code: "SIGNATURE_INVALID",
      requestId,
      reason: {
        domain: "AuthorizedTagRequest",
        cause: String(error),
      },
    });
  }
}

async function recoverDelegationSigner(
  policyPlugin: HexAddress,
  delegation: Delegation,
  signature: Hex,
  requestId: string,
) {
  try {
    return (await recoverTypedDataAddress({
      ...toDelegationTypedData(policyPlugin, delegation),
      signature,
    })) as HexAddress;
  } catch (error) {
    throwChannelApiError({
      code: "DELEGATION_INVALID",
      requestId,
      reason: {
        domain: "Delegation",
        cause: String(error),
      },
    });
  }
}

export async function verifyAuthorizedTagRequestSignature(
  request: AuthorizedTagRequest,
  signature: Hex,
  expectedSigner: HexAddress,
  requestId = "verify-authorized-tag-request",
): Promise<boolean> {
  let recoveredSigner: HexAddress;
  try {
    recoveredSigner = (await recoverTypedDataAddress({
      ...toAuthorizedTagRequestTypedData(request),
      signature,
    })) as HexAddress;
  } catch (error) {
    throwChannelApiError({
      code: "SIGNATURE_INVALID",
      requestId,
      reason: {
        domain: "AuthorizedTagRequest",
        cause: String(error),
      },
    });
  }
  return isAddressEqual(recoveredSigner, expectedSigner);
}

export async function verifyDelegationSignature(
  policyPlugin: HexAddress,
  delegation: Delegation,
  signature: Hex,
  expectedSigner: HexAddress,
  requestId = "verify-delegation",
): Promise<boolean> {
  let recoveredSigner: HexAddress;
  try {
    recoveredSigner = (await recoverTypedDataAddress({
      ...toDelegationTypedData(policyPlugin, delegation),
      signature,
    })) as HexAddress;
  } catch (error) {
    throwChannelApiError({
      code: "DELEGATION_INVALID",
      requestId,
      reason: {
        domain: "Delegation",
        cause: String(error),
      },
    });
  }
  return isAddressEqual(recoveredSigner, expectedSigner);
}

export function verifyRequestDeadline(
  request: AuthorizedTagRequest,
  currentTimestamp: NumericLike,
  requestId: string,
): void {
  const now = parseNumericLike(currentTimestamp, "currentTimestamp");
  if (BigInt(request.deadline) < now) {
    throwChannelApiError({
      code: "SIGNATURE_EXPIRED",
      requestId,
      reason: {
        deadline: request.deadline,
        currentTimestamp: now.toString(),
      },
    });
  }
}

export function resolveFundingMode(
  request: AuthorizedTagRequest,
  auth: AuthorizationBundle,
  snapshot: AuthorizationSnapshot,
  requestId: string,
): { fundingMode: ResolvedFundingMode; implicitSelf: boolean } {
  const requestHasSignature = hasSignature(auth.requestSignature);
  if (isAddressEqual(snapshot.caller, request.tagger) && !requestHasSignature) {
    return { fundingMode: "direct", implicitSelf: true };
  }

  const now = parseNumericLike(snapshot.currentTimestamp, "currentTimestamp");
  const routerValidUntil = lookupValue(snapshot.routerSubmitterValidUntilByAddress, snapshot.caller);
  if (routerValidUntil !== null && routerValidUntil >= now) {
    return { fundingMode: "router", implicitSelf: false };
  }

  if (routerValidUntil !== null && routerValidUntil < now && !requestHasSignature) {
    throwChannelApiError({
      code: "SUBMITTER_EXPIRED",
      requestId,
      reason: {
        submitter: snapshot.caller,
        validUntil: routerValidUntil.toString(),
        currentTimestamp: now.toString(),
      },
    });
  }

  if (requestHasSignature) {
    return { fundingMode: "sponsored", implicitSelf: false };
  }

  throwChannelApiError({
    code: "SUBMITTER_NOT_AUTHORIZED",
    requestId,
    reason: {
      submitter: snapshot.caller,
    },
  });
}

export async function resolveAttributionMode(
  request: AuthorizedTagRequest,
  auth: AuthorizationBundle,
  snapshot: AuthorizationSnapshot,
  requestId: string,
  implicitSelf = false,
): Promise<Omit<ResolvedAuthorizedRequest, "fundingMode" | "requestHash">> {
  if (implicitSelf) {
    return {
      attributionMode: "implicit-self",
      implicitSelf: true,
    };
  }

  if (!hasSignature(auth.requestSignature)) {
    throwChannelApiError({
      code: "SIGNATURE_INVALID",
      requestId,
      reason: {
        requestSignature: auth.requestSignature,
      },
    });
  }

  const recoveredSigner = await recoverAuthorizedRequestSigner(request, auth.requestSignature, requestId);
  if (isAddressEqual(recoveredSigner, request.tagger)) {
    return {
      attributionMode: "self",
      implicitSelf: false,
      recoveredSigner,
    };
  }

  const now = parseNumericLike(snapshot.currentTimestamp, "currentTimestamp");
  const signerValidUntil = lookupValue(snapshot.signerValidUntilByAddress, recoveredSigner);
  if (signerValidUntil === null || signerValidUntil === 0n) {
    throwChannelApiError({
      code: "SIGNER_NOT_AUTHORIZED",
      requestId,
      reason: {
        signer: recoveredSigner,
      },
    });
  }

  if (signerValidUntil < now) {
    throwChannelApiError({
      code: "SIGNER_EXPIRED",
      requestId,
      reason: {
        signer: recoveredSigner,
        validUntil: signerValidUntil.toString(),
        currentTimestamp: now.toString(),
      },
    });
  }

  if (auth.delegationSignature && hasSignature(auth.delegationSignature)) {
    if (!auth.delegation) {
      throwChannelApiError({
        code: "DELEGATION_INVALID",
        requestId,
      });
    }

    const recoveredDelegationSigner = await verifyDelegation(
      request,
      auth.delegation,
      auth.delegationSignature,
      snapshot,
      requestId,
    );
    return {
      attributionMode: "delegated",
      implicitSelf: false,
      recoveredSigner,
      recoveredDelegationSigner,
    };
  }

  return {
    attributionMode: "asserted",
    implicitSelf: false,
    recoveredSigner,
  };
}

export function assertAttributionModeClaim(
  request: AuthorizedTagRequest,
  resolvedMode: AttributionMode,
  requestId: string,
): void {
  const claimedMode = modeFromClaim(request.attributionModeClaim);
  if (claimedMode !== resolvedMode) {
    throwChannelApiError({
      code: "SIGNATURE_INVALID",
      requestId,
      reason: {
        claimedMode,
        resolvedMode,
      },
    });
  }
}

export async function resolveAuthorizedTagRequest(
  body: TagRequestBody,
  snapshot: AuthorizationSnapshot,
  requestId: string,
): Promise<ResolvedAuthorizedRequest> {
  verifyRequestDeadline(body.request, snapshot.currentTimestamp, requestId);
  const { fundingMode, implicitSelf } = resolveFundingMode(body.request, body.auth, snapshot, requestId);
  const resolved = await resolveAttributionMode(body.request, body.auth, snapshot, requestId, implicitSelf);
  assertAttributionModeClaim(body.request, resolved.attributionMode, requestId);

  return {
    fundingMode,
    requestHash: hashAuthorizedTagRequest(body.request),
    ...resolved,
  };
}

async function verifyDelegation(
  request: AuthorizedTagRequest,
  delegation: Delegation,
  delegationSignature: Hex,
  snapshot: AuthorizationSnapshot,
  requestId: string,
): Promise<HexAddress> {
  if (delegation.version !== 1) {
    throwChannelApiError({
      code: "DELEGATION_INVALID",
      requestId,
      reason: {
        version: delegation.version,
      },
    });
  }

  if (!isAddressEqual(delegation.tagger, request.tagger) || !isAddressEqual(delegation.channel, request.channel)) {
    throwChannelApiError({
      code: "DELEGATION_INVALID",
      requestId,
      reason: {
        delegationTagger: delegation.tagger,
        requestTagger: request.tagger,
        delegationChannel: delegation.channel,
        requestChannel: request.channel,
      },
    });
  }

  if (delegation.chainId !== request.chainId) {
    throwChannelApiError({
      code: "DELEGATION_INVALID",
      requestId,
      reason: {
        delegationChainId: delegation.chainId,
        requestChainId: request.chainId,
      },
    });
  }

  const now = parseNumericLike(snapshot.currentTimestamp, "currentTimestamp");
  if (BigInt(delegation.validUntil) < now) {
    throwChannelApiError({
      code: "DELEGATION_EXPIRED",
      requestId,
      reason: {
        validUntil: delegation.validUntil,
        currentTimestamp: now.toString(),
      },
    });
  }

  const liveEpoch = parseNumericLike(snapshot.taggerEpoch, "taggerEpoch");
  const expectedEpoch = parseNumericLike(delegation.epoch, "delegation.epoch");
  if (expectedEpoch !== liveEpoch) {
    throwChannelApiError({
      code: "DELEGATION_EPOCH_MISMATCH",
      requestId,
      reason: {
        tagger: request.tagger,
        expectedEpoch: expectedEpoch.toString(),
        liveEpoch: liveEpoch.toString(),
      },
    });
  }

  const recoveredDelegationSigner = await recoverDelegationSigner(
    snapshot.policyPlugin,
    delegation,
    delegationSignature,
    requestId,
  );
  if (!isAddressEqual(recoveredDelegationSigner, request.tagger)) {
    throwChannelApiError({
      code: "DELEGATION_INVALID",
      requestId,
      reason: {
        recoveredDelegationSigner,
        expectedTagger: request.tagger,
      },
    });
  }

  return recoveredDelegationSigner;
}
