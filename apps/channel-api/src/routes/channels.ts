import { isChannelApiErrorException } from "@ethereum-tag-service/channel-api-types";
import type { FastifyInstance } from "fastify";
import type { ChannelApiConfig } from "../config/index.js";
import {
  buildDiscoveryLogContext,
  buildPaymentRequiredResponse,
  findChannelApiDiscoveryRoute,
} from "../discovery/registry.js";
import { sendPaymentRequiredResponse, shouldEmitTagPaymentRequiredResponse } from "../discovery/x402-response.js";
import { getStatusCodeForChannelApiError } from "../http/errors.js";
import { requireIdempotencyKey } from "../middleware/idempotency.js";
import { recordChannelApiPaymentRequiredEmitted } from "../observability/metrics.js";
import { setRequestTelemetryAttributes, withRequestStageSpan } from "../observability/requestTracing.js";
import type { ChannelApiCapabilitiesService } from "../services/capabilities.js";
import type { ChannelApiTxPlanService } from "../services/planning/tx-plan.js";
import type { ChannelApiQuoteService } from "../services/quote.js";
import type { ChannelApiTagService } from "../services/tag.js";
import { resolveChannelApiRouteDiscoveryConfig } from "./discovery-config.js";
import { registerChannelApiTxPlanRoutes } from "./tx-plan.js";

export interface ChannelApiChannelRoutesOptions {
  config: ChannelApiConfig;
  capabilitiesService: ChannelApiCapabilitiesService;
  quoteService: ChannelApiQuoteService;
  txPlanService: ChannelApiTxPlanService;
  tagService: ChannelApiTagService;
}

export async function registerChannelApiChannelRoutes(
  app: FastifyInstance<any, any, any, any>,
  { config, capabilitiesService, quoteService, txPlanService, tagService }: ChannelApiChannelRoutesOptions,
): Promise<void> {
  app.get<{ Querystring: { cursor?: string; limit?: string } }>("/channels", async (request, reply) => {
    try {
      setRequestTelemetryAttributes(request, {
        action: "channels.list",
        route: "channels",
      });
      const channels = await withRequestStageSpan(request, "list_channels", () =>
        capabilitiesService.listChannels(request.query, request.id),
      );
      setRequestTelemetryAttributes(request, {
        status: "ok",
      });
      return reply.send(channels);
    } catch (error) {
      if (isChannelApiErrorException(error)) {
        setRequestTelemetryAttributes(request, {
          reason: error.channelApiError.code,
          status: error.channelApiError.code,
        });
        return reply.status(getStatusCodeForChannelApiError(error.channelApiError.code)).send(error.channelApiError);
      }

      throw error;
    }
  });

  app.get<{ Params: { channelRef: string } }>("/channels/:channelRef/capabilities", async (request, reply) => {
    try {
      setRequestTelemetryAttributes(request, {
        action: "capabilities.get",
        route: "capabilities",
      });
      const capabilities = await withRequestStageSpan(request, "resolve_channel", () =>
        capabilitiesService.getCapabilities(request.params.channelRef, request.id),
      );
      setRequestTelemetryAttributes(request, {
        channelId: capabilities.channelId,
        policyRevision: capabilities.policyRevision,
        status: "ok",
      });
      return reply.send(capabilities);
    } catch (error) {
      if (isChannelApiErrorException(error)) {
        setRequestTelemetryAttributes(request, {
          reason: error.channelApiError.code,
          status: error.channelApiError.code,
        });
        return reply.status(getStatusCodeForChannelApiError(error.channelApiError.code)).send(error.channelApiError);
      }

      throw error;
    }
  });

  app.post<{ Params: { channelRef: string }; Body: unknown }>("/channels/:channelRef/quote", async (request, reply) => {
    try {
      setRequestTelemetryAttributes(request, {
        action: "quote.preview",
        route: "quote",
      });
      const quote = await withRequestStageSpan(request, "canonicalize_quote", () =>
        quoteService.getQuote(request.params.channelRef, request.body, request.id),
      );
      setRequestTelemetryAttributes(request, {
        channelId: quote.channelId,
        policyRevision: quote.policyRevision,
        requestHash: quote.requestHash,
        status: "ok",
      });
      return reply.send(quote);
    } catch (error) {
      if (isChannelApiErrorException(error)) {
        setRequestTelemetryAttributes(request, {
          reason: error.channelApiError.code,
          status: error.channelApiError.code,
        });
        return reply.status(getStatusCodeForChannelApiError(error.channelApiError.code)).send(error.channelApiError);
      }

      throw error;
    }
  });

  await registerChannelApiTxPlanRoutes(app, { txPlanService });

  app.post<{ Params: { channelRef: string }; Body: unknown }>(
    "/channels/:channelRef/tag",
    {
      config: {
        channelApi: {
          requireIdempotencyKey: false,
        },
      },
    },
    async (request, reply) => {
      try {
        setRequestTelemetryAttributes(request, {
          action: "tag.submit",
          route: "tag",
        });
        if (shouldEmitTagPaymentRequiredResponse(request.body, request.headers)) {
          const discoveryConfig = resolveChannelApiRouteDiscoveryConfig(request, config);
          const tagRoute = findChannelApiDiscoveryRoute("channels_channelRef_tag");
          if (!tagRoute) {
            throw new Error("Channel API tag route is missing from the discovery registry");
          }
          const paymentRequired = buildPaymentRequiredResponse(tagRoute, discoveryConfig, {
            channelRef: request.params.channelRef,
          });
          recordChannelApiPaymentRequiredEmitted("tag");
          setRequestTelemetryAttributes(request, {
            fundingMode: "router",
            reason: "PAYMENT_REQUIRED",
            status: "payment_required",
          });
          request.log.info(
            {
              requestId: request.id,
              action: "tag.payment_required",
              route: "tag",
              status: "payment_required",
              channelRef: request.params.channelRef,
              discovery: buildDiscoveryLogContext(tagRoute, discoveryConfig, "ok"),
            },
            "Channel API x402 payment required response emitted",
          );
          return sendPaymentRequiredResponse(reply, paymentRequired);
        }

        setRequestTelemetryAttributes(request, {
          fundingMode: "sponsored",
        });
        const idempotencyKey = requireIdempotencyKey(request);
        const response = await withRequestStageSpan(request, "submit", () =>
          tagService.submitTag(request.params.channelRef, request.body, request.id, idempotencyKey),
        );
        setRequestTelemetryAttributes(request, {
          attributionMode: response.body.attribution.mode,
          channelId: response.body.channelId,
          finalityStatus: response.body.finality?.status,
          operationId: response.body.operationId,
          status: response.body.status,
          txHash: response.body.txHash,
        });
        return reply.status(response.statusCode).send(response.body);
      } catch (error) {
        if (isChannelApiErrorException(error)) {
          setRequestTelemetryAttributes(request, {
            operationId: error.channelApiError.operationId,
            reason: error.channelApiError.code,
            status: error.channelApiError.code,
          });
          const code =
            error.channelApiError.code === "SUBMISSION_UNKNOWN"
              ? 202
              : getStatusCodeForChannelApiError(error.channelApiError.code);
          return reply.status(code).send(error.channelApiError);
        }

        throw error;
      }
    },
  );
}
