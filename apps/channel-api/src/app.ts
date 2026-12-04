import { randomUUID } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { isChannelApiErrorException } from "@ethereum-tag-service/channel-api-types";
import Fastify, { type FastifyInstance } from "fastify";
import type { Logger } from "pino";
import { type ChannelApiConfig, loadChannelApiConfig, validateChannelApiConfig } from "./config/index.js";
import { getStatusCodeForChannelApiError } from "./http/errors.js";
import { createChannelApiLogger } from "./logging/logger.js";
import { registerChannelApiIdempotencyHook } from "./middleware/idempotency.js";
import { recordChannelApiMalformedX402PaymentHeader } from "./observability/metrics.js";
import { initializeOpenTelemetry } from "./observability/otel.js";
import {
  buildRequestLogContext,
  registerChannelApiRequestTracing,
  setRequestError,
  setRequestTelemetryAttributes,
} from "./observability/requestTracing.js";
import { type ChannelApiReadinessService, createChannelApiReadinessService } from "./readiness/service.js";
import type { ChannelApiOperationRepository } from "./repositories/operations.js";
import { registerChannelApiChannelRoutes } from "./routes/channels.js";
import { registerChannelApiLlmsTxtRoute } from "./routes/llms-txt.js";
import { registerChannelApiOpenApiRoute } from "./routes/openapi.js";
import { type OperationReadPublicClient, registerChannelApiOperationRoutes } from "./routes/operations.js";
import { registerChannelApiSystemRoutes } from "./routes/system.js";
import { registerChannelApiWellKnownX402Route } from "./routes/well-known-x402.js";
import {
  type ChannelApiBalancePollerService,
  DefaultChannelApiBalancePollerService,
} from "./services/balance-poller/service.js";
import { type ChannelApiCapabilitiesService, DefaultChannelApiCapabilitiesService } from "./services/capabilities.js";
import { type ChannelApiTxPlanService, DefaultChannelApiTxPlanService } from "./services/planning/tx-plan.js";
import { type ChannelApiQuoteService, DefaultChannelApiQuoteService } from "./services/quote.js";
import {
  type ChannelApiOperationReconciliationService,
  DefaultChannelApiOperationReconciliationService,
} from "./services/reconciliation/service.js";
import { type ChannelApiTagService, DefaultChannelApiTagService } from "./services/tag.js";

export interface BuildChannelApiAppOptions {
  config?: ChannelApiConfig;
  logger?: Logger;
  readinessService?: ChannelApiReadinessService;
  capabilitiesService?: ChannelApiCapabilitiesService;
  balancePollerService?: ChannelApiBalancePollerService;
  quoteService?: ChannelApiQuoteService;
  txPlanService?: ChannelApiTxPlanService;
  reconciliationService?: ChannelApiOperationReconciliationService;
  tagService?: ChannelApiTagService;
  operationRepository?: ChannelApiOperationRepository;
  operationReadClient?: OperationReadPublicClient;
}

function createConfigErrorMessage(errors: string[]): string {
  return `Invalid Channel API configuration:\n${errors.map((error) => `- ${error}`).join("\n")}`;
}

const X402_PAYMENT_HEADER_NAMES = [
  "x-payment",
  "x-payment-signature",
  "payment",
  "payment-authorization",
  "payment-signature",
  "payment-payload",
] as const;

function recordMalformedPaymentHeaders(headers: IncomingHttpHeaders): void {
  for (const headerName of X402_PAYMENT_HEADER_NAMES) {
    const value = headers[headerName];
    const values = Array.isArray(value) ? value : value === undefined ? [] : [value];
    if (values.length === 0) continue;
    if (values.length > 1 || values.some((entry) => typeof entry !== "string" || entry.trim().length === 0)) {
      recordChannelApiMalformedX402PaymentHeader(headerName);
    }
  }
}

export async function buildChannelApiApp(
  options: BuildChannelApiAppOptions = {},
): Promise<FastifyInstance<any, any, any, any>> {
  const config = options.config ?? loadChannelApiConfig();
  const validationErrors = validateChannelApiConfig(config);
  if (validationErrors.length > 0) {
    throw new Error(createConfigErrorMessage(validationErrors));
  }

  initializeOpenTelemetry(config);

  const logger = options.logger ?? createChannelApiLogger();
  const readinessService = options.readinessService ?? createChannelApiReadinessService(config);
  const capabilitiesService = options.capabilitiesService ?? new DefaultChannelApiCapabilitiesService({ config });
  const balancePollerService =
    options.balancePollerService ?? new DefaultChannelApiBalancePollerService({ config, logger });
  const quoteService = options.quoteService ?? new DefaultChannelApiQuoteService({ config, capabilitiesService });
  const txPlanService =
    options.txPlanService ??
    new DefaultChannelApiTxPlanService({
      config,
      capabilitiesService,
      operationRepository: options.operationRepository,
    });
  const reconciliationService =
    options.reconciliationService ??
    new DefaultChannelApiOperationReconciliationService({
      config,
      logger,
      operationRepository: options.operationRepository,
    });
  const tagService = options.tagService ?? new DefaultChannelApiTagService({ config, capabilitiesService });

  const app = Fastify({
    bodyLimit: config.thresholds.requestBodyLimitBytes,
    loggerInstance: logger,
    disableRequestLogging: true,
    genReqId: (request) => {
      const headerRequestId = request.headers["x-request-id"];
      return typeof headerRequestId === "string" && headerRequestId.length > 0 ? headerRequestId : randomUUID();
    },
  });

  registerChannelApiRequestTracing(app);
  app.addHook("onRequest", async (request) => {
    recordMalformedPaymentHeaders(request.headers);
  });
  registerChannelApiIdempotencyHook(app);
  app.server.once("listening", () => {
    void balancePollerService.start().catch((error) => {
      logger.warn({ err: error, route: "balance-poller.listen" }, "Channel API balance poller failed to start");
    });
  });

  app.setErrorHandler((error, request, reply) => {
    setRequestError(request, error);
    if (isChannelApiErrorException(error)) {
      void reply.status(getStatusCodeForChannelApiError(error.channelApiError.code)).send(error.channelApiError);
      return;
    }

    const routeOptions = request.routeOptions as { url?: string } | undefined;
    const routerPath = (request as { routerPath?: string | undefined }).routerPath ?? routeOptions?.url ?? request.url;
    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : undefined;
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      setRequestTelemetryAttributes(request, { reason: errorMessage, status: "BAD_REQUEST" });
      void reply.status(statusCode).send({
        code: "BAD_REQUEST",
        message: errorMessage,
        requestId: request.id,
      });
      return;
    }

    request.log.error(
      buildRequestLogContext(request, {
        err: error,
        method: request.method,
        routerPath,
      }),
      "Unhandled Channel API request error",
    );
    void reply.status(500).send({
      code: "INTERNAL",
      message: "Internal server error",
      requestId: request.id,
    });
  });

  app.addHook("onClose", async () => {
    await balancePollerService.close();
    await reconciliationService.close();
    await capabilitiesService.close();
  });
  app.addHook("onReady", async () => {
    await reconciliationService.start();
  });

  await registerChannelApiOpenApiRoute(app, { config });
  await registerChannelApiWellKnownX402Route(app, { config });
  await registerChannelApiLlmsTxtRoute(app, { config });
  await registerChannelApiSystemRoutes(app, { config, readinessService });
  await registerChannelApiChannelRoutes(app, { config, capabilitiesService, quoteService, txPlanService, tagService });
  await registerChannelApiOperationRoutes(app, {
    config,
    operationRepository: options.operationRepository,
    publicClient: options.operationReadClient,
    reconciliationService,
  });
  return app;
}
