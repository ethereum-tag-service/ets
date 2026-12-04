import { type QuoteResponse, quoteResponseSchema, throwChannelApiError } from "@ethereum-tag-service/channel-api-types";
import { http, type PublicClient, createPublicClient } from "viem";
import { base, baseSepolia } from "viem/chains";
import type { ChannelApiConfig } from "../config/index.js";
import type { ChannelApiCapabilitiesService } from "./capabilities.js";
import {
  QUOTE_TTL_MS,
  assertTargetDataPreflight,
  parseQuoteRequestBody,
  prepareQuoteRequest,
  quoteAuthorizedRequest,
} from "./planning/quoteRequest.js";

type ChannelApiQuotePublicClient = Pick<PublicClient, "readContract">;

export interface ChannelApiQuoteService {
  getQuote(channelRef: string, body: unknown, requestId: string): Promise<QuoteResponse>;
}

export interface ChannelApiQuoteServiceOptions {
  config: ChannelApiConfig;
  capabilitiesService: ChannelApiCapabilitiesService;
  publicClient?: ChannelApiQuotePublicClient;
  now?: () => number;
}

export class DefaultChannelApiQuoteService implements ChannelApiQuoteService {
  private readonly publicClient?: ChannelApiQuotePublicClient;
  private readonly now: () => number;

  constructor(private readonly options: ChannelApiQuoteServiceOptions) {
    this.publicClient =
      options.publicClient ??
      (options.config.blockchain.rpcUrl
        ? createPublicClient({
            // Bind chain so viem knows multicall3 / contract config for the target chain.
            // Mirrors capabilities.ts; quote doesn't currently need multicall but
            // pairing the fix keeps all PublicClient constructions consistent.
            chain: options.config.blockchain.chainId === 8453 ? base : baseSepolia,
            transport: http(options.config.blockchain.rpcUrl, {
              timeout: options.config.thresholds.readyzMaxRpcLatencyMs,
            }),
          })
        : undefined);
    this.now = options.now ?? Date.now;
  }

  async getQuote(channelRef: string, body: unknown, requestId: string): Promise<QuoteResponse> {
    if (!this.publicClient) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: { dependency: "rpc", detail: "CHANNEL_API_RPC_URL or RPC_URL is not configured" },
      });
    }

    const parsedBody = parseQuoteRequestBody(body, requestId);
    // Target data is validated before any quote commitment (spec §9/§10).
    assertTargetDataPreflight(parsedBody.payload, requestId);
    const capabilities = await this.options.capabilitiesService.getCapabilities(channelRef, requestId);
    const prepared = prepareQuoteRequest(this.options.config, parsedBody, {
      channelId: capabilities.channelId,
      policyRevision: capabilities.policyRevision,
    });
    const quote = await quoteAuthorizedRequest(this.publicClient, prepared, requestId, "quote");

    return quoteResponseSchema.parse({
      requestId,
      channelId: capabilities.channelId,
      requestHash: prepared.requestHash,
      policyRevision: capabilities.policyRevision,
      quoteExpiresAt: new Date(this.now() + QUOTE_TTL_MS).toISOString(),
      quote: {
        protocolFeeWei: quote.protocolFeeWei.toString(),
        pluginFeeWei: quote.pluginFeeWei.toString(),
        totalFeeWei: quote.totalFeeWei.toString(),
        maxTotalFeeWei: prepared.canonicalRequest.maxTotalFeeWei,
        tagCount: Number(quote.totalTags),
        recordCount: Number(quote.recordCount),
      },
    });
  }
}
