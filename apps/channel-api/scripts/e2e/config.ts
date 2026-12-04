import os from "node:os";
import path from "node:path";
import process from "node:process";
import type { Hex } from "viem";
import { isAddressEqual } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { DEFAULT_DEADLINE_SECONDS, DEFAULT_FINALITY_TIMEOUT_MS, DEFAULT_POLL_MS } from "./constants.ts";
import type { Accounts, Config, E2EProfile } from "./types.ts";

export function loadConfig(profile: E2EProfile): Config {
  return {
    profile,
    apiBaseUrl: trimSlash(requiredEnv("CHANNEL_API_E2E_BASE_URL")),
    channelRef: requiredEnv("CHANNEL_API_E2E_CHANNEL_REF"),
    deadlineSeconds: intEnv("CHANNEL_API_E2E_DEADLINE_SECONDS", DEFAULT_DEADLINE_SECONDS),
    finalityTimeoutMs: intEnv("CHANNEL_API_E2E_FINALITY_TIMEOUT_MS", DEFAULT_FINALITY_TIMEOUT_MS),
    maxTotalFeeWei: env("CHANNEL_API_E2E_MAX_TOTAL_FEE_WEI"),
    pollMs: intEnv("CHANNEL_API_E2E_POLL_MS", DEFAULT_POLL_MS),
    reportDir: env("CHANNEL_API_E2E_REPORT_DIR", path.join(os.tmpdir(), "channel-api-e2e")),
    rpcUrl: firstEnv(["CHANNEL_API_E2E_RPC_URL", "BASE_SEPOLIA_RPC_URL", "RPC_URL"]),
    skipRouter: profile === "launch",
    usdcDomainName: env("CHANNEL_API_E2E_USDC_DOMAIN_NAME", "USDC"),
    usdcDomainVersion: env("CHANNEL_API_E2E_USDC_DOMAIN_VERSION", "2"),
  };
}

export function loadAccounts(config: Config): Accounts {
  const tagger = privateKeyToAccount(requiredPrivateKey("CHANNEL_API_E2E_TAGGER_KEY"));
  if (config.profile === "launch") {
    // These identities are unused by the launch profile. Reuse the tagger
    // locally so SELF + sponsored needs exactly one private key.
    return { authorizedSigner: tagger, tagger, routerPayer: tagger, routerSubmitter: tagger };
  }

  const authorizedSigner = privateKeyToAccount(requiredPrivateKey("CHANNEL_API_E2E_AUTHORIZED_SIGNER_KEY"));
  const routerPayerKey = requiredPrivateKey("CHANNEL_API_E2E_ROUTER_PAYER_KEY");
  const routerSubmitterKey = env("CHANNEL_API_E2E_ROUTER_SUBMITTER_KEY", routerPayerKey);
  return {
    authorizedSigner,
    tagger,
    routerPayer: privateKeyToAccount(routerPayerKey as Hex),
    routerSubmitter: privateKeyToAccount(routerSubmitterKey as Hex),
  };
}

export function assertDistinctSponsoredAccounts(accounts: Accounts): void {
  if (isAddressEqual(accounts.authorizedSigner.address, accounts.tagger.address)) {
    throw new Error("Authorized signer and tagger must be distinct for ASSERTED and DELEGATED E2E coverage.");
  }
}

export function printConfigContract(): void {
  console.log(`Channel API Base Sepolia E2E profiles:

launch (default; release-blocking): sponsored SELF + apply
extended (--extended; manual/non-blocking): launch plus sponsored ASSERTED,
  sponsored DELEGATED, and router-funded scenarios

Launch required env:
CHANNEL_API_E2E_BASE_URL
CHANNEL_API_E2E_CHANNEL_REF
CHANNEL_API_E2E_RPC_URL or BASE_SEPOLIA_RPC_URL or RPC_URL
CHANNEL_API_E2E_TAGGER_KEY

Extended profile additionally requires:
CHANNEL_API_E2E_AUTHORIZED_SIGNER_KEY (must differ from the tagger)
CHANNEL_API_E2E_ROUTER_PAYER_KEY

Optional env:
CHANNEL_API_E2E_ROUTER_SUBMITTER_KEY
CHANNEL_API_E2E_REPORT_DIR
CHANNEL_API_E2E_FINALITY_TIMEOUT_MS
CHANNEL_API_E2E_POLL_MS
CHANNEL_API_E2E_MAX_TOTAL_FEE_WEI
CHANNEL_API_E2E_USDC_DOMAIN_NAME
CHANNEL_API_E2E_USDC_DOMAIN_VERSION
CHANNEL_API_E2E_SWAP_PATH`);
}

export function env(name: string): string | undefined;
export function env(name: string, fallback: string): string;
export function env(name: string, fallback?: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

function requiredPrivateKey(name: string): Hex {
  const value = requiredEnv(name);
  if (!/^0x[a-fA-F0-9]{64}$/.test(value)) {
    throw new Error(`${name} must be a 0x-prefixed 32-byte private key.`);
  }
  return value as Hex;
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function firstEnv(names: readonly string[]): string {
  for (const name of names) {
    const value = env(name);
    if (value) return value;
  }
  throw new Error(`Missing one of required environment variables: ${names.join(", ")}`);
}

function intEnv(name: string, fallback: number): number {
  const raw = env(name);
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) throw new Error(`${name} must be an integer.`);
  return value;
}

function trimSlash(value: string): string {
  return value.replace(/\/+$/, "");
}
