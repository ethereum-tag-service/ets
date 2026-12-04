import { randomBytes, randomUUID } from "node:crypto";
import {
  APPLY_ACTION,
  type AttributionMode,
  type AuthorizedTagRequest,
  type ChannelCapabilities,
  type Hex32,
  type HexAddress,
  type QuoteRequestBody,
  type TxPlanResponse,
  normalizeClientRequestId,
  throwChannelApiError,
  txPlanResponseSchema,
} from "@ethereum-tag-service/channel-api-types";
import {
  ChannelApiSettlementRouterABI,
  ETSAccessControlsABI,
  ETSChannelABI,
  IChannelApiPolicyABI,
} from "@ethereum-tag-service/contracts/abis";
import { getChannelApiSettlementConfig, getContractAddresses } from "@ethereum-tag-service/contracts/deployments";
import {
  http,
  type BlockNumber,
  type Hex,
  type PublicClient,
  createPublicClient,
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  isAddressEqual,
  keccak256,
  parseAbi,
  toBytes,
  zeroAddress,
} from "viem";
import { base, baseSepolia } from "viem/chains";
import type { ChannelApiConfig } from "../../config/index.js";
import {
  recordChannelApiProvenanceFloorViolation,
  recordChannelApiRouterIntentReject,
} from "../../observability/metrics.js";
import {
  ChannelApiOperationInvariantError,
  type ChannelApiOperationRepository,
  DrizzleChannelApiOperationRepository,
  IdempotencyConflictError,
} from "../../repositories/operations.js";
import type { ChannelApiCapabilitiesService } from "../capabilities.js";
import {
  type AuthorizedTagQuote,
  QUOTE_TTL_MS,
  assertTargetDataPreflight,
  parseQuoteRequestBody,
  prepareQuoteRequest,
  quoteAuthorizedRequest,
} from "./quoteRequest.js";
import { type TxPlanSnapshot, UNKNOWN_GAS_SPONSOR, findTxPlanSnapshot } from "./snapshot.js";

const QUOTER_V2_ABI = parseAbi([
  "function quoteExactOutput(bytes path,uint256 amountOut) returns (uint256 amountIn,uint160[] sqrtPriceX96AfterList,uint32[] initializedTicksCrossedList,uint256 gasEstimate)",
]);

const PLAN_EXPIRY_GRACE_WINDOW_SECONDS = 300n;
const MAX_BPS = 10_000n;
const BASE_MAINNET_QUOTER_V2 = "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a" as HexAddress;
const BASE_SEPOLIA_QUOTER_V2 = "0xC5290058841028F1614F3A6F0F5816cAd0df5E27" as HexAddress;

interface MulticallSuccess<T> {
  status: "success";
  result: T;
}

interface MulticallFailure {
  status: "failure";
  error: unknown;
}

type MulticallResult<T> = MulticallSuccess<T> | MulticallFailure;

/**
 * The live-block fields the tx-plan flow reads. Structurally narrowed from
 * viem's Block because chain-bound clients (base / baseSepolia carry OP-stack
 * formatters whose blocks include deposit transactions) are not assignable to
 * the chain-agnostic PublicClient getBlock signature.
 */
export interface TxPlanLiveBlock {
  number: bigint | null;
  timestamp: bigint;
}

export type TxPlanPublicClient = Pick<PublicClient, "call" | "multicall" | "readContract"> & {
  getBlock(): Promise<TxPlanLiveBlock>;
};

interface SettlementQuoteConfig {
  swapPath: Hex;
  swapPathHash: Hex32;
  quoterV2Address: HexAddress;
}

interface RouterPreflight {
  channelLocked: boolean;
  channelPaused: boolean;
  routerAuthorized: boolean;
  routerSubmitterValidUntil: bigint;
  routerSubmitterDisabled: boolean;
  routerPaused: boolean;
  payerNonce: bigint;
  routerUsdc: HexAddress;
  routerWeth: HexAddress;
  routerSwapPathHash: Hex32;
}

export interface ChannelApiTxPlanService {
  createPlan(channelRef: string, body: unknown, requestId: string, idempotencyKey: string): Promise<TxPlanResponse>;
}

export interface ChannelApiTxPlanServiceOptions {
  config: ChannelApiConfig;
  capabilitiesService: ChannelApiCapabilitiesService;
  operationRepository?: ChannelApiOperationRepository;
  publicClient?: TxPlanPublicClient;
  accessControlsAddress?: HexAddress;
  settlementQuoteConfig?: SettlementQuoteConfig;
  now?: () => number;
}

export class DefaultChannelApiTxPlanService implements ChannelApiTxPlanService {
  private readonly publicClient?: TxPlanPublicClient;
  private readonly accessControlsAddress?: HexAddress;
  private readonly settlementQuoteConfig?: SettlementQuoteConfig;
  private readonly now: () => number;
  private operationRepository?: ChannelApiOperationRepository;

  constructor(private readonly options: ChannelApiTxPlanServiceOptions) {
    this.publicClient =
      options.publicClient ??
      (options.config.blockchain.rpcUrl
        ? createPublicClient({
            // Bind chain so viem knows multicall3 / contract config for the target chain.
            // Mirrors capabilities.ts; absence broke tag.submit + tx-plan.create with
            // "client chain not configured. multicallAddress is required."
            chain: options.config.blockchain.chainId === 8453 ? base : baseSepolia,
            transport: http(options.config.blockchain.rpcUrl, {
              timeout: options.config.thresholds.readyzMaxRpcLatencyMs,
            }),
          })
        : undefined);
    this.accessControlsAddress = options.accessControlsAddress
      ? (getAddress(options.accessControlsAddress) as HexAddress)
      : getDefaultAccessControlsAddress(options.config);
    this.settlementQuoteConfig = options.settlementQuoteConfig ?? getDefaultSettlementQuoteConfig(options.config);
    this.now = options.now ?? Date.now;
    this.operationRepository = options.operationRepository;
  }

  async createPlan(
    channelRef: string,
    body: unknown,
    requestId: string,
    idempotencyKey: string,
  ): Promise<TxPlanResponse> {
    if (!this.publicClient) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: { dependency: "rpc", detail: "CHANNEL_API_RPC_URL or RPC_URL is not configured" },
      });
    }
    if (!this.accessControlsAddress) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: { dependency: "access_controls", detail: "ETSAccessControls deployment is not configured" },
      });
    }
    if (!this.settlementQuoteConfig) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "router_quote",
          detail: "Settlement swapPath or QuoterV2 address is not configured for this chain",
        },
      });
    }

    const parsedBody = parseQuoteRequestBody(body, requestId);
    const capabilities = await this.options.capabilitiesService.getCapabilities(channelRef, requestId);
    const operationRepository = this.getOperationRepository();

    const existing = await operationRepository.findOperationByIdempotency(capabilities.channelId, idempotencyKey);
    if (existing) {
      return this.replayExistingPlan(existing, parsedBody, requestId);
    }

    const prepared = prepareQuoteRequest(this.options.config, parsedBody, {
      channelId: capabilities.channelId,
      policyRevision: capabilities.policyRevision,
    });

    this.assertStaticRouteChecks(prepared.canonicalRequest, parsedBody, capabilities, requestId);

    const block = await this.getLiveBlock(requestId);
    const routerAddress = getAddress(capabilities.fundingModes.router.routerAddress) as HexAddress;
    if (isAddressEqual(routerAddress, zeroAddress)) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "settlement_router",
          detail: "Channel API settlement router address is not configured",
        },
      });
    }

    const preflight = await this.loadPreflight(
      capabilities.channelId,
      capabilities.onchain.policyPlugin,
      routerAddress,
      prepared.canonicalRequest.tagger,
      block.number,
      requestId,
    );
    this.assertLivePreflight(preflight, capabilities, prepared.canonicalRequest, block, requestId);

    if (!isAddressEqual(preflight.routerUsdc, capabilities.fundingModes.router.usdc)) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "settlement_router",
          detail: "Router USDC address does not match Channel API capabilities",
        },
      });
    }
    if (!isAddressEqual(preflight.routerWeth, getDefaultWethAddress(this.options.config.blockchain.chainId))) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "settlement_router",
          detail: "Router WETH address does not match the chain-pinned deployment",
        },
      });
    }
    if (preflight.routerSwapPathHash.toLowerCase() !== this.settlementQuoteConfig.swapPathHash.toLowerCase()) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "settlement_router",
          detail: "Router swapPathHash does not match the configured settlement path",
        },
      });
    }

    const quote = await quoteAuthorizedRequest(
      this.publicClient,
      prepared,
      requestId,
      "tx-plan",
      block.number ?? undefined,
    );
    this.assertEconomicChecks(prepared.canonicalRequest, quote, capabilities, requestId);

    const maxUsdcIn = await this.quoteMaxUsdcIn(quote.totalFeeWei, requestId);
    const snapshot = buildTxPlanSnapshot({
      block,
      maxUsdcIn,
      nowMs: this.now(),
      prepared,
      preflight,
      quote,
      requestId,
      routerAddress,
      swapPath: this.settlementQuoteConfig.swapPath,
    });

    try {
      const result = await operationRepository.createIdempotentOperation(
        {
          id: randomUUID(),
          kind: "tx-plan",
          channelId: capabilities.channelId,
          fundingMode: "router",
          attributionMode: claimToMode(prepared.canonicalRequest.attributionModeClaim),
          gasSponsor: UNKNOWN_GAS_SPONSOR,
          feeSponsor: capabilities.channelId,
          settlementPayer: null,
          status: "planned",
          finalityStatus: "pending",
          idempotencyKey,
          requestHash: prepared.requestHash,
          bodyHash: computeTxPlanBodyHash(prepared.requestHash, prepared.payloadHash),
          txHash: null,
          observedBlockNumber: null,
          policyRevision: prepared.canonicalRequest.policyRevision,
          maxTotalFeeWei: prepared.canonicalRequest.maxTotalFeeWei,
          quotedTotalFeeWei: quote.totalFeeWei.toString(),
          maxUsdcIn,
          errorCode: null,
        },
        {
          eventSource: "tx-plan.planned",
          eventDetailJson: snapshot as unknown as Record<string, unknown>,
        },
      );

      return this.buildResponse({
        operationId: result.operation.id,
        prepared,
        requestId,
        snapshot: result.created ? snapshot : await this.loadSnapshot(result.operation.id),
        storedOperation: result.operation,
      });
    } catch (error) {
      if (error instanceof IdempotencyConflictError) {
        throw error;
      }

      throw error;
    }
  }

  private async replayExistingPlan(
    operation: Awaited<ReturnType<ChannelApiOperationRepository["findOperationByIdempotency"]>> extends infer T
      ? Exclude<T, null>
      : never,
    parsedBody: QuoteRequestBody,
    requestId: string,
  ): Promise<TxPlanResponse> {
    const prepared = prepareQuoteRequest(this.options.config, parsedBody, {
      channelId: getAddress(operation.channelId) as HexAddress,
      policyRevision: operation.policyRevision,
    });
    const bodyHash = computeTxPlanBodyHash(prepared.requestHash, prepared.payloadHash);
    if (bodyHash !== operation.bodyHash) {
      throw new IdempotencyConflictError(operation.id, operation.idempotencyKey ?? "");
    }

    return this.buildResponse({
      operationId: operation.id,
      prepared,
      requestId,
      snapshot: await this.loadSnapshot(operation.id),
      storedOperation: operation,
    });
  }

  private async getLiveBlock(requestId: string): Promise<TxPlanLiveBlock> {
    try {
      return await this.publicClient!.getBlock();
    } catch (error) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "rpc",
          detail: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  private async loadPreflight(
    channelId: HexAddress,
    policyPlugin: HexAddress,
    routerAddress: HexAddress,
    payerAddress: HexAddress,
    blockNumber: BlockNumber | null,
    requestId: string,
  ): Promise<RouterPreflight> {
    if (blockNumber === null) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: { dependency: "rpc", detail: "Live block number is unavailable" },
      });
    }

    const results = (await this.publicClient!.multicall({
      allowFailure: true,
      blockNumber,
      contracts: [
        {
          address: this.accessControlsAddress!,
          abi: ETSAccessControlsABI,
          functionName: "isChannelLocked",
          args: [channelId],
        },
        {
          address: channelId,
          abi: ETSChannelABI,
          functionName: "paused",
        },
        {
          address: policyPlugin,
          abi: IChannelApiPolicyABI,
          functionName: "isRouterSubmitter",
          args: [channelId, routerAddress],
        },
        {
          address: policyPlugin,
          abi: IChannelApiPolicyABI,
          functionName: "routerSubmitterValidUntil",
          args: [channelId, routerAddress],
        },
        {
          address: policyPlugin,
          abi: IChannelApiPolicyABI,
          functionName: "isRouterSubmitterEmergencyDisabled",
          args: [channelId, routerAddress],
        },
        {
          address: routerAddress,
          abi: ChannelApiSettlementRouterABI,
          functionName: "paused",
        },
        {
          address: routerAddress,
          abi: ChannelApiSettlementRouterABI,
          functionName: "currentNonce",
          args: [payerAddress],
        },
        {
          address: routerAddress,
          abi: ChannelApiSettlementRouterABI,
          functionName: "USDC",
        },
        {
          address: routerAddress,
          abi: ChannelApiSettlementRouterABI,
          functionName: "WETH",
        },
        {
          address: routerAddress,
          abi: ChannelApiSettlementRouterABI,
          functionName: "SWAP_PATH_HASH",
        },
      ] as const,
    })) as readonly [
      MulticallResult<boolean>,
      MulticallResult<boolean>,
      MulticallResult<boolean>,
      MulticallResult<bigint>,
      MulticallResult<boolean>,
      MulticallResult<boolean>,
      MulticallResult<bigint>,
      MulticallResult<HexAddress>,
      MulticallResult<HexAddress>,
      MulticallResult<Hex32>,
    ];

    return {
      channelLocked: requireMulticallResult(results[0], requestId, "isChannelLocked"),
      channelPaused: requireMulticallResult(results[1], requestId, "channel.paused"),
      routerAuthorized: requireMulticallResult(results[2], requestId, "policy.isRouterSubmitter"),
      routerSubmitterValidUntil: requireMulticallResult(results[3], requestId, "policy.routerSubmitterValidUntil"),
      routerSubmitterDisabled: requireMulticallResult(
        results[4],
        requestId,
        "policy.isRouterSubmitterEmergencyDisabled",
      ),
      routerPaused: requireMulticallResult(results[5], requestId, "router.paused"),
      payerNonce: requireMulticallResult(results[6], requestId, "router.currentNonce"),
      routerUsdc: getAddress(requireMulticallResult(results[7], requestId, "router.USDC")) as HexAddress,
      routerWeth: getAddress(requireMulticallResult(results[8], requestId, "router.WETH")) as HexAddress,
      routerSwapPathHash: requireMulticallResult(results[9], requestId, "router.SWAP_PATH_HASH"),
    };
  }

  private assertStaticRouteChecks(
    request: AuthorizedTagRequest,
    body: QuoteRequestBody,
    capabilities: ChannelCapabilities,
    requestId: string,
  ): void {
    if (request.action !== APPLY_ACTION) {
      recordChannelApiRouterIntentReject("action_disabled");
      throwChannelApiError({ code: "ACTION_DISABLED", requestId });
    }
    if (!this.options.config.features.routerEnabled) {
      recordChannelApiRouterIntentReject("funding_mode_disabled");
      throwChannelApiError({ code: "FUNDING_MODE_DISABLED", requestId });
    }
    if (this.options.config.features.writeFrozen) {
      recordChannelApiRouterIntentReject("action_disabled");
      throwChannelApiError({ code: "ACTION_DISABLED", requestId });
    }
    if (!capabilities.apiEnabled) {
      recordChannelApiRouterIntentReject("api_disabled");
      throwChannelApiError({ code: "API_DISABLED", requestId });
    }
    if (!capabilities.fundingModes.router.enabled) {
      recordChannelApiRouterIntentReject("funding_mode_disabled");
      throwChannelApiError({ code: "FUNDING_MODE_DISABLED", requestId });
    }

    const attributionMode = claimToMode(request.attributionModeClaim);
    if (attributionMode === "implicit-self") {
      recordChannelApiProvenanceFloorViolation();
      recordChannelApiRouterIntentReject("attribution_mode_disabled");
      throwChannelApiError({ code: "ATTRIBUTION_MODE_DISABLED", requestId });
    }
    if (!capabilities.attribution.accepted.includes(attributionMode)) {
      recordChannelApiProvenanceFloorViolation();
      recordChannelApiRouterIntentReject("attribution_mode_disabled");
      throwChannelApiError({ code: "ATTRIBUTION_MODE_DISABLED", requestId });
    }

    const tagCount = body.payload.inputs.reduce((count, input) => count + input.tagStrings.length, 0);
    if (
      body.payload.inputs.length > capabilities.limits.maxRecordsPerRequest ||
      tagCount > capabilities.limits.maxTagsPerRequest ||
      body.payload.inputs.some((input) => input.tagStrings.length > capabilities.limits.maxTagsPerRecord)
    ) {
      recordChannelApiRouterIntentReject("request_size_exceeded");
      throwChannelApiError({ code: "REQUEST_SIZE_EXCEEDED", requestId });
    }

    // Target data is bound before the quote and before any signature template
    // is issued (spec §9/§10).
    assertTargetDataPreflight(body.payload, requestId);
  }

  private assertLivePreflight(
    preflight: RouterPreflight,
    capabilities: ChannelCapabilities,
    request: AuthorizedTagRequest,
    block: TxPlanLiveBlock,
    requestId: string,
  ): void {
    if (preflight.channelLocked || preflight.channelPaused) {
      recordChannelApiRouterIntentReject("channel_paused");
      throwChannelApiError({ code: "CHANNEL_PAUSED", requestId });
    }
    if (preflight.routerPaused) {
      recordChannelApiRouterIntentReject("router_paused");
      throwChannelApiError({ code: "ROUTER_PAUSED", requestId });
    }
    if (preflight.routerSubmitterDisabled || !preflight.routerAuthorized) {
      recordChannelApiRouterIntentReject("submitter_not_authorized");
      throwChannelApiError({
        code: "SUBMITTER_NOT_AUTHORIZED",
        requestId,
        reason: { submitter: capabilities.fundingModes.router.routerAddress },
      });
    }

    const currentTimestamp = block.timestamp;
    if (preflight.routerSubmitterValidUntil > 0n && preflight.routerSubmitterValidUntil < currentTimestamp) {
      recordChannelApiRouterIntentReject("submitter_expired");
      throwChannelApiError({
        code: "SUBMITTER_EXPIRED",
        requestId,
        reason: {
          submitter: capabilities.fundingModes.router.routerAddress,
          validUntil: preflight.routerSubmitterValidUntil.toString(),
          currentTimestamp: currentTimestamp.toString(),
        },
      });
    }
    if (BigInt(request.deadline) < currentTimestamp) {
      recordChannelApiRouterIntentReject("signature_expired");
      throwChannelApiError({
        code: "SIGNATURE_EXPIRED",
        requestId,
        reason: {
          deadline: request.deadline,
          currentTimestamp: currentTimestamp.toString(),
        },
      });
    }
  }

  private assertEconomicChecks(
    request: AuthorizedTagRequest,
    quote: AuthorizedTagQuote,
    capabilities: ChannelCapabilities,
    requestId: string,
  ): void {
    if (quote.totalFeeWei > BigInt(request.maxTotalFeeWei)) {
      recordChannelApiRouterIntentReject("fee_ceiling_exceeded");
      throwChannelApiError({ code: "FEE_CEILING_EXCEEDED", requestId });
    }
    if (quote.totalFeeWei > BigInt(capabilities.risk.maxFeePerRequestWei)) {
      recordChannelApiRouterIntentReject("fee_ceiling_exceeded");
      throwChannelApiError({ code: "FEE_CEILING_EXCEEDED", requestId });
    }

    const spendCap = BigInt(capabilities.risk.spendCapPerWindowWei);
    if (spendCap > 0n && quote.totalFeeWei + BigInt(capabilities.risk.spentInWindowWei) > spendCap) {
      recordChannelApiRouterIntentReject("spend_cap_exceeded");
      throwChannelApiError({ code: "SPEND_CAP_EXCEEDED", requestId });
    }
  }

  private async quoteMaxUsdcIn(totalFeeWei: bigint, requestId: string): Promise<string> {
    if (totalFeeWei === 0n) {
      return "0";
    }

    const data = encodeFunctionData({
      abi: QUOTER_V2_ABI,
      functionName: "quoteExactOutput",
      args: [this.settlementQuoteConfig!.swapPath, totalFeeWei],
    });

    try {
      const response = await this.publicClient!.call({
        to: this.settlementQuoteConfig!.quoterV2Address,
        data,
      });

      const decoded = decodeFunctionResult({
        abi: QUOTER_V2_ABI,
        functionName: "quoteExactOutput",
        data: response.data ?? "0x",
      }) as readonly [bigint, readonly bigint[], readonly number[], bigint];

      const slippageBps = BigInt(selectUsdcSlippageBps(this.options.config));
      return applySlippage(decoded[0], slippageBps).toString();
    } catch (error) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "uniswap_quoter_v2",
          detail: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  private async loadSnapshot(operationId: string): Promise<TxPlanSnapshot> {
    const events = await this.getOperationRepository().listOperationEvents(operationId);
    const snapshot = findTxPlanSnapshot(events);
    if (!snapshot) {
      throw new ChannelApiOperationInvariantError(`Missing tx-plan snapshot for operation ${operationId}`);
    }

    return snapshot;
  }

  private buildResponse(input: {
    requestId: string;
    operationId: string;
    prepared: ReturnType<typeof prepareQuoteRequest>;
    storedOperation: {
      requestHash: string;
      policyRevision: string;
      maxUsdcIn: string | null;
      quotedTotalFeeWei: string;
    };
    snapshot: TxPlanSnapshot;
  }): TxPlanResponse {
    const maxUsdcIn = input.storedOperation.maxUsdcIn;
    if (!maxUsdcIn) {
      throw new ChannelApiOperationInvariantError(`Missing maxUsdcIn for tx-plan operation ${input.operationId}`);
    }
    if (input.snapshot.quote.totalFeeWei !== input.storedOperation.quotedTotalFeeWei) {
      throw new ChannelApiOperationInvariantError(`Quote snapshot mismatch for tx-plan operation ${input.operationId}`);
    }
    const swapPath = this.resolveSnapshotSwapPath(input.snapshot, input.requestId);
    const swapPathHash = input.snapshot.router.swapPathHash as Hex32;

    return txPlanResponseSchema.parse({
      requestId: input.requestId,
      operationId: input.operationId,
      status: "planned",
      request: input.prepared.canonicalRequest,
      payload: input.prepared.parsedBody.payload,
      requestHash: input.storedOperation.requestHash,
      policyRevision: input.storedOperation.policyRevision,
      quoteExpiresAt: input.snapshot.quoteExpiresAt,
      planExpiresAt: input.snapshot.planExpiresAt,
      quote: {
        ...input.snapshot.quote,
        maxTotalFeeWei: input.prepared.canonicalRequest.maxTotalFeeWei,
      },
      router: {
        address: input.snapshot.router.address,
        usdc: input.snapshot.router.usdc,
        weth: input.snapshot.router.weth,
        swapVenue: "uniswap-v3-exact-output",
        swapPath,
        swapPathHash,
      },
      payerIntentTemplate: {
        version: 1,
        payer: input.snapshot.payerIntent.payer,
        channel: input.prepared.canonicalRequest.channel,
        requestHash: input.storedOperation.requestHash,
        swapPathHash,
        maxUsdcIn,
        policyRevision: input.storedOperation.policyRevision,
        deadline: input.prepared.canonicalRequest.deadline,
        nonce: input.snapshot.payerIntent.nonce,
        chainId: input.prepared.canonicalRequest.chainId,
      },
      usdcAuthorizationTemplate: {
        to: input.snapshot.router.address,
        value: maxUsdcIn,
        validAfter: input.snapshot.usdcAuthorization.validAfter,
        validBefore: input.snapshot.usdcAuthorization.validBefore,
        nonce: input.snapshot.usdcAuthorization.nonce,
      },
      requestSignatureTemplate: buildRequestSignatureTemplate(input.prepared.canonicalRequest),
    });
  }

  private resolveSnapshotSwapPath(snapshot: TxPlanSnapshot, requestId: string): Hex {
    const swapPath = snapshot.router.swapPath ?? this.settlementQuoteConfig?.swapPath;
    if (!swapPath) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "router_quote",
          detail: "Tx-plan snapshot does not include router swapPath",
        },
      });
    }

    const swapPathHash = snapshot.router.swapPathHash as Hex32;
    const computedHash = keccak256(swapPath as Hex);
    if (computedHash.toLowerCase() !== swapPathHash.toLowerCase()) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "router_quote",
          detail: "Tx-plan snapshot swapPath does not match swapPathHash",
        },
      });
    }

    return swapPath as Hex;
  }

  private getOperationRepository(): ChannelApiOperationRepository {
    this.operationRepository ??= new DrizzleChannelApiOperationRepository();
    return this.operationRepository;
  }
}

function buildTxPlanSnapshot(input: {
  block: TxPlanLiveBlock;
  maxUsdcIn: string;
  nowMs: number;
  prepared: ReturnType<typeof prepareQuoteRequest>;
  preflight: RouterPreflight;
  quote: AuthorizedTagQuote;
  requestId: string;
  routerAddress: HexAddress;
  swapPath: Hex;
}): TxPlanSnapshot {
  const quoteExpiresAt = new Date(input.nowMs + QUOTE_TTL_MS).toISOString();
  const planExpiryTimestamp = BigInt(input.prepared.canonicalRequest.deadline) + PLAN_EXPIRY_GRACE_WINDOW_SECONDS;

  return {
    requestId: input.requestId,
    quoteExpiresAt,
    planExpiresAt: new Date(Number(planExpiryTimestamp) * 1000).toISOString(),
    quote: {
      protocolFeeWei: input.quote.protocolFeeWei.toString(),
      pluginFeeWei: input.quote.pluginFeeWei.toString(),
      totalFeeWei: input.quote.totalFeeWei.toString(),
      tagCount: Number(input.quote.totalTags),
      recordCount: Number(input.quote.recordCount),
    },
    router: {
      address: input.routerAddress,
      usdc: input.preflight.routerUsdc,
      weth: input.preflight.routerWeth,
      swapPath: input.swapPath,
      swapPathHash: input.preflight.routerSwapPathHash,
    },
    payerIntent: {
      payer: input.prepared.canonicalRequest.tagger,
      nonce: input.preflight.payerNonce.toString(),
    },
    usdcAuthorization: {
      validAfter: Number(input.block.timestamp),
      validBefore: Number(planExpiryTimestamp),
      nonce: toHex32(randomBytes(32)),
    },
  };
}

function buildRequestSignatureTemplate(request: AuthorizedTagRequest) {
  return {
    domain: {
      name: "ETSChannel",
      version: "1",
      chainId: request.chainId,
      verifyingContract: request.channel,
    },
    types: {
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
    },
    message: {
      requestVersion: request.requestVersion,
      channel: request.channel,
      action: request.action,
      attributionModeClaim: request.attributionModeClaim,
      tagger: request.tagger,
      inputsHash: request.inputsHash,
      maxTotalFeeWei: request.maxTotalFeeWei,
      deadline: request.deadline,
      chainId: request.chainId,
      clientRequestId: normalizeClientRequestId(request.clientRequestId),
      policyRevision: request.policyRevision,
    },
  };
}

function computeTxPlanBodyHash(requestHash: Hex, payloadHash: Hex): Hex {
  return keccak256(toBytes(JSON.stringify([requestHash, payloadHash])));
}

function claimToMode(claim: AuthorizedTagRequest["attributionModeClaim"]): AttributionMode {
  if (claim === 1) return "delegated";
  if (claim === 2) return "self";
  if (claim === 3) return "implicit-self";
  return "asserted";
}

function requireMulticallResult<T>(result: MulticallResult<T>, requestId: string, dependency: string): T {
  if (result.status === "success") {
    return result.result;
  }

  throwChannelApiError({
    code: "UPSTREAM_UNAVAILABLE",
    requestId,
    reason: {
      dependency,
      detail: result.error instanceof Error ? result.error.message : String(result.error),
    },
  });
}

function selectUsdcSlippageBps(config: ChannelApiConfig): number {
  return config.blockchain.chainId === 8453
    ? config.router.usdcSlippageBpsBaseMainnet
    : config.router.usdcSlippageBpsBaseSepolia;
}

function applySlippage(amountIn: bigint, slippageBps: bigint): bigint {
  const numerator = amountIn * (MAX_BPS + slippageBps);
  const quotient = numerator / MAX_BPS;
  return numerator % MAX_BPS === 0n ? quotient : quotient + 1n;
}

function normalizeOptionalAddress(value: string | undefined): HexAddress | undefined {
  if (!value) return undefined;
  return getAddress(value) as HexAddress;
}

function normalizeOptionalHex32(value: string | undefined): Hex32 | undefined {
  if (!value) return undefined;
  return value as Hex32;
}

function getDefaultAccessControlsAddress(config: ChannelApiConfig): HexAddress | undefined {
  const fallbackEnvironment =
    config.blockchain.chainId === 8453
      ? "production"
      : config.blockchain.chainId === 84532
        ? "baseSepolia"
        : "baseSepolia";
  const addresses = getContractAddresses(config.runtime.environment) ?? getContractAddresses(fallbackEnvironment);
  const value = process.env.CHANNEL_API_ACCESS_CONTROLS_ADDRESS ?? addresses?.accessControls;
  return value ? (getAddress(value) as HexAddress) : undefined;
}

function getDefaultSettlementQuoteConfig(config: ChannelApiConfig): SettlementQuoteConfig | undefined {
  const deploymentSettlement = getChannelApiSettlementConfig(config.blockchain.chainId);
  const quoterV2Address =
    normalizeOptionalAddress(process.env.CHANNEL_API_UNISWAP_V3_QUOTER_V2_ADDRESS) ??
    (config.blockchain.chainId === 8453
      ? BASE_MAINNET_QUOTER_V2
      : config.blockchain.chainId === 84532
        ? BASE_SEPOLIA_QUOTER_V2
        : undefined);
  const swapPath = ((process.env.CHANNEL_API_SETTLEMENT_SWAP_PATH as Hex | undefined) ??
    deploymentSettlement?.swapPath) as Hex | undefined;
  const swapPathHash =
    normalizeOptionalHex32(process.env.CHANNEL_API_SETTLEMENT_SWAP_PATH_HASH) ??
    (deploymentSettlement?.swapPathHash as Hex32 | undefined) ??
    (swapPath ? (keccak256(swapPath) as Hex32) : undefined);

  if (!quoterV2Address || !swapPath || !swapPathHash) {
    return undefined;
  }

  return { quoterV2Address, swapPath, swapPathHash };
}

function getDefaultWethAddress(chainId: number): HexAddress {
  const settlement = getChannelApiSettlementConfig(chainId);
  const weth = settlement?.weth9 ?? "0x4200000000000000000000000000000000000006";
  return getAddress(weth) as HexAddress;
}

function toHex32(bytes: Uint8Array): Hex32 {
  return `0x${Buffer.from(bytes).toString("hex")}` as Hex32;
}
