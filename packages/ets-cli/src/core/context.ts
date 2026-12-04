import type { Address } from "viem";
import { type NetworkConfig, getContractAddress, getNetwork } from "../utils/network.js";
import { getPublicClient, getWalletClient } from "../utils/wallet.js";
import type { ContractAddresses, ExplorerConfig, ReadContext, WriteContext } from "./types.js";

/**
 * Build the block explorer config for a network, or null if none.
 */
function buildExplorerConfig(network: string): ExplorerConfig | null {
  const explorerBases: Record<string, string> = {
    baseSepolia: "https://sepolia.basescan.org",
    staging: "https://sepolia.basescan.org",
    base: "https://basescan.org",
  };
  const baseUrl = explorerBases[network];
  if (!baseUrl) return null;

  return {
    baseUrl,
    txUrl: (hash: string) => `${baseUrl}/tx/${hash}`,
    tokenUrl: (address: string) => `${baseUrl}/token/${address}`,
    addressUrl: (address: string) => `${baseUrl}/address/${address}`,
  };
}

/**
 * Resolve all contract addresses for a network.
 * Throws if any required contract is missing.
 */
function resolveContracts(network: string): ContractAddresses {
  return {
    accessControls: getContractAddress(network, "accessControls"),
    token: getContractAddress(network, "token"),
    target: getContractAddress(network, "target"),
    core: getContractAddress(network, "core"),
    channelFactory: getContractAddress(network, "channelFactory"),
  };
}

/**
 * Subgraph URL configuration per network.
 * Uses local graph-node for dev networks and Graph Studio for hosted networks.
 */
const LOCAL_SUBGRAPH_URL = "http://localhost:8000/subgraphs/name/ets-local";

const SUBGRAPH_URLS: Record<string, string | null> = {
  localhost: LOCAL_SUBGRAPH_URL,
  anvilFork: LOCAL_SUBGRAPH_URL,
  baseSepolia: "https://api.studio.thegraph.com/query/87165/ets-base-sepolia-staging/version/latest",
  staging: "https://api.studio.thegraph.com/query/87165/ets-base-sepolia-staging/version/latest",
  base: null, // Production subgraph not yet deployed
};

function getSubgraphUrl(network: string): string | null {
  // Allow env var override for testing specific versions
  const envOverride = process.env.ETS_SUBGRAPH_URL;
  if (envOverride) return envOverride;
  return SUBGRAPH_URLS[network] ?? null;
}

/**
 * Create a read-only CLI context.
 * Does not require PRIVATE_KEY — works for any command.
 */
export async function createReadContext(network: string, debug = false): Promise<ReadContext> {
  const networkConfig: NetworkConfig = getNetwork(network);
  const publicClient = await getPublicClient(network);
  const contracts = resolveContracts(network);
  const explorer = buildExplorerConfig(network);
  const subgraphUrl = getSubgraphUrl(network);

  return {
    network,
    chainId: networkConfig.chainId,
    chainName: networkConfig.name,
    chain: networkConfig.viemChain,
    rpcUrl: networkConfig.rpcUrl,
    publicClient,
    contracts,
    explorer,
    subgraphUrl,
    deploymentBlock: networkConfig.deploymentBlock ?? 0n,
    debug,
  };
}

/**
 * Create a write-capable CLI context.
 * Requires PRIVATE_KEY — throws if not configured.
 */
export async function createWriteContext(network: string, debug = false): Promise<WriteContext> {
  const readCtx = await createReadContext(network, debug);
  const walletClient = await getWalletClient(network);

  return {
    ...readCtx,
    walletClient,
    account: walletClient.account.address as Address,
  };
}
