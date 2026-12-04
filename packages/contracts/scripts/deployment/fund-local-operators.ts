#!/usr/bin/env tsx
import * as fs from "node:fs";
import * as path from "node:path";
import * as dotenv from "dotenv";
import { http, type Address, type Hex, createPublicClient, formatEther, parseEther, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const DEFAULT_RPC_URL = "http://127.0.0.1:8545";
const DEFAULT_TARGET_ETH = "100";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

interface FundingTarget {
  address: Address;
  labels: string[];
}

const contractsDir = path.resolve(import.meta.dirname, "../..");
const rootDir = path.resolve(contractsDir, "../..");

function usage() {
  console.log(`
Usage:
  pnpm exec tsx scripts/deployment/fund-local-operators.ts [--rpc <url>] [--chain-id <id>] [--target-eth <amount>] [--dry-run]

Funds local Anvil-only operator accounts with anvil_setBalance.
Use --dry-run to print the derived funding plan without contacting RPC.
`);
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

function loadRootEnv() {
  dotenv.config({ path: path.join(rootDir, ".env.local") });
  dotenv.config({ path: path.join(rootDir, ".env") });
}

function normalizePrivateKey(rawValue: string | undefined): Hex | null {
  if (!rawValue) return null;
  const trimmed = rawValue.trim().replace(/^['"]|['"]$/g, "");
  const normalized = trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`;
  return /^0x[0-9a-fA-F]{64}$/.test(normalized) ? (normalized as Hex) : null;
}

function addTarget(targets: Map<string, FundingTarget>, address: Address, label: string) {
  const key = address.toLowerCase();
  const existing = targets.get(key);
  if (existing) {
    if (!existing.labels.includes(label)) existing.labels.push(label);
    return;
  }
  targets.set(key, { address, labels: [label] });
}

function addRequiredPrivateKeyTarget(targets: Map<string, FundingTarget>, envKey: string, label: string) {
  const privateKey = normalizePrivateKey(process.env[envKey]);
  if (!privateKey) {
    throw new Error(`Missing or invalid required ${envKey}; cannot fund ${label}`);
  }
  addTarget(targets, privateKeyToAccount(privateKey).address, label);
}

function readCliPrivateKeyFromFile(filePath: string): Hex | null {
  if (!fs.existsSync(filePath)) return null;
  const parsed = dotenv.parse(fs.readFileSync(filePath));
  return normalizePrivateKey(parsed.PRIVATE_KEY);
}

function addCliPrivateKeyTarget(targets: Map<string, FundingTarget>) {
  const envPrivateKey = normalizePrivateKey(process.env.PRIVATE_KEY);
  if (envPrivateKey) {
    addTarget(targets, privateKeyToAccount(envPrivateKey).address, "CLI PRIVATE_KEY (env)");
    return;
  }

  const configPaths = [
    process.env.XDG_CONFIG_HOME ? path.join(process.env.XDG_CONFIG_HOME, "ets", ".env") : null,
    process.env.HOME ? path.join(process.env.HOME, ".config", "ets", ".env") : null,
  ].filter(Boolean) as string[];

  for (const configPath of configPaths) {
    const privateKey = readCliPrivateKeyFromFile(configPath);
    if (privateKey) {
      addTarget(targets, privateKeyToAccount(privateKey).address, `CLI PRIVATE_KEY (${configPath})`);
      return;
    }
  }

  console.log("  - CLI PRIVATE_KEY: skipped (no valid env or local CLI config key found)");
}

function resolveExpectedChainId(): number {
  const explicit = argValue("--chain-id") ?? process.env.CHAIN_ID;
  if (explicit) {
    const parsed = Number(explicit);
    if (!Number.isInteger(parsed)) throw new Error(`Invalid chain id: ${explicit}`);
    return parsed;
  }
  return process.env.ANVIL_TARGET === "base" ? 8453 : 84532;
}

function assertLoopbackRpc(rpcUrl: string) {
  let parsed: URL;
  try {
    parsed = new URL(rpcUrl);
  } catch {
    throw new Error("Invalid RPC URL");
  }

  const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !loopbackHosts.has(parsed.hostname)) {
    throw new Error(`Refusing to fund accounts against non-loopback RPC host: ${parsed.host}`);
  }
}

async function assertAnvilSetBalanceAvailable(publicClient: ReturnType<typeof createPublicClient>) {
  await publicClient.request({
    method: "anvil_setBalance" as never,
    params: [ZERO_ADDRESS, "0x0"] as never,
  });
}

async function main() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    usage();
    return;
  }

  loadRootEnv();

  const rpcUrl = argValue("--rpc") ?? process.env.RPC_URL ?? DEFAULT_RPC_URL;
  const expectedChainId = resolveExpectedChainId();
  const targetBalance = parseEther(argValue("--target-eth") ?? DEFAULT_TARGET_ETH);
  const dryRun = hasFlag("--dry-run");

  assertLoopbackRpc(rpcUrl);

  const targets = new Map<string, FundingTarget>();
  addRequiredPrivateKeyTarget(targets, "ETS_DEPLOYER_KEY", "ETS deployer");
  addRequiredPrivateKeyTarget(targets, "ETS_PLATFORM_KEY", "ETS platform");
  addCliPrivateKeyTarget(targets);

  if (dryRun) {
    console.log("\nFunding local operators dry run");
    console.log(`  RPC: ${rpcUrl}`);
    console.log(`  Expected chain ID: ${expectedChainId}`);
    console.log(`  Target balance: ${formatEther(targetBalance)} ETH`);
    console.log(`  Unique targets: ${targets.size}`);
    for (const target of targets.values()) {
      console.log(`  PLAN ${target.labels.join(", ")}: ${target.address}`);
    }
    console.log("Local operator funding dry run complete");
    return;
  }

  const publicClient = createPublicClient({ transport: http(rpcUrl) });
  const chainId = await publicClient.getChainId();
  if (chainId !== expectedChainId) {
    throw new Error(`Local RPC chain id mismatch: expected ${expectedChainId}, got ${chainId}`);
  }
  await assertAnvilSetBalanceAvailable(publicClient);

  console.log("\nFunding local operators");
  console.log(`  RPC: ${rpcUrl}`);
  console.log(`  Chain ID: ${chainId}`);
  console.log(`  Target balance: ${formatEther(targetBalance)} ETH`);

  for (const target of targets.values()) {
    const balance = await publicClient.getBalance({ address: target.address });
    const label = target.labels.join(", ");
    if (balance >= targetBalance) {
      console.log(`  OK ${label}: ${target.address} already has ${formatEther(balance)} ETH`);
      continue;
    }

    await publicClient.request({
      method: "anvil_setBalance" as never,
      params: [target.address, toHex(targetBalance)] as never,
    });
    const updatedBalance = await publicClient.getBalance({ address: target.address });
    console.log(`  OK ${label}: ${target.address} ${formatEther(balance)} -> ${formatEther(updatedBalance)} ETH`);
  }

  console.log("Local operator funding complete");
}

main().catch((error) => {
  console.error(`Local operator funding failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
