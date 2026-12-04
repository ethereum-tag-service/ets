/**
 * Subgraph URL computation for ETS
 *
 * Computes subgraph URLs based on environment and target versions.
 * Target versions are the "blessed" versions that consumers should use.
 *
 * Workflow for upgrading subgraph version:
 * 1. Deploy new subgraph via data-api (bumps data-api/src/version.ts)
 * 2. Test with env var override: SUBGRAPH_VERSION_STAGING=0.0.17
 * 3. Once verified, update TARGET_VERSIONS below
 * 4. Commit + deploy consumers
 */

import type { EnvironmentName } from "./types.js";

/** Valid environment names for runtime validation */
const VALID_ENVIRONMENTS: readonly EnvironmentName[] = ["local", "baseSepolia", "staging", "production"] as const;

/** Default ETS Graph Studio account query key */
const DEFAULT_GRAPH_STUDIO_QUERY_KEY = "87165";

// Base URLs for The Graph
const GRAPH_STUDIO_BASE = "https://api.studio.thegraph.com/query";
const GRAPH_LOCAL_BASE = "http://localhost:8000/subgraphs/name";

/**
 * Target subgraph versions per environment.
 * These are the "blessed" versions that consumers should use.
 * Update these after verifying a new deployment is stable.
 *
 * Can be overridden via environment variables:
 * - SUBGRAPH_VERSION_BASE_SEPOLIA
 * - SUBGRAPH_VERSION_STAGING
 * - SUBGRAPH_VERSION_PRODUCTION
 */
const TARGET_VERSIONS: Record<EnvironmentName, string> = {
  local: "dev",
  baseSepolia: "0.1.5",
  staging: "0.1.5",
  // Production subgraph not yet deployed — keep explicit marker so consumers fail
  // loudly rather than silently querying the wrong chain.
  production: "0.0.28",
};

/**
 * Subgraph deployment names by environment.
 * Note: baseSepolia and staging share the same subgraph name because
 * staging runs on Base Sepolia testnet (same chain, same deployment).
 */
const SUBGRAPH_NAMES: Record<EnvironmentName, string> = {
  local: "ets-local",
  baseSepolia: "ets-base-sepolia-staging",
  staging: "ets-base-sepolia-staging",
  production: "ets-base-production",
};

/**
 * Get the Graph Studio query key, with env var override support.
 * Can be overridden via GRAPH_STUDIO_QUERY_KEY for testing or key rotation.
 */
function getGraphStudioKey(): string {
  const envKey = process.env.GRAPH_STUDIO_QUERY_KEY?.trim();
  if (envKey) {
    return envKey;
  }
  return DEFAULT_GRAPH_STUDIO_QUERY_KEY;
}

/**
 * Get the target version for an environment, with env var override support.
 * Environment variable takes precedence if set and non-empty.
 * Falls back to TARGET_VERSIONS constant.
 */
function getTargetVersion(environment: EnvironmentName): string {
  const envVarMap: Partial<Record<EnvironmentName, string | undefined>> = {
    baseSepolia: process.env.SUBGRAPH_VERSION_BASE_SEPOLIA,
    staging: process.env.SUBGRAPH_VERSION_STAGING,
    production: process.env.SUBGRAPH_VERSION_PRODUCTION,
  };

  const envOverride = envVarMap[environment]?.trim();
  if (envOverride) {
    // Strip leading 'v' if accidentally provided
    if (envOverride.startsWith("v")) {
      return envOverride.slice(1);
    }
    return envOverride;
  }

  return TARGET_VERSIONS[environment];
}

/**
 * Validate and normalize a version string.
 * @throws Error if version format is invalid
 */
function validateVersion(version: string): string {
  const trimmed = version.trim();

  if (!trimmed) {
    throw new Error(
      "[getSubgraphConfig] Empty version string provided. Use { useLatest: true } for latest or omit version for target version.",
    );
  }

  // Strip leading 'v' if provided (common mistake)
  const cleanVersion = trimmed.startsWith("v") ? trimmed.slice(1) : trimmed;

  // Basic semver format check (x.y.z with optional prerelease)
  if (!/^\d+\.\d+\.\d+/.test(cleanVersion)) {
    throw new Error(
      `[getSubgraphConfig] Invalid version format "${version}". Expected semver format (e.g., "0.0.17"). Use { useLatest: true } for latest.`,
    );
  }

  return cleanVersion;
}

/**
 * Validate environment name at runtime.
 * @throws Error if environment is not valid
 */
function validateEnvironment(environment: string): asserts environment is EnvironmentName {
  if (!VALID_ENVIRONMENTS.includes(environment as EnvironmentName)) {
    throw new Error(
      `[getSubgraphConfig] Invalid environment "${environment}". Valid options: ${VALID_ENVIRONMENTS.join(", ")}`,
    );
  }
}

/**
 * Subgraph configuration
 */
export interface SubgraphConfig {
  /** Full query URL */
  url: string;
  /** Subgraph name */
  name: string;
  /** Version label (e.g., "dev", "v0.0.16") */
  versionLabel: string;
  /** Whether this is a local deployment */
  isLocal: boolean;
}

/**
 * Options for subgraph URL computation
 */
export interface SubgraphUrlOptions {
  /**
   * Use specific version instead of target version.
   * Should be semver format without "v" prefix (e.g., "0.0.17").
   * Cannot be combined with useLatest.
   */
  version?: string;
  /**
   * Use "latest" instead of pinned target version.
   * Not recommended for production - prefer pinned versions.
   * Cannot be combined with version.
   */
  useLatest?: boolean;
  /** Override the default subgraph name */
  subgraphName?: string;
}

/**
 * Get the subgraph URL for a given environment
 *
 * By default, returns URL pointing to the target version for that environment.
 * Use options.useLatest=true to get the "latest" URL (not recommended for production).
 * Use options.version to specify an explicit version.
 *
 * @param environment - The environment name
 * @param options - Optional configuration
 * @returns The computed subgraph URL
 * @throws Error if environment or version is invalid
 */
export function getSubgraphUrl(environment: EnvironmentName, options: SubgraphUrlOptions = {}): string {
  const config = getSubgraphConfig(environment, options);
  return config.url;
}

/**
 * Get full subgraph configuration for a given environment
 *
 * @param environment - The environment name
 * @param options - Optional configuration
 * @returns Full subgraph configuration
 * @throws Error if environment or version is invalid, or if both version and useLatest are specified
 */
export function getSubgraphConfig(environment: EnvironmentName, options: SubgraphUrlOptions = {}): SubgraphConfig {
  // Runtime validation (TypeScript types are erased at runtime)
  validateEnvironment(environment);

  // Validate mutually exclusive options
  if (options.version && options.useLatest) {
    throw new Error("[getSubgraphConfig] Cannot specify both 'version' and 'useLatest' - they are mutually exclusive.");
  }

  const subgraphName = options.subgraphName ?? SUBGRAPH_NAMES[environment];
  const isLocal = environment === "local";

  if (isLocal) {
    // Local graph node doesn't support version-based URLs.
    // options.version and options.useLatest are ignored for local environments.
    return {
      url: `${GRAPH_LOCAL_BASE}/${subgraphName}`,
      name: subgraphName,
      versionLabel: "dev",
      isLocal: true,
    };
  }

  // Determine version label
  let versionLabel: string;
  if (options.version) {
    const cleanVersion = validateVersion(options.version);
    versionLabel = `v${cleanVersion}`;
  } else if (options.useLatest) {
    versionLabel = "latest";
  } else {
    const targetVersion = getTargetVersion(environment);
    versionLabel = `v${targetVersion}`;
  }

  const queryKey = getGraphStudioKey();
  // Graph Studio routes pinned versions at /<versionLabel> (e.g., /v0.0.28),
  // but the "latest" alias only resolves under /version/latest. Branch accordingly.
  const versionPath = versionLabel === "latest" ? `version/${versionLabel}` : versionLabel;
  const url = `${GRAPH_STUDIO_BASE}/${queryKey}/${subgraphName}/${versionPath}`;

  // Sanity check the URL
  if (url.includes("undefined") || url.includes("null")) {
    throw new Error(
      `[getSubgraphConfig] Generated invalid URL containing undefined/null: "${url}". Check environment "${environment}" configuration.`,
    );
  }

  return {
    url,
    name: subgraphName,
    versionLabel,
    isLocal: false,
  };
}

/**
 * Get the current target version for an environment
 * Useful for displaying which version is configured
 */
export function getTargetSubgraphVersion(environment: EnvironmentName): string {
  validateEnvironment(environment);
  return getTargetVersion(environment);
}

/**
 * Get the Graph Studio query key (useful for direct API access).
 * Can be overridden via GRAPH_STUDIO_QUERY_KEY environment variable.
 */
export function getGraphStudioQueryKey(): string {
  return getGraphStudioKey();
}

/**
 * Get the subgraph name for an environment
 */
export function getSubgraphName(environment: EnvironmentName): string {
  validateEnvironment(environment);
  return SUBGRAPH_NAMES[environment];
}
