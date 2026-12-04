import {
  type ChannelCapabilities,
  type QuoteRequestBody,
  type TagExecutionPayload,
  hashAuthorizedTagRequest,
  hashExtendedTagExecutionPayload,
  isChannelApiErrorException,
  mapContractErrorToChannelApiError,
  normalizeClientRequestId,
  quoteRequestBodySchema,
  targetDataViolationErrorCodes,
  throwChannelApiError,
  validateTargetDataBatch,
} from "@ethereum-tag-service/channel-api-types";
import { ETSChannelABI } from "@ethereum-tag-service/contracts/abis";
import type { BlockNumber, PublicClient } from "viem";
import type { ChannelApiConfig } from "../../config/index.js";

export const QUOTE_TTL_MS = 60_000;

export interface AuthorizedTagQuote {
  protocolFeeWei: bigint;
  pluginFeeWei: bigint;
  totalFeeWei: bigint;
  recordCount: number | bigint;
  totalTags: number | bigint;
}

export type QuoteReadClient = Pick<PublicClient, "readContract">;

export interface QuotePreparationContext {
  channelId: ChannelCapabilities["channelId"];
  policyRevision: ChannelCapabilities["policyRevision"];
}

export interface PreparedQuoteRequest {
  parsedBody: QuoteRequestBody;
  canonicalRequest: QuoteRequestBody["request"];
  payloadHash: QuoteRequestBody["request"]["inputsHash"];
  requestHash: `0x${string}`;
}

export function parseQuoteRequestBody(body: unknown, requestId: string): QuoteRequestBody {
  const parsed = quoteRequestBodySchema.safeParse(body);
  if (parsed.success) {
    return parsed.data;
  }

  throwChannelApiError({
    code: "BAD_REQUEST",
    requestId,
    reason: {
      issues: parsed.error.issues,
    },
  });
}

/**
 * Mirrors the frozen ETS Core target-data checks (spec §3.2, §7, §9) before
 * any quote or signature work, mapping each violation onto the exact error
 * code the contract revert would produce (spec §10). The Channel API only
 * MAPS these failures — it never repairs, resizes, or re-signs a payload.
 */
export function assertTargetDataPreflight(payload: TagExecutionPayload, requestId: string): void {
  const violations = validateTargetDataBatch(
    payload.inputs.map(({ targetDataVersion, targetData }) => ({ targetDataVersion, targetData })),
  );
  if (violations.length === 0) return;

  throwChannelApiError({
    code: targetDataViolationErrorCodes[violations[0].error],
    requestId,
    reason: { violations },
  });
}

export function prepareQuoteRequest(
  config: ChannelApiConfig,
  body: QuoteRequestBody,
  context: QuotePreparationContext,
): PreparedQuoteRequest {
  const payloadHash = hashExtendedTagExecutionPayload(body.payload);
  const canonicalRequest = {
    ...body.request,
    channel: context.channelId,
    chainId: config.blockchain.chainId,
    clientRequestId: normalizeClientRequestId(body.request.clientRequestId),
    inputsHash: payloadHash,
    policyRevision: context.policyRevision,
  } satisfies QuoteRequestBody["request"];

  return {
    parsedBody: body,
    canonicalRequest,
    payloadHash,
    requestHash: hashAuthorizedTagRequest(canonicalRequest),
  };
}

export async function quoteAuthorizedRequest(
  publicClient: QuoteReadClient,
  prepared: PreparedQuoteRequest,
  requestId: string,
  route: string,
  blockNumber?: BlockNumber,
): Promise<AuthorizedTagQuote> {
  try {
    return (await publicClient.readContract({
      address: prepared.canonicalRequest.channel,
      abi: ETSChannelABI,
      functionName: "quoteAuthorizedRequest",
      args: [prepared.canonicalRequest, prepared.parsedBody.payload],
      blockNumber,
    })) as AuthorizedTagQuote;
  } catch (error) {
    if (isChannelApiErrorException(error)) {
      throw error;
    }

    const mapped = mapContractErrorToChannelApiError(error, requestId, {
      reason: { route, channelId: prepared.canonicalRequest.channel },
    });
    if (mapped) {
      throwChannelApiError({
        code: mapped.code,
        requestId: mapped.requestId,
        message: mapped.message,
        reason: mapped.reason as Record<string, unknown> | undefined,
        operationId: mapped.operationId,
      });
    }

    throwChannelApiError({
      code: "UPSTREAM_UNAVAILABLE",
      requestId,
      reason: {
        dependency: "quote_contract",
        channelId: prepared.canonicalRequest.channel,
        detail: error instanceof Error ? error.message : String(error),
      },
    });
  }
}
