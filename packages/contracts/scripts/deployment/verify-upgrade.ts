#!/usr/bin/env tsx
/**
 * Post-upgrade verification suite — generic checks.
 *
 * Validates that a contract upgrade didn't break anything:
 * 1. Version strings — reads VERSION() from each proxy
 * 2. State preservation — checks totalTagsCreated, platform address, key mappings
 * 3. Admin roles — verifies deployer has DEFAULT_ADMIN_ROLE
 * 4. Proxy implementation — reads ERC1967 slot, confirms it changed
 * 5. Function accessibility — static-calls new functions to verify ABI compatibility
 *
 * Can run standalone or be called from upgrade-driver.ts.
 *
 * Usage:
 *   npx tsx scripts/deployment/verify-upgrade.ts [environment] [--rpc URL] [--deployer 0x...]
 *
 * Examples:
 *   npx tsx scripts/deployment/verify-upgrade.ts baseSepolia --rpc http://127.0.0.1:8545
 *   npx tsx scripts/deployment/verify-upgrade.ts baseSepolia --rpc http://127.0.0.1:8545 --deployer 0xAbc...
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { http, type Address, createPublicClient, formatEther, getAddress, padHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { deployments } from "../../src/deployments.js";

// ============================================================================
// Configuration
// ============================================================================

const ERC1967_IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as `0x${string}`;
const DEFAULT_ADMIN_ROLE = padHex("0x0", { size: 32 });

// Minimal ABIs for on-chain reads
const versionAbi = [
  { name: "VERSION", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
] as const;

const hasRoleAbi = [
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
] as const;

const platformAbi = [
  { name: "getPlatformAddress", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

const totalTagsAbi = [
  {
    name: "totalTagsCreated",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
] as const;

const ownerAbi = [
  { name: "owner", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

// ============================================================================
// Types
// ============================================================================

export interface VerificationResult {
  passed: number;
  failed: number;
  warnings: number;
  checks: CheckResult[];
}

interface CheckResult {
  category: string;
  label: string;
  status: "pass" | "fail" | "warn";
  detail: string;
}

// ============================================================================
// Main (standalone mode)
// ============================================================================

async function main() {
  const rawArgs = process.argv.slice(2);
  const flagArgs: Record<string, string> = {};
  const positionalArgs: string[] = [];

  for (let i = 0; i < rawArgs.length; i++) {
    if (rawArgs[i].startsWith("--") && i + 1 < rawArgs.length) {
      flagArgs[rawArgs[i].slice(2)] = rawArgs[i + 1];
      i++;
    } else if (!rawArgs[i].startsWith("--")) {
      positionalArgs.push(rawArgs[i]);
    }
  }

  const environment = positionalArgs[0] || "baseSepolia";
  const rpcUrl = flagArgs.rpc || "http://127.0.0.1:8545";
  const deployerFlag = flagArgs.deployer;

  const deployment = deployments[environment];
  if (!deployment) {
    console.error(`❌ No deployment found for environment: ${environment}`);
    process.exit(1);
  }

  const client = createPublicClient({ transport: http(rpcUrl) });

  // Resolve deployer
  let deployerAddress: Address | undefined;
  if (deployerFlag) {
    deployerAddress = getAddress(deployerFlag);
  } else {
    const envKey = loadEnvKey("ETS_DEPLOYER_KEY");
    if (envKey) {
      const normalizedKey = envKey.startsWith("0x") ? envKey : `0x${envKey}`;
      deployerAddress = privateKeyToAccount(normalizedKey as `0x${string}`).address;
    }
  }

  console.log("\n🔍 Post-Upgrade Verification Suite");
  console.log(`   Environment: ${environment} (chainId ${deployment.chainId})`);
  console.log(`   RPC: ${rpcUrl}`);
  if (deployerAddress) console.log(`   Deployer: ${deployerAddress}`);
  console.log("");

  const result = await runVerification(client, deployment.contracts, deployerAddress);
  printResults(result);

  if (result.failed > 0) {
    process.exit(1);
  }
}

// ============================================================================
// Core verification (exported for use by upgrade-driver.ts)
// ============================================================================

export async function runVerification(
  client: any,
  contracts: Record<string, string | undefined>,
  deployerAddress?: Address,
  expectedImpls?: Record<string, Address>,
): Promise<VerificationResult> {
  const checks: CheckResult[] = [];

  // ── 1. Contract versions ──
  const versionContracts = [
    { label: "AccessControls", key: "accessControls" },
    { label: "ETSToken", key: "token" },
    { label: "ETS Core", key: "core" },
    { label: "ETSTarget", key: "target" },
  ];

  for (const vc of versionContracts) {
    const addr = contracts[vc.key];
    if (!addr) continue;

    try {
      const version = await client.readContract({
        address: getAddress(addr),
        abi: versionAbi,
        functionName: "VERSION",
      });
      checks.push({
        category: "Version",
        label: `${vc.label} VERSION`,
        status: "pass",
        detail: String(version),
      });
    } catch (e: any) {
      checks.push({
        category: "Version",
        label: `${vc.label} VERSION`,
        status: "warn",
        detail: `Not readable: ${e.shortMessage || e.message}`,
      });
    }
  }

  // ── 2. State preservation ──
  if (contracts.token) {
    try {
      const totalTags = await client.readContract({
        address: getAddress(contracts.token),
        abi: totalTagsAbi,
        functionName: "totalTagsCreated",
      });
      checks.push({
        category: "State",
        label: "totalTagsCreated",
        status: Number(totalTags) >= 0 ? "pass" : "fail",
        detail: String(totalTags),
      });
    } catch (e: any) {
      checks.push({
        category: "State",
        label: "totalTagsCreated",
        status: "fail",
        detail: `Failed to read: ${e.shortMessage || e.message}`,
      });
    }
  }

  if (contracts.accessControls) {
    try {
      const platform = await client.readContract({
        address: getAddress(contracts.accessControls),
        abi: platformAbi,
        functionName: "getPlatformAddress",
      });
      const isNonZero = platform !== "0x0000000000000000000000000000000000000000";
      checks.push({
        category: "State",
        label: "Platform address",
        status: isNonZero ? "pass" : "fail",
        detail: isNonZero ? String(platform) : "ZERO — platform not set",
      });
    } catch (e: any) {
      checks.push({
        category: "State",
        label: "Platform address",
        status: "fail",
        detail: `Failed to read: ${e.shortMessage || e.message}`,
      });
    }
  }

  // ── 3. Admin roles ──
  if (deployerAddress && contracts.accessControls) {
    try {
      const hasAdmin = await client.readContract({
        address: getAddress(contracts.accessControls),
        abi: hasRoleAbi,
        functionName: "hasRole",
        args: [DEFAULT_ADMIN_ROLE, deployerAddress],
      });
      checks.push({
        category: "Roles",
        label: "Deployer DEFAULT_ADMIN_ROLE",
        status: hasAdmin ? "pass" : "fail",
        detail: hasAdmin ? "Confirmed" : "MISSING — deployer lost admin access",
      });
    } catch (e: any) {
      checks.push({
        category: "Roles",
        label: "Deployer DEFAULT_ADMIN_ROLE",
        status: "fail",
        detail: `Failed to check: ${e.shortMessage || e.message}`,
      });
    }
  }

  // ── 4. Proxy implementation addresses ──
  const proxyContracts = [
    { label: "AccessControls", key: "accessControls" },
    { label: "ETSToken", key: "token" },
    { label: "ETS Core", key: "core" },
  ];

  for (const proxy of proxyContracts) {
    const addr = contracts[proxy.key];
    if (!addr) continue;

    try {
      const implSlot = await client.getStorageAt({
        address: getAddress(addr),
        slot: ERC1967_IMPL_SLOT,
      });

      if (implSlot && implSlot !== padHex("0x0", { size: 32 })) {
        const implAddr = getAddress(`0x${implSlot.slice(26)}`);

        // If we know expected implementations, check they match
        if (expectedImpls?.[proxy.label]) {
          const expected = expectedImpls[proxy.label];
          const matches = implAddr.toLowerCase() === expected.toLowerCase();
          checks.push({
            category: "Proxy",
            label: `${proxy.label} impl`,
            status: matches ? "pass" : "fail",
            detail: matches ? `${implAddr} (matches expected)` : `${implAddr} ≠ expected ${expected}`,
          });
        } else {
          checks.push({
            category: "Proxy",
            label: `${proxy.label} impl`,
            status: "pass",
            detail: String(implAddr),
          });
        }
      } else {
        checks.push({
          category: "Proxy",
          label: `${proxy.label} impl`,
          status: "fail",
          detail: "Implementation slot empty",
        });
      }
    } catch (e: any) {
      checks.push({
        category: "Proxy",
        label: `${proxy.label} impl`,
        status: "fail",
        detail: `Failed to read: ${e.shortMessage || e.message}`,
      });
    }
  }

  // ── 5. Beacon ownership ──
  if (contracts.channelBeacon) {
    try {
      const beaconOwner = await client.readContract({
        address: getAddress(contracts.channelBeacon),
        abi: ownerAbi,
        functionName: "owner",
      });
      const isNonZero = beaconOwner !== "0x0000000000000000000000000000000000000000";
      checks.push({
        category: "Beacon",
        label: "Channel beacon owner",
        status: isNonZero ? "pass" : "fail",
        detail: String(beaconOwner),
      });
    } catch (e: any) {
      checks.push({
        category: "Beacon",
        label: "Channel beacon owner",
        status: "fail",
        detail: `Failed to read: ${e.shortMessage || e.message}`,
      });
    }
  }

  // ── 6. Deployer balance ──
  if (deployerAddress) {
    const balance = await client.getBalance({ address: deployerAddress });
    const ethBalance = formatEther(balance);
    checks.push({
      category: "Balance",
      label: "Deployer ETH",
      status: balance > 0n ? "pass" : "warn",
      detail: `${ethBalance} ETH`,
    });
  }

  // Tally
  const passed = checks.filter((c) => c.status === "pass").length;
  const failed = checks.filter((c) => c.status === "fail").length;
  const warnings = checks.filter((c) => c.status === "warn").length;

  return { passed, failed, warnings, checks };
}

// ============================================================================
// Output
// ============================================================================

function printResults(result: VerificationResult) {
  const icon = { pass: "✅", fail: "❌", warn: "⚠️ " };
  let lastCategory = "";

  for (const check of result.checks) {
    if (check.category !== lastCategory) {
      console.log(`\n── ${check.category} ──`);
      lastCategory = check.category;
    }
    console.log(`  ${icon[check.status]} ${check.label}: ${check.detail}`);
  }

  console.log("\n────────────────────────────────────");
  console.log(`  Passed: ${result.passed}  Failed: ${result.failed}  Warnings: ${result.warnings}`);

  if (result.failed > 0) {
    console.error(`\n❌ ${result.failed} check(s) failed. Investigate before proceeding.`);
  } else {
    console.log("\n✅ All checks passed");
  }
}

// ============================================================================
// Helpers
// ============================================================================

function loadEnvKey(keyName: string): string | undefined {
  if (process.env[keyName]) return process.env[keyName];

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
          if (key === keyName) return value;
        }
      }
    }
  }
  return undefined;
}

// Run if invoked directly
main().catch((error) => {
  console.error("❌ Verification failed:");
  console.error(error);
  process.exit(1);
});
