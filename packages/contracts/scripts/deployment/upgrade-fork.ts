#!/usr/bin/env tsx
/**
 * Fork Upgrade Script — bypasses Hardhat Ignition for Anvil fork upgrades.
 *
 * WHY THIS EXISTS:
 * Hardhat 3 Ignition's gas estimation is incompatible with Anvil forks of OP chains.
 * Anvil doesn't implement the OP L1 gas oracle (0x420...00F), so Ignition's
 * eth_estimateGas returns "gas required exceeds allowance: 130" for large deploys.
 * This script uses viem with explicit gas limits, which works fine on Anvil.
 *
 * WHAT IT DOES (same as ETSTokenMintUpgrade.ts Ignition module):
 * 1. Deploys new ETSToken implementation
 * 2. Deploys new ETS implementation
 * 3. Deploys new ETSChannel implementation
 * 4. Calls upgradeToAndCall on ETSToken proxy (sets ClankerConfig + RewardSlots)
 * 5. Calls upgradeTo on ETS proxy
 * 6. Calls update on ETSChannel beacon
 *
 * USAGE:
 *   cd packages/contracts
 *   pnpm upgrade:fork:baseSepolia     # or: npx tsx scripts/deployment/upgrade-fork.ts
 *
 * PREREQUISITES:
 *   - Anvil fork running on localhost:8545 (via stack-manager or pnpm anvil:fork:baseSepolia)
 *   - Contracts compiled (pnpm compile)
 *   - .env with ETS_DEPLOYER_KEY and ALCHEMY_API_KEY
 *   - Run validate-upgrade-params.ts first to verify addresses
 *
 * SEE ALSO:
 *   - docs/plans/HARDHAT-CONFIG-CLEANUP.md — why Ignition doesn't work on forks
 *   - ignition/modules/ETSTokenMintUpgrade.ts — the Ignition version (for real deployments)
 *   - scripts/deployment/validate-upgrade-params.ts — pre-upgrade validation
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  http,
  type Address,
  type Hex,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  keccak256,
  toBytes,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";

// ============================================================================
// Configuration
// ============================================================================

const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
const GAS_LIMIT = 6_000_000n; // Explicit — bypasses broken OP gas estimation
const SKIP_CLANKER_INIT = process.env.SKIP_CLANKER_INIT === "1";

// Reward role hashes (must match ETSToken.sol constants)
const REWARD_ROLE_CREATOR = keccak256(toBytes("CREATOR"));
const REWARD_ROLE_MINTER = keccak256(toBytes("MINTER"));
const REWARD_ROLE_CHANNEL = keccak256(toBytes("CHANNEL"));
const REWARD_ROLE_PROTOCOL = keccak256(toBytes("PROTOCOL"));

// ============================================================================
// Helpers
// ============================================================================

function log(msg: string) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}

function normalizeKey(key: string): Hex {
  return key.startsWith("0x") ? (key as Hex) : (`0x${key}` as Hex);
}

function loadEnv(): void {
  const rootDir = path.resolve(import.meta.dirname, "../../../..");
  const envPath = path.join(rootDir, ".env");
  if (!fs.existsSync(envPath)) {
    console.error(`❌ .env not found at ${envPath}`);
    process.exit(1);
  }
  const content = fs.readFileSync(envPath, "utf-8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#")) {
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx > 0) {
        const key = trimmed.slice(0, eqIdx).trim();
        const value = trimmed
          .slice(eqIdx + 1)
          .trim()
          .replace(/^["']|["']$/g, "");
        if (!process.env[key]) process.env[key] = value;
      }
    }
  }
}

function loadArtifact(contractName: string, solFile?: string): { abi: any[]; bytecode: Hex } {
  const file = solFile || `${contractName}.sol`;
  const dir = contractName === "ETSChannel" ? `artifacts/contracts/channels/${file}` : `artifacts/contracts/${file}`;
  const artifactPath = path.resolve(import.meta.dirname, `../../${dir}/${contractName}.json`);
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf-8"));
  return { abi: artifact.abi, bytecode: artifact.bytecode as Hex };
}

function loadParams(): any {
  const paramsPath = path.resolve(import.meta.dirname, "../../ignition/parameters/baseSepolia-upgrade.json");
  return JSON.parse(fs.readFileSync(paramsPath, "utf-8")).ETSTokenMintUpgrade;
}

// ============================================================================
// Main
// ============================================================================

async function main() {
  loadEnv();

  const params = loadParams();

  // Detect chain from Anvil
  const transport = http(RPC_URL);
  const publicClient = createPublicClient({ transport });
  const chainId = await publicClient.getChainId();
  const chain = chainId === 8453 ? base : baseSepolia;

  const deployerKey = process.env.ETS_DEPLOYER_KEY;
  if (!deployerKey) {
    console.error("❌ ETS_DEPLOYER_KEY not set in .env");
    process.exit(1);
  }

  const account = privateKeyToAccount(normalizeKey(deployerKey));

  // On Anvil forks, the PK accounts may not be funded
  // (Anvil defaults to funding Hardhat default accounts).
  // Fund the deployer account before proceeding.
  const balance = await publicClient.getBalance({ address: account.address });
  if (balance < 1_000_000_000_000_000_000n) {
    log(`Funding deployer on fork (balance: ${balance})...`);
    await publicClient.request({
      method: "anvil_setBalance" as any,
      params: [account.address, "0x56BC75E2D63100000"], // 100 ETH
    });
    log(`  ✅ Funded ${account.address} with 100 ETH`);
  }

  const walletClient = createWalletClient({ account, chain, transport });

  log("╔════════════════════════════════════════════════════════════╗");
  log("║              Fork Upgrade Script (viem)                   ║");
  log("╚════════════════════════════════════════════════════════════╝");
  log("");
  log(`Chain: ${chain.name} (${chainId})`);
  log(`Deployer: ${account.address} (ETS_DEPLOYER_KEY)`);
  log(`RPC: ${RPC_URL}`);
  log("");

  // Pre-upgrade checks
  let tokenProxy = params.tokenProxyAddress as Address;
  let etsProxy = params.etsProxyAddress as Address;
  let channelBeacon = params.channelBeaconAddress as Address;

  if (process.env.USE_DEPLOYMENTS === "1") {
    const { deployments } = await import("../../src/deployments.js");
    const deployment = deployments.baseSepolia;
    if (!deployment) {
      console.error("❌ baseSepolia deployment missing in deployments.ts");
      process.exit(1);
    }

    tokenProxy = deployment.contracts.token as Address;
    etsProxy = deployment.contracts.core as Address;

    const channelFactory = deployment.contracts.channelFactory as Address;
    if (!channelFactory) {
      console.error("❌ channelFactory missing in deployments.ts");
      process.exit(1);
    }

    const channelFactoryAbi = [
      {
        name: "getBeacon",
        type: "function",
        stateMutability: "view",
        inputs: [],
        outputs: [{ type: "address" }],
      },
    ] as const;

    channelBeacon = (await publicClient.readContract({
      address: channelFactory,
      abi: channelFactoryAbi,
      functionName: "getBeacon",
    })) as Address;
  }

  log(`ETSToken proxy:    ${tokenProxy}`);
  log(`ETS Core proxy:    ${etsProxy}`);
  log(`Channel beacon:    ${channelBeacon}`);
  log("");

  // Load artifacts
  const etsTokenArtifact = loadArtifact("ETSToken");
  const etsArtifact = loadArtifact("ETS");
  const channelArtifact = loadArtifact("ETSChannel", "ETSChannel.sol");

  // ── Step 1: Deploy new implementations ──────────────────────────────────

  log("Step 1/6: Deploying new ETSToken implementation...");
  const tokenImplHash = await walletClient.deployContract({
    abi: etsTokenArtifact.abi,
    bytecode: etsTokenArtifact.bytecode,
    gas: GAS_LIMIT,
  });
  const tokenImplReceipt = await publicClient.waitForTransactionReceipt({ hash: tokenImplHash });
  const tokenImpl = tokenImplReceipt.contractAddress;
  if (!tokenImpl) {
    console.error("❌ ETSToken deployment returned no contract address");
    process.exit(1);
  }
  log(`  ✅ ETSToken impl: ${tokenImpl} (gas: ${tokenImplReceipt.gasUsed})`);

  log("Step 2/6: Deploying new ETS implementation...");
  const etsImplHash = await walletClient.deployContract({
    abi: etsArtifact.abi,
    bytecode: etsArtifact.bytecode,
    gas: GAS_LIMIT,
  });
  const etsImplReceipt = await publicClient.waitForTransactionReceipt({ hash: etsImplHash });
  const etsImpl = etsImplReceipt.contractAddress;
  if (!etsImpl) {
    console.error("❌ ETS deployment returned no contract address");
    process.exit(1);
  }
  log(`  ✅ ETS impl: ${etsImpl} (gas: ${etsImplReceipt.gasUsed})`);

  log("Step 3/6: Deploying new ETSChannel implementation...");
  const channelImplHash = await walletClient.deployContract({
    abi: channelArtifact.abi,
    bytecode: channelArtifact.bytecode,
    gas: GAS_LIMIT,
  });
  const channelImplReceipt = await publicClient.waitForTransactionReceipt({ hash: channelImplHash });
  const channelImpl = channelImplReceipt.contractAddress;
  if (!channelImpl) {
    console.error("❌ ETSChannel deployment returned no contract address");
    process.exit(1);
  }
  log(`  ✅ ETSChannel impl: ${channelImpl} (gas: ${channelImplReceipt.gasUsed})`);
  log("");

  // ── Step 2: Upgrade ETSToken (upgradeToAndCall with ClankerConfig + RewardSlots) ──

  log(
    SKIP_CLANKER_INIT
      ? "Step 4/6: Upgrading ETSToken proxy (upgradeTo only)..."
      : "Step 4/6: Upgrading ETSToken proxy (upgradeToAndCall + initializeV2ClankerConfig)...",
  );

  const clankerConfig = {
    factory: params.clankerFactory as Address,
    hook: params.clankerHook as Address,
    pairedToken: params.clankerPairedToken as Address,
    locker: params.clankerLocker as Address,
    mevModule: params.clankerMevModule as Address,
  };

  const rewardSlots = [
    { role: REWARD_ROLE_CREATOR, bps: params.rewardCreatorBps },
    { role: REWARD_ROLE_MINTER, bps: params.rewardMinterBps },
    { role: REWARD_ROLE_CHANNEL, bps: params.rewardChannelBps },
    { role: REWARD_ROLE_PROTOCOL, bps: params.rewardProtocolBps },
  ];

  const tokenUpgradeHash = SKIP_CLANKER_INIT
    ? await walletClient.writeContract({
        address: tokenProxy,
        abi: etsTokenArtifact.abi,
        functionName: "upgradeTo",
        args: [tokenImpl],
        gas: GAS_LIMIT,
      })
    : await walletClient.writeContract({
        address: tokenProxy,
        abi: etsTokenArtifact.abi,
        functionName: "upgradeToAndCall",
        args: [
          tokenImpl,
          encodeFunctionData({
            abi: etsTokenArtifact.abi,
            functionName: "initializeV2ClankerConfig",
            args: [clankerConfig, rewardSlots],
          }),
        ],
        gas: GAS_LIMIT,
      });
  const tokenUpgradeReceipt = await publicClient.waitForTransactionReceipt({ hash: tokenUpgradeHash });
  if (tokenUpgradeReceipt.status !== "success") {
    console.error("❌ ETSToken upgrade failed!", tokenUpgradeReceipt);
    process.exit(1);
  }
  log(`  ✅ ETSToken upgraded (gas: ${tokenUpgradeReceipt.gasUsed})`);

  // Optional: set DevBuy extension during upgrade (skip zero address)
  const ZERO_ADDR = "0x0000000000000000000000000000000000000000";
  if (params.clankerDevBuyExtension && params.clankerDevBuyExtension !== ZERO_ADDR) {
    log("Step 4b/6: Setting Clanker DevBuy extension...");
    const devBuyHash = await walletClient.writeContract({
      address: tokenProxy,
      abi: etsTokenArtifact.abi,
      functionName: "setClankerDevBuyExtension",
      args: [params.clankerDevBuyExtension as Address],
      gas: GAS_LIMIT,
    });
    const devBuyReceipt = await publicClient.waitForTransactionReceipt({ hash: devBuyHash });
    if (devBuyReceipt.status !== "success") {
      console.error("❌ DevBuy extension set failed!", devBuyReceipt);
      process.exit(1);
    }
    log(`  ✅ DevBuy extension set (gas: ${devBuyReceipt.gasUsed})`);
  }

  // ── Step 3: Upgrade ETS Core ──

  log("Step 5/6: Upgrading ETS Core proxy...");
  const etsUpgradeHash = await walletClient.writeContract({
    address: etsProxy,
    abi: etsArtifact.abi,
    functionName: "upgradeTo",
    args: [etsImpl],
    gas: GAS_LIMIT,
  });
  const etsUpgradeReceipt = await publicClient.waitForTransactionReceipt({ hash: etsUpgradeHash });
  if (etsUpgradeReceipt.status !== "success") {
    console.error("❌ ETS Core upgrade failed!", etsUpgradeReceipt);
    process.exit(1);
  }
  log(`  ✅ ETS Core upgraded (gas: ${etsUpgradeReceipt.gasUsed})`);

  // ── Step 4: Upgrade ETSChannel beacon ──

  log("Step 6/6: Upgrading ETSChannel beacon...");
  const beaconAbi = [
    {
      name: "update",
      type: "function",
      stateMutability: "nonpayable",
      inputs: [{ name: "_channelLogic", type: "address" }],
      outputs: [],
    },
    {
      name: "owner",
      type: "function",
      stateMutability: "view",
      inputs: [],
      outputs: [{ type: "address" }],
    },
  ] as const;

  // Beacon may have a different owner than the platform admin.
  // On forks, impersonate the beacon owner if it differs from the deployer.
  const beaconOwner = (await publicClient.readContract({
    address: channelBeacon,
    abi: beaconAbi,
    functionName: "owner",
  })) as Address;

  let beaconWallet = walletClient;
  if (beaconOwner.toLowerCase() !== account.address.toLowerCase()) {
    log(`  Beacon owner (${beaconOwner}) differs from deployer — impersonating on fork`);
    await publicClient.request({ method: "anvil_impersonateAccount" as any, params: [beaconOwner] });
    // Fund the impersonated account if needed
    await publicClient.request({
      method: "anvil_setBalance" as any,
      params: [beaconOwner, "0x56BC75E2D63100000"], // 100 ETH
    });
    beaconWallet = createWalletClient({
      account: beaconOwner,
      chain,
      transport,
    });
  }

  const beaconUpgradeHash = await beaconWallet.writeContract({
    address: channelBeacon,
    abi: beaconAbi,
    functionName: "update",
    args: [channelImpl],
    gas: GAS_LIMIT,
  });
  const beaconUpgradeReceipt = await publicClient.waitForTransactionReceipt({ hash: beaconUpgradeHash });
  if (beaconUpgradeReceipt.status !== "success") {
    console.error("❌ Channel beacon upgrade failed!", beaconUpgradeReceipt);
    process.exit(1);
  }
  log(`  ✅ Channel beacon upgraded (gas: ${beaconUpgradeReceipt.gasUsed})`);
  log("");

  // ── Verification ──

  log("Verifying upgrade...");

  const version = await publicClient.readContract({
    address: tokenProxy,
    abi: etsTokenArtifact.abi,
    functionName: "VERSION",
  });
  log(`  ETSToken VERSION: ${version}`);

  const factory = await publicClient.readContract({
    address: tokenProxy,
    abi: etsTokenArtifact.abi,
    functionName: "clankerFactory",
  });
  log(`  clankerFactory: ${factory}`);

  const totalTags = await publicClient.readContract({
    address: tokenProxy,
    abi: etsTokenArtifact.abi,
    functionName: "totalTagsCreated",
  });
  log(`  totalTagsCreated: ${totalTags} (existing state preserved)`);

  log("");
  log("╔════════════════════════════════════════════════════════════╗");
  log("║              ✅ Upgrade complete                          ║");
  log("╚════════════════════════════════════════════════════════════╝");
  log("");
  log("New implementations:");
  log(`  ETSToken:   ${tokenImpl}`);
  log(`  ETS:        ${etsImpl}`);
  log(`  ETSChannel: ${channelImpl}`);
  log("");
  log("Next: run the e2e test to verify mintTagCoin works:");
  log("  node scripts/e2e-mint-tag-coin.mjs");
}

main().catch((error) => {
  console.error("❌ Upgrade failed:", error.message || error);
  process.exit(1);
});
