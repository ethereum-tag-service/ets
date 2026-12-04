import type { FastifyInstance } from "fastify";
import type { ChannelApiConfig } from "../config/index.js";
import {
  CHANNEL_API_DISCOVERY_CACHE_CONTROL,
  buildDiscoveryLogContext,
  getCachedWellKnownX402Document,
  getChannelApiDiscoveryRegistry,
} from "../discovery/registry.js";
import { recordChannelApiDiscoveryRequest } from "../observability/metrics.js";
import {
  buildRequestLogContext,
  setRequestTelemetryAttributes,
  withRequestStageSpan,
} from "../observability/requestTracing.js";
import { CHANNEL_API_DISCOVERY_LOG_ROUTES, resolveChannelApiRouteDiscoveryConfig } from "./discovery-config.js";

export interface ChannelApiWellKnownX402RouteOptions {
  config: ChannelApiConfig;
}

export async function registerChannelApiWellKnownX402Route(
  app: FastifyInstance<any, any, any, any>,
  { config }: ChannelApiWellKnownX402RouteOptions,
): Promise<void> {
  app.get("/.well-known/x402", async (request, reply) => {
    setRequestTelemetryAttributes(request, {
      action: "x402.discovery",
      route: "x402",
    });

    let discoveryConfig: ReturnType<typeof resolveChannelApiRouteDiscoveryConfig>;
    try {
      discoveryConfig = resolveChannelApiRouteDiscoveryConfig(request, config);
    } catch (error) {
      recordChannelApiDiscoveryRequest("x402", "invalid");
      setRequestTelemetryAttributes(request, {
        reason: error instanceof Error ? error.message : "invalid",
        status: "invalid",
      });
      throw error;
    }
    const document = await withRequestStageSpan(request, "x402_discovery_render", () =>
      getCachedWellKnownX402Document(getChannelApiDiscoveryRegistry(), discoveryConfig),
    );

    setRequestTelemetryAttributes(request, { status: "ok" });
    recordChannelApiDiscoveryRequest("x402", "ok");
    request.log.info(
      buildRequestLogContext(request, {
        discovery: buildDiscoveryLogContext(CHANNEL_API_DISCOVERY_LOG_ROUTES.wellKnownX402, discoveryConfig, "ok"),
      }),
      "Channel API x402 discovery document served",
    );

    return reply.header("cache-control", CHANNEL_API_DISCOVERY_CACHE_CONTROL).send(document);
  });
}
