import { getContractAddresses as getDeployedAddresses } from "@ethereum-tag-service/contracts/deployments";
import type { Address } from "viem";
import { type Chain, base, baseSepolia, localhost } from "viem/chains";

export interface NetworkConfig {
  chainId: number;
  name: string;
  viemChain: Chain;
  rpcUrl: string;
  deploymentBlock?: bigint;
  contracts?: {
    accessControls?: Address;
    token?: Address;
    target?: Address;
    core?: Address;
    channelFactory?: Address;
  };
}

// Lazy network config to ensure env vars are loaded
const getNetworkConfigs = (): Record<string, NetworkConfig> => ({
  localhost: {
    chainId: 31337,
    name: "Localhost (Hardhat)",
    viemChain: {
      ...localhost,
      id: 31337,
      rpcUrls: {
        default: { http: [process.env.RPC_URL_LOCALHOST || "http://127.0.0.1:8545"] },
      },
    },
    rpcUrl: process.env.RPC_URL_LOCALHOST || "http://127.0.0.1:8545",
    deploymentBlock: 0n,
  },
  anvilFork: {
    chainId: 84532, // Real Base Sepolia chain ID (Anvil runs with --chain-id 84532)
    name: "Anvil Fork (Base Sepolia)",
    viemChain: {
      ...baseSepolia,
      id: 84532,
      // Override rpcUrls to prevent viem from using Alchemy when ALCHEMY_API_KEY is set
      rpcUrls: {
        default: { http: [process.env.RPC_URL_ANVIL_FORK || "http://127.0.0.1:8545"] },
      },
    },
    rpcUrl: process.env.RPC_URL_ANVIL_FORK || "http://127.0.0.1:8545",
    deploymentBlock: 0n,
  },
  baseSepolia: {
    chainId: 84532,
    name: "Base Sepolia",
    viemChain: baseSepolia,
    rpcUrl: process.env.RPC_URL_BASE_SEPOLIA || "https://sepolia.base.org",
  },
  staging: {
    // Staging environment uses Base Sepolia (Clanker v4 testing)
    chainId: 84532,
    name: "Staging (Base Sepolia)",
    viemChain: baseSepolia,
    rpcUrl: process.env.STAGING_RPC_URL || process.env.RPC_URL_BASE_SEPOLIA || "https://sepolia.base.org",
  },
  base: {
    chainId: 8453,
    name: "Base Mainnet",
    viemChain: base,
    rpcUrl: process.env.RPC_URL_BASE || "https://mainnet.base.org",
  },
});

export function getNetwork(networkName: string): NetworkConfig {
  const networks = getNetworkConfigs();
  const network = networks[networkName];
  if (!network) {
    throw new Error(`Unknown network: ${networkName}. Supported: ${Object.keys(networks).join(", ")}`);
  }

  // Map network names to deployment environment names
  // These match the environmentName values in generate-ignition-exports.ts
  // Note: anvilFork reads fork-specific addresses (separate Ignition deploymentId)
  const deploymentMap: Record<string, string> = {
    localhost: "local",
    anvilFork: "forkBaseSepolia",
    baseSepolia: "baseSepolia",
    staging: "staging", // Uses baseSepolia addresses (chainId 84532)
    base: "production",
  };

  // Load contract addresses from deployment
  const deploymentName = deploymentMap[networkName] || networkName;
  const addresses = getDeployedAddresses(deploymentName);
  if (addresses) {
    network.contracts = addresses as NetworkConfig["contracts"];
  } else {
    // Always warn - this affects CLI functionality
    console.warn(`Warning: No contract addresses found for network "${networkName}" (deployment: "${deploymentName}")`);
  }

  return network;
}

export function getContractAddress(
  network: string,
  contractName: keyof NonNullable<NetworkConfig["contracts"]>,
): Address {
  const config = getNetwork(network);
  const address = config.contracts?.[contractName];

  if (!address) {
    throw new Error(`Contract ${contractName} not deployed on ${network}`);
  }

  return address;
}
