import { isIP } from "node:net";
import type { HexAddress } from "@ethereum-tag-service/channel-api-types";

export type ChannelApiSignerKind = "hex" | "kms" | "hsm";

export interface ChannelApiSignerConfig {
  kind: ChannelApiSignerKind;
  localDevPrivateKey?: string;
  remoteRef?: string;
  remoteRegion?: string;
}

export interface ChannelApiTestFaucetConfig {
  type: "circle-testnet";
  url: string;
  note: string;
}

export interface ChannelApiConfig {
  runtime: {
    nodeEnv: string;
    environment: string;
    buildSha: string;
  };
  service: {
    host: string;
    port: number;
  };
  blockchain: {
    rpcUrl?: string;
    chainId: number;
  };
  discovery: {
    basePath?: string;
    defaultChannelRef: string;
    payTo?: HexAddress;
    priceUsd: string;
    publicBaseUrl?: string;
    serviceDescription: string;
    serviceInstructions: string;
    serviceTitle: string;
    serviceVersion: string;
    testFaucet?: ChannelApiTestFaucetConfig;
  };
  features: {
    enabled: boolean;
    routerEnabled: boolean;
    sponsoredEnabled: boolean;
    writeFrozen: boolean;
    waitForIndexDefault: boolean;
  };
  storage: {
    postgresUrl?: string;
    postgresSchema: string;
    redisUrl?: string;
  };
  finality: {
    baseSepoliaDepth: number;
    baseMainnetDepth: number;
  };
  router: {
    usdcSlippageBpsBaseSepolia: number;
    usdcSlippageBpsBaseMainnet: number;
  };
  thresholds: {
    requestBodyLimitBytes: number;
    submitterWarnBalanceP95Multiplier: number;
    submitterPageBalanceP95Multiplier: number;
    submitterTopUpTargetP95Multiplier: number;
    readyzMaxDbPingMs: number;
    readyzMaxRedisPingMs: number;
    readyzMaxRpcLatencyMs: number;
    readyzCacheTtlMs: number;
    capabilitiesLogChunkBlocks: number;
    capabilitiesLogFromBlock?: bigint;
    operationReconciliationPollMs: number;
    operationReconciliationBackfillBlocks: number;
    operationStaleThresholdSec: number;
  };
  observability: {
    otelServiceName: string;
    otelExporterOtlpEndpoint?: string;
    otelExporterOtlpHeaders?: string;
  };
  identities: {
    submitter: ChannelApiSignerConfig;
    treasury: ChannelApiSignerConfig;
  };
}

const DEFAULTS = {
  nodeEnv: "development",
  environment: "development",
  buildSha: "dev",
  host: "0.0.0.0",
  port: 3001,
  chainId: 31337,
  postgresSchema: "channel_api",
  baseSepoliaDepth: 6,
  baseMainnetDepth: 12,
  usdcSlippageBpsBaseSepolia: 500,
  usdcSlippageBpsBaseMainnet: 100,
  requestBodyLimitBytes: 65_536,
  submitterWarnBalanceP95Multiplier: 10,
  submitterPageBalanceP95Multiplier: 3,
  submitterTopUpTargetP95Multiplier: 100,
  readyzMaxDbPingMs: 250,
  readyzMaxRedisPingMs: 250,
  readyzMaxRpcLatencyMs: 1_500,
  readyzCacheTtlMs: 2_000,
  capabilitiesLogChunkBlocks: 5_000,
  discoveryDefaultChannelRef: "ETSChannel",
  discoveryPriceUsd: "0.02",
  discoveryServiceDescription:
    "ETS Channel API - tagging via channel-routed sponsored writes and router-funded USDC payments",
  discoveryServiceInstructions:
    "Use /openapi.json for schemas and payment metadata. Use /channels to discover registered channels, then follow each capabilities link before calling POST /channels/{channelRef}/tx-plan or POST /channels/{channelRef}/tag.",
  discoveryServiceTitle: "ETS Channel API",
  discoveryServiceVersion: "1.0.0",
  discoveryTestFaucetNote: "Base Sepolia testnet USDC. Required for router-mode tagging.",
  operationReconciliationPollMs: 5_000,
  operationReconciliationBackfillBlocks: 500,
  operationStaleThresholdSec: 300,
  otelServiceName: "channel-api",
} as const;

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value === "true";
}

function parseOptionalString(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function parseOptionalAddress(value: string | undefined, label: string): HexAddress | undefined {
  const trimmed = parseOptionalString(value);
  if (!trimmed) return undefined;
  if (!/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
    throw new Error(`Invalid ${label} address: ${value}`);
  }
  return trimmed as HexAddress;
}

function parseOptionalPublicMetadataUrl(value: string | undefined, label: string): string | undefined {
  const trimmed = parseOptionalString(value);
  if (!trimmed) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (error) {
    throw new Error(`Invalid ${label} URL: ${value}`, { cause: error });
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`${label} must use http or https`);
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`${label} must not include credentials, query strings, or fragments`);
  }

  return parsed.toString();
}

function parseInteger(value: string | undefined, fallback: number): number {
  if (!value) return fallback;

  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid integer value: ${value}`);
  }

  return parsed;
}

function loadTestFaucetConfig(env: NodeJS.ProcessEnv): ChannelApiTestFaucetConfig | undefined {
  const url = parseOptionalPublicMetadataUrl(env.CHANNEL_API_TEST_FAUCET_URL, "CHANNEL_API_TEST_FAUCET_URL");
  if (!url) return undefined;
  return {
    type: "circle-testnet",
    url,
    note: parseOptionalString(env.CHANNEL_API_TEST_FAUCET_NOTE) ?? DEFAULTS.discoveryTestFaucetNote,
  };
}

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

function isProductionChannelApiEnvironment(config: ChannelApiConfig): boolean {
  return config.runtime.environment === "production";
}

function isSafePositiveUsdPrice(value: string): boolean {
  return /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(value) && Number(value) > 0;
}

function getUnsafePublicBaseUrlReason(publicBaseUrl: string, production: boolean): string | null {
  let parsed: URL;
  try {
    parsed = new URL(publicBaseUrl);
  } catch {
    return "CHANNEL_API_PUBLIC_BASE_URL must be a valid absolute URL";
  }

  if (parsed.protocol !== "https:") {
    return "CHANNEL_API_PUBLIC_BASE_URL must use https in production-like environments";
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const ipVersion = isIP(hostname);
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".test") ||
    hostname.endsWith(".invalid") ||
    hostname === "0.0.0.0" ||
    hostname === "::1" ||
    hostname.startsWith("127.") ||
    hostname.startsWith("10.") ||
    hostname.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname) ||
    (ipVersion === 6 && (hostname.startsWith("fc") || hostname.startsWith("fd")))
  ) {
    return "CHANNEL_API_PUBLIC_BASE_URL must not advertise localhost or private hostnames";
  }

  if (production && /\b(staging|stage|dev|test|local)\b/.test(hostname.replaceAll("-", "."))) {
    return "CHANNEL_API_PUBLIC_BASE_URL must not advertise staging or test hostnames in production";
  }

  return null;
}

function parseOptionalBigInt(value: string | undefined, label: string): bigint | undefined {
  if (!value) return undefined;

  try {
    const parsed = BigInt(value);
    if (parsed < 0n) {
      throw new Error("must be non-negative");
    }
    return parsed;
  } catch (error) {
    throw new Error(`Invalid ${label} value: ${value}`, { cause: error });
  }
}

function parseSignerKind(value: string | undefined, fallback: ChannelApiSignerKind): ChannelApiSignerKind {
  if (!value) return fallback;
  if (value === "hex" || value === "kms" || value === "hsm") return value;
  throw new Error(`Invalid signer kind: ${value}`);
}

function loadSignerConfig(
  env: NodeJS.ProcessEnv,
  options: {
    defaultKind: ChannelApiSignerKind;
    keyEnv: string;
    kindEnv: string;
    refEnv: string;
    regionEnv: string;
  },
): ChannelApiSignerConfig {
  return {
    kind: parseSignerKind(env[options.kindEnv], options.defaultKind),
    localDevPrivateKey: env[options.keyEnv],
    remoteRef: env[options.refEnv],
    remoteRegion: env[options.regionEnv],
  };
}

export function loadChannelApiConfig(env: NodeJS.ProcessEnv = process.env): ChannelApiConfig {
  return {
    runtime: {
      nodeEnv: env.NODE_ENV || DEFAULTS.nodeEnv,
      environment: env.CHANNEL_API_ENV || env.NETWORK || env.NODE_ENV || DEFAULTS.environment,
      buildSha: env.COMMIT_SHA || env.BUILD_SHA || env.SOURCE_COMMIT || DEFAULTS.buildSha,
    },
    service: {
      host: env.CHANNEL_API_HOST || DEFAULTS.host,
      port: parseInteger(env.CHANNEL_API_PORT, DEFAULTS.port),
    },
    blockchain: {
      rpcUrl: parseOptionalString(env.CHANNEL_API_RPC_URL || env.RPC_URL),
      chainId: parseInteger(env.CHAIN_ID, DEFAULTS.chainId),
    },
    discovery: {
      basePath: parseOptionalString(env.CHANNEL_API_PUBLIC_BASE_PATH),
      defaultChannelRef:
        parseOptionalString(env.CHANNEL_API_DISCOVERY_DEFAULT_CHANNEL_REF) ?? DEFAULTS.discoveryDefaultChannelRef,
      payTo: parseOptionalAddress(
        env.CHANNEL_API_DISCOVERY_PAY_TO || env.CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS,
        "CHANNEL_API_DISCOVERY_PAY_TO",
      ),
      priceUsd: parseOptionalString(env.CHANNEL_API_DISCOVERY_PRICE_USD) ?? DEFAULTS.discoveryPriceUsd,
      publicBaseUrl: parseOptionalString(env.CHANNEL_API_PUBLIC_BASE_URL),
      serviceDescription:
        parseOptionalString(env.CHANNEL_API_DISCOVERY_SERVICE_DESCRIPTION) ?? DEFAULTS.discoveryServiceDescription,
      serviceInstructions:
        parseOptionalString(env.CHANNEL_API_DISCOVERY_SERVICE_INSTRUCTIONS) ?? DEFAULTS.discoveryServiceInstructions,
      serviceTitle: parseOptionalString(env.CHANNEL_API_DISCOVERY_SERVICE_TITLE) ?? DEFAULTS.discoveryServiceTitle,
      serviceVersion:
        parseOptionalString(env.CHANNEL_API_DISCOVERY_SERVICE_VERSION) ?? DEFAULTS.discoveryServiceVersion,
      testFaucet: loadTestFaucetConfig(env),
    },
    features: {
      enabled: parseBoolean(env.CHANNEL_API_ENABLED, false),
      routerEnabled: parseBoolean(env.CHANNEL_API_ROUTER_ENABLED, true),
      sponsoredEnabled: parseBoolean(env.CHANNEL_API_SPONSORED_ENABLED, true),
      writeFrozen: parseBoolean(env.CHANNEL_API_WRITE_FROZEN, false),
      waitForIndexDefault: parseBoolean(env.CHANNEL_API_WAIT_FOR_INDEX_DEFAULT, false),
    },
    storage: {
      postgresUrl: parseOptionalString(env.CHANNEL_API_POSTGRES_URL),
      postgresSchema: env.CHANNEL_API_POSTGRES_SCHEMA || DEFAULTS.postgresSchema,
      redisUrl: parseOptionalString(env.CHANNEL_API_REDIS_URL),
    },
    finality: {
      baseSepoliaDepth: parseInteger(env.CHANNEL_API_FINALITY_DEPTH_BASE_SEPOLIA, DEFAULTS.baseSepoliaDepth),
      baseMainnetDepth: parseInteger(env.CHANNEL_API_FINALITY_DEPTH_BASE_MAINNET, DEFAULTS.baseMainnetDepth),
    },
    router: {
      usdcSlippageBpsBaseSepolia: parseInteger(
        env.CHANNEL_API_USDC_SLIPPAGE_BPS_BASE_SEPOLIA,
        DEFAULTS.usdcSlippageBpsBaseSepolia,
      ),
      usdcSlippageBpsBaseMainnet: parseInteger(
        env.CHANNEL_API_USDC_SLIPPAGE_BPS_BASE_MAINNET,
        DEFAULTS.usdcSlippageBpsBaseMainnet,
      ),
    },
    thresholds: {
      requestBodyLimitBytes: Math.max(
        1_024,
        parseInteger(env.CHANNEL_API_REQUEST_BODY_LIMIT_BYTES, DEFAULTS.requestBodyLimitBytes),
      ),
      submitterWarnBalanceP95Multiplier: parseInteger(
        env.CHANNEL_API_SUBMITTER_WARN_BALANCE_P95_MULTIPLIER,
        DEFAULTS.submitterWarnBalanceP95Multiplier,
      ),
      submitterPageBalanceP95Multiplier: parseInteger(
        env.CHANNEL_API_SUBMITTER_PAGE_BALANCE_P95_MULTIPLIER,
        DEFAULTS.submitterPageBalanceP95Multiplier,
      ),
      submitterTopUpTargetP95Multiplier: parseInteger(
        env.CHANNEL_API_SUBMITTER_TOP_UP_TARGET_P95_MULTIPLIER,
        DEFAULTS.submitterTopUpTargetP95Multiplier,
      ),
      readyzMaxDbPingMs: parseInteger(env.CHANNEL_API_READYZ_MAX_DB_PING_MS, DEFAULTS.readyzMaxDbPingMs),
      readyzMaxRedisPingMs: parseInteger(env.CHANNEL_API_READYZ_MAX_REDIS_PING_MS, DEFAULTS.readyzMaxRedisPingMs),
      readyzMaxRpcLatencyMs: parseInteger(env.CHANNEL_API_READYZ_MAX_RPC_LATENCY_MS, DEFAULTS.readyzMaxRpcLatencyMs),
      readyzCacheTtlMs: parseInteger(env.CHANNEL_API_READYZ_CACHE_TTL_MS, DEFAULTS.readyzCacheTtlMs),
      capabilitiesLogChunkBlocks: Math.max(
        1,
        parseInteger(env.CHANNEL_API_CAPABILITIES_LOG_CHUNK_BLOCKS, DEFAULTS.capabilitiesLogChunkBlocks),
      ),
      capabilitiesLogFromBlock: parseOptionalBigInt(
        env.CHANNEL_API_CAPABILITIES_LOG_FROM_BLOCK,
        "CHANNEL_API_CAPABILITIES_LOG_FROM_BLOCK",
      ),
      operationReconciliationPollMs: Math.max(
        1_000,
        parseInteger(env.CHANNEL_API_OPERATION_RECONCILIATION_POLL_MS, DEFAULTS.operationReconciliationPollMs),
      ),
      operationReconciliationBackfillBlocks: Math.max(
        1,
        parseInteger(
          env.CHANNEL_API_OPERATION_RECONCILIATION_BACKFILL_BLOCKS,
          DEFAULTS.operationReconciliationBackfillBlocks,
        ),
      ),
      operationStaleThresholdSec: Math.max(
        1,
        parseInteger(env.CHANNEL_API_OPERATION_STALE_THRESHOLD_SEC, DEFAULTS.operationStaleThresholdSec),
      ),
    },
    observability: {
      otelServiceName: env.CHANNEL_API_OTEL_SERVICE_NAME || DEFAULTS.otelServiceName,
      otelExporterOtlpEndpoint: env.CHANNEL_API_OTEL_EXPORTER_OTLP_ENDPOINT,
      otelExporterOtlpHeaders: env.CHANNEL_API_OTEL_EXPORTER_OTLP_HEADERS,
    },
    identities: {
      submitter: loadSignerConfig(env, {
        defaultKind: "hex",
        keyEnv: "ETS_CHANNEL_API_KEY",
        kindEnv: "CHANNEL_API_SUBMITTER_SIGNER_KIND",
        refEnv: "CHANNEL_API_SUBMITTER_SIGNER_REF",
        regionEnv: "CHANNEL_API_SUBMITTER_SIGNER_REGION",
      }),
      treasury: loadSignerConfig(env, {
        defaultKind: "hex",
        keyEnv: "ETS_CHANNEL_API_TREASURY_KEY",
        kindEnv: "CHANNEL_API_TREASURY_SIGNER_KIND",
        refEnv: "CHANNEL_API_TREASURY_SIGNER_REF",
        regionEnv: "CHANNEL_API_TREASURY_SIGNER_REGION",
      }),
    },
  };
}

export function validateChannelApiConfig(config: ChannelApiConfig): string[] {
  const errors: string[] = [];

  if (!config.features.enabled) {
    return errors;
  }

  if (!config.storage.postgresUrl) {
    errors.push("CHANNEL_API_POSTGRES_URL is required when CHANNEL_API_ENABLED=true");
  }

  if (!config.blockchain.rpcUrl) {
    errors.push("CHANNEL_API_RPC_URL or RPC_URL is required when CHANNEL_API_ENABLED=true");
  }

  if (!isSafePositiveUsdPrice(config.discovery.priceUsd)) {
    errors.push("CHANNEL_API_DISCOVERY_PRICE_USD must be a positive USD decimal string");
  }

  if (isProductionLikeChannelApiEnvironment(config)) {
    if (!config.discovery.publicBaseUrl) {
      errors.push("CHANNEL_API_PUBLIC_BASE_URL is required in production-like Channel API environments");
    } else {
      const unsafeBaseUrlReason = getUnsafePublicBaseUrlReason(
        config.discovery.publicBaseUrl,
        isProductionChannelApiEnvironment(config),
      );
      if (unsafeBaseUrlReason) errors.push(unsafeBaseUrlReason);
    }

    if (!config.discovery.payTo || config.discovery.payTo.toLowerCase() === ZERO_ADDRESS) {
      errors.push("CHANNEL_API_DISCOVERY_PAY_TO or CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS must be a non-zero address");
    }

    if (config.discovery.priceUsd === DEFAULTS.discoveryPriceUsd) {
      errors.push(
        "CHANNEL_API_DISCOVERY_PRICE_USD must be explicitly reviewed; the default 0.02 USD placeholder is not allowed",
      );
    }

    if (
      config.blockchain.chainId !== 8453 &&
      !(config.blockchain.chainId === 84532 && !isProductionChannelApiEnvironment(config))
    ) {
      errors.push(
        "x402 discovery output is limited to Base mainnet in production and Base Sepolia for non-production validation",
      );
    }
  }

  if (!config.identities.submitter.localDevPrivateKey && !config.identities.submitter.remoteRef) {
    errors.push("Channel API submitter signer requires ETS_CHANNEL_API_KEY or CHANNEL_API_SUBMITTER_SIGNER_REF");
  }

  if (!config.identities.treasury.localDevPrivateKey && !config.identities.treasury.remoteRef) {
    errors.push("Channel API treasury signer requires ETS_CHANNEL_API_TREASURY_KEY or CHANNEL_API_TREASURY_SIGNER_REF");
  }

  return errors;
}

export function isProductionLikeChannelApiEnvironment(config: ChannelApiConfig): boolean {
  return (
    config.runtime.nodeEnv === "production" ||
    config.runtime.environment === "staging" ||
    config.runtime.environment === "production"
  );
}

export function isRedisRequiredForChannelApi(config: ChannelApiConfig): boolean {
  return isProductionLikeChannelApiEnvironment(config);
}
