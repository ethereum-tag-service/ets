#!/usr/bin/env tsx
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { http, type Hex, createPublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";

/**
 * Anvil Fork Script
 *
 * Starts an Anvil fork of the specified network.
 * Used in conjunction with deploy:fork:* commands for Clanker integration testing.
 *
 * Usage:
 *   pnpm anvil:fork:baseSepolia   - Fork Base Sepolia
 *   pnpm anvil:fork:base          - Fork Base Mainnet
 */

type ForkTarget = "fork:baseSepolia" | "fork:base";

interface ForkConfig {
  forkUrl: string;
  chainId: number;
  originatingChainId: number;
  networkName: string;
}

const FORK_CONFIGS: Record<ForkTarget, ForkConfig> = {
  "fork:baseSepolia": {
    forkUrl: "https://base-sepolia.g.alchemy.com/v2",
    chainId: 84532, // Real Base Sepolia chain ID
    originatingChainId: 84532,
    networkName: "Base Sepolia",
  },
  "fork:base": {
    forkUrl: "https://base-mainnet.g.alchemy.com/v2",
    chainId: 8453, // Real Base Mainnet chain ID
    originatingChainId: 8453,
    networkName: "Base Mainnet",
  },
};

const RPC_URL = "http://127.0.0.1:8545";
const FUNDED_BALANCE = "0x56BC75E2D63100000"; // 100 ETH

const normalizeKey = (key: string): Hex => (key.startsWith("0x") ? (key as Hex) : (`0x${key}` as Hex));

/**
 * Load environment variables from root .env file
 */
function loadEnv(): void {
  const contractsDir = path.resolve(import.meta.dirname, "../..");
  const rootDir = path.resolve(contractsDir, "../..");
  const envPath = path.join(rootDir, ".env");

  if (!fs.existsSync(envPath)) {
    console.error(`❌ .env file not found at ${envPath}`);
    process.exit(1);
  }

  const envContent = fs.readFileSync(envPath, "utf-8");
  for (const line of envContent.split("\n")) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#")) {
      const [key, ...valueParts] = trimmed.split("=");
      if (key && valueParts.length > 0) {
        const value = valueParts.join("=").replace(/^['"]|['"]$/g, "");
        process.env[key] = value;
      }
    }
  }
}

/**
 * Parse fork target from environment
 */
function parseForkTarget(): ForkTarget {
  const target = process.env.FORK_TARGET;
  if (target && target in FORK_CONFIGS) {
    return target as ForkTarget;
  }

  console.error("❌ Invalid or missing FORK_TARGET");
  console.error("   Valid targets: fork:baseSepolia, fork:base");
  process.exit(1);
}

async function waitForRpc(publicClient: ReturnType<typeof createPublicClient>) {
  for (let attempt = 1; attempt <= 20; attempt++) {
    try {
      await publicClient.getChainId();
      return;
    } catch (_error) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  console.error("❌ Anvil RPC did not become ready in time");
  process.exit(1);
}

async function main() {
  const target = parseForkTarget();
  const config = FORK_CONFIGS[target];

  console.log("\n╔════════════════════════════════════════════════════════════╗");
  console.log("║                    Anvil Fork Script                        ║");
  console.log("╚════════════════════════════════════════════════════════════╝\n");

  // Load environment variables
  loadEnv();

  const alchemyApiKey = process.env.ALCHEMY_API_KEY;
  const deployerKey = process.env.ETS_DEPLOYER_KEY;
  const platformKey = process.env.ETS_PLATFORM_KEY;

  if (!alchemyApiKey) {
    console.error("❌ ALCHEMY_API_KEY not set in .env");
    process.exit(1);
  }

  if (!deployerKey || !platformKey) {
    console.error("❌ ETS_DEPLOYER_KEY and ETS_PLATFORM_KEY must be set in .env");
    process.exit(1);
  }

  console.log(`📦 Fork Target: ${target}`);
  console.log(`   Network: ${config.networkName} (${config.originatingChainId})`);
  console.log(`   Local Chain ID: ${config.chainId}`);
  console.log(`   RPC: ${RPC_URL}`);
  console.log();

  const forkUrl = `${config.forkUrl}/${alchemyApiKey}`;

  const anvilArgs = [
    "--fork-url",
    forkUrl,
    "--chain-id",
    `${config.chainId}`,
    "--host",
    "127.0.0.1",
    "--port",
    "8545",
    "--accounts",
    "10",
    "--balance",
    "10000",
  ];

  console.log("🚀 Starting Anvil fork...\n");
  console.log("   Press Ctrl+C to stop\n");

  const anvilProcess = spawn("anvil", anvilArgs, { stdio: "inherit" });

  const publicClient = createPublicClient({ transport: http(RPC_URL) });
  await waitForRpc(publicClient);

  const accounts = [privateKeyToAccount(normalizeKey(deployerKey)), privateKeyToAccount(normalizeKey(platformKey))];

  console.log("\n💰 Funding PK accounts on fork...");
  for (const account of accounts) {
    await publicClient.request({
      method: "anvil_setBalance" as any,
      params: [account.address, FUNDED_BALANCE],
    });
    console.log(`  ✅ Funded ${account.address} with 100 ETH`);
  }

  await new Promise((resolve, reject) => {
    anvilProcess.on("error", reject);
    anvilProcess.on("exit", resolve);
  });

  console.log("\n\n✅ Anvil fork stopped");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
