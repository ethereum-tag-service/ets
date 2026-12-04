#!/usr/bin/env tsx
/**
 * Seed trades script for generating TAG coin trading data.
 *
 * This script:
 * 1. Queries the subgraph for all TOKENIZED TAG coins (or uses a provided address)
 * 2. Executes N random trades across random coins and traders
 * 3. Accumulates trades on subsequent runs
 *
 * Trading pairs: WETH/TAG (Clanker V4 pools)
 *
 * Prerequisites:
 * - Network accessible (Base Sepolia or local Anvil fork)
 * - TAG coins minted
 * - Trader private keys supplied via --trader-keys (comma-separated 0x hex)
 * - Each trader wallet funded with ETH (for WETH wrapping and gas)
 *
 * Usage:
 *   tsx scripts/debug/seed-trades.ts --trader-keys 0xabc...,0xdef... [options]
 *
 * Options:
 *   --trader-keys K1,K2 Comma-separated private keys for trader wallets (required)
 *   --amount-wei WEI    Force every trade to use this exact WETH amount in wei
 *                       (overrides the default 0.001/0.005/0.01 randomization)
 *   --count N           Number of trades to execute (default: 10)
 *   --rpc-url URL       RPC endpoint (default: http://127.0.0.1:8545)
 *   --subgraph-url URL  Subgraph endpoint for querying minted coins
 *   --network NAME      Network name: base or baseSepolia (default: baseSepolia)
 *   --tag ADDRESS       Specific TAG coin address to trade (skips subgraph query)
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

// ESM-compatible __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables
dotenv.config({ path: path.resolve(__dirname, "../.env.local") });
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

import {
  http,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  formatEther,
  parseAbiParameters,
  parseEther,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";
import { CLANKER_ADDRESSES, type ClankerChain } from "../../config/clanker.js";

// =============================================================================
// CONFIGURATION
// =============================================================================

// Parse CLI arguments
const args = process.argv.slice(2);
const getArg = (name: string, defaultValue: string): string => {
  const index = args.indexOf(`--${name}`);
  return index !== -1 && args[index + 1] ? args[index + 1] : defaultValue;
};

const NETWORK = getArg("network", "baseSepolia") as ClankerChain;
const RPC_URL = getArg("rpc-url", NETWORK === "baseSepolia" ? "https://sepolia.base.org" : "http://127.0.0.1:8545");
const SUBGRAPH_URL = getArg("subgraph-url", "http://localhost:8000/subgraphs/name/ets-local");
const TRADE_COUNT = Number(getArg("count", "10"));
const SPECIFIC_TAG = getArg("tag", "") as Address | "";
const TRADER_KEYS_RAW = getArg("trader-keys", "");
// Optional: force every trade to use this exact WETH amount (in wei). Overrides TRADE_AMOUNTS.
const AMOUNT_WEI_RAW = getArg("amount-wei", "");

// Get chain-specific addresses from config
const clankerAddresses = CLANKER_ADDRESSES[NETWORK];
const WETH = clankerAddresses.pairedToken;
const CLANKER_HOOK = clankerAddresses.hook;

// Universal Router V4 addresses are different per network
// Source: https://docs.uniswap.org/contracts/v4/deployments
const UNIVERSAL_ROUTER_ADDRESSES: Record<ClankerChain, Address> = {
  base: "0x6fF5693b99212Da76ad316178A184AB56D299b43" as Address,
  baseSepolia: "0x492E6456D9528771018DeB9E87ef7750EF184104" as Address,
};
const UNIVERSAL_ROUTER = UNIVERSAL_ROUTER_ADDRESSES[NETWORK];

// Permit2 is the same across all chains
const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address;

// Pool configuration (from Clanker V4 pools)
// IMPORTANT: Clanker uses a dynamic fee hook, so fee must be DYNAMIC_FEE_FLAG
// See: https://docs.uniswap.org/contracts/v4/concepts/dynamic-fees
const DYNAMIC_FEE_FLAG = 0x800000; // Required for pools with dynamic fee hooks
const FEE = DYNAMIC_FEE_FLAG;
const TICK_SPACING = 200;

// Trade amounts in WETH (smaller amounts for testnet).
// Overridden by --amount-wei if supplied.
const DEFAULT_TRADE_AMOUNTS = [parseEther("0.001"), parseEther("0.005"), parseEther("0.01")];
const TRADE_AMOUNTS = AMOUNT_WEI_RAW ? [BigInt(AMOUNT_WEI_RAW)] : DEFAULT_TRADE_AMOUNTS;

// Known error signatures for better error messages
const KNOWN_ERRORS: Record<string, string> = {
  "0x486aa307": "PoolNotInitialized - Pool doesn't exist for this coin",
  "0x5bf6f916": "InvalidPoolKey - Pool configuration mismatch",
  "0x48f5c3ed": "InvalidCaller - Unauthorized caller",
  "0xfb8f41b2": "InsufficientBalance - Not enough tokens",
  "0x7939f424": "InsufficientAllowance - Need to approve tokens",
  "0xd81b2f2e": "AllowanceExpired - Permit2 allowance has expired, re-approving...",
};

// =============================================================================
// ABIs
// =============================================================================

const ERC20_ABI = [
  {
    inputs: [{ name: "account", type: "address" }],
    name: "balanceOf",
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    name: "approve",
    outputs: [{ type: "bool" }],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    name: "allowance",
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

const WETH_ABI = [
  ...ERC20_ABI,
  {
    inputs: [],
    name: "deposit",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
] as const;

const PERMIT2_ABI = [
  {
    inputs: [
      { name: "token", type: "address" },
      { name: "spender", type: "address" },
      { name: "amount", type: "uint160" },
      { name: "expiration", type: "uint48" },
    ],
    name: "approve",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { name: "owner", type: "address" },
      { name: "token", type: "address" },
      { name: "spender", type: "address" },
    ],
    name: "allowance",
    outputs: [
      { name: "amount", type: "uint160" },
      { name: "expiration", type: "uint48" },
      { name: "nonce", type: "uint48" },
    ],
    stateMutability: "view",
    type: "function",
  },
] as const;

const UNIVERSAL_ROUTER_ABI = [
  {
    inputs: [
      { name: "commands", type: "bytes" },
      { name: "inputs", type: "bytes[]" },
      { name: "deadline", type: "uint256" },
    ],
    name: "execute",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
] as const;

// Universal Router V4 Swap Commands
const Commands = { V4_SWAP: "0x10" as Hex };
const Actions = {
  SWAP_EXACT_IN_SINGLE: "0x06" as Hex,
  SETTLE_ALL: "0x0c" as Hex,
  TAKE_ALL: "0x0f" as Hex,
};

// =============================================================================
// Types
// =============================================================================

interface MintedCoin {
  id: string; // Sequential tag ID
  coinAddress: string; // The actual ERC-20 coin address
  machineName: string;
}

interface TradeResult {
  coin: string;
  trader: string;
  amount: string;
  success: boolean;
  hash?: string;
  error?: string;
}

// =============================================================================
// Helper Functions
// =============================================================================

function randomElement<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Determine PoolKey currency ordering.
 * In Uniswap V4, currency0 must be < currency1 (by address comparison).
 */
function orderCurrencies(
  tokenA: Address,
  tokenB: Address,
): { currency0: Address; currency1: Address; zeroForOne: boolean } {
  const aLower = tokenA.toLowerCase();
  const bLower = tokenB.toLowerCase();

  if (aLower < bLower) {
    return { currency0: tokenA, currency1: tokenB, zeroForOne: true };
  }
  return { currency0: tokenB, currency1: tokenA, zeroForOne: false };
}

// =============================================================================
// Core Functions (Exported for test reuse)
// =============================================================================

async function queryMintedCoins(): Promise<MintedCoin[]> {
  // Filter by poolId_not: null to only get coins deployed via direct method
  // (SDK-deployed coins may not have initialized pools yet).
  const query = `{
    tags(where: { status: TOKENIZED, poolId_not: null }, first: 100) {
      id
      coinAddress
      machineName
    }
  }`;

  const response = await fetch(SUBGRAPH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });

  const data = await response.json();

  if (data.errors) {
    throw new Error(`Subgraph query failed: ${JSON.stringify(data.errors)}`);
  }

  const coins = data.data?.tags || [];
  if (coins.length === 0) {
    // Help the user debug the empty-result case (wrong URL, subgraph behind, schema skew).
    console.warn("⚠ Subgraph returned 0 TOKENIZED coins — check subgraph URL and indexing status");
    console.warn(`   URL: ${SUBGRAPH_URL}`);
    console.warn(`   Query: ${query.replace(/\s+/g, " ").trim()}`);
  }
  return coins;
}

/**
 * Wrap ETH to WETH for trading.
 * Much simpler than the old ZORA whale impersonation approach!
 */
export async function acquireWeth(
  walletClient: WalletClient,
  publicClient: PublicClient,
  traderAddress: Address,
  amount: bigint,
): Promise<void> {
  // Check current WETH balance
  const currentBalance = await publicClient.readContract({
    address: WETH,
    abi: ERC20_ABI,
    functionName: "balanceOf",
    args: [traderAddress],
  });

  if (currentBalance >= amount) {
    return; // Already have enough WETH
  }

  const needed = amount - currentBalance + parseEther("0.01"); // Small buffer

  // Check ETH balance
  const ethBalance = await publicClient.getBalance({ address: traderAddress });
  if (ethBalance < needed + parseEther("0.001")) {
    throw new Error(`Insufficient ETH. Need ${formatEther(needed)} but have ${formatEther(ethBalance)}`);
  }

  // Wrap ETH to WETH
  const hash = await walletClient.writeContract({
    address: WETH,
    abi: WETH_ABI,
    functionName: "deposit",
    value: needed,
  });
  await publicClient.waitForTransactionReceipt({ hash });
}

/**
 * Setup Permit2 approvals for WETH trading.
 */
export async function setupPermit2Approvals(
  walletClient: WalletClient,
  publicClient: PublicClient,
  traderAddress: Address,
): Promise<void> {
  // Check if WETH is already approved to Permit2
  const permit2Allowance = await publicClient.readContract({
    address: WETH,
    abi: ERC20_ABI,
    functionName: "allowance",
    args: [traderAddress, PERMIT2],
  });

  if (permit2Allowance < parseEther("1000")) {
    const approvePermit2Hash = await walletClient.writeContract({
      address: WETH,
      abi: ERC20_ABI,
      functionName: "approve",
      args: [PERMIT2, 2n ** 256n - 1n],
    });
    await publicClient.waitForTransactionReceipt({ hash: approvePermit2Hash });
  }

  // Check current Permit2 allowance for Universal Router
  const [amount, expiration] = await publicClient.readContract({
    address: PERMIT2,
    abi: PERMIT2_ABI,
    functionName: "allowance",
    args: [traderAddress, WETH, UNIVERSAL_ROUTER],
  });

  const currentTimestamp = BigInt(Math.floor(Date.now() / 1000));
  const minAmount = parseEther("100"); // Require at least 100 WETH allowance

  // Only re-approve if expired or insufficient amount
  if (expiration < currentTimestamp || amount < minAmount) {
    // Set expiration to 1 year from now
    const newExpiration = Number(currentTimestamp) + 365 * 24 * 60 * 60;
    const permit2ApproveHash = await walletClient.writeContract({
      address: PERMIT2,
      abi: PERMIT2_ABI,
      functionName: "approve",
      args: [WETH, UNIVERSAL_ROUTER, BigInt("0xFFFFFFFFFFFFFFFF"), newExpiration],
    });
    await publicClient.waitForTransactionReceipt({ hash: permit2ApproveHash });
  }
}

/**
 * Execute a WETH → TAG swap via Universal Router V4.
 * Returns {success: boolean, hash?: string}
 */
export async function executeSwap(
  walletClient: WalletClient,
  publicClient: PublicClient,
  tagAddress: Address,
  amount: bigint,
  hook: Address = CLANKER_HOOK,
): Promise<{ success: boolean; hash?: Hex }> {
  // Determine currency ordering (required by Uniswap V4)
  const { currency0, currency1, zeroForOne } = orderCurrencies(WETH, tagAddress);

  const poolKey = {
    currency0,
    currency1,
    fee: FEE,
    tickSpacing: TICK_SPACING,
    hooks: hook,
  };

  const commands = Commands.V4_SWAP;
  const actions = (Actions.SWAP_EXACT_IN_SINGLE + Actions.SETTLE_ALL.slice(2) + Actions.TAKE_ALL.slice(2)) as Hex;

  const swapParams = encodeAbiParameters(
    parseAbiParameters(
      "((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)",
    ),
    [
      {
        poolKey: {
          currency0: poolKey.currency0,
          currency1: poolKey.currency1,
          fee: poolKey.fee,
          tickSpacing: poolKey.tickSpacing,
          hooks: poolKey.hooks,
        },
        zeroForOne,
        amountIn: amount as bigint & { _tag: "uint128" },
        amountOutMinimum: 0n as bigint & { _tag: "uint128" },
        hookData: "0x" as Hex,
      },
    ],
  );

  // Settle WETH (input token)
  const settleParams = encodeAbiParameters(parseAbiParameters("address, uint256"), [WETH, amount]);

  // Take TAG (output token)
  const takeParams = encodeAbiParameters(parseAbiParameters("address, uint256"), [tagAddress, 0n]);

  const params_array = [swapParams, settleParams, takeParams];
  const inputs = [encodeAbiParameters(parseAbiParameters("bytes, bytes[]"), [actions, params_array])];

  const deadline = BigInt(Math.floor(Date.now() / 1000) + 300);

  const hash = await walletClient.writeContract({
    address: UNIVERSAL_ROUTER,
    abi: UNIVERSAL_ROUTER_ABI,
    functionName: "execute",
    args: [commands, inputs, deadline],
  });

  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  return { success: receipt.status === "success", hash };
}

// =============================================================================
// Main
// =============================================================================

async function main() {
  if (!TRADER_KEYS_RAW) {
    console.error("Error: --trader-keys is required (comma-separated 0x-prefixed private keys)");
    process.exit(1);
  }

  const traderKeys = TRADER_KEYS_RAW.split(",")
    .map((k) => k.trim())
    .filter((k) => k.length > 0);

  for (const key of traderKeys) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
      console.error(`Error: invalid private key in --trader-keys (expected 0x + 64 hex chars): ${key.slice(0, 10)}...`);
      process.exit(1);
    }
  }

  if (traderKeys.length === 0) {
    console.error("Error: --trader-keys parsed to zero valid keys");
    process.exit(1);
  }

  const traders = traderKeys.map((key, i) => ({
    name: `Trader${i + 1}`,
    account: privateKeyToAccount(key as Hex),
  }));

  const chain = NETWORK === "baseSepolia" ? baseSepolia : base;

  console.log(`\n🔄 Seed Trades - Generating ${TRADE_COUNT} random trades`);
  console.log(`   Network: ${NETWORK}`);
  console.log(`   RPC: ${RPC_URL}`);
  console.log(`   WETH: ${WETH}`);
  console.log(`   Hook: ${CLANKER_HOOK}`);

  // Get coins to trade
  let coins: MintedCoin[];

  if (SPECIFIC_TAG) {
    // Use specific TAG address provided via CLI
    coins = [{ id: "0", coinAddress: SPECIFIC_TAG, machineName: "CLI-specified" }];
    console.log(`\n📊 Using specific TAG: ${SPECIFIC_TAG}`);
  } else {
    // Query minted coins from subgraph
    console.log("\n📊 Querying minted coins from subgraph...");
    console.log(`   Subgraph: ${SUBGRAPH_URL}`);
    coins = await queryMintedCoins();

    if (coins.length === 0) {
      console.log("   No minted coins found. Create some TAGs first or use --tag ADDRESS.");
      process.exit(0);
    }

    console.log(`   Found ${coins.length} minted coins`);
  }

  // Setup clients
  const publicClient = createPublicClient({
    chain,
    transport: http(RPC_URL),
  });

  // Track results
  const results: TradeResult[] = [];
  let successCount = 0;

  // Execute N random trades
  console.log(`\n💱 Executing ${TRADE_COUNT} trades (WETH → TAG)...`);

  for (let i = 0; i < TRADE_COUNT; i++) {
    // Pick random coin, trader, and amount
    const coin = randomElement(coins);
    const tagAddress = coin.coinAddress as Address;
    const tagName = coin.machineName;
    const trader = randomElement(traders);
    const amount = randomElement(TRADE_AMOUNTS);

    const { account, name: traderName } = trader;

    const walletClient = createWalletClient({
      account,
      chain,
      transport: http(RPC_URL),
    });

    process.stdout.write(`   [${i + 1}/${TRADE_COUNT}] ${tagName} - ${traderName}: ${formatEther(amount)} WETH `);

    try {
      // Ensure trader has WETH (wrap ETH if needed)
      await acquireWeth(walletClient, publicClient, account.address, amount);

      // Setup approvals (idempotent)
      await setupPermit2Approvals(walletClient, publicClient, account.address);

      // Execute swap
      const { success, hash } = await executeSwap(walletClient, publicClient, tagAddress, amount);

      results.push({
        coin: tagName,
        trader: traderName,
        amount: formatEther(amount),
        success,
        hash,
      });

      if (success) {
        successCount++;
        console.log("✓");
        console.log(`      Tx: ${hash}`);
      } else {
        console.log("✗");
      }
    } catch (error) {
      // Decode error signature if known
      let errorMsg = "Unknown error";
      if (error instanceof Error) {
        const sigMatch = error.message.match(/0x[a-fA-F0-9]{8}/);
        if (sigMatch && KNOWN_ERRORS[sigMatch[0]]) {
          errorMsg = KNOWN_ERRORS[sigMatch[0]];
        } else {
          errorMsg = error.message.split("\n")[0].slice(0, 80);
        }
      }

      results.push({
        coin: tagName,
        trader: traderName,
        amount: formatEther(amount),
        success: false,
        error: errorMsg,
      });
      console.log("✗");
    }
  }

  // Summary
  const failed = results.filter((r) => !r.success).length;

  console.log("\n📈 Summary:");
  console.log(`   Total: ${TRADE_COUNT}, Successful: ${successCount}, Failed: ${failed}`);

  if (failed > 0) {
    console.log("\n❌ Failed trades:");
    for (const result of results.filter((r) => !r.success)) {
      const shortError = result.error?.split("\n")[0].slice(0, 80) || "Unknown error";
      console.log(`   ${result.coin} - ${result.trader}: ${shortError}`);
    }
  }

  console.log("\n✅ Seed trades complete");
}

main().catch((error) => {
  console.error("\n❌ Error:", error);
  process.exit(1);
});
