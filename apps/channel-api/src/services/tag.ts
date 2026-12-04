import { randomUUID } from "node:crypto";
import {
  APPLY_ACTION,
  type AttributionMode,
  type AuthorizedTagRequest,
  type ChannelApiErrorCode,
  type Delegation,
  type HexAddress,
  type TagRequestBody,
  type TagResponse,
  assertAttributionModeClaim,
  hashAuthorizedTagRequest,
  hashDelegation,
  hashExtendedTagExecutionPayload,
  isChannelApiErrorException,
  mapContractErrorToChannelApiError,
  normalizeClientRequestId,
  tagRequestBodySchema,
  tagResponseSchema,
  throwChannelApiError,
  toAuthorizedTagRequestTypedData,
  verifyDelegationSignature,
  verifyRequestDeadline,
} from "@ethereum-tag-service/channel-api-types";
import {
  ETSAccessControlsABI,
  ETSChannelABI,
  ETSCoreABI,
  IChannelApiPolicyABI,
} from "@ethereum-tag-service/contracts/abis";
import { getContractAddresses } from "@ethereum-tag-service/contracts/deployments";
import {
  http,
  HttpRequestError,
  SocketClosedError,
  TimeoutError,
  WaitForTransactionReceiptTimeoutError,
  createPublicClient,
  encodeFunctionData,
  getAddress,
  isAddressEqual,
  keccak256,
  parseEventLogs,
  recoverTypedDataAddress,
  toBytes,
} from "viem";
import type { Hex, PublicClient } from "viem";
import { base, baseSepolia } from "viem/chains";
import { type NonceManager, type NonceManagerSource, createNonceManager } from "viem/nonce";
import type { ChannelApiConfig } from "../config/index.js";
import type { ChannelApiOperationRecord } from "../db/schema.js";
import { getChannelApiComponentLogger } from "../logging/logger.js";
import {
  recordChannelApiAttributionResolved,
  recordChannelApiDelegationReject,
  recordChannelApiOnchainRevert,
  recordChannelApiProvenanceFloorViolation,
  recordChannelApiStalePlanReject,
  recordChannelApiSubmissionUnknown,
  recordChannelApiTagFailure,
} from "../observability/metrics.js";
import {
  type ChannelApiOperationRepository,
  DrizzleChannelApiOperationRepository,
  IdempotencyConflictError,
} from "../repositories/operations.js";
import { getSafeSubmitterSignerMessage } from "../signers/errors.js";
import { createSubmitterSigner } from "../signers/factory.js";
import type { SubmitterSigner } from "../signers/types.js";
import type { ChannelApiCapabilitiesService } from "./capabilities.js";
import { hasDelegationSignature } from "./delegationSentinel.js";
import { assertTargetDataPreflight } from "./planning/quoteRequest.js";

const CONFIRMATION_BUDGET_MS = 8_000;
const ZERO_ADDRESS = `0x${"0".repeat(40)}` as HexAddress;
const ZERO_HASH = `0x${"0".repeat(64)}` as Hex;
const AUTHORIZED_APPLY_TAGS_ABI = [resolveAuthorizedApplyTagsAbi()] as const;
const tagServiceLogger = getChannelApiComponentLogger("tag-service");

interface TagQuote {
  protocolFeeWei: bigint;
  pluginFeeWei: bigint;
  totalFeeWei: bigint;
  totalTags: bigint | number;
}

interface TagReceipt {
  blockHash: Hex | null;
  blockNumber: bigint;
  logs: readonly unknown[];
  status: string;
}

interface AuthorizationSnapshot {
  currentTimestamp: bigint;
  policyPlugin: HexAddress;
  requestConsumed: boolean;
  signerValidUntil: bigint;
  taggerEpoch: bigint;
}

interface ContractAuthorizationBundle {
  requestSignature: Hex;
  delegation: {
    version: 0 | 1;
    tagger: HexAddress;
    channel: HexAddress;
    validUntil: number;
    epoch: string;
    chainId: number;
  };
  delegationSignature: Hex;
}

interface ContractTagRequestBody extends Omit<TagRequestBody, "auth"> {
  auth: ContractAuthorizationBundle;
}

type MulticallResult<T> = { status: "success"; result: T } | { status: "failure"; error: unknown };
type SubmissionFailureStage = "submit" | "submit_pre_send";
type PublicTagClient = Pick<
  PublicClient,
  | "estimateContractGas"
  | "estimateFeesPerGas"
  | "getBlockNumber"
  | "getTransactionCount"
  | "getTransactionReceipt"
  | "multicall"
  | "readContract"
  | "sendRawTransaction"
  | "waitForTransactionReceipt"
> & {
  // Structurally narrowed from PublicClient["getBlock"]: the service only
  // reads the live block timestamp, and viem's chain-bound clients (base /
  // baseSepolia carry OP-stack formatters whose blocks include deposit
  // transactions) are not assignable to the chain-agnostic PublicClient
  // getBlock signature.
  getBlock(): Promise<{ timestamp: bigint }>;
};

/**
 * Nonce source that reads the chain via the PublicTagClient.getTransactionCount
 * method directly, rather than viem's jsonRpc() source which dispatches
 * `eth_getTransactionCount` through the viem getTransactionCount action via
 * the client's transport. Our test mocks implement getTransactionCount as a
 * method but don't carry the full viem request plumbing the action expects,
 * so this source preserves test compatibility while production still hits
 * the chain.
 */
const publicTagClientNonceSource: NonceManagerSource = {
  async get({ address, client }) {
    return (client as unknown as PublicTagClient).getTransactionCount({
      address,
      blockTag: "pending",
    });
  },
  set() {},
};

export interface ChannelApiTagServiceResult {
  statusCode: 200 | 202;
  body: TagResponse;
}

export interface ChannelApiTagService {
  submitTag(
    channelRef: string,
    body: unknown,
    requestId: string,
    idempotencyKey: string,
  ): Promise<ChannelApiTagServiceResult>;
}

export interface ChannelApiTagServiceOptions {
  config: ChannelApiConfig;
  capabilitiesService: ChannelApiCapabilitiesService;
  operationRepository?: ChannelApiOperationRepository;
  publicClient?: PublicTagClient;
  submitterSigner?: SubmitterSigner;
  /**
   * Optional override for tests. The default is a per-instance
   * createNonceManager({ source: publicTagClientNonceSource }) — see the
   * publicTagClientNonceSource definition for why we don't use viem's
   * jsonRpc() source (test-mock compatibility), and submitAuthorizedRequest
   * for how it's consumed (replaces the per-request getTransactionCount
   * pattern that was dropping concurrent submissions).
   */
  nonceManager?: NonceManager;
}

export class DefaultChannelApiTagService implements ChannelApiTagService {
  private readonly publicClient?: PublicTagClient;
  private readonly accessControlsAddress?: HexAddress;
  // Not readonly: resetSubmitterNonceManager replaces this with a fresh
  // instance when we need to discard the LRU "last-issued" memory. viem's
  // own reset() only clears deltaMap + promiseMap, not nonceMap, so
  // recreating the whole manager is the only way to force the next consume
  // to re-read chain unconditionally.
  private nonceManager: NonceManager;
  private operationRepository?: ChannelApiOperationRepository;
  private submitterSigner?: SubmitterSigner;

  constructor(private readonly options: ChannelApiTagServiceOptions) {
    this.operationRepository = options.operationRepository;
    this.publicClient =
      options.publicClient ??
      (options.config.blockchain.rpcUrl
        ? createPublicClient({
            // Bind chain so viem knows multicall3 / contract config for the target chain.
            // Local Anvil forks of Base Sepolia keep chainId 84532, so baseSepolia's
            // multicall address (canonical multicall3 at 0xcA11bde0...) applies.
            // Mirrors the binding in capabilities.ts; absence here broke tag.submit
            // with "client chain not configured. multicallAddress is required."
            chain: options.config.blockchain.chainId === 8453 ? base : baseSepolia,
            transport: http(options.config.blockchain.rpcUrl, {
              timeout: options.config.thresholds.readyzMaxRpcLatencyMs,
            }),
          })
        : undefined);
    this.submitterSigner = options.submitterSigner;
    this.accessControlsAddress = getDefaultAccessControlsAddress(options.config);
    // Per-instance nonce manager so concurrent /tag submissions share a single
    // chain getTransactionCount fetch but each receive a unique incrementing
    // nonce. Replaces the per-request RPC pending-nonce read that caused
    // SUBMITTER_NONCE_CONFLICT under burst load (Scenario B in the 2026-05-18
    // stress test dropped 60-75% of concurrent sponsored writes).
    this.nonceManager = options.nonceManager ?? createNonceManager({ source: publicTagClientNonceSource });
  }

  async submitTag(
    channelRef: string,
    body: unknown,
    requestId: string,
    idempotencyKey: string,
  ): Promise<ChannelApiTagServiceResult> {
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

    const parsed = this.parseRequest(body, requestId);
    const capabilities = await this.options.capabilitiesService.getCapabilities(channelRef, requestId);
    const submitterAddress = await this.getSubmitterAddress(requestId);

    this.assertStaticRouteChecks(parsed, capabilities, requestId);
    const canonicalBody = canonicalizeTagRequestBody(parsed, capabilities.channelId, capabilities.policyRevision);

    const quote = await this.quoteRequest(capabilities.channelId, canonicalBody, requestId);
    const requestHash = hashAuthorizedTagRequest(canonicalBody.request);
    const recoveredSigner = await this.recoverRequestSigner(
      canonicalBody.request,
      canonicalBody.auth.requestSignature,
      requestId,
    );
    const authSnapshot = await this.loadAuthorizationSnapshot(
      capabilities,
      canonicalBody.request,
      requestHash,
      recoveredSigner,
      requestId,
    );
    const attributionMode = await this.resolveAttributionMode(canonicalBody, authSnapshot, recoveredSigner, requestId);
    recordChannelApiAttributionResolved(attributionMode);

    if (!capabilities.attribution.accepted.includes(attributionMode)) {
      recordChannelApiProvenanceFloorViolation();
      throwChannelApiError({ code: "ATTRIBUTION_MODE_DISABLED", requestId });
    }

    this.assertEconomicChecks(canonicalBody.request, quote, capabilities, requestId);

    const bodyHash = computeBodyHash(
      requestHash,
      hashExtendedTagExecutionPayload(canonicalBody.payload),
      canonicalBody.auth.requestSignature,
      canonicalBody.auth.delegation
        ? hashDelegation(authSnapshot.policyPlugin, canonicalBody.auth.delegation)
        : ZERO_HASH,
      canonicalBody.auth.delegationSignature ?? "0x",
    );

    const created = await this.createOperation({
      attributionMode,
      bodyHash,
      capabilities,
      idempotencyKey,
      quote,
      request: canonicalBody.request,
      requestHash,
      requestId,
      submitterAddress,
    });

    if (!created.created) {
      return this.replayExistingOperation(created.operation, canonicalBody.request.tagger, quote, requestId);
    }

    await this.getOperationRepository().transitionOperation(created.operation.id, {
      toStatus: "authorized",
      source: "tag.authorized",
    });

    const txHash = await this.submitAuthorizedRequest(
      created.operation.id,
      capabilities.channelId,
      canonicalBody,
      submitterAddress,
      requestId,
    );

    await this.getOperationRepository().transitionOperation(created.operation.id, {
      toStatus: "submitted",
      source: "tag.submitted",
      txHash,
    });

    const receipt = await this.waitForReceipt(txHash, created.operation.id, requestId);
    if (!receipt) {
      return buildTagServiceResult({
        attributionMode,
        channelId: capabilities.channelId,
        feeSponsor: capabilities.channelId,
        gasSponsor: submitterAddress,
        maxTotalFeeWei: canonicalBody.request.maxTotalFeeWei,
        operationId: created.operation.id,
        quote,
        requestId,
        responseStatus: "submitted",
        tagger: canonicalBody.request.tagger,
        txHash,
      });
    }

    if (receipt.status !== "success") {
      recordChannelApiOnchainRevert("receipt_reverted", "sponsored");
      await this.failOperation(created.operation.id, "ONCHAIN_REVERT", "tag.receipt_reverted", txHash);
      throwChannelApiError({ code: "ONCHAIN_REVERT", operationId: created.operation.id, requestId });
    }

    await this.getOperationRepository().transitionOperation(created.operation.id, {
      toStatus: "confirmed",
      source: "tag.confirmed",
      detailJson: {
        actor: "tag.confirmed",
        observedBlockHash: receipt.blockHash,
        txHash,
      },
      txHash,
      observedBlockNumber: receipt.blockNumber.toString(),
    });

    const confirmationDepth = await calculateConfirmationDepth(this.publicClient, receipt.blockNumber);
    const taggingRecordIds = parseTaggingRecordIds(receipt.logs);
    if (confirmationDepth >= capabilities.finality.confirmationDepth) {
      await this.getOperationRepository().transitionOperation(created.operation.id, {
        toStatus: "finalized",
        source: "tag.finalized",
        detailJson: {
          actor: "tag.finalized",
          confirmationDepth,
          observedBlockHash: receipt.blockHash,
          txHash,
        },
      });
      await this.getOperationRepository().transitionOperation(created.operation.id, {
        toStatus: "completed",
        source: "tag.completed",
        detailJson: {
          actor: "tag.completed",
          observedBlockHash: receipt.blockHash,
          txHash,
        },
      });

      return buildTagServiceResult({
        attributionMode,
        blockNumber: receipt.blockNumber,
        channelId: capabilities.channelId,
        confirmationDepth,
        feeSponsor: capabilities.channelId,
        gasSponsor: submitterAddress,
        maxTotalFeeWei: canonicalBody.request.maxTotalFeeWei,
        operationId: created.operation.id,
        quote,
        requestId,
        responseStatus: "completed",
        tagger: canonicalBody.request.tagger,
        taggingRecordIds,
        txHash,
      });
    }

    return buildTagServiceResult({
      attributionMode,
      blockNumber: receipt.blockNumber,
      channelId: capabilities.channelId,
      confirmationDepth,
      feeSponsor: capabilities.channelId,
      gasSponsor: submitterAddress,
      maxTotalFeeWei: canonicalBody.request.maxTotalFeeWei,
      operationId: created.operation.id,
      quote,
      requestId,
      responseStatus: "confirmed",
      tagger: canonicalBody.request.tagger,
      taggingRecordIds,
      txHash,
    });
  }

  private parseRequest(body: unknown, requestId: string): TagRequestBody {
    const parsed = tagRequestBodySchema.safeParse(body);
    if (parsed.success) return parsed.data;
    throwChannelApiError({ code: "BAD_REQUEST", requestId, reason: { issues: parsed.error.issues } });
  }

  private assertStaticRouteChecks(
    body: TagRequestBody,
    capabilities: Awaited<ReturnType<ChannelApiCapabilitiesService["getCapabilities"]>>,
    requestId: string,
  ): void {
    const modeClaim = claimToMode(body.request.attributionModeClaim);
    if (body.request.action !== APPLY_ACTION) throwChannelApiError({ code: "ACTION_DISABLED", requestId });
    if (modeClaim === "implicit-self") {
      recordChannelApiProvenanceFloorViolation();
      throwChannelApiError({ code: "ATTRIBUTION_MODE_DISABLED", requestId });
    }
    if (!this.options.config.features.sponsoredEnabled)
      throwChannelApiError({ code: "FUNDING_MODE_DISABLED", requestId });
    if (this.options.config.features.writeFrozen) throwChannelApiError({ code: "ACTION_DISABLED", requestId });
    if (!capabilities.apiEnabled) throwChannelApiError({ code: "API_DISABLED", requestId });
    if (!capabilities.fundingModes.sponsored.enabled)
      throwChannelApiError({ code: "FUNDING_MODE_DISABLED", requestId });
    if (!capabilities.attribution.accepted.includes(modeClaim)) {
      recordChannelApiProvenanceFloorViolation();
      throwChannelApiError({ code: "ATTRIBUTION_MODE_DISABLED", requestId });
    }
    if (!isAddressEqual(body.request.channel, capabilities.channelId))
      throwChannelApiError({ code: "SIGNATURE_INVALID", requestId });
    if (body.request.chainId !== this.options.config.blockchain.chainId)
      throwChannelApiError({ code: "SIGNATURE_INVALID", requestId });
    if (hashExtendedTagExecutionPayload(body.payload) !== body.request.inputsHash)
      throwChannelApiError({ code: "SIGNATURE_INVALID", requestId });
    if (BigInt(body.request.policyRevision) !== BigInt(capabilities.policyRevision)) {
      recordChannelApiStalePlanReject();
      throwChannelApiError({ code: "STALE_PLAN", requestId });
    }

    const totalTags = body.payload.inputs.reduce((count, input) => count + input.tagStrings.length, 0);
    if (
      body.payload.inputs.length > capabilities.limits.maxRecordsPerRequest ||
      totalTags > capabilities.limits.maxTagsPerRequest ||
      body.payload.inputs.some((input) => input.tagStrings.length > capabilities.limits.maxTagsPerRecord)
    ) {
      throwChannelApiError({ code: "REQUEST_SIZE_EXCEEDED", requestId });
    }

    // Target data is validated before the quote and before any signature
    // recovery (spec §9/§10); violations map onto the exact contract revert.
    assertTargetDataPreflight(body.payload, requestId);
  }

  private async quoteRequest(channelId: HexAddress, body: TagRequestBody, requestId: string): Promise<TagQuote> {
    try {
      return (await this.publicClient!.readContract({
        address: channelId,
        abi: ETSChannelABI,
        functionName: "quoteAuthorizedRequest",
        args: [body.request, body.payload],
      })) as TagQuote;
    } catch (error) {
      const mapped = mapContractErrorToChannelApiError(error, requestId, { reason: { route: "tag.quote", channelId } });
      if (mapped) throwChannelApiError(mapped);
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "quote_contract",
          channelId,
          detail: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  private async loadAuthorizationSnapshot(
    capabilities: Awaited<ReturnType<ChannelApiCapabilitiesService["getCapabilities"]>>,
    request: AuthorizedTagRequest,
    requestHash: Hex,
    recoveredSigner: HexAddress,
    requestId: string,
  ): Promise<AuthorizationSnapshot> {
    const block = await this.publicClient!.getBlock();
    const results = (await this.publicClient!.multicall({
      allowFailure: true,
      contracts: [
        { address: capabilities.channelId, abi: ETSChannelABI, functionName: "isPaused" },
        {
          address: this.accessControlsAddress!,
          abi: ETSAccessControlsABI,
          functionName: "isChannelLocked",
          args: [capabilities.channelId],
        },
        {
          address: capabilities.onchain.policyPlugin,
          abi: IChannelApiPolicyABI,
          functionName: "isRequestHashConsumed",
          args: [capabilities.channelId, requestHash],
        },
        {
          address: capabilities.onchain.policyPlugin,
          abi: IChannelApiPolicyABI,
          functionName: "signerValidUntil",
          args: [capabilities.channelId, recoveredSigner],
        },
        {
          address: capabilities.onchain.policyPlugin,
          abi: IChannelApiPolicyABI,
          functionName: "taggerEpoch",
          args: [request.tagger],
        },
      ] as const,
    })) as readonly [
      MulticallResult<boolean>,
      MulticallResult<boolean>,
      MulticallResult<boolean>,
      MulticallResult<bigint>,
      MulticallResult<bigint>,
    ];

    const paused = requireMulticallResult(results[0], requestId);
    const locked = requireMulticallResult(results[1], requestId);
    if (paused || locked) throwChannelApiError({ code: "CHANNEL_PAUSED", requestId });

    return {
      currentTimestamp: block.timestamp,
      policyPlugin: capabilities.onchain.policyPlugin,
      requestConsumed: requireMulticallResult(results[2], requestId),
      signerValidUntil: requireMulticallResult(results[3], requestId),
      taggerEpoch: requireMulticallResult(results[4], requestId),
    };
  }

  private async resolveAttributionMode(
    body: TagRequestBody,
    snapshot: AuthorizationSnapshot,
    recoveredSigner: HexAddress,
    requestId: string,
  ): Promise<AttributionMode> {
    verifyRequestDeadline(body.request, snapshot.currentTimestamp, requestId);
    if (snapshot.requestConsumed) throwChannelApiError({ code: "SIGNATURE_REPLAYED", requestId });

    if (isAddressEqual(recoveredSigner, body.request.tagger)) {
      assertAttributionModeClaim(body.request, "self", requestId);
      return "self";
    }

    if (snapshot.signerValidUntil === 0n) throwChannelApiError({ code: "SIGNER_NOT_AUTHORIZED", requestId });
    if (snapshot.signerValidUntil < snapshot.currentTimestamp)
      throwChannelApiError({ code: "SIGNER_EXPIRED", requestId });

    let resolved: AttributionMode = "asserted";
    if (hasDelegationSignature(body.auth.delegationSignature)) {
      this.assertDelegationShape(body.request, body.auth.delegation, snapshot, requestId);
      const valid = await verifyDelegationSignature(
        snapshot.policyPlugin,
        body.auth.delegation!,
        body.auth.delegationSignature,
        body.request.tagger,
        requestId,
      );
      if (!valid) {
        recordChannelApiDelegationReject("invalid_signature");
        throwChannelApiError({ code: "DELEGATION_INVALID", requestId });
      }
      resolved = "delegated";
    }

    assertAttributionModeClaim(body.request, resolved, requestId);
    return resolved;
  }

  private assertDelegationShape(
    request: AuthorizedTagRequest,
    delegation: Delegation | undefined,
    snapshot: AuthorizationSnapshot,
    requestId: string,
  ): void {
    if (!delegation) {
      recordChannelApiDelegationReject("missing");
      throwChannelApiError({ code: "DELEGATION_INVALID", requestId });
    }
    if (!isAddressEqual(delegation.tagger, request.tagger) || !isAddressEqual(delegation.channel, request.channel)) {
      recordChannelApiDelegationReject("subject_mismatch");
      throwChannelApiError({ code: "DELEGATION_INVALID", requestId });
    }
    if (delegation.chainId !== request.chainId) {
      recordChannelApiDelegationReject("chain_mismatch");
      throwChannelApiError({ code: "DELEGATION_INVALID", requestId });
    }
    if (BigInt(delegation.validUntil) < snapshot.currentTimestamp) {
      recordChannelApiDelegationReject("expired");
      throwChannelApiError({ code: "DELEGATION_EXPIRED", requestId });
    }
    if (BigInt(delegation.epoch) !== snapshot.taggerEpoch) {
      recordChannelApiDelegationReject("epoch_mismatch");
      throwChannelApiError({ code: "DELEGATION_EPOCH_MISMATCH", requestId });
    }
  }

  private assertEconomicChecks(
    request: AuthorizedTagRequest,
    quote: TagQuote,
    capabilities: Awaited<ReturnType<ChannelApiCapabilitiesService["getCapabilities"]>>,
    requestId: string,
  ): void {
    if (quote.totalFeeWei > BigInt(request.maxTotalFeeWei))
      throwChannelApiError({ code: "FEE_CEILING_EXCEEDED", requestId });
    if (quote.totalFeeWei > BigInt(capabilities.risk.maxFeePerRequestWei))
      throwChannelApiError({ code: "FEE_CEILING_EXCEEDED", requestId });

    const spendCap = BigInt(capabilities.risk.spendCapPerWindowWei);
    if (spendCap > 0n && quote.totalFeeWei + BigInt(capabilities.risk.spentInWindowWei) > spendCap) {
      throwChannelApiError({ code: "SPEND_CAP_EXCEEDED", requestId });
    }
    if (quote.totalFeeWei > BigInt(capabilities.fundingModes.sponsored.channelEthBalanceWei)) {
      throwChannelApiError({ code: "CHANNEL_BALANCE_LOW", requestId });
    }
  }

  private async createOperation(input: {
    attributionMode: AttributionMode;
    bodyHash: Hex;
    capabilities: Awaited<ReturnType<ChannelApiCapabilitiesService["getCapabilities"]>>;
    idempotencyKey: string;
    quote: TagQuote;
    request: AuthorizedTagRequest;
    requestHash: Hex;
    requestId: string;
    submitterAddress: HexAddress;
  }) {
    try {
      return await this.getOperationRepository().createIdempotentOperation({
        id: randomUUID(),
        kind: "tag",
        channelId: input.capabilities.channelId,
        fundingMode: "channel-sponsored",
        attributionMode: input.attributionMode,
        gasSponsor: input.submitterAddress,
        feeSponsor: input.capabilities.channelId,
        settlementPayer: null,
        status: "received",
        finalityStatus: "pending",
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        bodyHash: input.bodyHash,
        txHash: null,
        observedBlockNumber: null,
        policyRevision: input.request.policyRevision,
        maxTotalFeeWei: input.request.maxTotalFeeWei,
        quotedTotalFeeWei: input.quote.totalFeeWei.toString(),
        maxUsdcIn: null,
        errorCode: null,
      });
    } catch (error) {
      if (error instanceof IdempotencyConflictError) {
        throwChannelApiError({
          code: "IDEMPOTENCY_CONFLICT",
          requestId: input.requestId,
          operationId: error.operationId,
          reason: { idempotencyKey: error.idempotencyKey },
        });
      }
      throw error;
    }
  }

  private async replayExistingOperation(
    operation: ChannelApiOperationRecord,
    tagger: HexAddress,
    quote: TagQuote,
    requestId: string,
  ): Promise<ChannelApiTagServiceResult> {
    if (
      operation.status === "received" ||
      operation.status === "authorized" ||
      operation.status === "submission_unknown"
    ) {
      // Persisted error codes on non-terminal states are for observability and GET /operations,
      // but idempotent replays must still surface the operation as unresolved.
      recordChannelApiSubmissionUnknown();
      throwChannelApiError({ code: "SUBMISSION_UNKNOWN", operationId: operation.id, requestId });
    }
    if (operation.errorCode) throwChannelApiError({ code: operation.errorCode, operationId: operation.id, requestId });

    const minedStatus =
      operation.status === "confirmed" || operation.status === "finalized" || operation.status === "completed";
    let receipt: TagReceipt | undefined;
    if (operation.txHash && minedStatus) {
      try {
        receipt = (await this.publicClient!.getTransactionReceipt({ hash: operation.txHash as Hex })) as TagReceipt;
      } catch (error) {
        tagServiceLogger.warn(
          { err: error, operationId: operation.id, requestId, txHash: operation.txHash },
          "Channel API replay could not refresh transaction receipt; returning persisted operation state",
        );
      }
    }
    const confirmationDepth = receipt ? await calculateConfirmationDepth(this.publicClient!, receipt.blockNumber) : 0;
    const responseStatus = receipt
      ? confirmationDepth > 0 && operation.status !== "submitted"
        ? "confirmed"
        : "submitted"
      : replayResponseStatusForOperation(operation.status);
    const completed = operation.status === "completed" || operation.status === "finalized";

    return buildTagServiceResult({
      attributionMode: operation.attributionMode,
      blockNumber: receipt?.blockNumber,
      channelId: getAddress(operation.channelId) as HexAddress,
      confirmationDepth,
      feeSponsor: getAddress(operation.feeSponsor) as HexAddress,
      gasSponsor: getAddress(operation.gasSponsor) as HexAddress,
      maxTotalFeeWei: operation.maxTotalFeeWei,
      operationId: operation.id,
      quote,
      requestId,
      responseStatus: completed ? "completed" : responseStatus,
      tagger,
      taggingRecordIds: receipt ? parseTaggingRecordIds(receipt.logs) : [],
      txHash: (operation.txHash ?? undefined) as Hex | undefined,
    });
  }

  private async submitAuthorizedRequest(
    operationId: string,
    channelId: HexAddress,
    body: TagRequestBody,
    submitterAddress: HexAddress,
    requestId: string,
  ): Promise<Hex> {
    try {
      const contractBody = toContractTagRequestBody(body);
      const [gas, fees, nonce] = await Promise.all([
        this.publicClient!.estimateContractGas({
          account: submitterAddress,
          address: channelId,
          abi: AUTHORIZED_APPLY_TAGS_ABI,
          functionName: "applyTags",
          args: [contractBody.request, contractBody.payload, contractBody.auth],
        } as never),
        this.publicClient!.estimateFeesPerGas(),
        // viem's nonceManager.consume() coalesces the chain getTransactionCount
        // across concurrent callers (one RPC fetch shared via promiseMap) and
        // hands out a unique incrementing nonce per call via its internal
        // deltaMap. After each consume, the previously-issued nonce is stored
        // in an LRU so the NEXT consume returns max(chain, issued) + 1 — the
        // chain doesn't have to "catch up" before we hand out the next nonce.
        this.nonceManager.consume({
          address: submitterAddress,
          chainId: this.options.config.blockchain.chainId,
          // PublicTagClient is a narrow Pick<PublicClient>; nonceManager only
          // touches the client's getTransactionCount, which our Pick includes.
          // Cast to satisfy viem's Client type without widening the field.
          client: this.publicClient! as never,
        }),
      ]);

      const transaction = {
        chainId: this.options.config.blockchain.chainId,
        data: encodeApplyTagsCall(contractBody),
        gas,
        nonce,
        to: channelId,
        value: 0n,
        ...(fees.maxFeePerGas !== undefined && fees.maxPriorityFeePerGas !== undefined
          ? {
              type: "eip1559" as const,
              maxFeePerGas: fees.maxFeePerGas,
              maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
            }
          : {
              type: "legacy" as const,
              gasPrice: fees.gasPrice ?? 0n,
            }),
      };

      const serialized = await this.getSubmitterSigner().signTransaction(transaction as never);

      try {
        return await this.publicClient!.sendRawTransaction({ serializedTransaction: serialized });
      } catch (error) {
        const detail = summarizeError(error);
        const mapped = mapContractErrorToChannelApiError(error, requestId, { operationId });
        if (mapped) {
          await this.failSubmissionOperation(operationId, mapped.code, "tag.submit_failed", "submit");
          throwChannelApiError(mapped);
        }

        if (isAmbiguousSubmissionTransportError(error)) {
          await this.getOperationRepository().transitionOperation(operationId, {
            toStatus: "submission_unknown",
            source: "tag.submission_unknown",
          });
          recordChannelApiSubmissionUnknown();
          throwChannelApiError({ code: "SUBMISSION_UNKNOWN", operationId, requestId });
        }

        const submissionRejectionCode = classifyDeterministicSubmissionRejection(detail);
        if (submissionRejectionCode === "SUBMITTER_INSUFFICIENT_FUNDS") {
          // Reset the nonce manager: the chain rejected this tx before it
          // entered the mempool, so the nonce we consumed was wasted. Without
          // reset, the next consume returns issued + 1 and the chain keeps
          // rejecting with "nonce too high" until process restart.
          this.resetSubmitterNonceManager(submitterAddress);
          // An empty submitter wallet is operationally recoverable after a top-up, so keep the
          // operation non-terminal while persisting the exact code for dashboards and GET /operations.
          await this.getOperationRepository().transitionOperation(operationId, {
            toStatus: "submission_unknown",
            source: "tag.submitter_insufficient_funds",
            errorCode: submissionRejectionCode,
          });
          recordChannelApiTagFailure(submissionRejectionCode, "submit");
          throwChannelApiError({
            code: submissionRejectionCode,
            requestId,
            operationId,
            reason: { dependency: "submit", detail },
          });
        }

        if (submissionRejectionCode === "SUBMITTER_NONCE_CONFLICT") {
          // Reset: chain definitively rejected this nonce. Either we collided
          // with another submitter, or the nonce manager drifted above the
          // chain's pending state ("nonce too high"). Re-reading from chain
          // recovers in either case.
          this.resetSubmitterNonceManager(submitterAddress);
          await this.failSubmissionOperation(operationId, submissionRejectionCode, "tag.submit_rejected", "submit");
          throwChannelApiError({
            code: submissionRejectionCode,
            requestId,
            operationId,
            reason: { dependency: "submit", detail },
          });
        }

        if (isProgrammerShapeError(error)) {
          // Reset: a code-shape error means we never broadcast; nonce was
          // wasted. Without reset, the next submission proceeds as if this
          // nonce had landed.
          this.resetSubmitterNonceManager(submitterAddress);
          await this.failSubmissionOperation(operationId, "INTERNAL", "tag.submit_internal", "submit");
          throw error;
        }

        // For unclassified upstream failures we DON'T reset: the tx may have
        // landed in mempool ambiguously, and resetting could let the next
        // consume collide with the in-flight nonce. The reconciliation worker
        // resolves these via on-chain observation; UPSTREAM_UNAVAILABLE is
        // operationally treated like a transient blip the client retries with
        // a new idempotency key.
        await this.failSubmissionOperation(operationId, "UPSTREAM_UNAVAILABLE", "tag.submit_unavailable", "submit");
        throwChannelApiError({
          code: "UPSTREAM_UNAVAILABLE",
          requestId,
          operationId,
          reason: { dependency: "submit", detail },
        });
      }
    } catch (error) {
      if (isChannelApiErrorException(error)) {
        // Re-throw without resetting: the inner catch already decided whether
        // to reset based on the chain's response. Don't double-reset here.
        throw error;
      }
      // Pre-send failure (consume(), gas estimate, fee estimate, or signing
      // threw): the nonce — if one was issued — was never broadcast. Reset
      // so the next consume re-reads chain rather than advancing past a
      // wasted nonce.
      this.resetSubmitterNonceManager(submitterAddress);
      if (isProgrammerShapeError(error)) {
        await this.failSubmissionOperation(operationId, "INTERNAL", "tag.submit_pre_send_internal", "submit_pre_send");
        throw error;
      }
      const mapped = mapContractErrorToChannelApiError(error, requestId, { operationId });
      if (mapped) {
        await this.failSubmissionOperation(operationId, mapped.code, "tag.submit_pre_send_failed", "submit_pre_send");
        throwChannelApiError(mapped);
      }

      const detail = summarizeError(error);
      await this.failSubmissionOperation(
        operationId,
        "UPSTREAM_UNAVAILABLE",
        "tag.submit_pre_send_unavailable",
        "submit_pre_send",
      );
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        operationId,
        reason: { dependency: "submit_pre_send", detail },
      });
    }
  }

  /**
   * Reset the nonce manager for the submitter so the next consume() re-fetches
   * the chain's pending nonce instead of advancing past a nonce that was
   * issued but never broadcast (or that the chain definitively rejected).
   *
   * Implementation detail: viem's own NonceManager.reset() clears its
   * internal deltaMap + promiseMap but NOT its nonceMap LRU, so a
   * previously-issued max anchors all subsequent consume()s
   * (consume returns max(chain, issued) + 1). To break the anchor we
   * recreate the entire manager. The submitterAddress argument is unused
   * here because the LRU is keyed inside viem's closure and the only way
   * to flush it is to discard the closure.
   *
   * Caveat: this is a single-process testnet design. If concurrent successful
   * submissions are in-flight when we reset, the next consume could collide
   * with one of those nonces — chain will reject with "nonce too low" and
   * the next reset cycle recovers. Acceptable for testnet's modest burst
   * patterns; mainnet readiness adds a chain-confirmation observer to make
   * the recovery deterministic.
   */
  private resetSubmitterNonceManager(_submitterAddress: HexAddress): void {
    this.nonceManager = createNonceManager({ source: publicTagClientNonceSource });
  }

  private async waitForReceipt(txHash: Hex, operationId: string, requestId: string): Promise<TagReceipt | null> {
    try {
      return (await this.publicClient!.waitForTransactionReceipt({
        hash: txHash,
        timeout: CONFIRMATION_BUDGET_MS,
      })) as TagReceipt;
    } catch (error) {
      if (isReceiptWaitTimeoutError(error)) {
        return null;
      }

      tagServiceLogger.warn(
        { err: error, operationId, requestId, txHash },
        "Channel API receipt wait failed after transaction submission",
      );
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        operationId,
        reason: { dependency: "wait_for_receipt", detail: summarizeError(error) },
      });
    }
  }

  private async failOperation(
    operationId: string,
    errorCode: ChannelApiErrorCode,
    source: string,
    txHash?: Hex,
  ): Promise<void> {
    await this.getOperationRepository().transitionOperation(operationId, {
      toStatus: "failed",
      source,
      errorCode,
      txHash,
    });
  }

  private async failSubmissionOperation(
    operationId: string,
    errorCode: ChannelApiErrorCode,
    source: string,
    stage: SubmissionFailureStage,
  ): Promise<void> {
    recordChannelApiTagFailure(errorCode, stage);
    await this.failOperation(operationId, errorCode, source);
  }

  private async getSubmitterAddress(requestId: string): Promise<HexAddress> {
    try {
      return getAddress(await this.getSubmitterSigner().getAddress()) as HexAddress;
    } catch (error) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "submitter_signer",
          detail: getSafeSubmitterSignerMessage(error, "submitter", this.options.config.identities.submitter.kind),
        },
      });
    }
  }

  private getSubmitterSigner(): SubmitterSigner {
    this.submitterSigner ??= createSubmitterSigner(this.options.config);
    return this.submitterSigner;
  }

  private getOperationRepository(): ChannelApiOperationRepository {
    this.operationRepository ??= new DrizzleChannelApiOperationRepository();
    return this.operationRepository;
  }

  private async recoverRequestSigner(
    request: AuthorizedTagRequest,
    signature: Hex,
    requestId: string,
  ): Promise<HexAddress> {
    try {
      return (await recoverTypedDataAddress({
        ...toAuthorizedTagRequestTypedData(request),
        signature,
      })) as HexAddress;
    } catch (error) {
      throwChannelApiError({
        code: "SIGNATURE_INVALID",
        requestId,
        reason: { domain: "AuthorizedTagRequest", detail: error instanceof Error ? error.message : String(error) },
      });
    }
  }
}

function buildTagServiceResult(input: {
  attributionMode: AttributionMode;
  blockNumber?: bigint;
  channelId: HexAddress;
  confirmationDepth?: number;
  feeSponsor: HexAddress;
  gasSponsor: HexAddress;
  maxTotalFeeWei: string;
  operationId: string;
  quote: TagQuote;
  requestId: string;
  responseStatus: "submitted" | "confirmed" | "completed";
  tagger: HexAddress;
  taggingRecordIds?: string[];
  txHash?: Hex;
}): ChannelApiTagServiceResult {
  const finalityStatus =
    input.responseStatus === "completed" ? "finalized" : input.responseStatus === "confirmed" ? "confirmed" : "pending";
  const response = tagResponseSchema.parse({
    requestId: input.requestId,
    operationId: input.operationId,
    status: input.responseStatus,
    txHash: input.txHash,
    channelId: input.channelId,
    taggingRecordIds: input.taggingRecordIds ?? [],
    attribution: { mode: input.attributionMode },
    sponsor: {
      gasSponsor: input.gasSponsor,
      feeSponsor: input.feeSponsor,
    },
    quote: {
      protocolFee: input.quote.protocolFeeWei.toString(),
      pluginFees: input.quote.pluginFeeWei.toString(),
      totalWei: input.quote.totalFeeWei.toString(),
      tagCount: Number(input.quote.totalTags),
      maxTotalFeeWei: input.maxTotalFeeWei,
    },
    payment: { mode: "channel-sponsored" },
    tagger: input.tagger,
    blockNumber: input.blockNumber ? Number(input.blockNumber) : undefined,
    finality: {
      status: finalityStatus,
      confirmationDepth: input.confirmationDepth ?? 0,
      observedBlockNumber: input.blockNumber ? Number(input.blockNumber) : undefined,
    },
    index: { status: input.responseStatus === "completed" ? "skipped" : "pending" },
  });

  return {
    statusCode: input.responseStatus === "completed" ? 200 : 202,
    body: response,
  };
}

function claimToMode(claim: AuthorizedTagRequest["attributionModeClaim"]): AttributionMode {
  if (claim === 1) return "delegated";
  if (claim === 2) return "self";
  if (claim === 3) return "implicit-self";
  return "asserted";
}

function computeBodyHash(
  requestHash: Hex,
  payloadHash: Hex,
  requestSignature: Hex,
  delegationHash: Hex,
  delegationSignature: Hex,
): Hex {
  return keccak256(
    toBytes(JSON.stringify([requestHash, payloadHash, requestSignature, delegationHash, delegationSignature])),
  );
}

function canonicalizeTagRequestBody(
  body: TagRequestBody,
  channelId: HexAddress,
  policyRevision: string,
): TagRequestBody {
  return {
    ...body,
    request: {
      ...body.request,
      channel: channelId,
      clientRequestId: normalizeClientRequestId(body.request.clientRequestId),
      inputsHash: hashExtendedTagExecutionPayload(body.payload),
      policyRevision,
    },
  };
}

function encodeApplyTagsCall(body: ContractTagRequestBody): Hex {
  return encodeFunctionData({
    abi: AUTHORIZED_APPLY_TAGS_ABI,
    functionName: "applyTags",
    args: [body.request, body.payload, body.auth],
  });
}

function toContractTagRequestBody(body: TagRequestBody): ContractTagRequestBody {
  return {
    ...body,
    auth: {
      requestSignature: body.auth.requestSignature,
      delegation: body.auth.delegation ?? {
        version: 0,
        tagger: ZERO_ADDRESS,
        channel: ZERO_ADDRESS,
        validUntil: 0,
        epoch: "0",
        chainId: 0,
      },
      delegationSignature: body.auth.delegationSignature ?? "0x",
    },
  };
}

function resolveAuthorizedApplyTagsAbi() {
  const entry = ETSChannelABI.find(
    (item) =>
      item.type === "function" &&
      item.name === "applyTags" &&
      item.inputs.length === 3 &&
      item.inputs[0]?.name === "request" &&
      item.inputs[1]?.name === "payload" &&
      item.inputs[2]?.name === "auth",
  );
  if (!entry) {
    throw new Error("ETSChannelABI is missing the authorized applyTags overload");
  }
  return entry;
}

function getDefaultAccessControlsAddress(config: ChannelApiConfig): HexAddress | undefined {
  const environment =
    config.blockchain.chainId === 8453
      ? "production"
      : config.blockchain.chainId === 84532
        ? "baseSepolia"
        : "baseSepolia";
  const addresses = getContractAddresses(config.runtime.environment) ?? getContractAddresses(environment);
  const value = process.env.CHANNEL_API_ACCESS_CONTROLS_ADDRESS ?? addresses?.accessControls;
  return value ? (getAddress(value) as HexAddress) : undefined;
}

async function calculateConfirmationDepth(client: PublicTagClient, observedBlockNumber: bigint): Promise<number> {
  const latest = await client.getBlockNumber();
  return Math.max(Number(latest - observedBlockNumber + 1n), 0);
}

function replayResponseStatusForOperation(
  status: ChannelApiOperationRecord["status"],
): "submitted" | "confirmed" | "completed" {
  if (status === "confirmed") return "confirmed";
  if (status === "finalized" || status === "completed") return "completed";
  return "submitted";
}

function parseTaggingRecordIds(logs: readonly unknown[]): string[] {
  const parsed = parseEventLogs({ abi: ETSCoreABI, logs: logs as never }) as Array<{
    eventName?: string;
    args?: { taggingRecordId?: bigint | string };
  }>;
  const ids = new Set<string>();
  for (const log of parsed) {
    if (
      log.eventName === "TaggingRecordCreated" ||
      log.eventName === "TaggingRecordCreatedV2" ||
      log.eventName === "TaggingRecordUpdated"
    ) {
      ids.add(String(log.args?.taggingRecordId));
    }
  }
  return [...ids];
}

function requireMulticallResult<T>(result: MulticallResult<T>, requestId: string): T {
  if (result.status === "success") return result.result;
  throwChannelApiError({
    code: "UPSTREAM_UNAVAILABLE",
    requestId,
    reason: {
      dependency: "tag_preflight",
      detail: result.error instanceof Error ? result.error.message : String(result.error),
    },
  });
}

function isAmbiguousSubmissionTransportError(error: unknown): boolean {
  return hasErrorCause(
    error,
    (candidate) =>
      candidate instanceof TimeoutError ||
      candidate instanceof HttpRequestError ||
      candidate instanceof SocketClosedError,
  );
}

function classifyDeterministicSubmissionRejection(
  detail: string,
): "SUBMITTER_INSUFFICIENT_FUNDS" | "SUBMITTER_NONCE_CONFLICT" | null {
  const message = detail.toLowerCase();
  if (message.includes("insufficient funds")) {
    return "SUBMITTER_INSUFFICIENT_FUNDS";
  }
  // "nonce too high" / "future transaction" / "nonce gap" become the dominant
  // failure modes once the in-process nonce manager is in play: a single
  // broadcast failure that doesn't reset the counter would otherwise wedge
  // the submitter, and subsequent submissions with above-pending nonces would
  // be rejected by the chain with these messages. Classify them as
  // SUBMITTER_NONCE_CONFLICT so operators see the right signal and so the
  // failure path knows to reset the nonce manager.
  if (
    message.includes("nonce too low") ||
    message.includes("nonce too high") ||
    message.includes("nonce gap") ||
    message.includes("future transaction") ||
    message.includes("replacement transaction underpriced") ||
    message.includes("replacement underpriced") ||
    message.includes("transaction underpriced") ||
    message.includes("nonce has already been used")
  ) {
    return "SUBMITTER_NONCE_CONFLICT";
  }
  return null;
}

function isProgrammerShapeError(error: unknown): boolean {
  return (
    typeof error !== "object" ||
    error === null ||
    error instanceof TypeError ||
    error instanceof RangeError ||
    error instanceof ReferenceError ||
    error instanceof SyntaxError
  );
}

function isReceiptWaitTimeoutError(error: unknown): boolean {
  return hasErrorCause(
    error,
    (candidate) => candidate instanceof TimeoutError || candidate instanceof WaitForTransactionReceiptTimeoutError,
  );
}

function summarizeError(error: unknown): string {
  const messages = [...new Set(collectErrorMessages(error).filter((value) => value.length > 0))];
  if (messages.length > 0) {
    return messages.join(" | ");
  }
  return String(error);
}

function collectErrorMessages(error: unknown, seen = new Set<object>()): string[] {
  if (typeof error === "string") return [error];
  if (error instanceof Error) {
    const messages = [error.message];
    if (error.cause) {
      messages.push(...collectErrorMessages(error.cause, seen));
    }
    return messages;
  }
  if (typeof error !== "object" || error === null) return [];
  if (seen.has(error)) return [];
  seen.add(error);

  const messages: string[] = [];
  for (const key of ["message", "shortMessage", "details"] as const) {
    const value = (error as Record<string, unknown>)[key];
    if (typeof value === "string" && value.length > 0) {
      messages.push(value);
    }
  }

  const metaMessages = (error as Record<string, unknown>).metaMessages;
  if (Array.isArray(metaMessages)) {
    for (const value of metaMessages) {
      if (typeof value === "string" && value.length > 0) {
        messages.push(value);
      }
    }
  }

  const cause = (error as Record<string, unknown>).cause;
  if (cause) {
    messages.push(...collectErrorMessages(cause, seen));
  }

  return messages;
}

function hasErrorCause(error: unknown, predicate: (candidate: unknown) => boolean, seen = new Set<object>()): boolean {
  if (predicate(error)) {
    return true;
  }
  if (typeof error !== "object" || error === null) {
    return false;
  }
  if (seen.has(error)) {
    return false;
  }
  seen.add(error);

  const cause = (error as Record<string, unknown>).cause;
  return cause ? hasErrorCause(cause, predicate, seen) : false;
}
