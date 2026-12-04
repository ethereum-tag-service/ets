#!/usr/bin/env node

/**
 * Initialize Uniswap V4 Pool
 * Initializes a pool for TAG coin trading with WETH
 *
 * Run with: npx tsx scripts/initialize-pool.ts
 */

import path from "node:path";
import dotenv from "dotenv";
import { http, type Address, createPublicClient, createWalletClient, formatEther } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

dotenv.config({ path: path.resolve(__dirname, "../.env.local") });

// Base Sepolia configuration
const BASE_SEPOLIA_RPC = process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC || "https://sepolia.base.org";

// Contract addresses
const POOL_MANAGER = "0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408" as Address;
const TAG_COIN = "0x1755a998403d0EA9Ae97d1b996B10344401FA21f" as Address;
const WETH = "0x4200000000000000000000000000000000000006" as Address;
const ZORA_V4_COIN_HOOK = "0xe0eC17Ab9f7ce52cC60DFB64E0A0A705d02Bd040" as Address;

// Pool parameters
const FEE = 3000; // 0.3%
const TICK_SPACING = 60;

// Starting price: 1 TAG = 0.0001 WETH (10,000 TAG per WETH)
const STARTING_PRICE = 0.0001;

// PoolManager ABI
const POOL_MANAGER_ABI = [
  {
    inputs: [
      {
        components: [
          { name: "currency0", type: "address" },
          { name: "currency1", type: "address" },
          { name: "fee", type: "uint24" },
          { name: "tickSpacing", type: "int24" },
          { name: "hooks", type: "address" },
        ],
        name: "key",
        type: "tuple",
      },
      { name: "sqrtPriceX96", type: "uint160" },
    ],
    name: "initialize",
    outputs: [{ name: "tick", type: "int24" }],
    stateMutability: "nonpayable",
    type: "function",
  },
] as const;

/**
 * Calculate sqrtPriceX96 manually
 * Formula: sqrtPriceX96 = sqrt(price) × 2^96
 */
function calculateSqrtPriceX96(price: number): bigint {
  const sqrtPrice = Math.sqrt(price);
  const Q96 = 2n ** 96n;

  // Convert to bigint with proper precision
  // Multiply by 1e18 first to maintain precision, then divide later
  const precisionMultiplier = 1e18;
  const sqrtPriceScaled = Math.floor(sqrtPrice * precisionMultiplier);
  const sqrtPriceX96 = (BigInt(sqrtPriceScaled) * Q96) / BigInt(Math.floor(precisionMultiplier));

  return sqrtPriceX96;
}

async function main() {
  console.log("🔧 Initializing Uniswap V4 Pool");
  console.log("================================\n");

  const mnemonic = process.env.STAGING_MNEMONIC;
  if (!mnemonic) {
    console.error("❌ STAGING_MNEMONIC not found in .env.local");
    process.exit(1);
  }

  // Use trader 10
  const traderAccount = mnemonicToAccount(mnemonic, { addressIndex: 10 });
  console.log(`Initializer: ${traderAccount.address}\n`);

  const publicClient = createPublicClient({
    chain: baseSepolia,
    transport: http(BASE_SEPOLIA_RPC),
  });

  const walletClient = createWalletClient({
    account: traderAccount,
    chain: baseSepolia,
    transport: http(BASE_SEPOLIA_RPC),
  });

  // Check balance
  const balance = await publicClient.getBalance({ address: traderAccount.address });
  console.log(`Balance: ${formatEther(balance)} ETH\n`);

  // Determine currency0 and currency1 (sorted by address)
  const currency0 = WETH < TAG_COIN ? WETH : TAG_COIN;
  const currency1 = WETH < TAG_COIN ? TAG_COIN : WETH;
  const isCoinToken0 = currency0 === TAG_COIN;

  console.log("Pool Configuration:");
  console.log(`  currency0 (${isCoinToken0 ? "TAG" : "WETH"}): ${currency0}`);
  console.log(`  currency1 (${isCoinToken0 ? "WETH" : "TAG"}): ${currency1}`);
  console.log(`  fee: ${FEE} (0.3%)`);
  console.log(`  tickSpacing: ${TICK_SPACING}`);
  console.log(`  hooks: ${ZORA_V4_COIN_HOOK}\n`);

  // Build PoolKey
  const poolKey = {
    currency0,
    currency1,
    fee: FEE,
    tickSpacing: TICK_SPACING,
    hooks: ZORA_V4_COIN_HOOK,
  };

  // Calculate sqrtPriceX96
  // The price is always currency1/currency0
  // If TAG is currency0: price = WETH/TAG = 0.0001 (1 TAG = 0.0001 WETH)
  // If TAG is currency1: price = TAG/WETH = 10000 (1 WETH = 10000 TAG)
  const price = isCoinToken0 ? STARTING_PRICE : 1 / STARTING_PRICE;
  const sqrtPriceX96 = calculateSqrtPriceX96(price);

  console.log("Starting Price:");
  console.log(`  1 TAG = ${STARTING_PRICE} WETH`);
  console.log(`  1 WETH = ${1 / STARTING_PRICE} TAG`);
  console.log(`  price (currency1/currency0): ${price}`);
  console.log(`  sqrtPriceX96: ${sqrtPriceX96.toString()}\n`);

  try {
    console.log("📤 Submitting initialization transaction...");

    const hash = await walletClient.writeContract({
      address: POOL_MANAGER,
      abi: POOL_MANAGER_ABI,
      functionName: "initialize",
      args: [poolKey, sqrtPriceX96],
    });

    console.log(`\n🎉 Transaction submitted: ${hash}`);
    console.log(`   View: https://sepolia.basescan.org/tx/${hash}`);

    console.log("\n   Waiting for confirmation...");
    const receipt = await publicClient.waitForTransactionReceipt({ hash });

    if (receipt.status === "success") {
      console.log("   ✅ Pool initialized successfully!");
      console.log(`   Block: ${receipt.blockNumber}`);
      console.log(`   Gas Used: ${receipt.gasUsed.toString()}`);
      console.log(`   Events Emitted: ${receipt.logs.length}\n`);

      console.log("✨ Pool is ready for trading!");
      console.log("\nNext Steps:");
      console.log("1. Run the swap script: npx tsx scripts/simple-swap.ts");
      console.log("2. Swaps should now emit Swapped events");
      console.log("3. Deploy subgraph to index the events\n");
    } else {
      console.error("   ❌ Transaction failed");
      process.exit(1);
    }
  } catch (error) {
    console.error("\n❌ Pool initialization failed:", error);
    process.exit(1);
  }

  // Final balance
  const finalBalance = await publicClient.getBalance({ address: traderAccount.address });
  console.log(`Final Balance: ${formatEther(finalBalance)} ETH`);
}

main().catch((error) => {
  console.error("\n❌ Script failed:", error);
  process.exit(1);
});
