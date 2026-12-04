import type { HexAddress } from "@ethereum-tag-service/channel-api-types";
import type { FastifyRequest } from "fastify";
import type { ChannelApiConfig } from "../config/index.js";
import { type ChannelApiDiscoveryConfig, resolveChannelApiDiscoveryConfig } from "../discovery/config.js";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as HexAddress;
const LOCAL_DEV_CHAIN_ID = 31337;
const LOCAL_DISCOVERY_CHAIN_ID = 84532;

export const CHANNEL_API_DISCOVERY_LOG_ROUTES = {
  llms: {
    method: "GET",
    operationId: "llms_txt",
    path: "/llms.txt",
  },
  openapi: {
    method: "GET",
    operationId: "openapi_json",
    path: "/openapi.json",
  },
  wellKnownX402: {
    method: "GET",
    operationId: "well_known_x402",
    path: "/.well-known/x402",
  },
} as const;

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const first = raw?.split(",")[0]?.trim();
  return first && first.length > 0 ? first : undefined;
}

function resolveRequestPublicBaseUrl(request: FastifyRequest, config: ChannelApiConfig): string {
  const forwardedProto = firstHeaderValue(request.headers["x-forwarded-proto"]);
  const protocol = forwardedProto === "https" || forwardedProto === "http" ? forwardedProto : request.protocol;
  const host =
    firstHeaderValue(request.headers["x-forwarded-host"]) ??
    firstHeaderValue(request.headers.host) ??
    `${config.service.host}:${config.service.port}`;

  return `${protocol}://${host}`;
}

function resolveDiscoveryChainId(config: ChannelApiConfig): number {
  if (
    config.blockchain.chainId === LOCAL_DEV_CHAIN_ID &&
    (config.runtime.nodeEnv === "test" || config.runtime.environment === "development")
  ) {
    return LOCAL_DISCOVERY_CHAIN_ID;
  }

  return config.blockchain.chainId;
}

export function resolveChannelApiRouteDiscoveryConfig(
  request: FastifyRequest,
  config: ChannelApiConfig,
): ChannelApiDiscoveryConfig {
  return resolveChannelApiDiscoveryConfig({
    basePath: config.discovery.basePath,
    chainId: resolveDiscoveryChainId(config),
    defaultChannelRef: config.discovery.defaultChannelRef,
    payTo: config.discovery.payTo ?? ZERO_ADDRESS,
    priceUsd: config.discovery.priceUsd,
    publicBaseUrl: config.discovery.publicBaseUrl ?? resolveRequestPublicBaseUrl(request, config),
    serviceDescription: config.discovery.serviceDescription,
    serviceInstructions: config.discovery.serviceInstructions,
    serviceTitle: config.discovery.serviceTitle,
    serviceVersion: config.discovery.serviceVersion,
  });
}
