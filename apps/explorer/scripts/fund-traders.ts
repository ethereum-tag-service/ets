#!/usr/bin/env node

/**
 * Fund Trader Accounts
 * Sends ETH from admin account (position 0) to trader accounts (positions 10-14)
 */

import path from "node:path";
import dotenv from "dotenv";
import { http, createPublicClient, createWalletClient, formatEther, parseEther } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

// Load .env.local first, then fall back to root .env
dotenv.config({ path: path.resolve(__dirname, "../.env.local") });
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const BASE_SEPOLIA_RPC = process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC || "https://sepolia.base.org";
const FUNDING_AMOUNT = "0.2"; // 0.2 ETH per trader

async function main() {
  console.log("💰 Funding Trader Accounts");
  console.log("==========================\n");

  const mnemonic = process.env.STAGING_MNEMONIC;
  if (!mnemonic) {
    console.error("❌ STAGING_MNEMONIC not found in .env.local or root .env");
    process.exit(1);
  }

  // Setup admin account (position 0)
  const adminAccount = mnemonicToAccount(mnemonic, { addressIndex: 0 });
  console.log(`Admin Account: ${adminAccount.address}\n`);

  const publicClient = createPublicClient({
    chain: baseSepolia,
    transport: http(BASE_SEPOLIA_RPC),
  });

  const walletClient = createWalletClient({
    account: adminAccount,
    chain: baseSepolia,
    transport: http(BASE_SEPOLIA_RPC),
  });

  // Check admin balance
  const adminBalance = await publicClient.getBalance({ address: adminAccount.address });
  console.log(`Admin Balance: ${formatEther(adminBalance)} ETH`);

  const totalNeeded = parseEther((Number.parseFloat(FUNDING_AMOUNT) * 5).toString());
  if (adminBalance < totalNeeded) {
    console.error(
      `\n❌ Insufficient admin balance. Need at least ${formatEther(totalNeeded)} ETH, have ${formatEther(adminBalance)} ETH`,
    );
    process.exit(1);
  }

  console.log(`\nFunding amount per trader: ${FUNDING_AMOUNT} ETH`);
  console.log(`Total funding: ${formatEther(totalNeeded)} ETH\n`);

  // Fund each trader
  for (let i = 0; i < 5; i++) {
    const traderIndex = 10 + i;
    const traderAccount = mnemonicToAccount(mnemonic, { addressIndex: traderIndex });

    console.log(`\n📤 Funding Trader ${traderIndex}: ${traderAccount.address}`);

    try {
      const hash = await walletClient.sendTransaction({
        to: traderAccount.address,
        value: parseEther(FUNDING_AMOUNT),
      });

      console.log(`   Transaction: ${hash}`);
      console.log("   Waiting for confirmation...");

      const receipt = await publicClient.waitForTransactionReceipt({ hash });

      if (receipt.status === "success") {
        const balance = await publicClient.getBalance({ address: traderAccount.address });
        console.log(`   ✅ Funded! New balance: ${formatEther(balance)} ETH`);
      } else {
        console.error("   ❌ Transaction failed");
      }
    } catch (error) {
      console.error("   ❌ Error funding trader:", error);
    }
  }

  // Final summary
  console.log("\n\n✨ Funding complete!");
  console.log("===================\n");

  console.log("Trader Balances:");
  for (let i = 0; i < 5; i++) {
    const traderIndex = 10 + i;
    const traderAccount = mnemonicToAccount(mnemonic, { addressIndex: traderIndex });
    const balance = await publicClient.getBalance({ address: traderAccount.address });
    console.log(`   Trader ${traderIndex}: ${formatEther(balance)} ETH`);
  }

  const finalAdminBalance = await publicClient.getBalance({ address: adminAccount.address });
  console.log(`\nAdmin Balance: ${formatEther(finalAdminBalance)} ETH`);
}

main().catch((error) => {
  console.error("\n❌ Script failed:", error);
  process.exit(1);
});
