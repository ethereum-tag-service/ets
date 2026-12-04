/**
 * Clanker v4.0 Contract Addresses
 *
 * Source: https://github.com/clanker-devco/v4-contracts
 *
 * Clanker is used for TAG Coin deployment with CREATE2 deterministic addresses.
 * Each chain has its own set of infrastructure contracts.
 */

import type { Address } from "viem";

export interface ClankerAddresses {
  /** Main Clanker factory for deploying tokens */
  factory: Address;
  /** Dynamic fee hook for Uniswap V4 pools */
  hook: Address;
  /** Paired token (WETH on Base chains) */
  pairedToken: Address;
  /** LP locker contract */
  locker: Address;
  /** MEV protection module */
  mevModule: Address;
  /** DevBuy extension (ClankerUniv4EthDevBuy) */
  devBuyExtension: Address;
}

/**
 * Clanker v4.0 contract addresses by chain
 *
 * Base Mainnet: Production deployment
 * Base Sepolia: Staging/testing deployment
 */
export const CLANKER_ADDRESSES = {
  // Base Mainnet (chainId: 8453)
  base: {
    factory: "0xE85A59c628F7d27878ACeB4bf3b35733630083a9" as Address,
    hook: "0x34a45c6B61876d739400Bd71228CbcbD4F53E8cC" as Address,
    pairedToken: "0x4200000000000000000000000000000000000006" as Address, // WETH
    locker: "0x63D2DfEA64b3433F4071A98665bcD7Ca14d93496" as Address,
    mevModule: "0xE143f9872A33c955F23cF442BB4B1EFB3A7402A2" as Address,
    devBuyExtension: "0x1331f0788F9c08C8F38D52c7a1152250A9dE00be" as Address,
  },
  // Base Sepolia (chainId: 84532)
  baseSepolia: {
    factory: "0xE85A59c628F7d27878ACeB4bf3b35733630083a9" as Address,
    hook: "0xE63b0A59100698f379F9B577441A561bAF9828cc" as Address,
    pairedToken: "0x4200000000000000000000000000000000000006" as Address, // WETH
    locker: "0x824bB048a5EC6e06a09aEd115E9eEA4618DC2c8f" as Address,
    mevModule: "0x71DB365E93e170ba3B053339A917c11024e7a9d4" as Address,
    devBuyExtension: "0x691f97752E91feAcD7933F32a1FEdCeDae7bB59c" as Address,
  },
} as const satisfies Record<string, ClankerAddresses>;

export type ClankerChain = keyof typeof CLANKER_ADDRESSES;

/**
 * Get Clanker contract addresses for a specific chain
 * @param chain - Chain name ('base' or 'baseSepolia')
 * @returns Clanker addresses for the specified chain
 */
export function getClankerAddresses(chain: ClankerChain): ClankerAddresses {
  return CLANKER_ADDRESSES[chain];
}

/**
 * Check if a chain has Clanker deployment
 * @param chain - Chain name to check
 */
export function isClankerChain(chain: string): chain is ClankerChain {
  return chain in CLANKER_ADDRESSES;
}

/**
 * Clanker dynamic fee hook configuration
 * Values derived from CODY token deployment on Base Mainnet
 * @deprecated Use CLANKER_FEE_CONFIG instead for new integrations
 */
export const CLANKER_HOOK_CONFIG = {
  tickSpacing: 200,
  tickIfToken0IsClanker: -230400, // Standard Clanker starting tick
  baseFee: 10000, // 1%
  maxLpFee: 50000, // 5%
  referenceTickFilterPeriod: 30,
  resetPeriod: 120,
  resetTickFilter: 200,
  feeControlNumerator: 500000000,
  decayFilterBps: 7500, // 75%
} as const;

// -------------------------
// Config Types for ClankerAddressHelper
// -------------------------

/**
 * Pool configuration for Uniswap V4 integration
 * Contains hook address, paired token, and tick settings
 */
export interface ClankerPoolConfig {
  /** Uniswap V4 hook (ClankerHookDynamicFee) */
  hook: Address;
  /** Paired token (e.g., WETH) */
  pairedToken: Address;
  /** Initial tick */
  tickIfToken0IsClanker: number;
  /** Pool tick spacing */
  tickSpacing: number;
}

/**
 * Infrastructure configuration for Clanker integration
 * Contains locker and MEV module addresses
 */
export interface ClankerInfrastructureConfig {
  /** Locker contract */
  locker: Address;
  /** MEV module (e.g., ClankerMevBlockDelay) */
  mevModule: Address;
}

/**
 * Fee configuration for dynamic fee hook
 * Contains all tuneable fee parameters (PoolDynamicConfigVars)
 */
export interface ClankerFeeConfig {
  /** Base fee (e.g., 10000 = 1%) */
  baseFee: number;
  /** Max LP fee (e.g., 50000 = 5%) */
  maxLpFee: number;
  /** Reference tick filter period (e.g., 30) */
  referenceTickFilterPeriod: number;
  /** Reset period (e.g., 120) */
  resetPeriod: number;
  /** Reset tick filter (e.g., 200) */
  resetTickFilter: number;
  /** Fee control numerator (e.g., 500000000) */
  feeControlNumerator: number;
  /** Decay filter bps (e.g., 7500 = 75%) */
  decayFilterBps: number;
}

/**
 * Default fee configuration
 * Values derived from CODY token deployment on Base Mainnet
 */
export const CLANKER_FEE_CONFIG: ClankerFeeConfig = {
  baseFee: 10000, // 1%
  maxLpFee: 50000, // 5%
  referenceTickFilterPeriod: 30,
  resetPeriod: 120,
  resetTickFilter: 200,
  feeControlNumerator: 500000000,
  decayFilterBps: 7500, // 75%
};

/**
 * Default pool tick settings
 * Used for Uniswap V4 pool initialization
 * Standard Clanker values for proper market cap display (~$27K to ~$1.5B)
 */
export const CLANKER_POOL_TICK_CONFIG = {
  tickIfToken0IsClanker: -230400, // Standard Clanker starting tick
  tickSpacing: 200,
} as const;

/**
 * Locker tick configuration for LP positions
 * Standard Clanker values for proper market cap display (~$27K to ~$1.5B)
 */
export interface ClankerLockerTickConfig {
  /** Lower tick for LP position (standard: -230400) */
  tickLower: number;
  /** Upper tick for LP position (standard: -120000) */
  tickUpper: number;
}

/**
 * Default locker tick settings
 * Used for LP position configuration in ClankerAddressHelper
 */
export const CLANKER_LOCKER_TICK_CONFIG: ClankerLockerTickConfig = {
  tickLower: -230400, // Standard Clanker lower tick
  tickUpper: -120000, // Standard Clanker upper tick
};

/**
 * Get pool configuration for a specific chain
 * @param chain - Chain name ('base' or 'baseSepolia')
 * @returns Pool configuration with chain-specific addresses
 */
export function getClankerPoolConfig(chain: ClankerChain): ClankerPoolConfig {
  const addresses = CLANKER_ADDRESSES[chain];
  return {
    hook: addresses.hook,
    pairedToken: addresses.pairedToken,
    tickIfToken0IsClanker: CLANKER_POOL_TICK_CONFIG.tickIfToken0IsClanker,
    tickSpacing: CLANKER_POOL_TICK_CONFIG.tickSpacing,
  };
}

/**
 * Get infrastructure configuration for a specific chain
 * @param chain - Chain name ('base' or 'baseSepolia')
 * @returns Infrastructure configuration with chain-specific addresses
 */
export function getClankerInfrastructureConfig(chain: ClankerChain): ClankerInfrastructureConfig {
  const addresses = CLANKER_ADDRESSES[chain];
  return {
    locker: addresses.locker,
    mevModule: addresses.mevModule,
  };
}

/**
 * Get default fee configuration
 * @returns Default fee configuration (same for all chains)
 */
export function getClankerFeeConfig(): ClankerFeeConfig {
  return { ...CLANKER_FEE_CONFIG };
}

/**
 * Get default locker tick configuration
 * @returns Default locker tick configuration (same for all chains)
 */
export function getClankerLockerTickConfig(): ClankerLockerTickConfig {
  return { ...CLANKER_LOCKER_TICK_CONFIG };
}
