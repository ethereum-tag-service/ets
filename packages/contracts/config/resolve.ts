import type { HardhatUserConfig } from "hardhat/config";
import type { ChainDefinition } from "./chains.js";
import { CHAINS } from "./chains.js";
import {
  NETWORKS,
  type NetworkDefinition,
  type NetworkName,
  type ProfileSelector,
  type StringSelector,
} from "./networks.js";
import type { DeploymentProfile } from "./profiles.js";
import { DEPLOYMENT_PROFILES } from "./profiles.js";

type NetworksConfig = NonNullable<HardhatUserConfig["networks"]>;

const LOG_KEY = "__hardhat_config_logged__";

export interface ResolvedNetwork {
  name: NetworkName;
  chain: ChainDefinition;
  profile: DeploymentProfile;
  rpcUrl: string;
  label: string;
  accounts?: string[];
  missingKeys: string[];
  transport: NetworkDefinition["transport"];
}

const resolveProfileName = (profile: ProfileSelector, env: NodeJS.ProcessEnv): keyof typeof DEPLOYMENT_PROFILES =>
  typeof profile === "function" ? profile(env) : profile;

const resolveString = (value: StringSelector, env: NodeJS.ProcessEnv): string =>
  typeof value === "function" ? value(env) : value;

const resolveAccounts = (
  profile: DeploymentProfile,
  env: NodeJS.ProcessEnv,
): { accounts?: string[]; missingKeys: string[] } => {
  if (profile.accountSource !== "private-keys" || !profile.keyEnvVars) {
    return { accounts: undefined, missingKeys: [] };
  }

  const entries: [string, string][] = [
    ["deployer", profile.keyEnvVars.deployer],
    ["platform", profile.keyEnvVars.platform],
  ];

  const missingKeys = entries.filter(([, envKey]) => !env[envKey]).map(([, envKey]) => envKey);
  if (missingKeys.length > 0) {
    return { accounts: undefined, missingKeys };
  }

  const accounts = entries.map(([, envKey]) => env[envKey] as string);
  return { accounts, missingKeys: [] };
};

export const isNetworkName = (name: string): name is NetworkName => name in NETWORKS;

export const resolveNetwork = (name: NetworkName, env: NodeJS.ProcessEnv = process.env): ResolvedNetwork => {
  const definition = NETWORKS[name];
  const chain = CHAINS[definition.chain];
  const profileName = resolveProfileName(definition.profile, env);
  const profile = DEPLOYMENT_PROFILES[profileName];
  const rpcUrl = resolveString(definition.rpcUrl, env);
  const label = resolveString(definition.label, env);
  const { accounts, missingKeys } = resolveAccounts(profile, env);

  return {
    name,
    chain,
    profile,
    rpcUrl,
    label,
    accounts,
    missingKeys,
    transport: definition.transport,
  };
};

export const buildNetworks = (env: NodeJS.ProcessEnv = process.env): NetworksConfig => {
  const networks: NetworksConfig = {};

  for (const [name] of Object.entries(NETWORKS) as [NetworkName, NetworkDefinition][]) {
    const resolved = resolveNetwork(name, env);

    if (resolved.transport === "edr-simulated") {
      networks[name] = {
        type: "edr-simulated",
        chainType: resolved.chain.chainType,
        chainId: resolved.chain.chainId,
      };
      continue;
    }

    const httpConfig: {
      type: "http";
      chainType: ChainDefinition["chainType"];
      url: string;
      chainId: number;
      accounts?: string[];
    } = {
      type: "http",
      chainType: resolved.chain.chainType,
      url: resolved.rpcUrl,
      chainId: resolved.chain.chainId,
    };

    if (resolved.accounts) {
      httpConfig.accounts = resolved.accounts;
    } else if (resolved.missingKeys.length > 0) {
      console.error(
        `ERROR: Network "${name}" requires private keys but missing: ${resolved.missingKeys.join(", ")}. Set these in .env.local or .env.`,
      );
    }

    networks[name] = httpConfig;
  }

  return networks;
};

export const logActiveNetwork = (env: NodeJS.ProcessEnv = process.env): void => {
  const activeNetwork = env.HARDHAT_NETWORK;
  if (!activeNetwork) {
    return;
  }

  const logState = globalThis as Record<string, boolean>;
  if (logState[LOG_KEY]) {
    return;
  }
  logState[LOG_KEY] = true;

  if (!isNetworkName(activeNetwork)) {
    console.warn(`⚠️  Unknown HARDHAT_NETWORK: ${activeNetwork}`);
    return;
  }

  const resolved = resolveNetwork(activeNetwork, env);

  console.log("🔧 Hardhat Configuration");
  console.log(`   Profile: ${resolved.profile.label}`);
  console.log(`   Network: ${resolved.name} | ${resolved.chain.name} (${resolved.chain.chainId})`);
  console.log(`   RPC: ${resolved.rpcUrl}`);

  if (resolved.profile.accountSource === "private-keys") {
    if (resolved.missingKeys.length > 0) {
      console.error(`❌ Missing private keys: ${resolved.missingKeys.join(", ")}`);
      console.error("   Set these in .env.local or .env before deploying.");
    } else if (resolved.accounts) {
      console.log(`   Accounts: ✅ ${resolved.accounts.length} keys`);
    }
  }

  console.log(`🔑 Basescan API Key: ${env.BASESCAN_API_KEY ? "✅ Configured" : "❌ Not set"}`);
};
