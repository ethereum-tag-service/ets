/**
 * Status Dashboard Types and Helpers
 *
 * Internal health monitoring for the ETS staging stack.
 */

import { http, createPublicClient, formatEther } from "viem";
import { baseSepolia } from "viem/chains";

// ============================================
// Wallet Balances
// ============================================

export interface WalletBalance {
  label: string;
  role: string;
  address: string;
  balanceEth: string;
  /** Balance under which the wallet is Low, in ETH. */
  thresholdEth: number;
  isLow: boolean; // True if balance < thresholdEth
}

export interface WalletsResponse {
  wallets: WalletBalance[];
  timestamp: string;
}

/**
 * The wallets the Base Sepolia deployment runs on, each with its own low
 * threshold in ETH. Addresses: docs/deployment/BASE-SEPOLIA-DEPLOYMENT.md.
 * The channel's 0.03 is Tagcaster's top-up floor (tagcaster
 * scripts/topup-channel.mjs, TOPUP_THRESHOLD_ETH).
 */
export const SYSTEM_WALLETS = [
  {
    label: "Deployer",
    role: "ETSAdmin; holds the admin role",
    address: "0x79ad5B204d8050A762925C093e90214AB8aCc262",
    thresholdEth: 0.01,
  },
  {
    label: "Platform",
    role: "ETSPlatform; treasury and Tagcaster channel funder",
    address: "0xd0883EC0d40106dbf99bB457A2a97e81444df026",
    thresholdEth: 0.01,
  },
  {
    label: "Tagcaster channel",
    role: "Pays tagging fees",
    address: "0xfbE66D895cE170f96AB0EB859D374F0B2EaAC322",
    thresholdEth: 0.03,
  },
  {
    label: "Tagcaster signer",
    role: "Signs and submits Tagcaster writes; pays gas",
    address: "0xf40fCF53FB64A44315AaF763A0E9cC8361fe73e8",
    thresholdEth: 0.01,
  },
] as const;

// ============================================
// Server-side reads (shared by /api/internal/* and /internal/status)
// ============================================

/** The RPC the status reads use: `RPC_URL`, else the public Base Sepolia RPC. */
export function statusRpcUrl(): string {
  return process.env.RPC_URL || "https://sepolia.base.org";
}

function statusClient() {
  return createPublicClient({ chain: baseSepolia, transport: http(statusRpcUrl()) });
}

/** Chain head block number from the RPC. */
export async function fetchChainHead(): Promise<number> {
  return Number(await statusClient().getBlockNumber());
}

/**
 * Balances of every system wallet. A wallet whose read fails is kept with
 * `balanceEth: "ERROR"` and `isLow: true`, and its error is returned.
 */
export async function fetchWalletBalances(): Promise<{ wallets: WalletBalance[]; errors: string[] }> {
  const client = statusClient();
  const results = await Promise.allSettled(
    SYSTEM_WALLETS.map(async (wallet) => {
      const balanceEth = formatEther(await client.getBalance({ address: wallet.address }));
      const balanceNum = Number.parseFloat(balanceEth);
      return {
        label: wallet.label,
        role: wallet.role,
        address: wallet.address,
        balanceEth: balanceNum < 0.0001 && balanceNum > 0 ? "<0.0001" : balanceNum.toFixed(4),
        thresholdEth: wallet.thresholdEth,
        isLow: balanceNum < wallet.thresholdEth,
      } satisfies WalletBalance;
    }),
  );

  const wallets: WalletBalance[] = [];
  const errors: string[] = [];
  results.forEach((result, index) => {
    const wallet = SYSTEM_WALLETS[index];
    if (result.status === "fulfilled") {
      wallets.push(result.value);
      return;
    }
    errors.push(`${wallet.label}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
    wallets.push({
      label: wallet.label,
      role: wallet.role,
      address: wallet.address,
      balanceEth: "ERROR",
      thresholdEth: wallet.thresholdEth,
      isLow: true,
    });
  });
  return { wallets, errors };
}

// ============================================
// Subgraph Health
// ============================================

export interface SubgraphHealthResponse {
  isHealthy: boolean;
  currentBlock: number;
  chainHeadBlock: number | null;
  blocksBehind: number | null;
  hasIndexingErrors: boolean;
  /** The endpoint Tagscan reads, without the API key. */
  subgraphUrl: string;
  /** True when the endpoint needs an API key from The Graph. The key itself is never returned. */
  apiKeyRequired: boolean;
  /** `_meta.deployment`: the subgraph deployment id. */
  deployment: string;
  timestamp: string;
}

// ============================================
// Combined Status
// ============================================

export interface StatusData {
  wallets?: WalletsResponse;
  subgraph?: SubgraphHealthResponse;
}

// ============================================
// Helpers
// ============================================

export function formatEthBalance(wei: bigint): string {
  const eth = Number(wei) / 1e18;
  if (eth === 0) return "0";
  if (eth < 0.0001) return "<0.0001";
  if (eth < 1) return eth.toFixed(4);
  return eth.toFixed(3);
}

export function truncateAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function getStatusColor(isHealthy: boolean): string {
  return isHealthy ? "text-success" : "text-error";
}

export function getBalanceColor(isLow: boolean): string {
  return isLow ? "text-warning" : "text-base-content";
}
