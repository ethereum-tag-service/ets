#!/usr/bin/env tsx
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CLANKER_ADDRESSES, type ClankerChain } from "../../config/clanker.js";
import { getNetworkSettings } from "../../config/settings.js";
import { getChannelApiSettlementConfig } from "../../src/deployments.js";
import { settlementRouterModule, settlementRouterParameters } from "./settlement-router-parameters.js";

/**
 * Unified ETS Deployment Script
 *
 * Supports multiple deployment targets through DEPLOYMENT_TARGET env var:
 *
 * Local Development:
 *   pnpm deploy:localhost          - Fresh Hardhat node with MockClankerAddressHelper
 *
 * Fork Testing (requires Anvil running):
 *   pnpm deploy:fork:baseSepolia   - Anvil fork of Base Sepolia with real ClankerAddressHelper
 *   pnpm deploy:fork:base          - Anvil fork of Base Mainnet with real ClankerAddressHelper
 *
 * Real Network Deployments:
 *   pnpm deploy:baseSepolia        - Base Sepolia testnet
 *   pnpm deploy:base:staging       - Base Mainnet (staging deployment)
 *   pnpm deploy:base:production    - Base Mainnet (production deployment)
 */

// Deployment target configuration
type DeploymentTarget =
  | "localhost"
  | "hardhat"
  | "fork:baseSepolia"
  | "fork:base"
  | "baseSepolia"
  | "base:staging"
  | "base:production";

interface DeploymentConfig {
  chainId: number;
  originatingChainId?: number; // For fork deployments - the chain being forked
  requiresAnvil?: boolean;
  network: string; // Hardhat network name
  deploymentId?: string;
  autoConfirm?: boolean;
  verify?: boolean;
}

const DEPLOYMENT_CONFIGS: Record<DeploymentTarget, DeploymentConfig> = {
  localhost: {
    chainId: 31337,
    network: "localhost",
  },
  hardhat: {
    chainId: 31337,
    network: "hardhat",
  },
  "fork:baseSepolia": {
    chainId: 84532, // Real Base Sepolia chain ID (Anvil uses --chain-id 84532)
    originatingChainId: 84532, // Same as chainId for forks
    requiresAnvil: true,
    network: "forkBaseSepolia", // Hardhat network with chainId 84532
    deploymentId: "fork-baseSepolia", // Separates from real Base Sepolia deployments
    autoConfirm: true, // Fork deployments are always local/testing
  },
  "fork:base": {
    chainId: 8453, // Real Base Mainnet chain ID (Anvil uses --chain-id 8453)
    originatingChainId: 8453, // Same as chainId for forks
    requiresAnvil: true,
    network: "forkBase", // Hardhat network with chainId 8453
    deploymentId: "fork-base", // Separates from real Base Mainnet deployments
    autoConfirm: true, // Fork deployments are always local/testing
  },
  baseSepolia: {
    chainId: 84532,
    originatingChainId: 84532,
    network: "baseSepolia",
    autoConfirm: true,
    verify: true,
  },
  "base:staging": {
    chainId: 8453,
    network: "base",
    deploymentId: "staging",
    autoConfirm: true,
    verify: true,
  },
  "base:production": {
    chainId: 8453,
    network: "base",
    deploymentId: "production",
    autoConfirm: true,
    verify: true,
  },
};

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const HARDHAT_DEFAULT_ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const LOCAL_ANVIL_RPC_URL = "http://127.0.0.1:8545";
const DEFAULT_REWARD_BPS = { creator: 2000, minter: 2000, channel: 2000, protocol: 4000 };
const POLICY_DEFAULT_VALID_UNTIL = 4102444800;

function isLoopbackRpcUrl(rpcUrl: string): boolean {
  try {
    const parsed = new URL(rpcUrl);
    return ["127.0.0.1", "localhost", "[::1]", "::1"].includes(parsed.hostname);
  } catch {
    return false;
  }
}

function redactRpcUrl(rpcUrl: string): string {
  try {
    const parsed = new URL(rpcUrl);
    if (parsed.pathname.includes("/v2/")) parsed.pathname = `${parsed.pathname.split("/v2/")[0]}/v2/...`;
    if (parsed.pathname.includes("/v3/")) parsed.pathname = `${parsed.pathname.split("/v3/")[0]}/v3/...`;
    parsed.search = "";
    return parsed.toString();
  } catch {
    return "<invalid RPC URL>";
  }
}

async function rpcRequest<T>(rpcUrl: string, method: string, params: unknown[] = []): Promise<T> {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }),
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${redactRpcUrl(rpcUrl)}`);
  }

  const payload = (await response.json()) as { result?: T; error?: { message?: string } };
  if (payload.error) {
    throw new Error(payload.error.message ?? JSON.stringify(payload.error));
  }
  if (payload.result === undefined || payload.result === null) {
    throw new Error(`Missing JSON-RPC result for ${method}`);
  }
  return payload.result;
}

async function assertLocalAnvilFork(config: DeploymentConfig) {
  if (!isLoopbackRpcUrl(LOCAL_ANVIL_RPC_URL)) {
    throw new Error(`Refusing fork deploy against non-loopback RPC: ${redactRpcUrl(LOCAL_ANVIL_RPC_URL)}`);
  }

  const chainIdHex = await rpcRequest<string>(LOCAL_ANVIL_RPC_URL, "eth_chainId");
  const actualChainId = Number.parseInt(chainIdHex, 16);
  if (actualChainId !== config.chainId) {
    throw new Error(`Local Anvil chainId mismatch: expected ${config.chainId}, got ${actualChainId}`);
  }

  try {
    await rpcRequest<unknown>(LOCAL_ANVIL_RPC_URL, "anvil_nodeInfo");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`RPC ${redactRpcUrl(LOCAL_ANVIL_RPC_URL)} is not an Anvil node: ${message}`);
  }
}

/** Derive the public platform address from ETS_PLATFORM_KEY, or use Hardhat default for local. */
function resolvePlatformAddress(network: string): string {
  const key = process.env.ETS_PLATFORM_KEY;
  if (key) {
    try {
      return privateKeyToAccount(key as `0x${string}`).address;
    } catch (err) {
      console.error(`❌ ETS_PLATFORM_KEY is malformed: ${err instanceof Error ? err.message : err}`);
      console.error("   Expected: 0x-prefixed 64-character hex private key");
      process.exit(1);
    }
  }
  if (network === "localhost" || network === "hardhat") {
    return HARDHAT_DEFAULT_ACCOUNT;
  }
  console.error("❌ ETS_PLATFORM_KEY not set — required for non-local deployments");
  process.exit(1);
}

function resolveClankerChain(chainId: number, originatingChainId?: number): ClankerChain | null {
  const envChain = process.env.CLANKER_CHAIN;
  if (envChain === "base" || envChain === "baseSepolia") {
    return envChain;
  }

  const resolvedChainId = originatingChainId ?? chainId;
  if (resolvedChainId === 8453) return "base";
  if (resolvedChainId === 84532) return "baseSepolia";

  if (chainId === 31337) return "baseSepolia";
  return null;
}

/**
 * Check if a port is listening (i.e., Anvil/Hardhat is running)
 */
async function isPortListening(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(1000);

    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });

    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });

    socket.on("error", () => {
      socket.destroy();
      resolve(false);
    });

    socket.connect(port, host);
  });
}

/**
 * Parse deployment target from environment
 */
function parseDeploymentTarget(): DeploymentTarget {
  // Check DEPLOYMENT_TARGET first (new unified approach)
  const target = process.env.DEPLOYMENT_TARGET;
  if (target && target in DEPLOYMENT_CONFIGS) {
    return target as DeploymentTarget;
  }

  // Fall back to HARDHAT_NETWORK + DEPLOYMENT_ID (legacy approach)
  const network = process.env.HARDHAT_NETWORK || "localhost";
  const deploymentId = process.env.DEPLOYMENT_ID;

  if (network === "base" && deploymentId === "production") {
    return "base:production";
  }
  if (network === "base" && deploymentId === "staging") {
    return "base:staging";
  }
  if (network === "base") {
    return "base:staging"; // Default to staging for base
  }
  if (network === "baseSepolia") {
    return "baseSepolia";
  }
  if (network === "hardhat") {
    return "hardhat";
  }

  return "localhost";
}

function rebuildContractsPackageExports() {
  console.log("\n📦 Rebuilding contracts package exports...");
  console.log("   Generating Ignition exports, extracting ABIs, and compiling dist/");

  try {
    execSync("pnpm build", {
      cwd: process.cwd(),
      stdio: "inherit",
      shell: "/bin/bash",
    });
    console.log("✅ Contracts package exports rebuilt!");
  } catch (error: any) {
    console.error("❌ Contracts package export/build failed:");
    console.error(`   ${error.message || error}`);
    console.error("   Fresh deployment addresses were not compiled into package exports.");
    throw error;
  }
}

async function main() {
  const target = parseDeploymentTarget();
  const config = DEPLOYMENT_CONFIGS[target];

  console.log("\n╔════════════════════════════════════════════════════════════╗");
  console.log("║                    ETS Deployment Script                    ║");
  console.log("╚════════════════════════════════════════════════════════════╝\n");

  console.log(`📦 Deployment Target: ${target}`);
  console.log(`   Chain ID: ${config.chainId}`);
  console.log("   Modules: Settlement router + ETSChannelFactory umbrella");
  if (config.originatingChainId) {
    console.log(`   Originating Chain: ${config.originatingChainId} (forked chain)`);
  }
  if (config.deploymentId) {
    console.log(`   Deployment ID: ${config.deploymentId}`);
  }
  console.log();

  // Check if Anvil is required and running
  if (config.requiresAnvil) {
    const isRunning = await isPortListening(8545);
    if (!isRunning) {
      console.error("❌ Anvil fork not detected on localhost:8545\n");
      console.error("Start Anvil first with the appropriate fork URL:\n");

      if (config.originatingChainId === 84532) {
        console.error("  # Fork Base Sepolia:");
        console.error('  anvil --fork-url "https://base-sepolia.g.alchemy.com/v2/$ALCHEMY_API_KEY" \\');
        console.error('    --chain-id 84532 --mnemonic "$STAGING_MNEMONIC" --port 8545\n');
      } else if (config.originatingChainId === 8453) {
        console.error("  # Fork Base Mainnet:");
        console.error('  anvil --fork-url "https://base-mainnet.g.alchemy.com/v2/$ALCHEMY_API_KEY" \\');
        console.error('    --chain-id 8453 --mnemonic "$STAGING_MNEMONIC" --port 8545\n');
      }

      console.error("Or use the convenience commands:");
      console.error("  pnpm anvil:fork:baseSepolia  # For Base Sepolia fork");
      console.error("  pnpm anvil:fork:base         # For Base Mainnet fork\n");
      process.exit(1);
    }
    console.log("✅ Anvil fork detected on localhost:8545\n");
    await assertLocalAnvilFork(config);
    console.log(`✅ Local Anvil guard passed (${LOCAL_ANVIL_RPC_URL}, chainId ${config.chainId})\n`);

    // Clear stale Ignition deployment state for fork deployments
    // Anvil restarts fresh but Ignition's journal thinks contracts exist
    if (config.deploymentId) {
      const deploymentPath = path.join(process.cwd(), "ignition", "deployments", config.deploymentId);
      if (fs.existsSync(deploymentPath)) {
        console.log(`🧹 Clearing stale fork deployment: ${config.deploymentId}`);
        await fs.promises.rm(deploymentPath, { recursive: true });
      }
    }
  }

  // Set ORIGINATING_CHAIN_ID for fork deployments
  if (config.originatingChainId) {
    process.env.ORIGINATING_CHAIN_ID = String(config.originatingChainId);
    console.log(`🔗 Set ORIGINATING_CHAIN_ID=${config.originatingChainId}\n`);
  }

  // Get network-specific settings
  const settings = getNetworkSettings(config.chainId);

  const clankerChain = resolveClankerChain(config.chainId, config.originatingChainId);
  const clankerConfig = clankerChain ? CLANKER_ADDRESSES[clankerChain] : null;
  const clankerEnabled = Boolean(clankerConfig);
  const clankerUseMockFactory = config.chainId === 31337 && clankerEnabled;
  const settlementChainId = config.originatingChainId ?? (config.chainId === 31337 ? 84532 : config.chainId);
  const settlementConfig = getChannelApiSettlementConfig(settlementChainId);
  if (!settlementConfig) {
    console.error(`❌ No Channel API settlement config found for chain ${settlementChainId}`);
    process.exit(1);
  }

  // Derive platform address (public, on-chain) from ETS_PLATFORM_KEY
  const platformAddress = resolvePlatformAddress(config.network);

  // Create parameters file for Ignition
  const parameters = {
    ETSAccessControls: {
      platformAddress,
    },
    ETSCore: {
      taggingFee: parseEther(settings.TAGGING_FEE).toString(),
      targetDataFee: parseEther(settings.TARGET_DATA_FEE).toString(),
    },
    ETSToken: {
      tagMinStringLength: settings.TAG_MIN_STRING_LENGTH,
      tagMaxStringLength: settings.TAG_MAX_STRING_LENGTH,
      clankerEnabled,
      clankerChain: clankerChain ?? "baseSepolia",
      clankerUseMockFactory,
      clankerFactory: clankerConfig?.factory ?? ZERO_ADDRESS,
      clankerHook: clankerConfig?.hook ?? ZERO_ADDRESS,
      clankerPairedToken: clankerConfig?.pairedToken ?? ZERO_ADDRESS,
      clankerLocker: clankerConfig?.locker ?? ZERO_ADDRESS,
      clankerMevModule: clankerConfig?.mevModule ?? ZERO_ADDRESS,
      clankerDevBuyExtension: clankerConfig?.devBuyExtension ?? ZERO_ADDRESS,
      rewardCreatorBps: clankerEnabled ? DEFAULT_REWARD_BPS.creator : 0,
      rewardMinterBps: clankerEnabled ? DEFAULT_REWARD_BPS.minter : 0,
      rewardChannelBps: clankerEnabled ? DEFAULT_REWARD_BPS.channel : 0,
      rewardProtocolBps: clankerEnabled ? DEFAULT_REWARD_BPS.protocol : 0,
    },
    ETSTarget: {
      targetMaxStringLength: settings.TARGET_MAX_STRING_LENGTH,
    },
    ETSChannelFactory: {
      platformAddress,
      channelName: settings.CHANNEL_NAME,
      channelSymbol: settings.CHANNEL_SYMBOL,
    },
    ChannelApiPolicyPlugin: {},
    // Only the block for the router module this network deploys.
    ...settlementRouterParameters(config.network, { owner: platformAddress, ...settlementConfig }),
    ChannelApiPolicySetup: {
      referenceChannelName: "ETSChannel",
      apiEnabled: true,
      enableSponsoredFundingMode: true,
      enableRouterFundingMode: true,
      enableAssertedAttribution: false,
      enableDelegatedAttribution: true,
      enableSelfAttribution: true,
      authorizedSigners: [{ address: platformAddress, validUntil: POLICY_DEFAULT_VALID_UNTIL }],
      routerSubmitterAddress: ZERO_ADDRESS,
      routerSubmitterValidUntil: POLICY_DEFAULT_VALID_UNTIL,
    },
  };

  const paramsPath = path.join(process.cwd(), "ignition", "parameters", `${config.network}.json`);

  // Ensure directory exists
  await fs.promises.mkdir(path.dirname(paramsPath), { recursive: true });
  await fs.promises.writeFile(paramsPath, JSON.stringify(parameters, null, 2));

  console.log("📝 Configuration parameters:");
  console.log(JSON.stringify(parameters, null, 2));
  console.log();

  // Deploy contracts via Ignition
  console.log("🚀 Deploying contracts...\n");

  try {
    // Use the router modules as the outer umbrella so deployments always surface
    // the settlement router when the environment supports it.
    const modules = [settlementRouterModule(config.network)];

    for (const module of modules) {
      console.log(`  Deploying ${module}...`);

      // Build environment variables for the command
      const envVars: string[] = [];
      if (config.originatingChainId) {
        envVars.push(`ORIGINATING_CHAIN_ID=${config.originatingChainId}`);
      }
      const envPrefix = envVars.length > 0 ? `${envVars.join(" ")} ` : "";

      // Add --deployment-id flag if configured (for separate deployment folders)
      const deploymentIdFlag = config.deploymentId ? ` --deployment-id ${config.deploymentId}` : "";

      const cmd = `${envPrefix}npx hardhat ignition deploy ignition/modules/${module}.ts --network ${config.network}${deploymentIdFlag} --parameters ${paramsPath}`;

      if (config.autoConfirm) {
        execSync(`echo "y" | ${cmd}`, { stdio: "inherit", shell: "/bin/bash" });
      } else {
        execSync(cmd, { stdio: "inherit", shell: "/bin/bash" });
      }
    }

    console.log("\n✅ Deployment complete!");

    // Run post-deployment configuration
    // Local networks include Hardhat node, localhost, and Anvil forks
    const isLocalNetwork =
      config.network === "localhost" ||
      config.network === "hardhat" ||
      config.network === "forkBaseSepolia" ||
      config.network === "forkBase";
    if (isLocalNetwork && !process.env.SKIP_CONFIG) {
      console.log("\n🔧 Running post-deployment configuration...");
      try {
        // Build environment variables for configure script
        const configEnvVars: string[] = [`HARDHAT_NETWORK=${config.network}`];
        if (config.originatingChainId) {
          configEnvVars.push(`ORIGINATING_CHAIN_ID=${config.originatingChainId}`);
        }
        if (config.deploymentId) {
          configEnvVars.push(`DEPLOYMENT_ID=${config.deploymentId}`);
        }
        const configEnvPrefix = configEnvVars.join(" ");

        execSync(`${configEnvPrefix} npx tsx scripts/deployment/configure-ets.ts`, {
          stdio: "inherit",
          shell: "/bin/bash",
        });
        console.log("✅ Configuration complete!");
      } catch (error: any) {
        console.error("❌ Configuration failed:");
        console.error(`   ${error.message || error}`);
        console.error("   You can re-run it manually with:");
        console.error(`   HARDHAT_NETWORK=${config.network} npx tsx scripts/deployment/configure-ets.ts`);
        console.error("\n❌ Deployment INCOMPLETE — contracts deployed but not configured.");
        throw error;
      }
    } else if (!isLocalNetwork) {
      console.log("\n⚠️  Post-deployment configuration required!");
      console.log("For security, public network deployments require manual configuration.");
      console.log("Please run the following command to complete setup:");
      console.log(`\n   HARDHAT_NETWORK=${config.network} npx tsx scripts/deployment/configure-ets.ts\n`);
      console.log("This will:");
      console.log("  - Set up access control roles");
      console.log("  - Link contracts together");
      console.log("  - Configure Clanker integration");
      console.log("  - Create and pre-configure the ETS Reference Channel");
    }

    if (isLocalNetwork) {
      rebuildContractsPackageExports();
    }

    // Verify contracts on public networks
    if (config.verify) {
      console.log("\n🔍 Verifying contracts on Etherscan...");
      try {
        const deploymentIdFlag = config.deploymentId ? ` --deployment-id ${config.deploymentId}` : "";
        execSync(`npx tsx scripts/deployment/verify-contracts.ts --network ${config.network}${deploymentIdFlag}`, {
          stdio: "inherit",
        });
      } catch (error: any) {
        const exitCode = error.status;
        if (exitCode === 1) {
          console.warn("⚠️  Some contracts failed verification. You can re-run:");
        } else {
          console.error("⚠️  Verification script failed unexpectedly:");
          console.error(`   ${error.message || error}`);
          console.warn("  You can re-run manually:");
        }
        const deploymentIdHint = config.deploymentId ? ` --deployment-id ${config.deploymentId}` : "";
        console.warn(
          `   npx tsx scripts/deployment/verify-contracts.ts --network ${config.network}${deploymentIdHint}`,
        );
      }
    }

    // Display deployment summary
    console.log("\n📋 Deployment Summary:");
    console.log("========================");

    // Ignition creates folder as chain-{chainId} or chain-{chainId}-{deploymentId}
    const deploymentFolder = config.deploymentId
      ? `chain-${config.chainId}-${config.deploymentId}`
      : `chain-${config.chainId}`;

    const deploymentPath = path.join(
      process.cwd(),
      "ignition",
      "deployments",
      deploymentFolder,
      "deployed_addresses.json",
    );

    if (fs.existsSync(deploymentPath)) {
      const addresses = JSON.parse(await fs.promises.readFile(deploymentPath, "utf-8"));

      for (const [contract, address] of Object.entries(addresses)) {
        console.log(`  ${contract}: ${address}`);
      }
    }

    console.log("\n🎉 All done!");
  } catch (error) {
    console.error("\n❌ Deployment failed:");
    console.error(error);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
