#!/usr/bin/env tsx
/**
 * Derive Clanker Token Init Code Hash
 *
 * This script derives the init code hash for ClankerToken contracts deployed via
 * the Clanker v4 factory. This hash is required for deterministic CREATE2 address
 * computation.
 *
 * The init code hash is: keccak256(creationCode + constructorArgs)
 *
 * Run with: npx tsx scripts/clanker/derive-clanker-init-hash.ts
 */

import * as dotenv from "dotenv";
import { http, type Address, createPublicClient, keccak256 } from "viem";
import { base, type baseSepolia } from "viem/chains";

dotenv.config({ path: ".env.local" });
dotenv.config();

// Clanker v4.0 factory addresses (from Clanker docs)
const CLANKER_FACTORY_BASE = "0xE85A59c628F7d27878ACeB4bf3b35733630083a9"; // Clanker v4.0 on Base
const _CLANKER_FACTORY_BASE_SEPOLIA = "0x0000000000000000000000000000000000000000"; // v4.0 not deployed on Sepolia

// Example deployed Clanker token (from ChatGPT conversation)
// This is used to reverse-engineer the init code hash
const EXAMPLE_TOKEN_BASE = "0x93834cb4df8fa42cc9339c6df96866ffa8e3fb07" as Address;

async function deriveInitCodeHash(
  chain: typeof base | typeof baseSepolia,
  tokenAddress: Address,
  factoryAddress: Address,
) {
  console.log("\n🔍 Deriving init code hash for Clanker token");
  console.log(`   Chain: ${chain.name}`);
  console.log(`   Token: ${tokenAddress}`);
  console.log(`   Factory: ${factoryAddress}\n`);

  const rpcUrl =
    chain.id === base.id
      ? process.env.PRODUCTION_RPC_URL || `https://base-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`
      : process.env.STAGING_RPC_URL || `https://base-sepolia.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`;

  const publicClient = createPublicClient({
    chain,
    transport: http(rpcUrl),
  });

  try {
    // Get the bytecode at the token address
    const bytecode = await publicClient.getBytecode({ address: tokenAddress });

    if (!bytecode || bytecode === "0x") {
      throw new Error(`No bytecode found at address ${tokenAddress}`);
    }

    console.log("✅ Found bytecode at token address");
    console.log(`   Length: ${bytecode.length} characters`);

    // For CREATE2, we need the init code (creation bytecode + constructor args)
    // Since this token is already deployed, we need to get the creation transaction

    // Try to get creation transaction from block explorer API
    const basescanApiKey = process.env.BASESCAN_API_KEY;
    if (!basescanApiKey) {
      console.warn("⚠️  BASESCAN_API_KEY not set - using manual method");
      console.log("\n📝 Manual steps to derive init code hash:");
      console.log("1. Go to Basescan and find the contract creation transaction");
      console.log("2. Look at the 'Input Data' field");
      console.log("3. That's the init code (creation bytecode + constructor args)");
      console.log("4. Compute keccak256 of that data");
      console.log(
        `\n   Basescan URL: https://${chain.id === base.id ? "" : "sepolia."}basescan.org/address/${tokenAddress}`,
      );
      return null;
    }

    // Use Basescan API v2 to get first transaction (creation)
    const apiUrl = "https://api.basescan.org/v2/api";
    const chainId = chain.id === base.id ? 8453 : 84532; // Base mainnet or Base Sepolia

    // Get the first transaction to the contract address (should be creation)
    const response = await fetch(
      `${apiUrl}?chainid=${chainId}&module=account&action=txlist&address=${tokenAddress}&startblock=0&endblock=99999999&page=1&offset=1&sort=asc&apikey=${basescanApiKey}`,
    );

    const data = await response.json();

    if (data.status !== "1" || !data.result || data.result.length === 0) {
      throw new Error(`Failed to get transactions: ${data.message || JSON.stringify(data)}`);
    }

    const creationTxHash = data.result[0].hash;
    console.log(`\n✅ Found creation transaction: ${creationTxHash}`);

    // Get the transaction to extract input data (init code)
    const tx = await publicClient.getTransaction({ hash: creationTxHash as `0x${string}` });

    if (!tx.input || tx.input === "0x") {
      throw new Error("No input data in creation transaction");
    }

    console.log("✅ Found init code from creation transaction");
    console.log(`   Length: ${tx.input.length} characters`);

    // Compute hash of init code
    const initCodeHash = keccak256(tx.input);

    console.log(`\n🎯 Init Code Hash: ${initCodeHash}`);
    console.log("\n✅ Success! Use this hash in ClankerAddressHelper.sol");

    return {
      initCodeHash,
      initCode: tx.input,
      creationTxHash,
    };
  } catch (error) {
    console.error("\n❌ Error:", error);
    throw error;
  }
}

async function main() {
  console.log("🚀 Clanker Init Code Hash Derivation Tool\n");
  console.log(`📍 Using Clanker v4.0 Factory: ${CLANKER_FACTORY_BASE}\n`);

  // Try Base mainnet first (more reliable)
  try {
    const result = await deriveInitCodeHash(base, EXAMPLE_TOKEN_BASE, CLANKER_FACTORY_BASE);

    if (result) {
      console.log("\n📋 Add to .env.local:");
      console.log(`CLANKER_TOKEN_INIT_CODE_HASH=${result.initCodeHash}`);
      console.log(`CLANKER_FACTORY_BASE=${CLANKER_FACTORY_BASE}`);
    }
  } catch (_error) {
    console.error("\n❌ Failed to derive init code hash from Base mainnet");
    console.log("   Try updating the EXAMPLE_TOKEN_BASE address or factory address");
  }
}

main().catch((error) => {
  console.error("\n❌ Script failed:", error);
  process.exit(1);
});
