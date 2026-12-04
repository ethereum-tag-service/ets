import {
  APPLY_ACTION,
  type AttributionMode,
  type AuthorizationBundle,
  type AuthorizedTagRequest,
  type ChannelCapabilities,
  type HexAddress,
  type OperationResponse,
  type RouterExecutionIntent,
  type TagExecutionPayload,
  type TagResponse,
  type TxPlanResponse,
  encodeTargetMetadataV0,
  hashAuthorizedTagRequest,
  hashExtendedTagExecutionPayload,
  normalizeClientRequestId,
} from "@ethereum-tag-service/channel-api-types";
import type { Address, Hex } from "viem";
import { zeroAddress } from "viem";
import { BASE_SEPOLIA_CHAIN_ID } from "./constants.ts";
import type { Config, SponsoredMode } from "./types.ts";
import { cryptoRandomHex } from "./utils.ts";

export function buildRequest(
  config: Config,
  capabilities: ChannelCapabilities,
  payload: TagExecutionPayload,
  tagger: HexAddress,
  attributionModeClaim: 0 | 1 | 2,
): AuthorizedTagRequest {
  const maxTotalFeeWei = config.maxTotalFeeWei ?? nonZeroFeeCeiling(capabilities);
  return {
    requestVersion: 1,
    channel: capabilities.channelId,
    action: APPLY_ACTION,
    attributionModeClaim,
    tagger,
    inputsHash: hashExtendedTagExecutionPayload(payload),
    maxTotalFeeWei,
    deadline: Math.floor(Date.now() / 1000) + config.deadlineSeconds,
    chainId: BASE_SEPOLIA_CHAIN_ID,
    clientRequestId: normalizeClientRequestId(`${Date.now()}-${cryptoRandomHex(8)}`),
    policyRevision: capabilities.policyRevision,
  };
}

export function buildPayload(label: string): TagExecutionPayload {
  const suffix = `${Date.now()}-${cryptoRandomHex(4)}`;
  return {
    inputs: [
      {
        targetURI: `https://ets.xyz/e2e/channel-api/${label}/${suffix}`,
        tagStrings: ["#channel-api-e2e", `#${label}`],
        recordType: "e2e",
        // Observation content stays optional: the empty envelope is signed
        // into inputsHash like any other (spec §7). Target-data scenarios
        // build their own payloads with buildTargetDataPayload.
        targetDataVersion: 0,
        targetData: "0x",
      },
    ],
  };
}

/**
 * Payload variant carrying an ETS Target Metadata v0 observation, encoded with
 * the shared compact encoder so the e2e flow exercises the exact-bytes path.
 */
export function buildTargetDataPayload(label: string): TagExecutionPayload {
  const suffix = `${Date.now()}-${cryptoRandomHex(4)}`;
  const targetURI = `https://ets.xyz/e2e/channel-api/${label}/${suffix}`;
  return {
    inputs: [
      {
        targetURI,
        tagStrings: ["#channel-api-e2e", `#${label}`],
        recordType: "e2e",
        targetDataVersion: 1,
        targetData: encodeTargetMetadataV0({
          title: `Channel API e2e ${label}`,
          description: "End-to-end target-data observation fixture.",
          contentType: "text/html",
        }),
      },
    ],
  };
}

export function detailsFromTagResponse(response: TagResponse, request: AuthorizedTagRequest) {
  return {
    attributionMode: response.attribution?.mode,
    channel: response.channelId ?? request.channel,
    finalityStatus: response.finality?.status,
    operationId: response.operationId,
    policyRevision: request.policyRevision,
    requestHash: hashAuthorizedTagRequest(request),
    result: response,
    sponsor: response.sponsor,
    txHash: response.txHash,
  };
}

export function detailsFromTxPlan(response: TxPlanResponse) {
  return {
    attributionMode: claimToMode(response.request.attributionModeClaim),
    channel: response.request.channel,
    operationId: response.operationId,
    policyRevision: response.policyRevision,
    requestHash: response.requestHash,
    result: response,
  };
}

export function detailsFromOperation(response: OperationResponse) {
  return {
    attributionMode: response.attributionMode,
    channel: response.channelId,
    finalityStatus: response.finality?.status,
    operationId: response.operationId,
    policyRevision: response.policyRevision,
    requestHash: response.requestHash,
    result: response,
    sponsor: response.sponsor,
    txHash: response.txHash,
  };
}

export function toContractRequest(request: AuthorizedTagRequest) {
  return {
    ...request,
    maxTotalFeeWei: BigInt(request.maxTotalFeeWei),
    deadline: BigInt(request.deadline),
    chainId: BigInt(request.chainId),
    clientRequestId: normalizeClientRequestId(request.clientRequestId),
    policyRevision: BigInt(request.policyRevision),
  };
}

export function toContractAuth(auth: AuthorizationBundle) {
  const delegation = auth.delegation ?? {
    version: 0,
    tagger: zeroAddress,
    channel: zeroAddress,
    validUntil: 0,
    epoch: "0",
    chainId: 0,
  };
  return {
    requestSignature: auth.requestSignature,
    delegation: {
      ...delegation,
      validUntil: BigInt(delegation.validUntil),
      epoch: BigInt(delegation.epoch),
      chainId: BigInt(delegation.chainId),
    },
    delegationSignature: auth.delegationSignature ?? "0x",
  };
}

export function toContractUsdcAuthorization(authorization: {
  from: Address;
  to: Address;
  value: string;
  validAfter: number;
  validBefore: number;
  nonce: Hex;
  signature: Hex;
}) {
  return {
    ...authorization,
    value: BigInt(authorization.value),
    validAfter: BigInt(authorization.validAfter),
    validBefore: BigInt(authorization.validBefore),
  };
}

export function toContractRouterIntent(intent: RouterExecutionIntent) {
  return {
    ...intent,
    maxUsdcIn: BigInt(intent.maxUsdcIn),
    policyRevision: BigInt(intent.policyRevision),
    deadline: BigInt(intent.deadline),
    nonce: BigInt(intent.nonce),
    chainId: BigInt(intent.chainId),
  };
}

export function claimForSponsoredMode(mode: SponsoredMode): 0 | 1 | 2 {
  if (mode === "delegated") return 1;
  if (mode === "self") return 2;
  return 0;
}

export function claimToMode(claim: AuthorizedTagRequest["attributionModeClaim"]): AttributionMode {
  if (claim === 1) return "delegated";
  if (claim === 2) return "self";
  return "asserted";
}

function nonZeroFeeCeiling(capabilities: ChannelCapabilities): string {
  if (BigInt(capabilities.risk.maxFeePerRequestWei) > 0n) return capabilities.risk.maxFeePerRequestWei;
  return "100000000000000000";
}
