import {
  type AuthorizedTagRequest,
  type ChannelApiErrorCode,
  type Hex32,
  type HexAddress,
  type OperationStatus,
  hashAuthorizedTagRequest,
  isChannelApiErrorException,
  throwChannelApiError,
} from "@ethereum-tag-service/channel-api-types";
import {
  ChannelApiSettlementRouterABI,
  ETSChannelABI,
  IChannelApiPolicyABI,
} from "@ethereum-tag-service/contracts/abis";
import type { Logger } from "pino";
import {
  http,
  type Hex,
  type PublicClient,
  createPublicClient,
  decodeFunctionData,
  getAddress,
  isAddressEqual,
  keccak256,
  parseEventLogs,
} from "viem";
import { base, baseSepolia } from "viem/chains";
import type { ChannelApiConfig } from "../../config/index.js";
import type { ChannelApiOperationEventRecord, ChannelApiOperationRecord } from "../../db/schema.js";
import {
  recordChannelApiAttestationMismatch,
  recordChannelApiQuoteExpiry,
  recordChannelApiReconciliationError,
  recordChannelApiReconciliationRunFailure,
  recordChannelApiRouterExecution,
  setChannelApiStuckOperations,
  setChannelApiWatcherLagSeconds,
} from "../../observability/metrics.js";
import {
  ChannelApiOperationInvariantError,
  type ChannelApiOperationRepository,
  DrizzleChannelApiOperationRepository,
} from "../../repositories/operations.js";
import { type TxPlanSnapshot, findTxPlanSnapshot } from "../planning/snapshot.js";

type ReconciliationPublicClient = Pick<
  PublicClient,
  "getBlockNumber" | "getLogs" | "getTransactionReceipt" | "readContract"
> & {
  // getBlock/getTransaction are structurally narrowed from PublicClient:
  // reconciliation only reads block hashes and the transaction's
  // from/to/input, and viem's chain-bound clients (base / baseSepolia carry
  // OP-stack formatters whose blocks and transactions include the deposit
  // type) are not assignable to the chain-agnostic PublicClient signatures.
  getBlock(args?: { blockNumber?: bigint }): Promise<{ hash: Hex | null }>;
  getTransaction(args: { hash: Hex }): Promise<{ from: Hex; to: Hex | null; input: Hex }>;
};

interface AttestOperationBody {
  txHash: Hex;
}

interface VerifiedRouterExecution {
  observedBlockHash: Hex;
  observedBlockNumber: string;
  gasSponsor: HexAddress;
  settlementPayer: HexAddress;
  txHash: Hex;
}

interface NormalizedRouterExecutionIntent {
  payer: HexAddress;
  channel: HexAddress;
  requestHash: Hex32;
  swapPathHash: Hex32;
  maxUsdcIn: string;
  policyRevision: string;
  chainId: number;
}

interface OperationSnapshotContext {
  operation: ChannelApiOperationRecord;
  snapshot: TxPlanSnapshot;
  events: ChannelApiOperationEventRecord[];
}

export interface ReconciliationSweepResult {
  observed: number;
  confirmed: number;
  finalized: number;
  completed: number;
  expired: number;
  reorged: number;
  failed: number;
  stuck: number;
}

export interface ChannelApiOperationReconciliationService {
  attestOperation(
    operationId: string,
    body: unknown,
    requestId: string,
    idempotencyKey: string,
  ): Promise<ChannelApiOperationRecord>;
  start(): Promise<void>;
  close(): Promise<void>;
  runOnce(): Promise<ReconciliationSweepResult>;
}

export interface ChannelApiOperationReconciliationServiceOptions {
  config: ChannelApiConfig;
  logger?: Logger;
  operationRepository?: ChannelApiOperationRepository;
  publicClient?: ReconciliationPublicClient;
  now?: () => number;
}

export class DefaultChannelApiOperationReconciliationService implements ChannelApiOperationReconciliationService {
  private readonly publicClient?: ReconciliationPublicClient;
  private readonly now: () => number;
  private operationRepository?: ChannelApiOperationRepository;
  private intervalHandle?: NodeJS.Timeout;
  private runPromise?: Promise<ReconciliationSweepResult>;

  constructor(private readonly options: ChannelApiOperationReconciliationServiceOptions) {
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
    this.now = options.now ?? Date.now;
    this.operationRepository = options.operationRepository;
  }

  async attestOperation(
    operationId: string,
    body: unknown,
    requestId: string,
    idempotencyKey: string,
  ): Promise<ChannelApiOperationRecord> {
    void idempotencyKey;

    const { operation, snapshot } = await this.loadRouterOperation(operationId, requestId);
    if (operation.status === "failed" || operation.status === "expired" || operation.status === "reorged") {
      throwChannelApiError({
        code: "BAD_REQUEST",
        requestId,
        operationId,
        reason: { status: operation.status },
      });
    }

    const parsedBody = parseAttestOperationBody(body, requestId);
    if (operation.txHash && operation.txHash.toLowerCase() !== parsedBody.txHash.toLowerCase()) {
      throwAttestationMismatch(requestId, operationId, {
        currentTxHash: operation.txHash,
        suppliedTxHash: parsedBody.txHash,
        type: "operation_tx_hash_conflict",
      });
    }

    const linked = await this.getOperationRepository().findOperationByTxHash(parsedBody.txHash);
    if (linked && linked.id !== operationId) {
      throwAttestationMismatch(requestId, operationId, {
        conflictingOperationId: linked.id,
        suppliedTxHash: parsedBody.txHash,
        type: "tx_hash_already_linked",
      });
    }

    const verification = await this.verifyRouterExecution(operation, snapshot, parsedBody.txHash, requestId);
    if (operation.status === "planned") {
      const linked = await this.getOperationRepository().transitionOperation(operation.id, {
        toStatus: "external_submitted",
        source: "operations.attested",
        gasSponsor: verification.gasSponsor,
        txHash: verification.txHash,
        observedBlockNumber: verification.observedBlockNumber,
        settlementPayer: verification.settlementPayer,
        detailJson: {
          actor: "attest",
          observedBlockHash: verification.observedBlockHash,
          txHash: verification.txHash,
        },
      });
      recordChannelApiRouterExecution("external_submitted");
      return linked;
    }

    return operation;
  }

  async start(): Promise<void> {
    if (this.intervalHandle || !this.options.config.features.enabled || !this.publicClient) {
      return;
    }

    await this.runOnce().catch((error) => {
      recordChannelApiReconciliationError("scheduler");
      this.options.logger?.warn(
        { err: error, route: "reconciliation.start" },
        "Channel API reconciliation warm-up failed",
      );
    });

    this.intervalHandle = setInterval(() => {
      void this.runOnce().catch((error) => {
        recordChannelApiReconciliationError("scheduler");
        this.options.logger?.warn(
          { err: error, route: "reconciliation.interval" },
          "Channel API reconciliation sweep failed",
        );
      });
    }, this.options.config.thresholds.operationReconciliationPollMs);
    this.intervalHandle.unref?.();
  }

  async close(): Promise<void> {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = undefined;
    }
    await this.runPromise?.catch((error) => {
      this.options.logger?.warn(
        { err: error, route: "reconciliation.close" },
        "Channel API reconciliation sweep failed during close",
      );
    });
  }

  async runOnce(): Promise<ReconciliationSweepResult> {
    if (!this.publicClient) {
      return emptySweepResult();
    }

    if (this.runPromise) {
      return this.runPromise;
    }

    this.runPromise = this.runSweep().catch((error) => {
      recordChannelApiReconciliationRunFailure();
      throw error;
    });
    try {
      return await this.runPromise;
    } finally {
      this.runPromise = undefined;
    }
  }

  private async runSweep(): Promise<ReconciliationSweepResult> {
    const result = emptySweepResult();

    result.failed += await this.observePlannedOperations(result);
    result.failed += await this.confirmLinkedOperations(result);
    result.failed += await this.finalizeConfirmedOperations(result);
    result.failed += await this.completeFinalizedOperations(result);
    result.failed += await this.expirePlannedOperations(result);
    result.stuck += await this.reportStuckOperations();

    return result;
  }

  private async observePlannedOperations(result: ReconciliationSweepResult): Promise<number> {
    const plannedOperations = await this.getOperationRepository().listOperationsByStatuses(["planned"]);
    if (plannedOperations.length === 0) {
      return 0;
    }

    let latestBlock: bigint;
    try {
      latestBlock = await this.publicClient!.getBlockNumber();
    } catch (error) {
      return this.warnSkippedSweepPass(
        "reconciliation.observe_pass_failed",
        error,
        "Channel API reconciliation skipped planned-operation observation because the latest block could not be loaded",
      );
    }
    const backfillBlocks = BigInt(this.options.config.thresholds.operationReconciliationBackfillBlocks);
    const fromBlock = latestBlock > backfillBlocks ? latestBlock - backfillBlocks + 1n : 0n;

    let failures = 0;
    for (const operation of plannedOperations) {
      try {
        const requestId = `reconciliation.observe:${operation.id}`;
        const snapshotContext = await this.loadRouterOperationContext(operation.id);
        if (snapshotContext === null) {
          continue;
        }

        const policyPlugin = await this.resolvePolicyPlugin(
          getAddress(snapshotContext.operation.channelId) as HexAddress,
          latestBlock,
          requestId,
        );
        const logs = await this.loadRequestAuthorizedLogs(
          policyPlugin,
          snapshotContext.operation,
          fromBlock,
          latestBlock,
          requestId,
        );

        const txHashes = [...new Set(logs.map((log) => log.transactionHash).filter((hash): hash is Hex => !!hash))];
        if (txHashes.length === 0) {
          continue;
        }
        if (txHashes.length > 1) {
          failures += await this.failOperation(
            operation.id,
            "ATTESTATION_MISMATCH",
            "reconciliation.observe_conflict",
            {
              txHashes,
              type: "multiple_candidate_txs",
            },
          );
          continue;
        }

        const verification = await this.verifyRouterExecution(
          snapshotContext.operation,
          snapshotContext.snapshot,
          txHashes[0],
          requestId,
        );
        await this.getOperationRepository().transitionOperation(operation.id, {
          toStatus: "observed",
          source: "reconciliation.observed",
          gasSponsor: verification.gasSponsor,
          txHash: verification.txHash,
          observedBlockNumber: verification.observedBlockNumber,
          settlementPayer: verification.settlementPayer,
          detailJson: {
            actor: "watcher",
            observedBlockHash: verification.observedBlockHash,
            txHash: verification.txHash,
          },
        });
        recordChannelApiRouterExecution("observed");
        result.observed += 1;
      } catch (error) {
        failures += await this.handleSweepError(operation.id, error, "reconciliation.observe_failed");
      }
    }

    return failures;
  }

  private async confirmLinkedOperations(result: ReconciliationSweepResult): Promise<number> {
    const linkedOperations = await this.getOperationRepository().listOperationsByStatuses([
      "external_submitted",
      "observed",
    ]);
    if (linkedOperations.length === 0) {
      return 0;
    }

    let failures = 0;
    for (const operation of linkedOperations) {
      try {
        if (!operation.txHash || !operation.observedBlockNumber) {
          continue;
        }

        const requestId = `reconciliation.confirm:${operation.id}`;
        const events = await this.getOperationRepository().listOperationEvents(operation.id);
        const storedBlockHash = findLatestObservedBlockHash(events);
        const currentBlock = await this.loadObservedBlock(
          BigInt(operation.observedBlockNumber),
          operation.id,
          requestId,
        );
        if (storedBlockHash && currentBlock.hash && storedBlockHash.toLowerCase() !== currentBlock.hash.toLowerCase()) {
          await this.getOperationRepository().transitionOperation(operation.id, {
            toStatus: "reorged",
            source: "reconciliation.reorged",
            detailJson: {
              currentBlockHash: currentBlock.hash,
              expectedBlockHash: storedBlockHash,
            },
            finalityStatus: "reorged",
          });
          recordChannelApiRouterExecution("reorged");
          result.reorged += 1;
          continue;
        }

        await this.ensureTransactionReceipt(operation.txHash as Hex, operation.id, requestId);
        await this.getOperationRepository().transitionOperation(operation.id, {
          toStatus: "confirmed",
          source: "reconciliation.confirmed",
          txHash: operation.txHash,
          gasSponsor: operation.gasSponsor,
          observedBlockNumber: operation.observedBlockNumber,
          settlementPayer: operation.settlementPayer,
          detailJson: {
            actor: "finality",
            observedBlockHash: storedBlockHash,
            txHash: operation.txHash,
          },
        });
        recordChannelApiRouterExecution("confirmed");
        result.confirmed += 1;
      } catch (error) {
        failures += await this.handleSweepError(operation.id, error, "reconciliation.confirm_failed");
      }
    }

    return failures;
  }

  private async finalizeConfirmedOperations(result: ReconciliationSweepResult): Promise<number> {
    const confirmedOperations = await this.getOperationRepository().listOperationsByStatuses(["confirmed"]);
    if (confirmedOperations.length === 0) {
      return 0;
    }

    let latestBlock: bigint;
    try {
      latestBlock = await this.publicClient!.getBlockNumber();
    } catch (error) {
      return this.warnSkippedSweepPass(
        "reconciliation.finalize_pass_failed",
        error,
        "Channel API reconciliation skipped confirmed-operation finalization because the latest block could not be loaded",
      );
    }
    const finalityDepth = selectFinalityDepth(this.options.config);

    let failures = 0;
    for (const operation of confirmedOperations) {
      try {
        if (!operation.observedBlockNumber) {
          continue;
        }

        const requestId = `reconciliation.finalize:${operation.id}`;
        const events = await this.getOperationRepository().listOperationEvents(operation.id);
        const storedBlockHash = findLatestObservedBlockHash(events);
        const currentBlock = await this.loadObservedBlock(
          BigInt(operation.observedBlockNumber),
          operation.id,
          requestId,
        );
        if (storedBlockHash && currentBlock.hash && storedBlockHash.toLowerCase() !== currentBlock.hash.toLowerCase()) {
          await this.getOperationRepository().transitionOperation(operation.id, {
            toStatus: "reorged",
            source: "reconciliation.reorged",
            detailJson: {
              currentBlockHash: currentBlock.hash,
              expectedBlockHash: storedBlockHash,
            },
            finalityStatus: "reorged",
          });
          recordChannelApiRouterExecution("reorged");
          result.reorged += 1;
          continue;
        }

        const depth = Number(latestBlock - BigInt(operation.observedBlockNumber) + 1n);
        if (depth < finalityDepth) {
          continue;
        }

        await this.getOperationRepository().transitionOperation(operation.id, {
          toStatus: "finalized",
          source: "reconciliation.finalized",
          txHash: operation.txHash,
          gasSponsor: operation.gasSponsor,
          observedBlockNumber: operation.observedBlockNumber,
          settlementPayer: operation.settlementPayer,
          detailJson: {
            actor: "finality",
            confirmationDepth: depth,
            observedBlockHash: storedBlockHash,
          },
        });
        recordChannelApiRouterExecution("finalized");
        result.finalized += 1;
      } catch (error) {
        failures += await this.handleSweepError(operation.id, error, "reconciliation.finalize_failed");
      }
    }

    return failures;
  }

  private async completeFinalizedOperations(result: ReconciliationSweepResult): Promise<number> {
    if (this.options.config.features.waitForIndexDefault) {
      return 0;
    }

    const finalizedOperations = await this.getOperationRepository().listOperationsByStatuses(["finalized"]);
    let failures = 0;
    for (const operation of finalizedOperations) {
      try {
        await this.getOperationRepository().transitionOperation(operation.id, {
          toStatus: "completed",
          source: "reconciliation.completed",
          txHash: operation.txHash,
          gasSponsor: operation.gasSponsor,
          observedBlockNumber: operation.observedBlockNumber,
          settlementPayer: operation.settlementPayer,
        });
        recordChannelApiRouterExecution("completed");
        result.completed += 1;
      } catch (error) {
        failures += await this.handleSweepError(operation.id, error, "reconciliation.complete_failed");
      }
    }

    return failures;
  }

  private async expirePlannedOperations(result: ReconciliationSweepResult): Promise<number> {
    const plannedOperations = await this.getOperationRepository().listOperationsByStatuses(["planned"]);
    let failures = 0;
    for (const operation of plannedOperations) {
      try {
        const snapshotContext = await this.loadRouterOperationContext(operation.id);
        if (snapshotContext === null) {
          continue;
        }

        if (Date.parse(snapshotContext.snapshot.planExpiresAt) > this.now()) {
          continue;
        }

        await this.getOperationRepository().transitionOperation(operation.id, {
          toStatus: "expired",
          source: "reconciliation.expired",
          detailJson: {
            expiredAt: snapshotContext.snapshot.planExpiresAt,
          },
        });
        recordChannelApiQuoteExpiry();
        recordChannelApiRouterExecution("expired");
        result.expired += 1;
      } catch (error) {
        failures += await this.handleSweepError(operation.id, error, "reconciliation.expire_failed");
      }
    }

    return failures;
  }

  private async reportStuckOperations(): Promise<number> {
    const staleThresholdMs = this.options.config.thresholds.operationStaleThresholdSec * 1_000;
    const cutoff = this.now() - staleThresholdMs;
    const candidates = await this.getOperationRepository().listOperationsByStatuses([
      "planned",
      "submitted",
      "external_submitted",
      "submission_unknown",
    ]);
    const staleOperations = candidates.filter((operation) => operation.updatedAt.getTime() <= cutoff);
    const staleCounts = {
      planned: staleOperations.filter((operation) => operation.status === "planned").length,
      submitted: staleOperations.filter((operation) => operation.status === "submitted").length,
      external_submitted: staleOperations.filter((operation) => operation.status === "external_submitted").length,
      submission_unknown: staleOperations.filter((operation) => operation.status === "submission_unknown").length,
    };
    setChannelApiStuckOperations("planned", staleCounts.planned);
    setChannelApiStuckOperations("submitted", staleCounts.submitted);
    setChannelApiStuckOperations("external_submitted", staleCounts.external_submitted);
    setChannelApiStuckOperations("submission_unknown", staleCounts.submission_unknown);
    const oldestCandidateUpdatedAt = candidates.reduce<number | null>((oldest, operation) => {
      const updatedAtMs = operation.updatedAt.getTime();
      if (oldest === null || updatedAtMs < oldest) {
        return updatedAtMs;
      }
      return oldest;
    }, null);
    setChannelApiWatcherLagSeconds(
      oldestCandidateUpdatedAt ? Math.max(0, (this.now() - oldestCandidateUpdatedAt) / 1000) : 0,
    );
    if (staleOperations.length > 0) {
      this.options.logger?.warn(
        {
          operationIds: staleOperations.map((operation) => operation.id),
          route: "reconciliation.stuck",
          staleThresholdSec: this.options.config.thresholds.operationStaleThresholdSec,
        },
        "Channel API operations exceeded the stale threshold",
      );
    }

    return staleOperations.length;
  }

  private async verifyRouterExecution(
    operation: ChannelApiOperationRecord,
    snapshot: TxPlanSnapshot,
    txHash: Hex,
    requestId: string,
  ): Promise<VerifiedRouterExecution> {
    if (!this.publicClient) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        operationId: operation.id,
        reason: { dependency: "rpc", detail: "CHANNEL_API_RPC_URL or RPC_URL is not configured" },
      });
    }

    const receipt = await this.loadTransactionReceipt(txHash, operation.id, requestId);
    const transaction = await this.loadTransaction(txHash, operation.id, requestId);
    const routerAddress = getAddress(snapshot.router.address) as HexAddress;
    if (!transaction.to || !isAddressEqual(getAddress(transaction.to) as HexAddress, routerAddress)) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedRouter: routerAddress,
        suppliedTo: transaction.to ?? null,
        type: "router_address_mismatch",
      });
    }

    const decoded = decodeExecuteWithUsdc(transaction.input, operation.id, requestId);
    const args = requireExecuteWithUsdcArgs(decoded.args, operation.id, requestId);
    const request = normalizeAuthorizedTagRequest(args[1]);
    const payerIntent = normalizeRouterExecutionIntent(args[5]);
    const usdcAuthorization = normalizeUsdcAuthorization(args[4]);
    const swapPath = args[7] as Hex;

    const expectedChannel = getAddress(operation.channelId) as HexAddress;
    if (!isAddressEqual(getAddress(String(args[0])) as HexAddress, expectedChannel)) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedChannel,
        suppliedChannel: args[0],
        type: "channel_argument_mismatch",
      });
    }
    if (!isAddressEqual(request.channel, expectedChannel) || !isAddressEqual(payerIntent.channel, expectedChannel)) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedChannel,
        payerIntentChannel: payerIntent.channel,
        requestChannel: request.channel,
        type: "channel_binding_mismatch",
      });
    }

    const requestHash = hashAuthorizedTagRequest(request);
    if (requestHash.toLowerCase() !== operation.requestHash.toLowerCase()) {
      throwAttestationMismatch(requestId, operation.id, {
        computedRequestHash: requestHash,
        expectedRequestHash: operation.requestHash,
        type: "request_hash_mismatch",
      });
    }
    if (payerIntent.requestHash.toLowerCase() !== operation.requestHash.toLowerCase()) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedRequestHash: operation.requestHash,
        payerIntentRequestHash: payerIntent.requestHash,
        type: "payer_intent_request_hash_mismatch",
      });
    }

    const expectedPayer = getAddress(snapshot.payerIntent.payer) as HexAddress;
    if (!isAddressEqual(payerIntent.payer, expectedPayer)) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedPayer,
        suppliedPayer: payerIntent.payer,
        type: "payer_mismatch",
      });
    }
    if (!isAddressEqual(usdcAuthorization.from, payerIntent.payer)) {
      throwAttestationMismatch(requestId, operation.id, {
        payer: payerIntent.payer,
        usdcAuthorizationFrom: usdcAuthorization.from,
        type: "usdc_authorization_payer_mismatch",
      });
    }
    if (!isAddressEqual(usdcAuthorization.to, routerAddress)) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedRouter: routerAddress,
        usdcAuthorizationTo: usdcAuthorization.to,
        type: "usdc_authorization_target_mismatch",
      });
    }
    if (payerIntent.policyRevision !== operation.policyRevision) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedPolicyRevision: operation.policyRevision,
        suppliedPolicyRevision: payerIntent.policyRevision,
        type: "policy_revision_mismatch",
      });
    }
    if (operation.maxUsdcIn && payerIntent.maxUsdcIn !== operation.maxUsdcIn) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedMaxUsdcIn: operation.maxUsdcIn,
        suppliedMaxUsdcIn: payerIntent.maxUsdcIn,
        type: "max_usdc_in_mismatch",
      });
    }
    if (payerIntent.swapPathHash.toLowerCase() !== snapshot.router.swapPathHash.toLowerCase()) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedSwapPathHash: snapshot.router.swapPathHash,
        suppliedSwapPathHash: payerIntent.swapPathHash,
        type: "payer_intent_swap_path_hash_mismatch",
      });
    }
    if (keccak256(swapPath).toLowerCase() !== snapshot.router.swapPathHash.toLowerCase()) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedSwapPathHash: snapshot.router.swapPathHash,
        suppliedSwapPathHash: keccak256(swapPath),
        type: "swap_path_argument_mismatch",
      });
    }

    const policyPlugin = await this.resolvePolicyPlugin(expectedChannel, receipt.blockNumber, requestId);
    const routerExecutedEvent = findRouterExecutedEvent(
      receipt.logs,
      routerAddress,
      expectedChannel,
      requestHash,
      expectedPayer,
    );
    if (!routerExecutedEvent) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedChannel,
        expectedPayer,
        expectedRequestHash: requestHash,
        type: "router_executed_event_missing",
      });
    }

    const requestAuthorizedEvent = findRequestAuthorizedEvent(receipt.logs, policyPlugin, expectedChannel, requestHash);
    if (!requestAuthorizedEvent) {
      throwAttestationMismatch(requestId, operation.id, {
        expectedChannel,
        expectedPolicyPlugin: policyPlugin,
        expectedRequestHash: requestHash,
        type: "request_authorized_event_missing",
      });
    }

    return {
      txHash,
      gasSponsor: getAddress(transaction.from) as HexAddress,
      settlementPayer: expectedPayer,
      observedBlockNumber: receipt.blockNumber.toString(),
      observedBlockHash: receipt.blockHash ?? requestAuthorizedEvent.blockHash ?? routerExecutedEvent.blockHash,
    };
  }

  private async loadRouterOperation(operationId: string, requestId: string): Promise<OperationSnapshotContext> {
    const context = await this.loadRouterOperationContext(operationId);
    if (!context) {
      throwChannelApiError({
        code: "OPERATION_NOT_FOUND",
        requestId,
      });
    }
    return context;
  }

  private async loadRouterOperationContext(operationId: string): Promise<OperationSnapshotContext | null> {
    const operation = await this.getOperationRepository().getOperationById(operationId);
    if (!operation) {
      return null;
    }
    if (operation.kind !== "tx-plan" || operation.fundingMode !== "router") {
      return null;
    }

    const events = await this.getOperationRepository().listOperationEvents(operationId);
    const snapshot = findTxPlanSnapshot(events);
    if (!snapshot) {
      throw new ChannelApiOperationInvariantError(`Missing tx-plan snapshot for operation ${operationId}`);
    }

    return {
      operation,
      snapshot,
      events,
    };
  }

  private async loadRequestAuthorizedLogs(
    policyPlugin: HexAddress,
    operation: ChannelApiOperationRecord,
    fromBlock: bigint,
    toBlock: bigint,
    requestId: string,
  ): Promise<Array<{ transactionHash?: Hex | null }>> {
    try {
      return (await this.publicClient!.getLogs({
        address: policyPlugin,
        event: requestAuthorizedEventAbi,
        args: {
          channel: getAddress(operation.channelId) as HexAddress,
          requestHash: operation.requestHash as Hex32,
        },
        fromBlock,
        toBlock,
      } as never)) as Array<{ transactionHash?: Hex | null }>;
    } catch (error) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        operationId: operation.id,
        reason: {
          dependency: "request_authorized_logs",
          detail: summarizeError(error),
          fromBlock: fromBlock.toString(),
          toBlock: toBlock.toString(),
        },
      });
    }
  }

  private async resolvePolicyPlugin(
    channelId: HexAddress,
    blockNumber: bigint,
    requestId: string,
  ): Promise<HexAddress> {
    try {
      const policyPlugin = await this.publicClient!.readContract({
        address: channelId,
        abi: ETSChannelABI,
        functionName: "channelApiPolicy",
        blockNumber,
      });
      return getAddress(String(policyPlugin)) as HexAddress;
    } catch (error) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        reason: {
          dependency: "channel_policy",
          detail: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  private async loadObservedBlock(blockNumber: bigint, operationId: string, requestId: string) {
    try {
      return await this.publicClient!.getBlock({ blockNumber });
    } catch (error) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        operationId,
        reason: {
          dependency: "observed_block",
          blockNumber: blockNumber.toString(),
          detail: summarizeError(error),
        },
      });
    }
  }

  private async ensureTransactionReceipt(txHash: Hex, operationId: string, requestId: string): Promise<void> {
    try {
      await this.publicClient!.getTransactionReceipt({ hash: txHash });
    } catch (error) {
      throwChannelApiError({
        code: "UPSTREAM_UNAVAILABLE",
        requestId,
        operationId,
        reason: {
          dependency: "transaction_receipt",
          txHash,
          detail: summarizeError(error),
        },
      });
    }
  }

  private async loadTransactionReceipt(txHash: Hex, operationId: string, requestId: string) {
    try {
      const receipt = await this.publicClient!.getTransactionReceipt({ hash: txHash });
      if (receipt.status !== "success") {
        throwAttestationMismatch(requestId, operationId, {
          receiptStatus: receipt.status,
          txHash,
          type: "receipt_not_success",
        });
      }
      if (!receipt.blockHash) {
        const block = await this.publicClient!.getBlock({ blockNumber: receipt.blockNumber });
        return { ...receipt, blockHash: block.hash };
      }

      return receipt;
    } catch (error) {
      if (isChannelApiErrorException(error)) {
        throw error;
      }
      throwAttestationMismatch(requestId, operationId, {
        detail: error instanceof Error ? error.message : String(error),
        txHash,
        type: "receipt_unavailable",
      });
    }
  }

  private async loadTransaction(txHash: Hex, operationId: string, requestId: string) {
    try {
      return await this.publicClient!.getTransaction({ hash: txHash });
    } catch (error) {
      throwAttestationMismatch(requestId, operationId, {
        detail: error instanceof Error ? error.message : String(error),
        txHash,
        type: "transaction_unavailable",
      });
    }
  }

  private async handleSweepError(operationId: string, error: unknown, source: string): Promise<number> {
    if (isChannelApiErrorException(error)) {
      if (error.channelApiError.code === "ATTESTATION_MISMATCH") {
        return this.failOperation(operationId, error.channelApiError.code, source, error.channelApiError.reason);
      }
      if (error.channelApiError.code === "UPSTREAM_UNAVAILABLE") {
        await this.appendFailureEvent(operationId, source, "upstream_unavailable", error);
        this.options.logger?.warn(
          { err: error, operationId, route: source },
          "Channel API reconciliation skipped an operation because an upstream dependency was unavailable",
        );
        return 0;
      }
    }

    const failureCategory = error instanceof ChannelApiOperationInvariantError ? "invariant" : "internal";
    recordChannelApiReconciliationError(failureCategory);
    await this.appendFailureEvent(operationId, source, failureCategory, error);
    this.options.logger?.warn(
      { err: error, operationId, route: source },
      error instanceof ChannelApiOperationInvariantError
        ? "Channel API reconciliation encountered an operation invariant error"
        : "Channel API reconciliation failed to process an operation",
    );
    return 0;
  }

  private async appendFailureEvent(
    operationId: string,
    source: string,
    failureCategory: string,
    error: unknown,
  ): Promise<void> {
    const repository = this.getOperationRepository();
    if (!repository.appendOperationEvent) {
      return;
    }

    try {
      await repository.appendOperationEvent(operationId, {
        source,
        detailJson: buildReconciliationFailureDetail(failureCategory, error),
      });
    } catch (appendError) {
      recordChannelApiReconciliationError("event_persistence_failed");
      this.options.logger?.warn(
        { err: appendError, operationId, route: `${source}.append_failure_event` },
        "Channel API reconciliation could not persist a last-failure event",
      );
    }
  }

  private warnSkippedSweepPass(route: string, error: unknown, message: string): number {
    recordChannelApiReconciliationError("pass_skipped_rpc");
    this.options.logger?.warn({ err: error, route }, message);
    return 1;
  }

  private async failOperation(
    operationId: string,
    errorCode: ChannelApiErrorCode,
    source: string,
    reason?: Record<string, unknown>,
  ): Promise<number> {
    await this.getOperationRepository().transitionOperation(operationId, {
      toStatus: "failed",
      source,
      errorCode,
      detailJson: reason,
    });
    return 1;
  }

  private getOperationRepository(): ChannelApiOperationRepository {
    this.operationRepository ??= new DrizzleChannelApiOperationRepository();
    return this.operationRepository;
  }
}

function parseAttestOperationBody(body: unknown, requestId: string): AttestOperationBody {
  if (
    typeof body === "object" &&
    body !== null &&
    typeof (body as { txHash?: unknown }).txHash === "string" &&
    /^0x(?:[a-fA-F0-9]{2})+$/.test((body as { txHash: string }).txHash)
  ) {
    return {
      txHash: (body as { txHash: Hex }).txHash,
    };
  }

  throwChannelApiError({
    code: "BAD_REQUEST",
    requestId,
    reason: { expected: { txHash: "0x…" } },
  });
}

function decodeExecuteWithUsdc(data: Hex, operationId: string, requestId: string) {
  try {
    const decoded = decodeFunctionData({
      abi: ChannelApiSettlementRouterABI,
      data,
    });
    if (decoded.functionName !== "executeWithUSDC") {
      throwAttestationMismatch(requestId, operationId, {
        functionName: decoded.functionName,
        type: "unexpected_function",
      });
    }
    return decoded;
  } catch (error) {
    if (isChannelApiErrorException(error)) {
      throw error;
    }
    throwAttestationMismatch(requestId, operationId, {
      detail: error instanceof Error ? error.message : String(error),
      type: "calldata_decode_failed",
    });
  }
}

function normalizeAuthorizedTagRequest(value: Record<string, unknown>): AuthorizedTagRequest {
  return {
    requestVersion: requireLiteralOne(value.requestVersion, "requestVersion"),
    channel: getAddress(String(value.channel)) as HexAddress,
    action: requireSafeNumber(value.action, "action") as AuthorizedTagRequest["action"],
    attributionModeClaim: requireSafeNumber(
      value.attributionModeClaim,
      "attributionModeClaim",
    ) as AuthorizedTagRequest["attributionModeClaim"],
    tagger: getAddress(String(value.tagger)) as HexAddress,
    inputsHash: String(value.inputsHash) as Hex32,
    maxTotalFeeWei: requireBigIntString(value.maxTotalFeeWei, "maxTotalFeeWei"),
    deadline: requireSafeNumber(value.deadline, "deadline"),
    chainId: requireSafeNumber(value.chainId, "chainId"),
    clientRequestId: String(value.clientRequestId),
    policyRevision: requireBigIntString(value.policyRevision, "policyRevision"),
  };
}

function normalizeRouterExecutionIntent(value: Record<string, unknown>): NormalizedRouterExecutionIntent {
  return {
    payer: getAddress(String(value.payer)) as HexAddress,
    channel: getAddress(String(value.channel)) as HexAddress,
    requestHash: String(value.requestHash) as Hex32,
    swapPathHash: String(value.swapPathHash) as Hex32,
    maxUsdcIn: requireBigIntString(value.maxUsdcIn, "maxUsdcIn"),
    policyRevision: requireBigIntString(value.policyRevision, "policyRevision"),
    chainId: requireSafeNumber(value.chainId, "chainId"),
  };
}

function normalizeUsdcAuthorization(value: Record<string, unknown>) {
  return {
    from: getAddress(String(value.from)) as HexAddress,
    to: getAddress(String(value.to)) as HexAddress,
  };
}

function requireSafeNumber(value: unknown, field: string): number {
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "number") {
    return value;
  }
  throw new TypeError(`Invalid numeric field: ${field}`);
}

function requireLiteralOne(value: unknown, field: string): 1 {
  const parsed = requireSafeNumber(value, field);
  if (parsed !== 1) {
    throw new TypeError(`Invalid literal field: ${field}`);
  }
  return 1;
}

function requireBigIntString(value: unknown, field: string): string {
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (typeof value === "number") {
    return BigInt(value).toString();
  }
  if (typeof value === "string") {
    return value;
  }
  throw new TypeError(`Invalid bigint field: ${field}`);
}

function findRouterExecutedEvent(
  logs: readonly unknown[],
  routerAddress: HexAddress,
  channelId: HexAddress,
  requestHash: Hex32,
  payer: HexAddress,
): { blockHash: Hex } | null {
  const parsed = parseEventLogs({
    abi: ChannelApiSettlementRouterABI,
    logs: logs as never,
    strict: false,
  }) as Array<{
    address?: HexAddress;
    blockHash?: Hex | null;
    eventName?: string;
    args?: { channel?: string; payer?: string; requestHash?: string };
  }>;

  for (const log of parsed) {
    if (log.eventName !== "RouterExecuted" || !log.args || !log.address) {
      continue;
    }
    if (
      isAddressEqual(getAddress(log.address) as HexAddress, routerAddress) &&
      isAddressEqual(getAddress(String(log.args.channel)) as HexAddress, channelId) &&
      String(log.args.requestHash).toLowerCase() === requestHash.toLowerCase() &&
      isAddressEqual(getAddress(String(log.args.payer)) as HexAddress, payer)
    ) {
      return {
        blockHash: (log.blockHash ?? `0x${"0".repeat(64)}`) as Hex,
      };
    }
  }

  return null;
}

function findRequestAuthorizedEvent(
  logs: readonly unknown[],
  policyPlugin: HexAddress,
  channelId: HexAddress,
  requestHash: Hex32,
): { blockHash: Hex } | null {
  const parsed = parseEventLogs({
    abi: IChannelApiPolicyABI,
    logs: logs as never,
    strict: false,
  }) as Array<{
    address?: HexAddress;
    blockHash?: Hex | null;
    eventName?: string;
    args?: { channel?: string; requestHash?: string };
  }>;

  for (const log of parsed) {
    if (log.eventName !== "RequestAuthorized" || !log.args || !log.address) {
      continue;
    }
    if (
      isAddressEqual(getAddress(log.address) as HexAddress, policyPlugin) &&
      isAddressEqual(getAddress(String(log.args.channel)) as HexAddress, channelId) &&
      String(log.args.requestHash).toLowerCase() === requestHash.toLowerCase()
    ) {
      return {
        blockHash: (log.blockHash ?? `0x${"0".repeat(64)}`) as Hex,
      };
    }
  }

  return null;
}

function findLatestObservedBlockHash(events: readonly ChannelApiOperationEventRecord[]): Hex | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const detail = events[index]?.detailJson;
    if (
      detail &&
      typeof detail === "object" &&
      typeof (detail as { observedBlockHash?: unknown }).observedBlockHash === "string"
    ) {
      return (detail as { observedBlockHash: Hex }).observedBlockHash;
    }
  }

  return null;
}

function selectFinalityDepth(config: ChannelApiConfig): number {
  return config.blockchain.chainId === 8453 ? config.finality.baseMainnetDepth : config.finality.baseSepoliaDepth;
}

function emptySweepResult(): ReconciliationSweepResult {
  return {
    observed: 0,
    confirmed: 0,
    finalized: 0,
    completed: 0,
    expired: 0,
    reorged: 0,
    failed: 0,
    stuck: 0,
  };
}

function buildReconciliationFailureDetail(failureCategory: string, error: unknown): Record<string, unknown> {
  const detailJson: Record<string, unknown> = {
    actor: "reconciliation",
    failureCategory,
    message: summarizeError(error),
  };

  if (error instanceof Error) {
    detailJson.errorName = error.name;
  }
  if (isChannelApiErrorException(error)) {
    detailJson.code = error.channelApiError.code;
    if (error.channelApiError.reason) {
      detailJson.reason = error.channelApiError.reason;
    }
  }

  return detailJson;
}

function summarizeError(error: unknown): string {
  if (isChannelApiErrorException(error)) {
    return error.channelApiError.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function requireExecuteWithUsdcArgs(
  args: readonly unknown[] | undefined,
  operationId: string,
  requestId: string,
): readonly [
  string,
  Record<string, unknown>,
  Record<string, unknown>,
  Record<string, unknown>,
  Record<string, unknown>,
  Record<string, unknown>,
  Hex,
  Hex,
] {
  if (args && args.length >= 8 && isRecord(args[1]) && isRecord(args[4]) && isRecord(args[5])) {
    return args as readonly [
      string,
      Record<string, unknown>,
      Record<string, unknown>,
      Record<string, unknown>,
      Record<string, unknown>,
      Record<string, unknown>,
      Hex,
      Hex,
    ];
  }

  throwAttestationMismatch(requestId, operationId, {
    type: "unexpected_execute_with_usdc_args",
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function throwAttestationMismatch(requestId: string, operationId: string, reason: Record<string, unknown>): never {
  recordChannelApiAttestationMismatch();
  throwChannelApiError({
    code: "ATTESTATION_MISMATCH",
    requestId,
    operationId,
    reason,
  });
}

const requestAuthorizedEventAbi = IChannelApiPolicyABI.find(
  (entry) => entry.type === "event" && entry.name === "RequestAuthorized",
)!;
