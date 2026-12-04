import type { ChainName } from "./chains.js";
import type { DeploymentProfileName } from "./profiles.js";

export type ProfileSelector = DeploymentProfileName | ((env: NodeJS.ProcessEnv) => DeploymentProfileName);
export type StringSelector = string | ((env: NodeJS.ProcessEnv) => string);

export interface NetworkDefinition {
  chain: ChainName;
  profile: ProfileSelector;
  rpcUrl: StringSelector;
  label: StringSelector;
  transport: "edr-simulated" | "http";
}

const resolveBaseProfile = (env: NodeJS.ProcessEnv): DeploymentProfileName =>
  env.DEPLOYMENT_ID === "production" ? "production" : "staging";

const resolveBaseLabel = (env: NodeJS.ProcessEnv): string => {
  const deploymentId = env.DEPLOYMENT_ID;
  if (deploymentId === "production") {
    return "Base Mainnet (Production)";
  }
  if (deploymentId === "staging") {
    return "Base Mainnet (Staging)";
  }
  if (deploymentId) {
    return `Base Mainnet (${deploymentId})`;
  }
  return "Base Mainnet";
};

const resolveBaseSepoliaRpc = (env: NodeJS.ProcessEnv): string =>
  env.BASE_SEPOLIA_RPC_URL || `https://base-sepolia.g.alchemy.com/v2/${env.ALCHEMY_API_KEY ?? ""}`;

const resolveBaseRpc = (env: NodeJS.ProcessEnv): string =>
  env.PRODUCTION_RPC_URL || `https://base-mainnet.infura.io/v3/${env.INFURA_API_KEY ?? ""}`;

export const NETWORKS = {
  hardhat: {
    chain: "localhost",
    profile: "hardhat",
    rpcUrl: "in-process",
    label: "Hardhat (in-process)",
    transport: "edr-simulated",
  },
  localhost: {
    chain: "localhost",
    profile: "local",
    rpcUrl: "http://127.0.0.1:8545",
    label: "Localhost",
    transport: "http",
  },
  forkBaseSepolia: {
    chain: "baseSepolia",
    profile: "staging",
    rpcUrl: "http://127.0.0.1:8545",
    label: "Fork: Base Sepolia",
    transport: "http",
  },
  forkBase: {
    chain: "base",
    profile: "staging",
    rpcUrl: "http://127.0.0.1:8545",
    label: "Fork: Base Mainnet",
    transport: "http",
  },
  baseSepolia: {
    chain: "baseSepolia",
    profile: "staging",
    rpcUrl: resolveBaseSepoliaRpc,
    label: "Base Sepolia",
    transport: "http",
  },
  base: {
    chain: "base",
    profile: resolveBaseProfile,
    rpcUrl: resolveBaseRpc,
    label: resolveBaseLabel,
    transport: "http",
  },
} as const satisfies Record<string, NetworkDefinition>;

export type NetworkName = keyof typeof NETWORKS;
