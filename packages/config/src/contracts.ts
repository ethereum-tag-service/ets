/**
 * Contract configuration management
 * Uses dynamic imports to avoid circular dependency with @ethereum-tag-service/contracts
 */

import type { Address } from "viem";
import type { ContractAddresses, Environment } from "./types.js";

/**
 * Get contract addresses for the current environment
 * Wraps the contracts package with environment-aware logic
 *
 * Uses environment name (local, staging, production) to load the correct
 * deployment, supporting dual Base Mainnet deployments (staging + production)
 *
 * Note: Uses dynamic import to avoid circular dependency since contracts
 * package imports from config (for Clanker addresses).
 */
export async function getContractConfig(env: Environment): Promise<ContractAddresses> {
  try {
    // Dynamic import to avoid circular dependency
    // @ts-expect-error - Dynamic import resolved at runtime, not build time
    const deployments = await import("@ethereum-tag-service/contracts/deployments");
    const getContractAddresses = deployments.getContractAddresses as (env: string) => Promise<Record<string, string>>;

    // Get contract addresses using environment name (local, staging, production)
    // This supports dual deployments on Base Mainnet with deployment-id suffixes
    const addresses = await getContractAddresses(env.name);

    if (!addresses) {
      throw new Error(`No contracts deployed for environment: ${env.name} (chain ${env.network.chainId})`);
    }

    // Add environment-specific logic
    const config: ContractAddresses = {
      // Core contracts from deployments
      accessControls: addresses.accessControls as Address,
      core: addresses.core as Address,
      token: addresses.token as Address,
      target: addresses.target as Address,
      channelFactory: addresses.channelFactory as Address,

      // Clanker Address Helper (all environments)
      clankerAddressHelper: addresses.clankerAddressHelper as Address,

      // Mock contracts (local only)
      mockZoraFactory: env.name === "local" ? (addresses.mockZoraFactory as Address) : undefined,

      // External contracts (staging and production on Base Mainnet)
      zoraFactory:
        env.name === "production" || env.name === "staging"
          ? ("0x777777751622c0d3258f214F9DF38E35BF45baF3" as Address) // Zora factory on Base Mainnet
          : undefined,
    };

    return config;
  } catch (error: unknown) {
    // If contracts package not available or no deployments
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`Contract loading failed: ${message}`);
    return {};
  }
}

/**
 * Validate that required contracts are deployed
 */
export function validateContracts(
  contracts: ContractAddresses,
  required: string[] = ["core", "token", "target"],
): { valid: boolean; missing: string[] } {
  const missing: string[] = [];

  for (const name of required) {
    if (!contracts[name as keyof ContractAddresses]) {
      missing.push(name);
    }
  }

  return {
    valid: missing.length === 0,
    missing,
  };
}

/**
 * Get a specific contract address with validation
 */
export function requireContract(contracts: ContractAddresses, name: keyof ContractAddresses): Address {
  const address = contracts[name];
  if (!address || typeof address !== "string") {
    throw new Error(`Contract ${name} not deployed`);
  }
  return address as Address;
}

/**
 * Get contract ABIs (uses dynamic import to avoid circular dependency)
 */
export async function getContractABIs(): Promise<Record<string, unknown>> {
  // @ts-expect-error - Dynamic import resolved at runtime, not build time
  const ABIs = await import("@ethereum-tag-service/contracts/abis");
  return {
    ETSTokenABI: ABIs.ETSTokenABI,
    ETSTargetABI: ABIs.ETSTargetABI,
    ETSAccessControlsABI: ABIs.ETSAccessControlsABI,
    ETSCoreABI: ABIs.ETSCoreABI,
    ETSChannelABI: ABIs.ETSChannelABI,
    ETSChannelFactoryABI: ABIs.ETSChannelFactoryABI,
  };
}
