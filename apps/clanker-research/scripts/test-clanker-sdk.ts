/**
 * Clanker SDK Smoke Test
 *
 * Tests the exact Clanker SDK integration we use in the Temporal Processor.
 * Deploys a real TAG coin to Base Sepolia via Clanker SDK v4.
 *
 * Usage:
 *   From apps/clanker-research:
 *   pnpm tsx scripts/test-clanker-sdk.ts
 *
 * Prerequisites:
 *   - STAGING_MNEMONIC in .env (uses position 3 for Clanker deployer)
 *   - Position 3 wallet must have ETH on Base Sepolia
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Clanker } from "clanker-sdk/v4";
import { http, type Address, createPublicClient, createWalletClient, formatEther } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

// ============================================================================
// Configuration
// ============================================================================

const TEST_CONFIG = {
  // Tag simulation - this is what we'd receive from TagCreated event
  tag: {
    tagId: "999", // Simulated tag ID
    displayVersion: "#SDKTest",
    machineName: "#sdktest",
  },

  // Simulated creator and channel owner
  creator: "0xc2E3B4A0070eCbDE6c60Ce6262e983B68D5228a8" as Address,
  channelOwner: "0x3761fF0074b8209416abc3b312D4C691F920800B" as Address,

  // Reward splits (matching our TP config)
  rewards: {
    creatorBps: 8000, // 80% to creator
    channelOwnerBps: 2000, // 20% to channel owner
  },
};

// ============================================================================
// Helper Functions
// ============================================================================

function loadMnemonic(): string {
  // Try to load from environment
  const mnemonic = process.env.STAGING_MNEMONIC;
  if (mnemonic) {
    return mnemonic;
  }

  // Try to load from .env file
  const envPath = join(process.cwd(), "../../.env");

  if (existsSync(envPath)) {
    const envContent = readFileSync(envPath, "utf-8");
    const match = envContent.match(/STAGING_MNEMONIC="([^"]+)"/);
    if (match) {
      return match[1];
    }
  }

  throw new Error("STAGING_MNEMONIC not found in environment or .env file");
}

// ============================================================================
// Main Test
// ============================================================================

async function main() {
  console.log("\n========================================");
  console.log("  Clanker SDK Smoke Test");
  console.log("  Network: Base Sepolia (84532)");
  console.log("========================================\n");

  // Load mnemonic and derive position 3 account (Clanker deployer)
  const mnemonic = loadMnemonic();
  const account = mnemonicToAccount(mnemonic, { addressIndex: 3 });

  console.log(`Deployer (Position 3): ${account.address}`);

  // Create clients
  const rpcUrl = process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org";
  const publicClient = createPublicClient({
    chain: baseSepolia,
    transport: http(rpcUrl),
  });

  const walletClient = createWalletClient({
    account,
    chain: baseSepolia,
    transport: http(rpcUrl),
  });

  // Check balance
  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`Balance: ${formatEther(balance)} ETH`);

  if (balance === 0n) {
    console.error("\nERROR: Deployer wallet has no ETH on Base Sepolia");
    console.error("Please fund the wallet before testing");
    process.exit(1);
  }

  // Initialize Clanker SDK
  console.log("\n--- Initializing Clanker SDK ---");
  const clanker = new Clanker({
    wallet: walletClient,
    publicClient,
  });

  // Build token config matching our TP implementation
  const tokenName = `TAG Coin: ${TEST_CONFIG.tag.displayVersion}`;
  const tokenSymbol = `$${TEST_CONFIG.tag.machineName.replace("#", "").toUpperCase()}`;

  console.log("\n--- Token Configuration ---");
  console.log(`Name: ${tokenName}`);
  console.log(`Symbol: ${tokenSymbol}`);
  console.log(`Token Admin: ${account.address}`);
  console.log(`Creator: ${TEST_CONFIG.creator} (${TEST_CONFIG.rewards.creatorBps / 100}%)`);
  console.log(`Channel Owner: ${TEST_CONFIG.channelOwner} (${TEST_CONFIG.rewards.channelOwnerBps / 100}%)`);

  // Deploy using SDK
  console.log("\n--- Deploying via Clanker SDK ---");
  console.log("Calling clanker.deploy()...\n");

  try {
    const result = await clanker.deploy({
      chainId: 84532, // Base Sepolia - SDK defaults to 8453 (Base Mainnet)
      name: tokenName,
      symbol: tokenSymbol,
      tokenAdmin: account.address,
      // Rewards: Creator gets 80%, channel owner gets 20%
      rewards: {
        recipients: [
          {
            admin: TEST_CONFIG.creator,
            recipient: TEST_CONFIG.creator,
            bps: TEST_CONFIG.rewards.creatorBps,
            token: "Both",
          },
          {
            admin: TEST_CONFIG.channelOwner,
            recipient: TEST_CONFIG.channelOwner,
            bps: TEST_CONFIG.rewards.channelOwnerBps,
            token: "Both",
          },
        ],
      },
      // Context for tracking
      context: {
        interface: "ETS",
        platform: "Ethereum Tag Service",
        messageId: TEST_CONFIG.tag.tagId,
        id: TEST_CONFIG.tag.machineName,
      },
      // No vanity address suffix
      vanity: false,
    });

    // Check for error
    if (result.error) {
      console.error("SDK Error:", result.error.message);
      process.exit(1);
    }

    if (!result.txHash || !result.waitForTransaction) {
      console.error("SDK returned invalid result - missing txHash or waitForTransaction");
      process.exit(1);
    }

    console.log(`Transaction Hash: ${result.txHash}`);
    console.log("Waiting for confirmation...\n");

    // Wait for transaction
    const txResult = await result.waitForTransaction();

    // Check result (matches our TP code)
    if (txResult.error || !txResult.address) {
      console.error("Transaction Failed:", txResult.error?.message || "Unknown error");
      process.exit(1);
    }

    const coinAddress = txResult.address;

    console.log("========================================");
    console.log("  DEPLOYMENT SUCCESSFUL!");
    console.log("========================================");
    console.log(`\nToken Address: ${coinAddress}`);
    console.log(`Transaction: ${result.txHash}`);
    console.log("\n--- Links ---");
    console.log(`BaseScan: https://sepolia.basescan.org/token/${coinAddress}`);
    console.log(`Clanker: https://clanker.world/clanker/${coinAddress}`);

    // Summary matching what TP would do next
    console.log("\n--- Next Steps (in Temporal Processor) ---");
    console.log(`1. Call ETSToken.setTagCoinAddress(${TEST_CONFIG.tag.tagId}, ${coinAddress})`);
    console.log("2. Generate TAG coin image");
    console.log("3. Upload to Arweave");
    console.log("4. Update Clanker token metadata");
  } catch (error) {
    console.error("\nDeployment failed with error:");
    console.error(error);
    process.exit(1);
  }
}

// Run
main().catch((error) => {
  console.error("Unhandled error:", error);
  process.exit(1);
});
