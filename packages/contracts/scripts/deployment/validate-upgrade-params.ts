#!/usr/bin/env tsx
/**
 * Validate upgrade parameters against deployments.ts and (optionally) on-chain state.
 *
 * Phase 1 (offline): Catches stale/wrong proxy addresses vs deployments.ts.
 * Phase 2 (on-chain): Checks deployer balance, admin role, beacon ownership,
 *   proxy implementation addresses, and contract versions via RPC.
 *
 * Run: tsx scripts/deployment/validate-upgrade-params.ts [params-file] [environment] [--rpc URL] [--deployer 0x...]
 *
 * Examples:
 *   # Offline only (default)
 *   tsx scripts/deployment/validate-upgrade-params.ts \
 *     ignition/parameters/baseSepolia-upgrade.json baseSepolia
 *
 *   # With on-chain checks against Anvil fork
 *   tsx scripts/deployment/validate-upgrade-params.ts \
 *     ignition/parameters/baseSepolia-upgrade.json baseSepolia \
 *     --rpc http://127.0.0.1:8545 --deployer 0xYourDeployerAddress
 *
 *   # On-chain checks with deployer resolved from ETS_DEPLOYER_KEY in .env
 *   tsx scripts/deployment/validate-upgrade-params.ts \
 *     ignition/parameters/baseSepolia-upgrade.json baseSepolia \
 *     --rpc http://127.0.0.1:8545
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { http, type Address, createPublicClient, formatEther, getAddress, isAddressEqual, padHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { deployments } from "../../src/deployments.js";

// ============================================================================
// Argument parsing
// ============================================================================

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

const paramsFile = positionalArgs[0] || "ignition/parameters/baseSepolia-upgrade.json";
const environment = positionalArgs[1] || "baseSepolia";
const rpcUrl = flagArgs.rpc;
const deployerFlag = flagArgs.deployer;

const contractsDir = path.resolve(import.meta.dirname, "../..");
const paramsPath = path.resolve(contractsDir, paramsFile);

if (!fs.existsSync(paramsPath)) {
  console.error(`❌ Params file not found: ${paramsPath}`);
  process.exit(1);
}

const deployment = deployments[environment];
if (!deployment) {
  console.error(`❌ No deployment found for environment: ${environment}`);
  console.error(`   Available: ${Object.keys(deployments).join(", ")}`);
  process.exit(1);
}

const params = JSON.parse(fs.readFileSync(paramsPath, "utf-8"));
const contracts = deployment.contracts;

console.log(`\n🔍 Validating upgrade params: ${paramsFile}`);
console.log(`   Environment: ${environment} (chainId ${deployment.chainId})\n`);

const n = (s: string) => s.toLowerCase();
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
let errors = 0;

// ============================================================================
// Phase 1: Offline validation (params vs deployments.ts)
// ============================================================================

console.log("── Phase 1: Offline parameter checks ──\n");

// Map of param keys → deployments.ts contract name
const checks: Array<{
  section: string;
  paramKey: string;
  deploymentKey: keyof typeof contracts;
  label: string;
}> = [
  {
    section: "ETSAccessControlsUpgrade",
    paramKey: "proxyAddress",
    deploymentKey: "accessControls",
    label: "AccessControls proxy",
  },
  { section: "ETSTokenUpgrade", paramKey: "proxyAddress", deploymentKey: "token", label: "ETSToken proxy" },
  {
    section: "ETSTokenMintUpgrade",
    paramKey: "tokenProxyAddress",
    deploymentKey: "token",
    label: "ETSToken proxy (mint upgrade)",
  },
  {
    section: "ETSTokenMintUpgrade",
    paramKey: "etsProxyAddress",
    deploymentKey: "core",
    label: "ETS Core proxy (mint upgrade)",
  },
  { section: "ETSCoreV2Upgrade", paramKey: "proxyAddress", deploymentKey: "core", label: "ETS Core proxy" },
  {
    section: "ETSTokenMintUpgrade",
    paramKey: "channelBeaconAddress",
    deploymentKey: "channelBeacon",
    label: "ETSChannel beacon (mint upgrade)",
  },
  {
    section: "ETSChannelBeaconUpgrade",
    paramKey: "beaconAddress",
    deploymentKey: "channelBeacon",
    label: "ETSChannel beacon",
  },
  {
    section: "ETSChannelProfileUpgrade",
    paramKey: "channelBeaconAddress",
    deploymentKey: "channelBeacon",
    label: "ETSChannel beacon (profile upgrade)",
  },
];

for (const check of checks) {
  const sectionData = params[check.section];
  if (!sectionData) continue;

  const paramValue = sectionData[check.paramKey];
  const deploymentValue = contracts[check.deploymentKey];

  if (!paramValue || !deploymentValue) continue;

  if (n(paramValue) === n(deploymentValue)) {
    console.log(`  ✅ ${check.label}: ${paramValue}`);
  } else {
    console.error(`  ❌ ${check.label} MISMATCH`);
    console.error(`     Params:      ${paramValue}`);
    console.error(`     Deployments: ${deploymentValue}`);
    errors++;
  }
}

// Validate Clanker addresses exist (non-zero)
const mintUpgrade = params.ETSTokenMintUpgrade;
if (mintUpgrade) {
  const clankerFields = ["clankerFactory", "clankerHook", "clankerPairedToken", "clankerLocker", "clankerMevModule"];
  for (const field of clankerFields) {
    const value = mintUpgrade[field];
    if (!value || value === "0x0000000000000000000000000000000000000000") {
      console.error(`  ❌ ${field} is zero or missing`);
      errors++;
    } else {
      console.log(`  ✅ ${field}: ${value}`);
    }
  }

  const devBuyExtension = mintUpgrade.clankerDevBuyExtension as string | undefined;
  const requiresDevBuy = mintUpgrade.clankerChain === "base" || mintUpgrade.clankerChain === "baseSepolia";
  if (requiresDevBuy) {
    if (!devBuyExtension || devBuyExtension === ZERO_ADDRESS) {
      console.error("  ❌ clankerDevBuyExtension is zero or missing");
      errors++;
    } else {
      console.log(`  ✅ clankerDevBuyExtension: ${devBuyExtension}`);
    }
  } else if (devBuyExtension && devBuyExtension !== ZERO_ADDRESS) {
    console.log(`  ⚠️  clankerDevBuyExtension set for unsupported chain: ${devBuyExtension}`);
  }

  // Validate reward BPS sum to 10000
  const bpsFields = ["rewardCreatorBps", "rewardMinterBps", "rewardChannelBps", "rewardProtocolBps"];
  const bpsValues = bpsFields.map((f) => mintUpgrade[f] || 0);
  const bpsSum = bpsValues.reduce((a: number, b: number) => a + b, 0);
  if (bpsSum === 10000) {
    console.log(`  ✅ Reward BPS sum: ${bpsSum} (${bpsValues.join(" + ")})`);
  } else {
    console.error(`  ❌ Reward BPS sum: ${bpsSum} ≠ 10000 (${bpsValues.join(" + ")})`);
    errors++;
  }
}

// ============================================================================
// Phase 2: On-chain validation (optional, requires --rpc)
// ============================================================================

if (rpcUrl) {
  console.log("\n── Phase 2: On-chain checks ──\n");

  const client = createPublicClient({ transport: http(rpcUrl) });

  // Resolve deployer address from flag or ETS_DEPLOYER_KEY in .env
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

  // ── Check 1: Deployer balance ──
  if (deployerAddress) {
    const balance = await client.getBalance({ address: deployerAddress });
    const ethBalance = formatEther(balance);
    const MIN_BALANCE = 10_000_000_000_000_000n; // 0.01 ETH
    if (balance >= MIN_BALANCE) {
      console.log(`  ✅ Deployer balance: ${ethBalance} ETH (${deployerAddress})`);
    } else {
      console.error(`  ❌ Deployer balance too low: ${ethBalance} ETH (${deployerAddress})`);
      console.error("     Minimum recommended: 0.01 ETH");
      errors++;
    }
  } else {
    console.log("  ⚠️  Deployer address not provided (use --deployer or set ETS_DEPLOYER_KEY in .env)");
  }

  // Minimal ABIs for on-chain reads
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

  const versionAbi = [
    {
      name: "VERSION",
      type: "function",
      stateMutability: "view",
      inputs: [],
      outputs: [{ type: "string" }],
    },
  ] as const;

  const ownerAbi = [
    {
      name: "owner",
      type: "function",
      stateMutability: "view",
      inputs: [],
      outputs: [{ type: "address" }],
    },
  ] as const;

  // ERC1967 implementation storage slot: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1)
  const ERC1967_IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as `0x${string}`;
  const DEFAULT_ADMIN_ROLE = padHex("0x0", { size: 32 });

  // ── Check 2: Admin role on AccessControls ──
  if (deployerAddress && contracts.accessControls) {
    const accessControlsAddr = getAddress(contracts.accessControls);
    try {
      const hasAdmin = await client.readContract({
        address: accessControlsAddr,
        abi: hasRoleAbi,
        functionName: "hasRole",
        args: [DEFAULT_ADMIN_ROLE, deployerAddress],
      });
      if (hasAdmin) {
        console.log("  ✅ Deployer has DEFAULT_ADMIN_ROLE on AccessControls");
      } else {
        console.error("  ❌ Deployer MISSING DEFAULT_ADMIN_ROLE on AccessControls");
        console.error(`     Deployer: ${deployerAddress}`);
        console.error(`     AccessControls: ${accessControlsAddr}`);
        errors++;
      }
    } catch (e: any) {
      const detail = e.shortMessage || e.message || String(e);
      const cause = e.cause?.shortMessage ? ` (cause: ${e.cause.shortMessage})` : "";
      console.error(`  ❌ Failed to check admin role: ${detail}${cause}`);
      errors++;
    }
  }

  // ── Check 3: Beacon ownership ──
  if (contracts.channelBeacon) {
    const beaconAddr = getAddress(contracts.channelBeacon);
    try {
      const beaconOwner = await client.readContract({
        address: beaconAddr,
        abi: ownerAbi,
        functionName: "owner",
      });
      if (deployerAddress && isAddressEqual(beaconOwner, deployerAddress)) {
        console.log(`  ✅ Beacon owner matches deployer: ${beaconOwner}`);
      } else {
        console.log(`  ⚠️  Beacon owner: ${beaconOwner} (differs from deployer — may need impersonation on fork)`);
      }
    } catch (e: any) {
      const detail = e.shortMessage || e.message || String(e);
      const cause = e.cause?.shortMessage ? ` (cause: ${e.cause.shortMessage})` : "";
      console.error(`  ❌ Failed to read beacon owner: ${detail}${cause}`);
      errors++;
    }
  }

  // ── Check 4: Proxy implementation addresses ──
  const proxyContracts: Array<{ label: string; address: string }> = [];
  if (contracts.accessControls) proxyContracts.push({ label: "AccessControls", address: contracts.accessControls });
  if (contracts.token) proxyContracts.push({ label: "ETSToken", address: contracts.token });
  if (contracts.core) proxyContracts.push({ label: "ETS Core", address: contracts.core });

  for (const proxy of proxyContracts) {
    try {
      const implSlot = await client.getStorageAt({
        address: getAddress(proxy.address),
        slot: ERC1967_IMPL_SLOT,
      });
      if (implSlot && implSlot !== padHex("0x0", { size: 32 })) {
        const implAddr = getAddress(`0x${implSlot.slice(26)}`);
        console.log(`  ✅ ${proxy.label} current impl: ${implAddr}`);
      } else {
        console.error(`  ❌ ${proxy.label} implementation slot is empty (not a UUPS proxy?)`);
        errors++;
      }
    } catch (e: any) {
      const detail = e.shortMessage || e.message || String(e);
      const cause = e.cause?.shortMessage ? ` (cause: ${e.cause.shortMessage})` : "";
      console.error(`  ❌ Failed to read ${proxy.label} impl slot: ${detail}${cause}`);
      errors++;
    }
  }

  // ── Check 5: Contract versions ──
  const versionContracts: Array<{ label: string; address: string }> = [];
  if (contracts.accessControls) versionContracts.push({ label: "AccessControls", address: contracts.accessControls });
  if (contracts.token) versionContracts.push({ label: "ETSToken", address: contracts.token });
  if (contracts.core) versionContracts.push({ label: "ETS Core", address: contracts.core });

  for (const vc of versionContracts) {
    try {
      const version = await client.readContract({
        address: getAddress(vc.address),
        abi: versionAbi,
        functionName: "VERSION",
      });
      console.log(`  ✅ ${vc.label} VERSION: ${version}`);
    } catch (e: any) {
      const detail = e.shortMessage || e.message || String(e);
      console.log(`  ⚠️  ${vc.label} VERSION not readable: ${detail}`);
    }
  }
} else {
  console.log("\n  ℹ️  Skipping on-chain checks (pass --rpc <URL> to enable)");
}

// ============================================================================
// Summary
// ============================================================================

console.log("");
if (errors > 0) {
  console.error(`❌ ${errors} error(s) found. Fix before upgrading.`);
  process.exit(1);
} else {
  console.log("✅ All validations passed");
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
