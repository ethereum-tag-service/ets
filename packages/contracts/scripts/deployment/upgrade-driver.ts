#!/usr/bin/env tsx
/**
 * Generic Fork Upgrade Driver
 *
 * Executes an upgrade manifest against an Anvil fork. Handles:
 * - Implementation deployment with explicit gas limits (bypasses OP gas estimation)
 * - UUPS proxy upgrades (upgradeTo / upgradeToAndCall)
 * - Beacon upgrades (with owner impersonation if needed)
 * - Auto-funding deployer on forks
 * - Pre-upgrade validation (balance, admin role, addresses)
 * - Post-upgrade verification (manifest-defined checks)
 *
 * Usage:
 *   npx tsx scripts/deployment/upgrade-driver.ts <manifest-name> [params-file] [environment]
 *
 * Examples:
 *   npx tsx scripts/deployment/upgrade-driver.ts mint-tag-coin
 *   npx tsx scripts/deployment/upgrade-driver.ts mint-tag-coin ignition/parameters/baseSepolia-upgrade.json baseSepolia
 */

import * as fs from "node:fs";
import * as path from "node:path";
import {
  http,
  type Abi,
  type Address,
  type Hex,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  getAddress,
  padHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";
import { deployments } from "../../src/deployments.js";
import type {
  BeaconUpgrade,
  PostUpgradeCall,
  ProxyUpgrade,
  UpgradeManifest,
  UpgradeStep,
} from "./upgrade-manifests/types.js";

// ============================================================================
// Configuration
// ============================================================================

const RPC_URL = "http://127.0.0.1:8545";
const GAS_LIMIT = 6_000_000n;
const MIN_BALANCE = 10_000_000_000_000_000n; // 0.01 ETH
const FUNDED_BALANCE = "0x56BC75E2D63100000"; // 100 ETH

const DEFAULT_ADMIN_ROLE = padHex("0x0", { size: 32 });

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

function loadArtifact(contractName: string, solFile?: string, artifactSubdir?: string): { abi: Abi; bytecode: Hex } {
  const file = solFile || `${contractName}.sol`;
  const subdir = artifactSubdir ? `artifacts/contracts/${artifactSubdir}/${file}` : `artifacts/contracts/${file}`;
  const artifactPath = path.resolve(import.meta.dirname, `../../${subdir}/${contractName}.json`);
  if (!fs.existsSync(artifactPath)) {
    throw new Error(`Artifact not found: ${artifactPath}\n  Run 'pnpm compile' first.`);
  }
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf-8"));
  return { abi: artifact.abi as Abi, bytecode: artifact.bytecode as Hex };
}

// ============================================================================
// Main
// ============================================================================

async function main() {
  loadEnv();

  // Parse arguments
  const args = process.argv.slice(2);
  const manifestName = args[0];
  if (!manifestName) {
    console.error("Usage: npx tsx scripts/deployment/upgrade-driver.ts <manifest-name> [params-file] [environment]");
    console.error("\nAvailable manifests:");
    const manifestDir = path.resolve(import.meta.dirname, "upgrade-manifests");
    const files = fs.readdirSync(manifestDir).filter((f) => f.endsWith(".ts") && f !== "types.ts");
    for (const f of files) console.error(`  ${f.replace(".ts", "")}`);
    process.exit(1);
  }

  const paramsFile = args[1] || "ignition/parameters/baseSepolia-upgrade.json";
  const environment = args[2] || "baseSepolia";

  // Load manifest
  const manifestPath = path.resolve(import.meta.dirname, `upgrade-manifests/${manifestName}.ts`);
  if (!fs.existsSync(manifestPath)) {
    console.error(`❌ Manifest not found: ${manifestPath}`);
    process.exit(1);
  }

  const manifestModule = await import(`./upgrade-manifests/${manifestName}.js`);
  const manifest: UpgradeManifest = manifestModule.default;

  // Load params
  const contractsDir = path.resolve(import.meta.dirname, "../..");
  const paramsPath = path.resolve(contractsDir, paramsFile);
  if (!fs.existsSync(paramsPath)) {
    console.error(`❌ Params file not found: ${paramsPath}`);
    process.exit(1);
  }
  const params = JSON.parse(fs.readFileSync(paramsPath, "utf-8"));

  // Get deployment addresses
  const deployment = deployments[environment];
  if (!deployment) {
    console.error(`❌ No deployment found for environment: ${environment}`);
    process.exit(1);
  }
  const addresses = deployment.contracts as Record<string, string | undefined>;

  // Connect to fork
  const transport = http(RPC_URL);
  const publicClient = createPublicClient({ transport });
  const chainId = await publicClient.getChainId();
  const chain = chainId === 8453 ? base : baseSepolia;

  // Resolve deployer
  const deployerKey = process.env.ETS_DEPLOYER_KEY;
  if (!deployerKey) {
    console.error("❌ ETS_DEPLOYER_KEY not set in .env");
    process.exit(1);
  }
  const account = privateKeyToAccount(normalizeKey(deployerKey));

  // ── Banner ──

  log("╔════════════════════════════════════════════════════════════╗");
  log(`║  Upgrade: ${manifest.name.padEnd(47)}║`);
  log("╚════════════════════════════════════════════════════════════╝");
  log("");
  log(`  ${manifest.description}`);
  log("");
  log(`  Chain: ${chain.name} (${chainId})`);
  log(`  Deployer: ${account.address}`);
  log(`  Environment: ${environment}`);
  log(`  Params: ${paramsFile}`);
  log("");

  // ── Pre-upgrade checks ──

  log("── Pre-upgrade checks ──\n");

  // 1. Fund deployer on fork
  const balance = await publicClient.getBalance({ address: account.address });
  if (balance < MIN_BALANCE) {
    log(`  Funding deployer on fork (balance: ${balance})...`);
    await publicClient.request({
      method: "anvil_setBalance" as any,
      params: [account.address, FUNDED_BALANCE],
    });
    log(`  ✅ Funded ${account.address} with 100 ETH`);
  } else {
    log("  ✅ Deployer balance sufficient");
  }

  // 2. Check admin role
  if (addresses.accessControls) {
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

    const hasAdmin = await publicClient.readContract({
      address: getAddress(addresses.accessControls),
      abi: hasRoleAbi,
      functionName: "hasRole",
      args: [DEFAULT_ADMIN_ROLE, account.address],
    });

    if (hasAdmin) {
      log("  ✅ Deployer has DEFAULT_ADMIN_ROLE");
    } else {
      console.error("  ❌ Deployer MISSING DEFAULT_ADMIN_ROLE — cannot proceed with upgrade");
      console.error(`     Deployer: ${account.address}`);
      console.error(`     AccessControls: ${addresses.accessControls}`);
      process.exit(1);
    }
  }

  // 3. Verify proxy/beacon addresses exist
  for (const step of manifest.upgrades) {
    const key = step.type === "proxy" ? step.proxyKey : step.beaconKey;
    const addr = addresses[key];
    if (!addr) {
      console.error(`  ❌ Missing address for '${key}' in deployments.ts`);
      process.exit(1);
    }
    const code = await publicClient.getCode({ address: getAddress(addr) });
    if (!code || code === "0x") {
      console.error(`  ❌ No bytecode at ${key} (${addr}) — wrong address?`);
      process.exit(1);
    }
    log(`  ✅ ${key}: ${addr} (has bytecode)`);
  }

  log("");

  // ── Build init args ──

  const manifestContext = { params, addresses, chainId };
  const initArgsMap = manifest.buildInitArgs ? manifest.buildInitArgs(manifestContext) : {};

  // Apply init args to upgrade steps
  for (const step of manifest.upgrades) {
    if (step.type === "proxy" && step.initFunction) {
      const args = initArgsMap[step.implementationName];
      if (!args) {
        console.error(`❌ buildInitArgs did not return args for ${step.implementationName}`);
        process.exit(1);
      }
      step.initArgs = args;
    }
  }

  // ── Deploy implementations ──

  log("── Deploying implementations ──\n");

  const walletClient = createWalletClient({ account, chain, transport });
  const deployedImpls: Record<string, Address> = {};

  for (let i = 0; i < manifest.implementations.length; i++) {
    const impl = manifest.implementations[i];
    const stepNum = i + 1;
    const totalSteps = manifest.implementations.length + manifest.upgrades.length;

    log(`  Step ${stepNum}/${totalSteps}: Deploying ${impl.name}...`);

    const artifact = loadArtifact(impl.name, impl.solFile, impl.artifactSubdir);
    const hash = await walletClient.deployContract({
      abi: artifact.abi,
      bytecode: artifact.bytecode,
      gas: GAS_LIMIT,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success" || !receipt.contractAddress) {
      console.error(`  ❌ Deployment of ${impl.name} failed (status: ${receipt.status})`);
      process.exit(1);
    }
    const implAddr = receipt.contractAddress;
    deployedImpls[impl.name] = implAddr;

    log(`  ✅ ${impl.name}: ${implAddr} (gas: ${receipt.gasUsed})`);
  }

  log("");

  // ── Execute upgrades ──

  log("── Executing upgrades ──\n");

  const implOffset = manifest.implementations.length;

  for (let i = 0; i < manifest.upgrades.length; i++) {
    const step = manifest.upgrades[i];
    const stepNum = implOffset + i + 1;
    const totalSteps = manifest.implementations.length + manifest.upgrades.length;

    if (step.type === "proxy") {
      await executeProxyUpgrade(step, stepNum, totalSteps, deployedImpls, addresses, walletClient, publicClient);
    } else {
      await executeBeaconUpgrade(
        step,
        stepNum,
        totalSteps,
        deployedImpls,
        addresses,
        account.address,
        chain,
        transport,
        walletClient,
        publicClient,
      );
    }
  }

  log("");

  // ── Post-upgrade calls ──

  const postCalls: PostUpgradeCall[] = manifest.buildPostUpgradeCalls
    ? manifest.buildPostUpgradeCalls(manifestContext)
    : [];

  if (postCalls.length > 0) {
    log("── Post-upgrade calls ──\n");

    for (const call of postCalls) {
      const target = addresses[call.addressKey];
      if (!target) {
        console.error(`❌ Missing address for post-upgrade call '${call.addressKey}'`);
        process.exit(1);
      }

      const artifact = loadArtifact(call.contractName);
      const hash = await walletClient.writeContract({
        address: getAddress(target),
        abi: artifact.abi,
        functionName: call.functionName as any,
        args: call.args ?? [],
        gas: GAS_LIMIT,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") {
        console.error(`❌ Post-upgrade call failed: ${call.contractName}.${call.functionName}`);
        process.exit(1);
      }

      log(`  ✅ ${call.contractName}.${call.functionName} (${target})`);
    }

    log("");
  }

  // ── Post-upgrade verification ──

  if (manifest.verify) {
    log("── Post-upgrade verification ──\n");

    await manifest.verify({
      ...manifestContext,
      publicClient,
      deployedImpls,
      loadArtifact,
    });

    log("");
  }

  // ── Summary ──

  log("╔════════════════════════════════════════════════════════════╗");
  log("║              ✅ Upgrade complete                          ║");
  log("╚════════════════════════════════════════════════════════════╝");
  log("");
  log("New implementations:");
  for (const [name, addr] of Object.entries(deployedImpls)) {
    log(`  ${name}: ${addr}`);
  }
  log("");
}

// ============================================================================
// Upgrade executors
// ============================================================================

async function executeProxyUpgrade(
  step: ProxyUpgrade,
  stepNum: number,
  totalSteps: number,
  deployedImpls: Record<string, Address>,
  addresses: Record<string, string | undefined>,
  walletClient: any,
  publicClient: any,
) {
  const implAddr = deployedImpls[step.implementationName];
  if (!implAddr) throw new Error(`Implementation ${step.implementationName} not deployed`);

  const proxyAddr = getAddress(addresses[step.proxyKey] as string);

  const artifact = loadArtifact(step.implementationName);

  if (step.initFunction && step.initArgs) {
    log(`  Step ${stepNum}/${totalSteps}: Upgrading ${step.proxyKey} (upgradeToAndCall + ${step.initFunction})...`);

    const initData = encodeFunctionData({
      abi: artifact.abi,
      functionName: step.initFunction,
      args: [...step.initArgs],
    });

    const hash = await walletClient.writeContract({
      address: proxyAddr,
      abi: artifact.abi,
      functionName: "upgradeToAndCall",
      args: [implAddr, initData],
      gas: GAS_LIMIT,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") {
      console.error(`  ❌ ${step.proxyKey} upgradeToAndCall failed!`);
      process.exit(1);
    }
    log(`  ✅ ${step.proxyKey} upgraded (gas: ${receipt.gasUsed})`);
  } else {
    log(`  Step ${stepNum}/${totalSteps}: Upgrading ${step.proxyKey} (upgradeTo)...`);

    const hash = await walletClient.writeContract({
      address: proxyAddr,
      abi: artifact.abi,
      functionName: "upgradeTo",
      args: [implAddr],
      gas: GAS_LIMIT,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") {
      console.error(`  ❌ ${step.proxyKey} upgradeTo failed!`);
      process.exit(1);
    }
    log(`  ✅ ${step.proxyKey} upgraded (gas: ${receipt.gasUsed})`);
  }
}

async function executeBeaconUpgrade(
  step: BeaconUpgrade,
  stepNum: number,
  totalSteps: number,
  deployedImpls: Record<string, Address>,
  addresses: Record<string, string | undefined>,
  deployerAddress: Address,
  chain: any,
  transport: any,
  walletClient: any,
  publicClient: any,
) {
  const implAddr = deployedImpls[step.implementationName];
  if (!implAddr) throw new Error(`Implementation ${step.implementationName} not deployed`);

  const beaconAddr = getAddress(addresses[step.beaconKey] as string);
  const method = step.method || "update";

  const ownerAbi = [
    { name: "owner", type: "function", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  ] as const;
  const beaconAbi = [
    {
      name: method,
      type: "function",
      stateMutability: "nonpayable",
      inputs: [{ name: "_impl", type: "address" }],
      outputs: [],
    },
  ] as const;

  log(`  Step ${stepNum}/${totalSteps}: Upgrading beacon ${step.beaconKey} (${method})...`);

  // Check if beacon owner differs from deployer — impersonate if needed
  const beaconOwner = (await publicClient.readContract({
    address: beaconAddr,
    abi: ownerAbi,
    functionName: "owner",
  })) as Address;

  let upgradeWallet = walletClient;
  if (beaconOwner.toLowerCase() !== deployerAddress.toLowerCase()) {
    log(`    Beacon owner (${beaconOwner}) differs from deployer — impersonating on fork`);
    await publicClient.request({ method: "anvil_impersonateAccount" as any, params: [beaconOwner] });
    await publicClient.request({
      method: "anvil_setBalance" as any,
      params: [beaconOwner, FUNDED_BALANCE],
    });
    upgradeWallet = createWalletClient({ account: beaconOwner, chain, transport });
  }

  const hash = await upgradeWallet.writeContract({
    address: beaconAddr,
    abi: beaconAbi,
    functionName: method,
    args: [implAddr],
    gas: GAS_LIMIT,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") {
    console.error(`  ❌ Beacon ${step.beaconKey} ${method} failed!`);
    process.exit(1);
  }
  log(`  ✅ Beacon ${step.beaconKey} upgraded (gas: ${receipt.gasUsed})`);
}

main().catch((error) => {
  console.error("❌ Upgrade failed:");
  console.error(error);
  process.exit(1);
});
