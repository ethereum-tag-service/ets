// Auto-generated from Ignition deployments
// Generated at: 2026-12-04T17:00:46.605Z
//
// Deployments are indexed by environment name (local, staging, production)
// - local: localhost (chainId 31337)
// - baseSepolia: Base Sepolia testnet (chainId 84532)
// - staging: Base Sepolia (chainId 84532) - Clanker v4 staging
// - production: Base Mainnet (chainId 8453)
// Note: baseSepolia is an alias for staging (both use chainId 84532)

export interface ContractAddresses {
  accessControls?: string;
  token?: string;
  target?: string;
  core?: string;
  channelFactory?: string;
  channelBeacon?: string;
  channelApiPolicy?: string;
  channelApiSettlementRouter?: string;
}

export interface NetworkDeployment {
  chainId: number;
  name: string;
  contracts: ContractAddresses;
}

export interface ChannelApiSettlementConfig {
  chainId: number;
  usdc: string;
  weth9: string;
  uniswapV3SwapRouter: string;
  uniswapV3PoolFee: number;
  swapPath: string;
  swapPathHash: string;
}

export const deployments: Record<string, NetworkDeployment> = {
  "baseSepolia": {
    "chainId": 84532,
    "name": "baseSepolia",
    "contracts": {
      "accessControls": "0x26F4B4767e924DA5C799AFBC3745391E49634e9E",
      "target": "0x0F49a17A4efaDb827D31F6E6C6c6B6c9C6c537BE",
      "token": "0x77616c90aC24Ef6177539d00A8169D596793F6eD",
      "core": "0x9200b9bf715892aD2761D7E932b29E6f0940b78b",
      "channelBeacon": "0x565ADe31D5c99c08800841537Bb99Ef63A1192ac",
      "channelApiPolicy": "0xAC23A4a7340cEe9e30E6B05023097B0FFEbCaAe9",
      "channelFactory": "0x9E4eD13E31CDBF45886Ec52308aA013367ba34B6",
      "channelApiSettlementRouter": "0x2BaEA32C90F53Bc4d71C481B5347ea5934ABf2EE"
    }
  },
  "staging": {
    "chainId": 84532,
    "name": "staging",
    "contracts": {
      "accessControls": "0x26F4B4767e924DA5C799AFBC3745391E49634e9E",
      "target": "0x0F49a17A4efaDb827D31F6E6C6c6B6c9C6c537BE",
      "token": "0x77616c90aC24Ef6177539d00A8169D596793F6eD",
      "core": "0x9200b9bf715892aD2761D7E932b29E6f0940b78b",
      "channelBeacon": "0x565ADe31D5c99c08800841537Bb99Ef63A1192ac",
      "channelApiPolicy": "0xAC23A4a7340cEe9e30E6B05023097B0FFEbCaAe9",
      "channelFactory": "0x9E4eD13E31CDBF45886Ec52308aA013367ba34B6",
      "channelApiSettlementRouter": "0x2BaEA32C90F53Bc4d71C481B5347ea5934ABf2EE"
    }
  }
};

// BASE MAINNET router-funded settlement constants for Channel API.
// - USDC source: https://docs.base.org/base-account/improve-ux/sponsor-gas/erc20-paymasters
// - WETH9 source: https://docs.base.org/base-chain/network-information/base-contracts
// - Uniswap v3 swapRouter source: https://docs.base.org/base-chain/network-information/ecosystem-contracts
export const BASE_MAINNET_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const BASE_MAINNET_WETH9 = "0x4200000000000000000000000000000000000006";
export const BASE_MAINNET_UNISWAP_V3_SWAP_ROUTER = "0x2626664c2603336E57B271c5C0b26F421741e481";

// Inferred from live QuoterV2 exact-output quotes on 2026-04-29. This is the single-hop
// USDC/WETH fee tier that v1 pins for router-funded top-ups on this chain.
export const BASE_MAINNET_UNISWAP_V3_POOL_FEE = 100;

// Uniswap v3 exactOutput paths are encoded in reverse order: tokenOut -> fee -> tokenIn.
export const BASE_MAINNET_SWAP_PATH = "0x4200000000000000000000000000000000000006000064833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const BASE_MAINNET_SWAP_PATH_HASH = "0xe03836756e7c8e1d38aed3ec45a415d2a04775b6f7e54831bd7de62db5780900";

export const BASE_MAINNET_CHANNEL_API_SETTLEMENT_CONFIG: ChannelApiSettlementConfig = {
  chainId: 8453,
  usdc: BASE_MAINNET_USDC,
  weth9: BASE_MAINNET_WETH9,
  uniswapV3SwapRouter: BASE_MAINNET_UNISWAP_V3_SWAP_ROUTER,
  uniswapV3PoolFee: BASE_MAINNET_UNISWAP_V3_POOL_FEE,
  swapPath: BASE_MAINNET_SWAP_PATH,
  swapPathHash: BASE_MAINNET_SWAP_PATH_HASH,
};

// BASE SEPOLIA router-funded settlement constants for Channel API.
// - USDC source: https://docs.base.org/base-account/improve-ux/batch-transactions
// - WETH9 source: https://docs.base.org/base-chain/network-information/base-contracts
// - Uniswap v3 swapRouter source: https://docs.base.org/base-chain/network-information/ecosystem-contracts
export const BASE_SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const BASE_SEPOLIA_WETH9 = "0x4200000000000000000000000000000000000006";
export const BASE_SEPOLIA_UNISWAP_V3_SWAP_ROUTER = "0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4";

// Inferred from live QuoterV2 exact-output quotes on 2026-04-29. This is the single-hop
// USDC/WETH fee tier that v1 pins for router-funded top-ups on this chain.
export const BASE_SEPOLIA_UNISWAP_V3_POOL_FEE = 100;

// Uniswap v3 exactOutput paths are encoded in reverse order: tokenOut -> fee -> tokenIn.
export const BASE_SEPOLIA_SWAP_PATH = "0x4200000000000000000000000000000000000006000064036cbd53842c5426634e7929541ec2318f3dcf7e";
export const BASE_SEPOLIA_SWAP_PATH_HASH = "0x595cbb79d596217263b021b057827b37d111eb88d0182f714372669169fcd312";

export const BASE_SEPOLIA_CHANNEL_API_SETTLEMENT_CONFIG: ChannelApiSettlementConfig = {
  chainId: 84532,
  usdc: BASE_SEPOLIA_USDC,
  weth9: BASE_SEPOLIA_WETH9,
  uniswapV3SwapRouter: BASE_SEPOLIA_UNISWAP_V3_SWAP_ROUTER,
  uniswapV3PoolFee: BASE_SEPOLIA_UNISWAP_V3_POOL_FEE,
  swapPath: BASE_SEPOLIA_SWAP_PATH,
  swapPathHash: BASE_SEPOLIA_SWAP_PATH_HASH,
};

export const channelApiSettlementConfigs: Record<number, ChannelApiSettlementConfig> = {
  8453: BASE_MAINNET_CHANNEL_API_SETTLEMENT_CONFIG,
  84532: BASE_SEPOLIA_CHANNEL_API_SETTLEMENT_CONFIG,
};

/**
 * Resolve an environment name with the local-fork override.
 *
 * When `ANVIL_TARGET=baseSepolia` AND `BLOCKCHAIN_MODE=anvil` are both set in
 * the process environment AND a `forkBaseSepolia` deployment artifact exists,
 * callers that ask for the `baseSepolia` env transparently get the fresh local
 * fork addresses instead of the live Base Sepolia ones. Same for `staging`
 * (which is an alias).
 *
 * The `BLOCKCHAIN_MODE=anvil` second guard is critical: `ANVIL_TARGET` can leak
 * into the env via `.env` or shell history, but `BLOCKCHAIN_MODE` is only set by
 * stack-manager's anvil-class profiles (`dev-full`, `dev-quick`). Without it,
 * a developer who later runs `testnet-local` (live Base Sepolia) with
 * `ANVIL_TARGET` still in their env would silently get fork addresses pointed
 * at a non-existent local deployment.
 *
 * This keeps every consumer simple (CLI, channel-api,
 * subgraph manifest gen, etc.) — they keep asking for `baseSepolia` and get
 * the right addresses automatically based on whether they're running against
 * a local Anvil fork or live testnet.
 *
 * Production never sets `ANVIL_TARGET` or `BLOCKCHAIN_MODE`, so production
 * behavior is unchanged.
 */
function resolveEnvironmentName(environmentName: string): string {
  if (typeof process === "undefined" || !process.env) return environmentName;
  const anvilTarget = process.env.ANVIL_TARGET;
  const blockchainMode = process.env.BLOCKCHAIN_MODE;
  if (anvilTarget !== "baseSepolia") return environmentName;
  if (blockchainMode !== "anvil") return environmentName;
  if (environmentName !== "baseSepolia" && environmentName !== "staging") return environmentName;
  return deployments.forkBaseSepolia ? "forkBaseSepolia" : environmentName;
}

/**
 * Get deployment by environment name (local, staging, production, forkBaseSepolia).
 *
 * Respects ANVIL_TARGET=baseSepolia: `baseSepolia` and `staging` resolve to
 * `forkBaseSepolia` when present (local Anvil fork dev workflow).
 */
export function getDeployment(environmentName: string): NetworkDeployment | undefined {
  return deployments[resolveEnvironmentName(environmentName)];
}

/**
 * Get specific contract address by environment name and contract name.
 *
 * Respects ANVIL_TARGET=baseSepolia (see resolveEnvironmentName).
 */
export function getContractAddress(environmentName: string, contractName: keyof ContractAddresses): string | undefined {
  const deployment = deployments[resolveEnvironmentName(environmentName)];
  return deployment?.contracts[contractName];
}

/**
 * Get all contract addresses for an environment.
 *
 * Respects ANVIL_TARGET=baseSepolia (see resolveEnvironmentName).
 */
export function getContractAddresses(environmentName: string): ContractAddresses | undefined {
  return deployments[resolveEnvironmentName(environmentName)]?.contracts;
}

/**
 * Get chain-pinned Channel API settlement config for a Base chain ID.
 */
export function getChannelApiSettlementConfig(chainId: number): ChannelApiSettlementConfig | undefined {
  return channelApiSettlementConfigs[chainId];
}
