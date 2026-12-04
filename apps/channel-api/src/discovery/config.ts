import type { HexAddress } from "@ethereum-tag-service/channel-api-types";

export type X402Network = "base" | "base-sepolia";

export interface ChannelApiDiscoveryConfigInput {
  chainId: number;
  payTo: HexAddress;
  publicBaseUrl: string;
  basePath?: string;
  defaultChannelRef?: string;
  priceUsd?: string;
  serviceDescription?: string;
  serviceInstructions?: string;
  serviceTitle?: string;
  serviceVersion?: string;
}

export interface ChannelApiDiscoveryConfig {
  basePath: string;
  chainId: number;
  defaultChannelRef: string;
  network: X402Network;
  payTo: HexAddress;
  priceUsd: string;
  publicBaseUrl: string;
  serviceDescription: string;
  serviceInstructions: string;
  serviceTitle: string;
  serviceVersion: string;
}

const DEFAULT_DISCOVERY = {
  defaultChannelRef: "ETSChannel",
  priceUsd: "0.02",
  serviceDescription: "ETS Channel API - tagging via channel-routed sponsored writes and router-funded USDC payments",
  serviceInstructions:
    "Use /openapi.json for schemas and payment metadata. Use /channels to discover registered channels, then follow each capabilities link before calling POST /channels/{channelRef}/tx-plan or POST /channels/{channelRef}/tag.",
  serviceTitle: "ETS Channel API",
  serviceVersion: "1.0.0",
} as const;

export function mapChainIdToX402Network(chainId: number): X402Network {
  if (chainId === 8453) return "base";
  if (chainId === 84532) return "base-sepolia";
  throw new Error(`Unsupported x402 network for chainId ${chainId}`);
}

function normalizePublicBaseUrl(publicBaseUrl: string): string {
  const trimmed = publicBaseUrl.trim();
  if (trimmed.length === 0) {
    throw new Error("publicBaseUrl is required for Channel API discovery");
  }

  const parsed = new URL(trimmed);
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/+$/, "");
}

function normalizeBasePath(basePath: string | undefined): string {
  if (!basePath) return "";
  const normalized = basePath.trim().replace(/^\/+|\/+$/g, "");
  return normalized.length > 0 ? `/${normalized}` : "";
}

export function resolveChannelApiDiscoveryConfig(input: ChannelApiDiscoveryConfigInput): ChannelApiDiscoveryConfig {
  return {
    basePath: normalizeBasePath(input.basePath),
    chainId: input.chainId,
    defaultChannelRef: input.defaultChannelRef ?? DEFAULT_DISCOVERY.defaultChannelRef,
    network: mapChainIdToX402Network(input.chainId),
    payTo: input.payTo,
    priceUsd: input.priceUsd ?? DEFAULT_DISCOVERY.priceUsd,
    publicBaseUrl: normalizePublicBaseUrl(input.publicBaseUrl),
    serviceDescription: input.serviceDescription ?? DEFAULT_DISCOVERY.serviceDescription,
    serviceInstructions: input.serviceInstructions ?? DEFAULT_DISCOVERY.serviceInstructions,
    serviceTitle: input.serviceTitle ?? DEFAULT_DISCOVERY.serviceTitle,
    serviceVersion: input.serviceVersion ?? DEFAULT_DISCOVERY.serviceVersion,
  };
}

export function buildChannelApiPublicUrl(
  config: Pick<ChannelApiDiscoveryConfig, "basePath" | "publicBaseUrl">,
  path: string,
  pathParams: Record<string, string> = {},
): string {
  const expandedPath = Object.entries(pathParams).reduce(
    (current, [key, value]) => current.replaceAll(`{${key}}`, encodeURIComponent(value)),
    path,
  );
  const normalizedPath = expandedPath.startsWith("/") ? expandedPath : `/${expandedPath}`;
  return `${config.publicBaseUrl}${config.basePath}${normalizedPath}`;
}
