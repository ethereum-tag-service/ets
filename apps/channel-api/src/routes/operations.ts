import {
  type ChannelApiError,
  type OperationResponse,
  createChannelApiError,
  defaultChannelApiErrorMessages,
  isChannelApiErrorException,
  operationResponseSchema,
} from "@ethereum-tag-service/channel-api-types";
import type { FastifyInstance } from "fastify";
import {
  http,
  HttpRequestError,
  type PublicClient,
  RpcRequestError,
  SocketClosedError,
  TimeoutError,
  createPublicClient,
  isAddressEqual,
} from "viem";
import { base, baseSepolia } from "viem/chains";
import type { ChannelApiConfig } from "../config/index.js";
import { getStatusCodeForChannelApiError } from "../http/errors.js";
import { requireIdempotencyKey } from "../middleware/idempotency.js";
import {
  buildRequestLogContext,
  setRequestCorrelationAttributes,
  setRequestError,
  setRequestTelemetryAttributes,
  withRequestStageSpan,
} from "../observability/requestTracing.js";
import {
  type ChannelApiOperationRepository,
  DrizzleChannelApiOperationRepository,
} from "../repositories/operations.js";
import { UNKNOWN_GAS_SPONSOR, findTxPlanSnapshot } from "../services/planning/snapshot.js";
import {
  type ChannelApiOperationReconciliationService,
  DefaultChannelApiOperationReconciliationService,
} from "../services/reconciliation/service.js";

export type OperationReadPublicClient = Pick<PublicClient, "getBlockNumber">;

export interface ChannelApiOperationsRoutesOptions {
  config: ChannelApiConfig;
  operationRepository?: ChannelApiOperationRepository;
  publicClient?: OperationReadPublicClient;
  reconciliationService?: ChannelApiOperationReconciliationService;
}

function createOperationNotFoundError(requestId: string): ChannelApiError {
  return createChannelApiError({
    code: "OPERATION_NOT_FOUND",
    requestId,
  });
}

interface ConfirmationDepthResult {
  depth: number;
  rpcUnavailable: boolean;
  rpcError?: unknown;
}

async function calculateConfirmationDepth(
  observedBlockNumber: string | null,
  publicClient?: OperationReadPublicClient,
): Promise<ConfirmationDepthResult> {
  if (!observedBlockNumber || !publicClient) {
    return { depth: 0, rpcUnavailable: false };
  }

  try {
    const latestBlockNumber = Number(await publicClient.getBlockNumber());
    const observed = Number(observedBlockNumber);
    return { depth: Math.max(latestBlockNumber - observed + 1, 0), rpcUnavailable: false };
  } catch (error) {
    // RPC failure: cannot compute true depth. Return 0 so the response schema
    // (non-negative integer) is still satisfied. Caller MUST log the rpcError
    // so operators can distinguish "0 confirmations because just-observed"
    // from "0 because RPC was unreachable". Tranche B should add an explicit
    // confirmationDepthAvailable / lastRpcError field to the response schema
    // so API consumers can detect this case too.
    return { depth: 0, rpcUnavailable: true, rpcError: error };
  }
}

export async function registerChannelApiOperationRoutes(
  app: FastifyInstance<any, any, any, any>,
  options: ChannelApiOperationsRoutesOptions,
): Promise<void> {
  let operationRepository = options.operationRepository;
  const getOperationRepository = (): ChannelApiOperationRepository => {
    operationRepository ??= new DrizzleChannelApiOperationRepository();
    return operationRepository;
  };
  const publicClient =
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
  const reconciliationService =
    options.reconciliationService ??
    new DefaultChannelApiOperationReconciliationService({
      config: options.config,
      operationRepository: options.operationRepository,
    });

  app.get<{ Params: { operationId: string } }>("/operations/:operationId", async (request, reply) => {
    try {
      setRequestTelemetryAttributes(request, {
        action: "operations.get",
        route: "operations_get",
      });
      const repository = getOperationRepository();
      const operation = await withRequestStageSpan(request, "recover_operation", () =>
        repository.getOperationById(request.params.operationId),
      );
      if (!operation) {
        setRequestTelemetryAttributes(request, {
          reason: "OPERATION_NOT_FOUND",
          status: "OPERATION_NOT_FOUND",
        });
        return reply.status(404).send(createOperationNotFoundError(request.id));
      }
      const txPlanSnapshot =
        operation.kind === "tx-plan"
          ? findTxPlanSnapshot(
              await withRequestStageSpan(request, "load_operation_events", () =>
                repository.listOperationEvents(operation.id),
              ),
            )
          : null;

      const confirmationDepthResult = await calculateConfirmationDepth(operation.observedBlockNumber, publicClient);
      if (confirmationDepthResult.rpcUnavailable) {
        request.log.warn(
          buildRequestLogContext(request, {
            err: confirmationDepthResult.rpcError,
            operationId: operation.id,
            observedBlockNumber: operation.observedBlockNumber,
            route: "operations.get",
          }),
          "Channel API RPC unavailable while computing confirmationDepth — returning 0 (operators: distinguish from genuine 0-confirmations via this log)",
        );
      }
      const confirmationDepth = confirmationDepthResult.depth;
      setRequestCorrelationAttributes(request, {
        requestId: request.id,
        operationId: operation.id,
        requestHash: operation.requestHash,
        channelId: operation.channelId,
        fundingMode: operation.fundingMode,
        attributionMode: operation.attributionMode,
        txHash: operation.txHash ?? undefined,
      });
      setRequestTelemetryAttributes(request, {
        finalityStatus: operation.finalityStatus,
        fundingMode: operation.fundingMode,
        attributionMode: operation.attributionMode,
        operationId: operation.id,
        requestHash: operation.requestHash,
        status: operation.status,
        txHash: operation.txHash ?? undefined,
      });

      const response = buildOperationResponse(operation, confirmationDepth, txPlanSnapshot);

      request.log.debug(
        buildRequestLogContext(request, {
          route: "operations.get",
          operationId: operation.id,
          status: operation.status,
        }),
        "Channel API operation recovered from the durable ledger",
      );

      return reply.send(response);
    } catch (error) {
      setRequestError(request, error);
      if (isChannelApiErrorException(error)) {
        setRequestTelemetryAttributes(request, {
          operationId: error.channelApiError.operationId,
          reason: error.channelApiError.code,
          status: error.channelApiError.code,
        });
        return reply.status(getStatusCodeForChannelApiError(error.channelApiError.code)).send(error.channelApiError);
      }

      const channelApiError = isRpcUnavailableError(error)
        ? createChannelApiError({
            code: "UPSTREAM_UNAVAILABLE",
            requestId: request.id,
            reason: {
              dependency: "rpc",
              detail: error instanceof Error ? error.message : String(error),
            },
          })
        : createChannelApiError({
            code: "INTERNAL",
            requestId: request.id,
          });
      setRequestTelemetryAttributes(request, {
        reason: channelApiError.code,
        status: channelApiError.code,
      });
      return reply.status(getStatusCodeForChannelApiError(channelApiError.code)).send(channelApiError);
    }
  });

  app.post<{ Params: { operationId: string }; Body: unknown }>(
    "/operations/:operationId/attest",
    {
      config: {
        channelApi: {
          requireIdempotencyKey: true,
        },
      },
    },
    async (request, reply) => {
      try {
        setRequestTelemetryAttributes(request, {
          action: "operations.attest",
          fundingMode: "router",
          route: "operations_attest",
        });
        const operation = await withRequestStageSpan(request, "attest_operation", () =>
          reconciliationService.attestOperation(
            request.params.operationId,
            request.body,
            request.id,
            requireIdempotencyKey(request),
          ),
        );
        const repository = getOperationRepository();
        const txPlanSnapshot =
          operation.kind === "tx-plan"
            ? findTxPlanSnapshot(
                await withRequestStageSpan(request, "load_operation_events", () =>
                  repository.listOperationEvents(operation.id),
                ),
              )
            : null;
        const confirmationDepthResult = await calculateConfirmationDepth(operation.observedBlockNumber, publicClient);
        if (confirmationDepthResult.rpcUnavailable) {
          request.log.warn(
            buildRequestLogContext(request, {
              err: confirmationDepthResult.rpcError,
              operationId: operation.id,
              observedBlockNumber: operation.observedBlockNumber,
              route: "operations.attest",
            }),
            "Channel API RPC unavailable while computing confirmationDepth after attestation",
          );
        }

        setRequestTelemetryAttributes(request, {
          attributionMode: operation.attributionMode,
          channelId: operation.channelId,
          finalityStatus: operation.finalityStatus,
          operationId: operation.id,
          requestHash: operation.requestHash,
          status: operation.status,
          txHash: operation.txHash ?? undefined,
        });
        return reply.send(buildOperationResponse(operation, confirmationDepthResult.depth, txPlanSnapshot));
      } catch (error) {
        if (isChannelApiErrorException(error)) {
          setRequestTelemetryAttributes(request, {
            operationId: error.channelApiError.operationId,
            reason: error.channelApiError.code,
            status: error.channelApiError.code,
          });
          return reply.status(getStatusCodeForChannelApiError(error.channelApiError.code)).send(error.channelApiError);
        }

        throw error;
      }
    },
  );
}

function buildOperationResponse(
  operation: {
    id: string;
    kind: string;
    fundingMode: string;
    attributionMode: string;
    channelId: string;
    requestHash: string;
    status: string;
    finalityStatus: string;
    observedBlockNumber: string | null;
    txHash: string | null;
    gasSponsor: string;
    feeSponsor: string;
    settlementPayer: string | null;
    maxTotalFeeWei: string;
    quotedTotalFeeWei: string;
    maxUsdcIn: string | null;
    policyRevision: string;
    errorCode: keyof typeof defaultChannelApiErrorMessages | null;
    createdAt: Date;
    updatedAt: Date;
  },
  confirmationDepth: number,
  txPlanSnapshot: ReturnType<typeof findTxPlanSnapshot>,
): OperationResponse {
  return operationResponseSchema.parse({
    operationId: operation.id,
    kind: operation.kind,
    fundingMode: operation.fundingMode,
    attributionMode: operation.attributionMode,
    channelId: operation.channelId,
    requestHash: operation.requestHash,
    status: operation.status,
    finality: {
      status: operation.finalityStatus,
      confirmationDepth,
      observedBlockNumber: operation.observedBlockNumber ? Number(operation.observedBlockNumber) : undefined,
    },
    txHash: operation.txHash ?? undefined,
    requestId: txPlanSnapshot?.requestId,
    sponsor: {
      gasSponsor: isAddressEqual(operation.gasSponsor as `0x${string}`, UNKNOWN_GAS_SPONSOR)
        ? undefined
        : operation.gasSponsor,
      feeSponsor: operation.feeSponsor,
      settlementPayer: operation.settlementPayer ?? undefined,
    },
    quote: {
      maxTotalFeeWei: operation.maxTotalFeeWei,
      quotedTotalFeeWei: operation.quotedTotalFeeWei,
      maxUsdcIn: operation.maxUsdcIn ?? undefined,
    },
    policyRevision: operation.policyRevision,
    error: operation.errorCode
      ? {
          code: operation.errorCode,
          message: defaultChannelApiErrorMessages[operation.errorCode],
        }
      : undefined,
    createdAt: operation.createdAt.toISOString(),
    updatedAt: operation.updatedAt.toISOString(),
    expiresAt: txPlanSnapshot?.planExpiresAt,
  });
}

function isRpcUnavailableError(error: unknown): boolean {
  return hasErrorCause(
    error,
    (candidate) =>
      candidate instanceof TimeoutError ||
      candidate instanceof HttpRequestError ||
      candidate instanceof RpcRequestError ||
      candidate instanceof SocketClosedError,
  );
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
