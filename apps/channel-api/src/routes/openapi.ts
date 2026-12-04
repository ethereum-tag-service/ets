import type { FastifyInstance } from "fastify";
import type { ChannelApiConfig } from "../config/index.js";
import {
  CHANNEL_API_DISCOVERY_CACHE_CONTROL,
  buildDiscoveryLogContext,
  getCachedChannelApiOpenApiDocument,
  getChannelApiDiscoveryRegistry,
} from "../discovery/registry.js";
import { recordChannelApiDiscoveryRequest } from "../observability/metrics.js";
import {
  buildRequestLogContext,
  setRequestTelemetryAttributes,
  withRequestStageSpan,
} from "../observability/requestTracing.js";
import { CHANNEL_API_DISCOVERY_LOG_ROUTES, resolveChannelApiRouteDiscoveryConfig } from "./discovery-config.js";

export interface ChannelApiOpenApiRouteOptions {
  config: ChannelApiConfig;
}

export async function registerChannelApiOpenApiRoute(
  app: FastifyInstance<any, any, any, any>,
  { config }: ChannelApiOpenApiRouteOptions,
): Promise<void> {
  app.get("/openapi.json", async (request, reply) => {
    setRequestTelemetryAttributes(request, {
      action: "openapi.discovery",
      route: "openapi",
    });

    let discoveryConfig: ReturnType<typeof resolveChannelApiRouteDiscoveryConfig>;
    try {
      discoveryConfig = resolveChannelApiRouteDiscoveryConfig(request, config);
    } catch (error) {
      recordChannelApiDiscoveryRequest("openapi", "invalid");
      setRequestTelemetryAttributes(request, {
        reason: error instanceof Error ? error.message : "invalid",
        status: "invalid",
      });
      throw error;
    }
    const document = await withRequestStageSpan(request, "openapi_discovery_render", () =>
      getCachedChannelApiOpenApiDocument(getChannelApiDiscoveryRegistry(), discoveryConfig),
    );

    setRequestTelemetryAttributes(request, { status: "ok" });
    recordChannelApiDiscoveryRequest("openapi", "ok");
    request.log.info(
      buildRequestLogContext(request, {
        discovery: buildDiscoveryLogContext(CHANNEL_API_DISCOVERY_LOG_ROUTES.openapi, discoveryConfig, "ok"),
      }),
      "Channel API OpenAPI discovery document served",
    );

    return reply.header("cache-control", CHANNEL_API_DISCOVERY_CACHE_CONTROL).send(document);
  });
}
