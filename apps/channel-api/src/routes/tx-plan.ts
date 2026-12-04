import { createChannelApiError, isChannelApiErrorException } from "@ethereum-tag-service/channel-api-types";
import type { FastifyInstance } from "fastify";
import { getStatusCodeForChannelApiError } from "../http/errors.js";
import { requireIdempotencyKey } from "../middleware/idempotency.js";
import { setRequestTelemetryAttributes, withRequestStageSpan } from "../observability/requestTracing.js";
import { IdempotencyConflictError } from "../repositories/operations.js";
import type { ChannelApiTxPlanService } from "../services/planning/tx-plan.js";

export interface ChannelApiTxPlanRoutesOptions {
  txPlanService: ChannelApiTxPlanService;
}

export async function registerChannelApiTxPlanRoutes(
  app: FastifyInstance<any, any, any, any>,
  { txPlanService }: ChannelApiTxPlanRoutesOptions,
): Promise<void> {
  app.post<{ Params: { channelRef: string }; Body: unknown }>(
    "/channels/:channelRef/tx-plan",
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
          action: "tx_plan.create",
          fundingMode: "router",
          route: "tx_plan",
        });
        const response = await withRequestStageSpan(request, "plan", () =>
          txPlanService.createPlan(request.params.channelRef, request.body, request.id, requireIdempotencyKey(request)),
        );
        setRequestTelemetryAttributes(request, {
          channelId: response.request.channel,
          operationId: response.operationId,
          policyRevision: response.policyRevision,
          requestHash: response.requestHash,
          status: response.status,
        });
        return reply.send(response);
      } catch (error) {
        if (error instanceof IdempotencyConflictError) {
          setRequestTelemetryAttributes(request, {
            operationId: error.operationId,
            reason: "IDEMPOTENCY_CONFLICT",
            status: "IDEMPOTENCY_CONFLICT",
          });
          return reply.status(409).send(
            createChannelApiError({
              code: "IDEMPOTENCY_CONFLICT",
              requestId: request.id,
              operationId: error.operationId,
              reason: {
                idempotencyKey: error.idempotencyKey,
              },
            }),
          );
        }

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
