import { parseEther } from "viem";

/**
 * ETS System Configuration Settings
 *
 * Centralized configuration for all ETS system parameters.
 * Used by both test fixtures and deployment scripts.
 */

export interface ETSSettings {
  // Token Configuration
  TAG_MIN_STRING_LENGTH: number;
  TAG_MAX_STRING_LENGTH: number;

  // Target Configuration
  TARGET_MAX_STRING_LENGTH: number;

  // Platform Configuration
  TAGGING_FEE: string; // ETH amount as string for compatibility
  TARGET_DATA_FEE: string; // ETH per raw input carrying a non-empty target-data envelope

  // Auction Configuration (legacy, may be removed)
  OWNERSHIP_TERM_LENGTH: number;
  MAX_AUCTIONS: number;
  TIME_BUFFER: number;
  RESERVE_PRICE: string;
  MIN_INCREMENT_BID_PERCENTAGE: number;
  DURATION: number;
  CREATOR_PERCENTAGE: number;

  // Channel Configuration
  CHANNEL_NAME: string;
  CHANNEL_SYMBOL: string;

  // Zora Configuration (network-specific)
  ZORA_FACTORY_ADDRESS?: string;
  ZORA_POOL_CONFIG?: string;
}

/**
 * Default settings for all networks
 */
export const DEFAULT_SETTINGS: ETSSettings = {
  // Token Configuration
  TAG_MIN_STRING_LENGTH: 2,
  TAG_MAX_STRING_LENGTH: 32,

  // Target Configuration
  TARGET_MAX_STRING_LENGTH: 512,

  // Platform Configuration
  TAGGING_FEE: "0.0001",
  TARGET_DATA_FEE: "0.0001",

  // Auction Configuration (legacy)
  OWNERSHIP_TERM_LENGTH: 730,
  MAX_AUCTIONS: 1,
  TIME_BUFFER: 600,
  RESERVE_PRICE: "2",
  MIN_INCREMENT_BID_PERCENTAGE: 5,
  DURATION: 30 * 60, // 30 minutes
  CREATOR_PERCENTAGE: 40,

  // Channel Configuration
  CHANNEL_NAME: "ETS Channel",
  CHANNEL_SYMBOL: "ETSC",
};

/**
 * Network-specific overrides
 */
export const NETWORK_SETTINGS: Record<number, Partial<ETSSettings>> = {
  // Localhost (Hardhat)
  31337: {
    TAGGING_FEE: "0.0001", // Higher for testing
    TARGET_DATA_FEE: "0.0001",
  },
  // Base Sepolia
  84532: {
    TAGGING_FEE: "0.0001",
    TARGET_DATA_FEE: "0.0001",
  },
  // Base Mainnet (Staging and Production)
  8453: {
    TAGGING_FEE: "0.0001",
    TARGET_DATA_FEE: "0.0001",
  },
};

/**
 * Get settings for a specific network
 */
export function getNetworkSettings(chainId: number): ETSSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...NETWORK_SETTINGS[chainId],
  };
}
