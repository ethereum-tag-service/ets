#!/usr/bin/env tsx
/**
 * Key Rotation Script — preemptive rotation of operational keys on live networks.
 *
 * Automates the grant→verify→revoke flow for rotating deployer or platform keys.
 * Must be run BEFORE a key is actively exploited — the old key must sign the grant transaction.
 *
 * Usage:
 *   npx tsx scripts/deployment/rotate-keys.ts <role> <new-address> <environment> [--rpc <url>] [--execute]
 *
 * Examples:
 *   # Dry-run (default) — shows what would happen
 *   npx tsx scripts/deployment/rotate-keys.ts deployer 0xNewAddr baseSepolia
 *
 *   # Execute on live network
 *   npx tsx scripts/deployment/rotate-keys.ts deployer 0xNewAddr baseSepolia \
 *     --rpc https://base-sepolia.g.alchemy.com/v2/$ALCHEMY_API_KEY --execute
 *
 *   # Rotate platform (includes beacon ownership transfer)
 *   npx tsx scripts/deployment/rotate-keys.ts platform 0xNewAddr baseSepolia --execute
 *
 * Roles:
 *   deployer  — DEFAULT_ADMIN_ROLE (contract upgrades, admin config)
 *   platform  — DEFAULT_ADMIN_ROLE + CHANNEL_ADMIN_ROLE + beacon ownership
 *
 * Requires:
 *   - ETS_DEPLOYER_KEY (for deployer/platform rotation — must hold DEFAULT_ADMIN_ROLE)
 *   - ETS_PLATFORM_KEY (for beacon ownership transfer during platform rotation)
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { http, type Address, type Hex, createPublicClient, createWalletClient, getAddress, padHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";
import { deployments } from "../../src/deployments.js";

const DEFAULT_ADMIN_ROLE = padHex("0x0", { size: 32 });
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const ROLE_ABI = [
  {
    name: "hasRole",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "role", type: "bytes32" },
      { name: "account", type: "address" },
    ],
    outputs: [{ type: "bool" }],
  },
  {
    name: "grantRole",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "role", type: "bytes32" },
      { name: "account", type: "address" },
    ],
    outputs: [],
  },
  {
    name: "revokeRole",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "role", type: "bytes32" },
      { name: "account", type: "address" },
    ],
    outputs: [],
  },
  { name: "CHANNEL_ADMIN_ROLE", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "bytes32" }] },
] as const;

const OWNER_ABI = [
  { name: "owner", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  {
    name: "transferOwnership",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "newOwner", type: "address" }],
    outputs: [],
  },
] as const;

function normalizeKey(key: string): Hex {
  return key.startsWith("0x") ? (key as Hex) : (`0x${key}` as Hex);
}

function loadEnv(): void {
  const rootDir = path.resolve(import.meta.dirname, "../../../..");
  for (const envFile of [".env.local", ".env"]) {
    const envPath = path.join(rootDir, envFile);
    if (!fs.existsSync(envPath)) continue;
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
}

type RotationRole = "deployer" | "platform";

interface RotationStep {
  description: string;
  execute: () => Promise<void>;
}

async function main() {
  loadEnv();

  const args = process.argv.slice(2);
  const role = args[0] as RotationRole;
  const newAddress = args[1];
  const environment = args[2] || "baseSepolia";
  const rpcFlag = args.indexOf("--rpc");
  const execute = args.includes("--execute");

  if (!role || !newAddress || !["deployer", "platform"].includes(role)) {
    console.error(
      "Usage: npx tsx scripts/deployment/rotate-keys.ts <role> <new-address> <environment> [--rpc <url>] [--execute]",
    );
    console.error("\nRoles: deployer, platform");
    console.error("Environments: baseSepolia, base");
    process.exit(1);
  }

  let newAddr: Address;
  try {
    newAddr = getAddress(newAddress) as Address;
  } catch {
    console.error(`Invalid address: "${newAddress}". Must be a valid checksummed Ethereum address.`);
    process.exit(1);
  }
  if (newAddr === ZERO_ADDRESS) {
    console.error("Cannot rotate to zero address — this would permanently lock the protocol");
    process.exit(1);
  }

  const deployment = deployments[environment];
  if (!deployment) {
    console.error(`No deployment found for environment: ${environment}`);
    process.exit(1);
  }

  if (!deployment.contracts.accessControls) {
    console.error(`No accessControls address found in deployments for environment: ${environment}`);
    process.exit(1);
  }
  const accessControlsAddr = getAddress(deployment.contracts.accessControls) as Address;
  const beaconAddr = deployment.contracts.channelBeacon
    ? (getAddress(deployment.contracts.channelBeacon) as Address)
    : undefined;

  // Resolve RPC
  let rpcUrl: string;
  if (rpcFlag >= 0 && args[rpcFlag + 1]) {
    rpcUrl = args[rpcFlag + 1];
  } else if (environment === "baseSepolia") {
    rpcUrl =
      process.env.BASE_SEPOLIA_RPC_URL || `https://base-sepolia.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY || ""}`;
  } else {
    rpcUrl = process.env.PRODUCTION_RPC_URL || `https://base-mainnet.infura.io/v3/${process.env.INFURA_API_KEY || ""}`;
  }

  if (!rpcUrl || rpcUrl.endsWith("/v2/") || rpcUrl.endsWith("/v3/")) {
    console.error(
      environment === "baseSepolia"
        ? "No RPC URL configured. Set BASE_SEPOLIA_RPC_URL or ALCHEMY_API_KEY, or use --rpc <url>"
        : "No RPC URL configured. Set PRODUCTION_RPC_URL or INFURA_API_KEY, or use --rpc <url>",
    );
    process.exit(1);
  }

  const chain = environment === "base" ? base : baseSepolia;
  const transport = http(rpcUrl);
  const publicClient = createPublicClient({ chain, transport });

  // Resolve signing key — deployer signs all role changes (has DEFAULT_ADMIN_ROLE)
  const deployerKey = process.env.ETS_DEPLOYER_KEY;
  if (!deployerKey) {
    console.error("ETS_DEPLOYER_KEY must be set (admin key signs role changes)");
    process.exit(1);
  }
  const deployerAccount = privateKeyToAccount(normalizeKey(deployerKey));
  const deployerWallet = createWalletClient({ account: deployerAccount, chain, transport });

  // Read role constants from contract
  let channelAdminRole: `0x${string}`;
  try {
    channelAdminRole = await publicClient.readContract({
      address: accessControlsAddr,
      abi: ROLE_ABI,
      functionName: "CHANNEL_ADMIN_ROLE",
    });
  } catch (e: any) {
    console.error(`Failed to read role constants from AccessControls at ${accessControlsAddr}`);
    console.error("This usually means the RPC is misconfigured or the contract address is wrong.");
    console.error(e.shortMessage || e.message);
    process.exit(1);
  }

  console.log("\n🔑 ETS Key Rotation");
  console.log("====================================");
  console.log(`  Role:          ${role}`);
  console.log(`  New address:   ${newAddr}`);
  console.log(`  Environment:   ${environment}`);
  console.log(`  AccessControls: ${accessControlsAddr}`);
  console.log(`  Signer:        ${deployerAccount.address}`);
  console.log(`  Mode:          ${execute ? "EXECUTE" : "DRY RUN"}`);
  console.log("");

  // Verify signer has admin role
  const signerHasAdmin = await publicClient.readContract({
    address: accessControlsAddr,
    abi: ROLE_ABI,
    functionName: "hasRole",
    args: [DEFAULT_ADMIN_ROLE, deployerAccount.address],
  });
  if (!signerHasAdmin) {
    console.error(`❌ Signer ${deployerAccount.address} does not have DEFAULT_ADMIN_ROLE — cannot rotate`);
    process.exit(1);
  }
  console.log("  ✅ Signer has DEFAULT_ADMIN_ROLE\n");

  // Guard: don't rotate to the same address
  if (role === "deployer" && newAddr === deployerAccount.address) {
    console.error("New address is the same as the current deployer — nothing to rotate");
    process.exit(1);
  }

  // Build rotation steps based on role
  const steps: RotationStep[] = [];

  if (role === "deployer") {
    steps.push({
      description: `Grant DEFAULT_ADMIN_ROLE to ${newAddr}`,
      execute: async () => {
        const hash = await deployerWallet.writeContract({
          address: accessControlsAddr,
          abi: ROLE_ABI,
          functionName: "grantRole",
          args: [DEFAULT_ADMIN_ROLE, newAddr],
        });
        await publicClient.waitForTransactionReceipt({ hash });
      },
    });
    steps.push({
      description: `Grant CHANNEL_ADMIN_ROLE to ${newAddr}`,
      execute: async () => {
        const hash = await deployerWallet.writeContract({
          address: accessControlsAddr,
          abi: ROLE_ABI,
          functionName: "grantRole",
          args: [channelAdminRole, newAddr],
        });
        await publicClient.waitForTransactionReceipt({ hash });
      },
    });
    // Revoke CHANNEL_ADMIN_ROLE first — revoking DEFAULT_ADMIN_ROLE removes the ability
    // to call revokeRole on other roles, so it must be last.
    steps.push({
      description: `Revoke CHANNEL_ADMIN_ROLE from ${deployerAccount.address}`,
      execute: async () => {
        const hash = await deployerWallet.writeContract({
          address: accessControlsAddr,
          abi: ROLE_ABI,
          functionName: "revokeRole",
          args: [channelAdminRole, deployerAccount.address],
        });
        await publicClient.waitForTransactionReceipt({ hash });
      },
    });
    steps.push({
      description: `Revoke DEFAULT_ADMIN_ROLE from ${deployerAccount.address} (point of no return)`,
      execute: async () => {
        const hash = await deployerWallet.writeContract({
          address: accessControlsAddr,
          abi: ROLE_ABI,
          functionName: "revokeRole",
          args: [DEFAULT_ADMIN_ROLE, deployerAccount.address],
        });
        await publicClient.waitForTransactionReceipt({ hash });
      },
    });
  } else if (role === "platform") {
    const platformKey = process.env.ETS_PLATFORM_KEY;
    if (!platformKey) {
      console.error("ETS_PLATFORM_KEY must be set (needed for beacon ownership transfer)");
      process.exit(1);
    }
    const platformAccount = privateKeyToAccount(normalizeKey(platformKey));
    const platformWallet = createWalletClient({ account: platformAccount, chain, transport });

    steps.push({
      description: `Grant DEFAULT_ADMIN_ROLE to ${newAddr}`,
      execute: async () => {
        const hash = await deployerWallet.writeContract({
          address: accessControlsAddr,
          abi: ROLE_ABI,
          functionName: "grantRole",
          args: [DEFAULT_ADMIN_ROLE, newAddr],
        });
        await publicClient.waitForTransactionReceipt({ hash });
      },
    });
    steps.push({
      description: `Grant CHANNEL_ADMIN_ROLE to ${newAddr}`,
      execute: async () => {
        const hash = await deployerWallet.writeContract({
          address: accessControlsAddr,
          abi: ROLE_ABI,
          functionName: "grantRole",
          args: [channelAdminRole, newAddr],
        });
        await publicClient.waitForTransactionReceipt({ hash });
      },
    });
    if (beaconAddr) {
      steps.push({
        description: `Transfer beacon ownership to ${newAddr}`,
        execute: async () => {
          const hash = await platformWallet.writeContract({
            address: beaconAddr,
            abi: OWNER_ABI,
            functionName: "transferOwnership",
            args: [newAddr],
          });
          await publicClient.waitForTransactionReceipt({ hash });
        },
      });
    }
    // Revoke subordinate roles first, DEFAULT_ADMIN_ROLE last (point of no return).
    steps.push({
      description: `Revoke CHANNEL_ADMIN_ROLE from ${platformAccount.address}`,
      execute: async () => {
        const hash = await deployerWallet.writeContract({
          address: accessControlsAddr,
          abi: ROLE_ABI,
          functionName: "revokeRole",
          args: [channelAdminRole, platformAccount.address],
        });
        await publicClient.waitForTransactionReceipt({ hash });
      },
    });
    steps.push({
      description: `Revoke DEFAULT_ADMIN_ROLE from ${platformAccount.address} (point of no return)`,
      execute: async () => {
        const hash = await deployerWallet.writeContract({
          address: accessControlsAddr,
          abi: ROLE_ABI,
          functionName: "revokeRole",
          args: [DEFAULT_ADMIN_ROLE, platformAccount.address],
        });
        await publicClient.waitForTransactionReceipt({ hash });
      },
    });
  }

  // Display plan
  console.log("── Rotation Plan ──\n");
  for (let i = 0; i < steps.length; i++) {
    console.log(`  ${i + 1}. ${steps[i].description}`);
  }
  console.log("");

  if (!execute) {
    console.log("🔒 DRY RUN — no transactions sent. Add --execute to run.");
    process.exit(0);
  }

  // Safety confirmation for mainnet
  if (environment === "base") {
    console.log("⚠️  MAINNET KEY ROTATION — this is irreversible!");
    console.log("Press Ctrl+C to cancel, or wait 10 seconds to continue...");
    await new Promise((resolve) => setTimeout(resolve, 10000));
  }

  // Execute steps
  console.log("── Executing ──\n");
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    console.log(`  Step ${i + 1}/${steps.length}: ${step.description}...`);
    try {
      await step.execute();
      console.log("  ✅ Done");
    } catch (error: any) {
      console.error(`  ❌ Failed: ${error.shortMessage || error.message}`);
      console.error(error);
      console.error("\n⚠️  Rotation partially complete — manual intervention required!");
      console.error("  Check which roles were granted/revoked before this failure.");
      process.exit(1);
    }
  }

  // Verify — advisory only, rotation transactions are already confirmed
  console.log("\n── Verification ──\n");
  try {
    if (role === "deployer" || role === "platform") {
      const newHasAdmin = await publicClient.readContract({
        address: accessControlsAddr,
        abi: ROLE_ABI,
        functionName: "hasRole",
        args: [DEFAULT_ADMIN_ROLE, newAddr],
      });
      console.log(`  New address has DEFAULT_ADMIN_ROLE: ${newHasAdmin ? "✅" : "❌"}`);
    }
    if (role === "platform" && beaconAddr) {
      const beaconOwner = await publicClient.readContract({
        address: beaconAddr,
        abi: OWNER_ABI,
        functionName: "owner",
      });
      console.log(`  Beacon owner: ${beaconOwner === newAddr ? "✅ matches new address" : `❌ ${beaconOwner}`}`);
    }
  } catch (e: any) {
    console.warn("⚠️  Verification reads failed (rotation transactions were already confirmed):");
    console.warn(`   ${e.shortMessage || e.message}`);
    console.warn("   Verify manually with: cast call <accessControls> 'hasRole(bytes32,address)' ...");
  }

  console.log("\n✅ Key rotation complete!");
  console.log("\nNext steps:");
  console.log("  1. Store new key in Bitwarden Secrets Manager");
  console.log("  2. Update .env.local with new key");
  console.log("  3. Update Fly.io secrets: flyctl secrets set --app <app> ETS_<ROLE>_KEY=<new-key>");
  console.log("  4. Securely destroy the old key");
}

main().catch((error) => {
  console.error("❌ Key rotation failed:");
  console.error(error);
  process.exit(1);
});
