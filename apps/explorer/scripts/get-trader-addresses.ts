#!/usr/bin/env node

/**
 * Get Trader Addresses
 * Derives the 5 trader account addresses from the HD wallet
 */

import path from "node:path";
import dotenv from "dotenv";
import { mnemonicToAccount } from "viem/accounts";

dotenv.config({ path: path.resolve(__dirname, "../.env.local") });

const mnemonic = process.env.STAGING_MNEMONIC;
if (!mnemonic) {
  console.error("❌ STAGING_MNEMONIC not found in .env.local");
  process.exit(1);
}

console.log("Trader Addresses (HD Positions 10-14):\n");

for (let i = 0; i < 5; i++) {
  const addressIndex = 10 + i;
  const account = mnemonicToAccount(mnemonic, { addressIndex });
  console.log(`Trader ${addressIndex}: ${account.address}`);
}
