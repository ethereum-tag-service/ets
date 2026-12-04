import { type Address, encodeAbiParameters, hashTypedData, keccak256, parseAbiParameters, toBytes } from "viem";
import type { Hex32 } from "./primitives.js";
import {
  type AuthorizedTagRequest,
  type Delegation,
  type RouterExecutionIntent,
  authorizedTagRequestSchema,
  delegationSchema,
  routerExecutionIntentSchema,
} from "./request.js";
import { type ExtendedTagExecutionPayload, extendedTagExecutionPayloadSchema } from "./targetData.js";

const CLIENT_REQUEST_ID_REGEX = /^0x[a-fA-F0-9]{64}$/;
const UINT64_MAX = (1n << 64n) - 1n;

// The inputsHash encoding of spec §4.1 (AUTONOMOUS-TARGET-DATA-SPEC.md): a
// SINGLE outer tuple parameter wrapping the inputs array, with the frozen
// envelope fields on each input. The wrapper adds one offset word, so this
// differs from encoding the bare array; the parity fixtures pin the wrapped
// form. The only payload encoding since the ets-ount.5/.7 cutover — the
// legacy 3-field encoding was deleted with it, with no compatibility surface.
const extendedTagExecutionPayloadAbi = parseAbiParameters(
  "((string targetURI, string[] tagStrings, string recordType, uint16 targetDataVersion, bytes targetData)[] inputs)",
);

const authorizedTagRequestTypes = {
  AuthorizedTagRequest: [
    { name: "requestVersion", type: "uint16" },
    { name: "channel", type: "address" },
    { name: "action", type: "uint8" },
    { name: "attributionModeClaim", type: "uint8" },
    { name: "tagger", type: "address" },
    { name: "inputsHash", type: "bytes32" },
    { name: "maxTotalFeeWei", type: "uint256" },
    { name: "deadline", type: "uint256" },
    { name: "chainId", type: "uint256" },
    { name: "clientRequestId", type: "bytes32" },
    { name: "policyRevision", type: "uint64" },
  ],
} as const;

const delegationTypes = {
  Delegation: [
    { name: "version", type: "uint16" },
    { name: "tagger", type: "address" },
    { name: "channel", type: "address" },
    { name: "validUntil", type: "uint256" },
    { name: "epoch", type: "uint256" },
    { name: "chainId", type: "uint256" },
  ],
} as const;

const routerExecutionIntentTypes = {
  RouterExecutionIntent: [
    { name: "version", type: "uint16" },
    { name: "payer", type: "address" },
    { name: "channel", type: "address" },
    { name: "requestHash", type: "bytes32" },
    { name: "swapPathHash", type: "bytes32" },
    { name: "maxUsdcIn", type: "uint256" },
    { name: "policyRevision", type: "uint64" },
    { name: "deadline", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "chainId", type: "uint256" },
  ],
} as const;

export const etsChannelDomain = {
  name: "ETSChannel",
  version: "1",
} as const;

export const channelApiPolicyDomain = {
  name: "ChannelApiPolicyPlugin",
  version: "1",
} as const;

export const settlementRouterDomain = {
  name: "ChannelApiSettlementRouter",
  version: "1",
} as const;

function parseUint256(value: string, fieldName: string): bigint {
  try {
    return BigInt(value);
  } catch (error) {
    throw new TypeError(`Invalid ${fieldName}: ${String(error)}`);
  }
}

function parseUint64(value: string, fieldName: string): bigint {
  const parsed = parseUint256(value, fieldName);

  if (parsed > UINT64_MAX) {
    throw new RangeError(`${fieldName} exceeds uint64`);
  }

  return parsed;
}

export function normalizeClientRequestId(clientRequestId: string): Hex32 {
  if (CLIENT_REQUEST_ID_REGEX.test(clientRequestId)) {
    return clientRequestId.toLowerCase() as Hex32;
  }

  return keccak256(toBytes(clientRequestId)) as Hex32;
}

/**
 * Encodes the payload of spec §3.1/§4.1. Every input's envelope — including
 * version-0 (empty) envelopes — is included, so a signer always covers "this
 * input carries no observation" (spec §7). The envelope bytes are encoded
 * exactly as supplied; no validation beyond shape happens here so
 * contract-rejection fixtures remain encodable (spec §10). The `Extended`
 * names are the spec's frozen helper names; there is no other payload
 * encoding.
 */
export function encodeExtendedTagExecutionPayload(payload: ExtendedTagExecutionPayload): `0x${string}` {
  const parsed = extendedTagExecutionPayloadSchema.parse(payload);
  return encodeAbiParameters(extendedTagExecutionPayloadAbi, [parsed]);
}

/** The canonical `inputsHash` per spec §4.1. */
export function hashExtendedTagExecutionPayload(payload: ExtendedTagExecutionPayload): Hex32 {
  return keccak256(encodeExtendedTagExecutionPayload(payload)) as Hex32;
}

export function toAuthorizedTagRequestTypedData(request: AuthorizedTagRequest) {
  const parsed = authorizedTagRequestSchema.parse(request);

  return {
    domain: {
      ...etsChannelDomain,
      chainId: parsed.chainId,
      verifyingContract: parsed.channel,
    },
    primaryType: "AuthorizedTagRequest" as const,
    types: authorizedTagRequestTypes,
    message: {
      requestVersion: parsed.requestVersion,
      channel: parsed.channel,
      action: parsed.action,
      attributionModeClaim: parsed.attributionModeClaim,
      tagger: parsed.tagger,
      inputsHash: parsed.inputsHash,
      maxTotalFeeWei: parseUint256(parsed.maxTotalFeeWei, "maxTotalFeeWei"),
      deadline: BigInt(parsed.deadline),
      chainId: BigInt(parsed.chainId),
      clientRequestId: normalizeClientRequestId(parsed.clientRequestId),
      policyRevision: parseUint64(parsed.policyRevision, "policyRevision"),
    },
  };
}

export function hashAuthorizedTagRequest(request: AuthorizedTagRequest): Hex32 {
  return hashTypedData(toAuthorizedTagRequestTypedData(request)) as Hex32;
}

export function toDelegationTypedData(policyPlugin: Address, delegation: Delegation) {
  const parsed = delegationSchema.parse(delegation);

  return {
    domain: {
      ...channelApiPolicyDomain,
      chainId: parsed.chainId,
      verifyingContract: policyPlugin,
    },
    primaryType: "Delegation" as const,
    types: delegationTypes,
    message: {
      version: parsed.version,
      tagger: parsed.tagger,
      channel: parsed.channel,
      validUntil: BigInt(parsed.validUntil),
      epoch: parseUint256(parsed.epoch, "epoch"),
      chainId: BigInt(parsed.chainId),
    },
  };
}

export function hashDelegation(policyPlugin: Address, delegation: Delegation): Hex32 {
  return hashTypedData(toDelegationTypedData(policyPlugin, delegation)) as Hex32;
}

export function toRouterExecutionIntentTypedData(router: Address, intent: RouterExecutionIntent) {
  const parsed = routerExecutionIntentSchema.parse(intent);

  return {
    domain: {
      ...settlementRouterDomain,
      chainId: parsed.chainId,
      verifyingContract: router,
    },
    primaryType: "RouterExecutionIntent" as const,
    types: routerExecutionIntentTypes,
    message: {
      version: parsed.version,
      payer: parsed.payer,
      channel: parsed.channel,
      requestHash: parsed.requestHash,
      swapPathHash: parsed.swapPathHash,
      maxUsdcIn: parseUint256(parsed.maxUsdcIn, "maxUsdcIn"),
      policyRevision: parseUint64(parsed.policyRevision, "policyRevision"),
      deadline: BigInt(parsed.deadline),
      nonce: parseUint256(parsed.nonce, "nonce"),
      chainId: BigInt(parsed.chainId),
    },
  };
}

export function hashRouterExecutionIntent(router: Address, intent: RouterExecutionIntent): Hex32 {
  return hashTypedData(toRouterExecutionIntentTypedData(router, intent)) as Hex32;
}
