import * as fs from "node:fs";
import * as fsPromises from "node:fs/promises";
import * as path from "node:path";
import * as Handlebars from "handlebars";

// Load deployments from built file (ESM/CJS compatibility)
const deploymentsPath = path.join(__dirname, "../../../packages/contracts/dist/deployments.cjs");
const { getDeployment } = require(deploymentsPath);

/**
 * Clanker v4 addresses by chain
 * Source: packages/contracts/config/clanker.ts
 * Keep in sync with the source file when addresses change
 *
 * LpLocker addresses:
 * - Base Mainnet: 0x63D2DfEA64b3433F4071A98665bcD7Ca14d93496
 * - Base Sepolia: 0x824bB048a5EC6e06a09aEd115E9eEA4618DC2c8f
 */
const CLANKER_ADDRESSES = {
  base: {
    factory: "0xE85A59c628F7d27878ACeB4bf3b35733630083a9",
    lpLocker: "0x63D2DfEA64b3433F4071A98665bcD7Ca14d93496",
  },
  baseSepolia: {
    factory: "0xE85A59c628F7d27878ACeB4bf3b35733630083a9",
    lpLocker: "0x824bB048a5EC6e06a09aEd115E9eEA4618DC2c8f",
  },
} as const;

/**
 * Uniswap V4 PoolManager addresses by chain
 * Source: https://docs.uniswap.org/contracts/v4/deployments
 *
 * Used to index Swap events for TAG coin trading metrics
 */
const POOL_MANAGER_ADDRESSES = {
  base: "0x498581ff718922c3f8e6a244956af099b2652b2b",
  baseSepolia: "0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408",
} as const;

// Define types
type DeploymentTarget = "localhost" | "base";
type Environment = "production" | "staging" | "localhost";

interface NetworkConfig {
  name: string;
  abis: Record<string, string>;
  config?: any;
  deploymentBlocks?: Record<string, number>;
  environment: Environment;
}

interface OpenzeppelinAbis {
  Ownable: string;
  Pausable: string;
  UUPSUpgradeable: string;
  Initializable: string;
}

// Constants
const VALID_TARGETS: DeploymentTarget[] = ["localhost", "base"];

const OPENZEPPELIN_ABIS: OpenzeppelinAbis = {
  Ownable: "./../../packages/contracts/artifacts/@openzeppelin/contracts/access/Ownable.sol/Ownable.json",
  Pausable: "./../../packages/contracts/artifacts/@openzeppelin/contracts/security/Pausable.sol/Pausable.json",
  UUPSUpgradeable:
    "./../../packages/contracts/artifacts/@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol/UUPSUpgradeable.json",
  Initializable:
    "./../../packages/contracts/artifacts/@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol/Initializable.json",
};

// Helper functions
// Define contract paths mapping for special cases
const CONTRACT_PATHS: Record<string, string> = {
  ETSChannel: "./../../packages/contracts/artifacts/contracts/channels/ETSChannel.sol/ETSChannel.json",
  ChannelApiPolicyPlugin:
    "./../../packages/contracts/artifacts/contracts/channels/plugins/ChannelApiPolicyPlugin.sol/ChannelApiPolicyPlugin.json",
  ChannelApiSettlementRouter:
    "./../../packages/contracts/artifacts/contracts/channels/ChannelApiSettlementRouter.sol/ChannelApiSettlementRouter.json",
  ClankerFactory: "./../../packages/contracts/artifacts/contracts/interfaces/IClanker.sol/IClanker.json",
  ClankerLpLocker:
    "./../../packages/contracts/artifacts/contracts/interfaces/IClankerLpLockerFeeConversion.sol/IClankerLpLockerFeeConversion.json",
  ClankerToken: "./../../packages/contracts/artifacts/contracts/interfaces/IClankerToken.sol/IClankerToken.json",
  ERC20: "./../../packages/contracts/artifacts/contracts/interfaces/IERC20.sol/IERC20.json",
  UniswapV4PoolManager: "./../../packages/contracts/artifacts/contracts/interfaces/IPoolManager.sol/IPoolManager.json",
  // Add any other special cases here
};

// Default path pattern for standard contracts
const DEFAULT_ABI_PATH = "./../../packages/contracts/artifacts/contracts/{contract}.sol/{contract}.json";

function normalizeOptionalAddress(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
    return undefined;
  }

  return trimmed;
}

/**
 * Parse Ignition journal to extract deployment blocks for contracts
 * Supports both named deployments (staging, production) and chain-id patterns
 */
async function parseIgnitionJournal(chainId: number, deploymentId?: string): Promise<Record<string, number>> {
  // Try deployment name directly first (e.g., "staging", "production")
  // Then fall back to chain ID pattern (e.g., "chain-8453-staging")
  const possibleFolders = deploymentId ? [deploymentId, `chain-${chainId}-${deploymentId}`] : [`chain-${chainId}`];

  let journalPath: string | null = null;

  for (const folderName of possibleFolders) {
    const candidatePath = path.join(
      __dirname,
      `../../../packages/contracts/ignition/deployments/${folderName}/journal.jsonl`,
    );

    try {
      await fsPromises.access(candidatePath);
      journalPath = candidatePath;
      console.log(`📂 Found Ignition journal at: ${folderName}/journal.jsonl`);
      break;
    } catch {
      // File doesn't exist, try next candidate
    }
  }

  if (!journalPath) {
    console.warn(
      `Warning: Could not find Ignition journal for chain ${chainId}${deploymentId ? ` (${deploymentId})` : ""}`,
    );
    return {};
  }

  try {
    const journalContent = await fsPromises.readFile(journalPath, "utf8");
    const lines = journalContent.trim().split("\n");

    const deploymentBlocks: Record<string, number> = {};

    for (const line of lines) {
      try {
        const entry = JSON.parse(line);

        // Look for TRANSACTION_CONFIRM entries with receipt containing blockNumber
        if (entry.type === "TRANSACTION_CONFIRM" && entry.receipt?.blockNumber && entry.futureId) {
          // Extract contract name from futureId (e.g., "ETSAccessControls#ETSAccessControlsProxy" -> "ETSAccessControls")
          const match = entry.futureId.match(/^([^#]+)#/);
          if (match) {
            const contractName = match[1];
            const blockNumber = entry.receipt.blockNumber;

            // Keep the earliest block for each contract
            if (!deploymentBlocks[contractName] || blockNumber < deploymentBlocks[contractName]) {
              deploymentBlocks[contractName] = blockNumber;
            }
          }
        }
      } catch {
        // Skip invalid JSON lines
      }
    }

    return deploymentBlocks;
  } catch (error) {
    console.warn(`Warning: Could not parse Ignition journal for chain ${chainId}:`, (error as Error).message);
    return {};
  }
}

const getNetworkConfig = async (
  target: DeploymentTarget,
  envParam: Environment = "production",
  devBlock?: number,
): Promise<NetworkConfig> => {
  console.log(`🔍 Generating network config for target: ${target}, environment: ${envParam}`);

  // Map target + environment to deployment name.
  // - localhost → local deployment when present
  // - localhost (Anvil fork) → baseSepolia deployment by default
  // - base + staging → baseSepolia deployment
  // - base + production → production deployment
  let deploymentName: string;
  let deploymentId: string | undefined;

  if (target === "localhost") {
    // Check ANVIL_TARGET env var first - if set to "baseSepolia", we're running
    // an Anvil fork of Base Sepolia and should use those addresses
    const anvilTarget = process.env.ANVIL_TARGET;

    if (anvilTarget === "baseSepolia") {
      // Anvil fork of Base Sepolia - prefer fork-specific deployment if present, else fall back to live baseSepolia
      const forkDeployment = getDeployment("forkBaseSepolia");
      if (forkDeployment) {
        console.log(
          "🔀 ANVIL_TARGET=baseSepolia detected, using forkBaseSepolia addresses (fresh local Ignition deploy)",
        );
        deploymentName = "forkBaseSepolia";
        deploymentId = "fork-baseSepolia";
      } else {
        console.log("🔀 ANVIL_TARGET=baseSepolia detected, using Base Sepolia addresses (no fork deployment present)");
        deploymentName = "baseSepolia";
        deploymentId = "chain-84532";
      }
    } else {
      // Check for fresh Hardhat localhost deployment (chain-31337)
      // Falls back to baseSepolia for Anvil fork workflow (chainId 84532)
      const localDeployment = getDeployment("local");
      if (localDeployment) {
        deploymentName = "local";
        deploymentId = "chain-31337";
      } else {
        deploymentName = "baseSepolia";
        deploymentId = "chain-84532";
      }
    }
  } else if (target === "base") {
    // Base target supports both staging (Base Sepolia) and production (Base Mainnet)
    // Note: staging now points to Base Sepolia (84532), not Base Mainnet
    if (envParam === "staging") {
      deploymentName = "staging"; // Uses baseSepolia addresses (chainId 84532)
      deploymentId = "chain-84532";
    } else {
      deploymentName = "production";
      deploymentId = "production";
    }
  } else {
    throw new Error(`Unknown target: ${target}`);
  }

  const environment = target === "localhost" ? "localhost" : envParam;

  // Get deployment addresses from deployments.ts (single source of truth)
  const deployment = getDeployment(deploymentName);
  if (!deployment) {
    throw new Error(`No deployment found for ${deploymentName} (target: ${target}, environment: ${envParam})`);
  }

  console.log(`📦 Using Ignition deployment "${deploymentName}" for ${target} (chainId: ${deployment.chainId})`);

  // All targets use real contracts (localhost uses Anvil fork with Base Sepolia/Mainnet)
  const abiContracts = ["ETS", "ETSAccessControls", "ETSChannel", "ETSTarget", "ETSToken"];
  // Add Clanker Factory for TAG coin creation events
  abiContracts.push("ClankerFactory");
  // Add Channel API policy/router ABIs for enrichment surfaces
  abiContracts.push("ChannelApiPolicyPlugin");
  abiContracts.push("ChannelApiSettlementRouter");
  // Add ClankerLpLocker for ClaimedRewards events (creator earnings)
  abiContracts.push("ClankerLpLocker");
  // Add ERC20 for TAG coin Transfer events (holder tracking)
  abiContracts.push("ERC20");
  // Add ClankerToken for TAG coin UpdateImage events (metadata)
  abiContracts.push("ClankerToken");
  // Add UniswapV4PoolManager for Swap events (trading metrics)
  abiContracts.push("UniswapV4PoolManager");

  const baseConfig: Omit<NetworkConfig, "name" | "environment"> = {
    abis: abiContracts.reduce(
      (acc, contract) => {
        // Use special path if defined, otherwise use default pattern
        acc[contract] = CONTRACT_PATHS[contract] || DEFAULT_ABI_PATH.replace(/{contract}/g, contract);
        return acc;
      },
      {} as Record<string, string>,
    ),
  };

  // Network name must match graph-node's registered ethereum network.
  // Local hardhat-style deployments use "mainnet" by convention, while
  // Anvil forks must match the upstream chain name (for example base-sepolia).
  let networkName: string;
  if (target === "localhost") {
    if (process.env.ANVIL_TARGET === "baseSepolia" || deploymentName === "baseSepolia") {
      networkName = "base-sepolia";
    } else {
      networkName = "mainnet";
    }
  } else if (envParam === "staging") {
    networkName = "base-sepolia"; // Base Sepolia for staging
  } else {
    networkName = "base"; // Base Mainnet for production
  }

  const targetConfigs = {
    name: networkName,
  };

  // Determine Clanker chain based on target/environment
  // - localhost → baseSepolia (Anvil fork of Base Sepolia)
  // - base + staging → baseSepolia (Base Sepolia testnet)
  // - base + production → base (Base Mainnet)
  const clankerChain = target === "localhost" || environment === "staging" ? "baseSepolia" : "base";
  const clankerAddresses = CLANKER_ADDRESSES[clankerChain];
  const channelApiPolicyAddress =
    normalizeOptionalAddress(process.env.CHANNEL_API_POLICY_PLUGIN_ADDRESS) ??
    normalizeOptionalAddress(deployment.contracts.channelApiPolicy);
  const channelApiSettlementRouterAddress =
    normalizeOptionalAddress(process.env.CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS) ??
    normalizeOptionalAddress(deployment.contracts.channelApiSettlementRouter);

  // Build config object from deployment addresses
  const config: any = {
    contracts: {
      ETSAccessControls: { address: deployment.contracts.accessControls },
      ETSToken: { address: deployment.contracts.token },
      ETSTarget: { address: deployment.contracts.target },
      ETS: { address: deployment.contracts.core },
      // Clanker v4 Factory - address from config based on target chain
      ClankerFactory: {
        address: clankerAddresses.factory,
      },
      // Clanker LP Locker - for ClaimedRewards events (creator earnings)
      ClankerLpLocker: {
        address: clankerAddresses.lpLocker,
      },
      // Uniswap V4 PoolManager - for Swap events (trading metrics)
      UniswapV4PoolManager: {
        address: POOL_MANAGER_ADDRESSES[clankerChain],
      },
    },
  };

  if (channelApiPolicyAddress) {
    config.contracts.ChannelApiPolicyPlugin = { address: channelApiPolicyAddress };
  }

  if (channelApiSettlementRouterAddress) {
    config.contracts.ChannelApiSettlementRouter = { address: channelApiSettlementRouterAddress };
  }

  // Parse deployment blocks from Ignition journal
  let deploymentBlocks: Record<string, number> = {};

  if (devBlock) {
    // Use dev block for all contracts if provided
    console.log(`🚀 Using dev block ${devBlock} for fast iteration`);
    deploymentBlocks = {
      ETSAccessControls: devBlock,
      ETSToken: devBlock,
      ETSTarget: devBlock,
      ETS: devBlock,
      ClankerFactory: devBlock,
      ClankerLpLocker: devBlock,
      UniswapV4PoolManager: devBlock,
    };
  } else {
    // Parse from Ignition journal (with deployment-id support for Base Mainnet)
    const rawBlocks = await parseIgnitionJournal(deployment.chainId, deploymentId);

    // Map Ignition module names to template names
    // Fork modules have "Fork" suffix, standard modules have different names
    if (rawBlocks.ETSCore) {
      rawBlocks.ETS = rawBlocks.ETSCore;
    }
    if (rawBlocks.ETSCoreFork) {
      rawBlocks.ETS = rawBlocks.ETSCoreFork;
    }
    if (rawBlocks.ETSTokenFork) {
      rawBlocks.ETSToken = rawBlocks.ETSTokenFork;
    }

    // Subtract 10 blocks for safety margin (in case events fired before final deployment)
    for (const contractName of Object.keys(rawBlocks)) {
      deploymentBlocks[contractName] = Math.max(1, rawBlocks[contractName] - 10);
    }

    // Add Clanker Factory, LpLocker, and PoolManager blocks for all targets
    if (deploymentBlocks.ETSToken) {
      // Use same block as ETSToken deployment (conservative approach)
      deploymentBlocks.ClankerFactory = deploymentBlocks.ETSToken;
      deploymentBlocks.ClankerLpLocker = deploymentBlocks.ETSToken;
      deploymentBlocks.UniswapV4PoolManager = deploymentBlocks.ETSToken;
    }
  }

  if (channelApiSettlementRouterAddress && !deploymentBlocks.ChannelApiSettlementRouter) {
    deploymentBlocks.ChannelApiSettlementRouter =
      deploymentBlocks.ETS ?? deploymentBlocks.ETSAccessControls ?? deploymentBlocks.ETSToken ?? 1;
  }

  console.log("📍 Deployment blocks:", deploymentBlocks);

  return {
    ...baseConfig,
    ...targetConfigs,
    config,
    deploymentBlocks,
    environment,
  };
};

const validateTarget: (target: string | undefined) => asserts target is DeploymentTarget = (target) => {
  if (!target) {
    throw new Error(
      `Error: You must provide a target in the form --target [target]. Possible targets are: ${VALID_TARGETS.join(", ")}`,
    );
  }
  if (!VALID_TARGETS.includes(target as DeploymentTarget)) {
    throw new Error(`Error: Invalid target "${target}". Possible targets are: ${VALID_TARGETS.join(", ")}`);
  }
};

// Add a validate function for environment
const validateEnvironment: (env: string | undefined) => asserts env is Environment = (env) => {
  const validEnvironments: Environment[] = ["production", "staging", "localhost"];
  if (!env) {
    throw new Error(
      `Error: You must provide an environment in the form --environment [env]. Possible environments are: ${validEnvironments.join(", ")}`,
    );
  }
  if (!validEnvironments.includes(env as Environment)) {
    throw new Error(`Error: Invalid environment "${env}". Possible environments are: ${validEnvironments.join(", ")}`);
  }
};

// Main function
export async function main(
  providedTarget?: string,
  providedEnvironment?: string,
  providedDevBlock?: number,
): Promise<void> {
  let target: DeploymentTarget;
  let environment: Environment = "production"; // Default to production
  let devBlock: number | undefined;

  if (providedTarget) {
    validateTarget(providedTarget);
    target = providedTarget;
  } else {
    const args: string[] = process.argv.slice(2);
    const targetIndex: number = args.indexOf("--target");
    const cmdTarget = args[targetIndex + 1];
    validateTarget(cmdTarget);
    target = cmdTarget;
  }

  // Handle environment parameter
  if (providedEnvironment) {
    validateEnvironment(providedEnvironment);
    environment = providedEnvironment;
  } else {
    const args: string[] = process.argv.slice(2);
    const envIndex: number = args.indexOf("--environment");
    if (envIndex !== -1) {
      const cmdEnv = args[envIndex + 1];
      validateEnvironment(cmdEnv);
      environment = cmdEnv;
    }
  }

  // Handle dev-block parameter (from function arg or CLI)
  if (providedDevBlock !== undefined) {
    devBlock = providedDevBlock;
  } else {
    const args: string[] = process.argv.slice(2);
    const devBlockIndex: number = args.indexOf("--dev-block");
    if (devBlockIndex !== -1) {
      const blockStr = args[devBlockIndex + 1];
      devBlock = Number.parseInt(blockStr, 10);
      if (Number.isNaN(devBlock)) {
        throw new Error(`Invalid --dev-block value: ${blockStr}`);
      }
    }
  }

  // Special case for localhost
  if (target === "localhost") {
    environment = "localhost";
  }

  const networkConfig: NetworkConfig = await getNetworkConfig(target, environment, devBlock);

  const templatePath = path.join(__dirname, "../templates/subgraph.yaml.mustache");
  const templateContent = await fsPromises.readFile(templatePath, "utf8");
  const template = Handlebars.compile(templateContent);

  // Add debug logging
  console.log("🔧 Using the following ABI paths:");
  for (const [contract, path] of Object.entries(networkConfig.abis)) {
    console.log(`  - ${contract}: ${path}`);
  }

  const result = template({
    ...networkConfig,
    openzeppelin: OPENZEPPELIN_ABIS,
  });

  const outputPath = path.join(__dirname, "../subgraph.yaml");
  await fsPromises.writeFile(outputPath, result);
  console.info(`${target} configuration for ${environment} environment written to ${outputPath}`);

  // Log configuration info for reference
  console.info(`Environment: ${environment}`);
  console.info(`Network: ${networkConfig.name}`);
  console.info(
    `Studio Name: ${environment === "production" ? `ets-${networkConfig.name}` : `ets-${networkConfig.name}-${environment}`}`,
  );
}
// Run the main function if this file is being executed directly
if (require.main === module) {
  main().catch((error) => {
    console.error("An unexpected error occurred:", error);
    process.exit(1);
  });
}
