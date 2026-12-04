/**
 * Chain utility functions for ETS
 * Migrated from @ethereum-tag-service/contracts/utils
 */

import { type Chain, base, baseSepolia, hardhat } from "viem/chains";

// ========================================
// Chain Configuration
// ========================================

// Single source of truth for supported chain IDs
const SUPPORTED_CHAIN_IDS = ["8453", "84532", "31337"] as const;
export type SupportedChainId = (typeof SUPPORTED_CHAIN_IDS)[number];

// Strict type without index signature
export type MultiChainConfig = {
  readonly [K in SupportedChainId]: Chain;
};

export const chains: MultiChainConfig = {
  "8453": base,
  "84532": baseSepolia,
  "31337": hardhat,
};

export type SupportedChain = (typeof chains)[SupportedChainId];
export const availableChainIds: readonly SupportedChainId[] = SUPPORTED_CHAIN_IDS;

export const networkNames = {
  "8453": "base",
  "84532": "baseSepolia",
  "31337": "hardhat",
} as const satisfies Record<SupportedChainId, string>;

export type NetworkName = (typeof networkNames)[SupportedChainId];
export const availableNetworkNames = Object.values(networkNames);

// ========================================
// Chain Utilities
// ========================================

/**
 * Retrieves a chain configuration by its ID.
 * @param chainId - The ID of the chain.
 * @returns The corresponding Chain object from the chains configuration.
 * @throws Error if chainId is not supported.
 */
export const getChainById = (chainId: SupportedChainId): SupportedChain => {
  const chain = chains[chainId];
  if (!chain) {
    throw new Error(`Unsupported chain ID: ${chainId}. Supported: ${availableChainIds.join(", ")}`);
  }
  return chain;
};

/**
 * Generates a URL to the block explorer for a given chain, transaction, or address.
 * @param chainId - The ID of the chain.
 * @param type - The type of URL to generate (e.g., "tx" for transaction, "address").
 * @param hash - The hash or identifier for the transaction or address.
 * @returns A string representing the full URL to the block explorer.
 * @throws Error if chain has no block explorer configured (e.g., localhost).
 */
export const getExplorerUrl = (chainId: SupportedChainId, type: "tx" | "address", hash: string): string => {
  if (!hash) {
    throw new Error("Hash is required to generate explorer URL");
  }

  const chain = getChainById(chainId);
  const explorer = chain.blockExplorers?.default;

  if (!explorer) {
    // Local chains don't have block explorers
    if (chainId === "31337") {
      return `[local-chain]/${type}/${hash}`;
    }
    throw new Error(`No block explorer configured for chain ${chainId}`);
  }

  return `${explorer.url}/${type}/${hash}`;
};

// Alchemy-supported chain IDs
type AlchemySupportedChainId = "8453" | "84532";

const alchemyNetworkMap: Record<AlchemySupportedChainId, string> = {
  "8453": "base-mainnet",
  "84532": "base-sepolia",
};

/**
 * Generates the base Alchemy RPC URL for a given chain ID.
 * @param chainId - The chain ID (e.g., "8453" for Base Mainnet, "84532" for Base Sepolia).
 * @returns A string representing the Alchemy RPC URL for the specified chain.
 * @throws Error if chain is not supported by Alchemy.
 */
export const getAlchemyRpcUrl = (chainId: AlchemySupportedChainId): string => {
  const networkName = alchemyNetworkMap[chainId];
  if (!networkName) {
    throw new Error(
      `Unsupported chain ID for Alchemy RPC: ${chainId}. Supported: ${Object.keys(alchemyNetworkMap).join(", ")}`,
    );
  }
  return `https://${networkName}.g.alchemy.com/v2/`;
};

/**
 * Retrieves the Alchemy RPC URL for a specific chain by its ID.
 * @param chainId - The ID of the chain (must be Alchemy-supported).
 * @param alchemyKey - The Alchemy API key to be appended to the URL.
 * @returns A string representing the Alchemy RPC URL for the specified chain.
 */
export function getAlchemyRpcUrlById(chainId: AlchemySupportedChainId, alchemyKey: string): string {
  return `${getAlchemyRpcUrl(chainId)}${alchemyKey}`;
}
