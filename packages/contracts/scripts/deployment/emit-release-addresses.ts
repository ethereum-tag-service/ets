#!/usr/bin/env tsx
import hardhat from "hardhat";
import { getOperationalAccounts } from "../../utils/accounts.js";

/**
 * Script to emit ReleaseAddressesV1 event for subgraph sync
 *
 * This is a lightweight, idempotent script that just emits the release addresses
 * event. Safe to run multiple times - it will emit a new event each time
 * (which is fine, subgraph uses latest values).
 *
 * Usage:
 *   HARDHAT_NETWORK=baseSepolia npx tsx scripts/deployment/emit-release-addresses.ts
 *   HARDHAT_NETWORK=base npx tsx scripts/deployment/emit-release-addresses.ts
 */
async function main() {
  console.log("\n📡 Emitting Release Addresses for Subgraph Sync...");
  console.log("====================================================\n");

  const { viem } = await hardhat.network.connect();
  const walletClients = await viem.getWalletClients();
  const accounts = getOperationalAccounts(walletClients);
  const publicClient = await viem.getPublicClient();

  // Get deployment addresses from HARDHAT_NETWORK
  const networkName = process.env.HARDHAT_NETWORK;
  if (!networkName) {
    throw new Error("HARDHAT_NETWORK environment variable must be set (e.g., HARDHAT_NETWORK=baseSepolia)");
  }

  // Map network names to chain IDs
  const chainIdMap: Record<string, number> = {
    localhost: 31337,
    hardhat: 31337,
    base: 8453,
    baseSepolia: 84532,
  };

  const chainId = chainIdMap[networkName] || 31337;
  console.log(`Network: ${networkName} (chainId: ${chainId})`);

  // Load deployment addresses
  const { getContractAddresses } = await import("@ethereum-tag-service/contracts/deployments");
  const addresses = getContractAddresses(networkName);

  if (!addresses) {
    throw new Error(`No deployment addresses found for network: ${networkName}`);
  }

  console.log("\nDeployment addresses:");
  // ubs:ignore -- public contract addresses
  console.log(`  ETSAccessControls: ${addresses.accessControls}`);
  // ubs:ignore -- public contract addresses
  console.log(`  ETSToken: ${addresses.token}`);
  // ubs:ignore -- public contract addresses
  console.log(`  ETSTarget: ${addresses.target}`);
  // ubs:ignore -- public contract addresses
  console.log(`  ETS: ${addresses.core}`);

  // Load ETSAccessControls contract
  const accessControls = await viem.getContractAt("ETSAccessControls", addresses.accessControls as `0x${string}`);

  // Use admin account for the transaction
  const adminAccount = accounts.ETSAdmin.account;
  console.log(`\nUsing admin account: ${adminAccount.address}`);

  // Check balance
  const balance = await publicClient.getBalance({ address: adminAccount.address });
  console.log(`Admin balance: ${(Number(balance) / 1e18).toFixed(4)} ETH`);

  if (balance === 0n) {
    throw new Error(`Admin account ${adminAccount.address} has no ETH for gas`);
  }

  // WETH address on Base/Base Sepolia (same for both networks)
  // Source: https://docs.base.org/docs/base-contracts
  const WETH_ADDRESS = "0x4200000000000000000000000000000000000006";

  console.log("\nEmitting ReleaseAddressesV1 event...");
  console.log(`  WETH: ${WETH_ADDRESS}`);

  try {
    const emitTx = await accessControls.write.emitReleaseAddresses(
      [
        addresses.core as `0x${string}`,
        addresses.token as `0x${string}`,
        addresses.target as `0x${string}`,
        WETH_ADDRESS,
      ],
      { account: adminAccount },
    );

    console.log(`  Transaction: ${emitTx}`);
    const receipt = await publicClient.waitForTransactionReceipt({ hash: emitTx });
    console.log(`  Block: ${receipt.blockNumber}`);
    console.log(`  Gas used: ${receipt.gasUsed}`);

    console.log("\n✅ Release addresses emitted for subgraph sync");
  } catch (error: any) {
    // Check for common errors
    if (error.message?.includes("insufficient funds")) {
      console.error("\n❌ Error: Insufficient funds for gas");
      console.error(`   Admin account: ${adminAccount.address}`);
      console.error(`   Balance: ${(Number(balance) / 1e18).toFixed(4)} ETH`);
    } else if (error.message?.includes("AccessControl")) {
      console.error("\n❌ Error: Access control error - admin may not have required role");
      console.error(`   Admin account: ${adminAccount.address}`);
    } else {
      console.error("\n❌ Error emitting release addresses:", error.message || error);
    }
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
