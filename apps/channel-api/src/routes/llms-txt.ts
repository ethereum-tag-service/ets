import type { FastifyInstance } from "fastify";
import type { ChannelApiConfig } from "../config/index.js";
import {
  CHANNEL_API_DISCOVERY_CACHE_CONTROL,
  buildDiscoveryLogContext,
  getCachedLlmsTxt,
  getChannelApiDiscoveryRegistry,
} from "../discovery/registry.js";
import { recordChannelApiDiscoveryRequest } from "../observability/metrics.js";
import {
  buildRequestLogContext,
  setRequestTelemetryAttributes,
  withRequestStageSpan,
} from "../observability/requestTracing.js";
import { CHANNEL_API_DISCOVERY_LOG_ROUTES, resolveChannelApiRouteDiscoveryConfig } from "./discovery-config.js";

export interface ChannelApiLlmsTxtRouteOptions {
  config: ChannelApiConfig;
}

export async function registerChannelApiLlmsTxtRoute(
  app: FastifyInstance<any, any, any, any>,
  { config }: ChannelApiLlmsTxtRouteOptions,
): Promise<void> {
  app.get("/llms.txt", async (request, reply) => {
    setRequestTelemetryAttributes(request, {
      action: "llms.discovery",
      route: "llms",
    });

    let discoveryConfig: ReturnType<typeof resolveChannelApiRouteDiscoveryConfig>;
    try {
      discoveryConfig = resolveChannelApiRouteDiscoveryConfig(request, config);
    } catch (error) {
      recordChannelApiDiscoveryRequest("llms", "invalid");
      setRequestTelemetryAttributes(request, {
        reason: error instanceof Error ? error.message : "invalid",
        status: "invalid",
      });
      throw error;
    }

    const document = await withRequestStageSpan(request, "llms_discovery_render", () =>
      getCachedLlmsTxt(getChannelApiDiscoveryRegistry(), discoveryConfig),
    );

    setRequestTelemetryAttributes(request, { status: "ok" });
    recordChannelApiDiscoveryRequest("llms", "ok");
    request.log.info(
      buildRequestLogContext(request, {
        discovery: buildDiscoveryLogContext(CHANNEL_API_DISCOVERY_LOG_ROUTES.llms, discoveryConfig, "ok"),
      }),
      "Channel API llms.txt discovery document served",
    );

    return reply
      .header("cache-control", CHANNEL_API_DISCOVERY_CACHE_CONTROL)
      .type("text/markdown; charset=utf-8")
      .send(document);
  });
}
