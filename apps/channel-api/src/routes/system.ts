import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ChannelApiConfig } from "../config/index.js";
import { channelApiMetricsRegistry } from "../observability/metrics.js";
import {
  buildRequestLogContext,
  setRequestCorrelationAttributes,
  setRequestTelemetryAttributes,
  withRequestStageSpan,
} from "../observability/requestTracing.js";
import type { ChannelApiReadinessService } from "../readiness/service.js";

export interface ChannelApiSystemRoutesOptions {
  config: ChannelApiConfig;
  readinessService: ChannelApiReadinessService;
}

export async function registerChannelApiSystemRoutes(
  app: FastifyInstance<any, any, any, any>,
  { config, readinessService }: ChannelApiSystemRoutesOptions,
): Promise<void> {
  app.get("/healthz", async (request) => {
    setRequestTelemetryAttributes(request, {
      action: "health.check",
      route: "health",
      status: "ok",
    });
    setRequestCorrelationAttributes(request, { requestId: request.id });
    request.log.debug(buildRequestLogContext(request, { route: "healthz" }), "Channel API health check completed");

    return {
      status: "ok",
      service: "channel-api",
      buildSha: config.runtime.buildSha,
      chainId: config.blockchain.chainId,
      environment: config.runtime.environment,
      uptimeSec: Math.floor(process.uptime()),
    };
  });

  const handleReadiness = async (request: FastifyRequest, reply: FastifyReply) => {
    setRequestTelemetryAttributes(request, {
      action: "readiness.check",
      route: "ready",
    });
    const report = await withRequestStageSpan(request, "ready_check", () => readinessService.check());
    setRequestCorrelationAttributes(request, {
      requestId: request.id,
      channelId: `chain:${report.chainId}`,
    });
    setRequestTelemetryAttributes(request, {
      status: report.status,
    });
    request.log.info(
      buildRequestLogContext(request, {
        route: "readyz",
        readinessStatus: report.status,
      }),
      "Channel API readiness check completed",
    );

    return reply.code(report.status === "ready" ? 200 : 503).send(report);
  };

  app.get("/readyz", handleReadiness);
  app.get("/health", handleReadiness);

  app.get("/metrics", async (request, reply) => {
    setRequestTelemetryAttributes(request, {
      action: "metrics.scrape",
      route: "metrics",
      status: "ok",
    });
    const body = await withRequestStageSpan(request, "metrics_render", async () =>
      channelApiMetricsRegistry.metricsText(),
    );
    return reply.header("content-type", channelApiMetricsRegistry.contentType).send(body);
  });
}
