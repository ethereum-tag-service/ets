/**
 * Clanker Token Deployment Test Script
 *
 * Deploys a test token directly to the Clanker v4 factory on Base mainnet.
 * This bypasses ClankerAddressHelper to test raw Clanker deployment parameters.
 *
 * Usage:
 *   PRIVATE_KEY=0x... pnpm deploy:test
 *
 * Or create a .env file with PRIVATE_KEY and run:
 *   pnpm deploy:test
 */

import {
  http,
  type Address,
  type Hash,
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  formatEther,
  keccak256,
  parseEventLogs,
  toBytes,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";

// ============================================================================
// CONFIGURATION - Modify these values for different tests
// ============================================================================

const TEST_CONFIG = {
  // Token Configuration
  token: {
    name: "Test Three",
    symbol: "TEST",
    image: "", // Empty for now, can be updated via tokenAdmin
    metadata: "", // Empty for now, can be updated via tokenAdmin
    context: "ETS-Research", // Identifies this as an ETS research deployment
  },

  // Reference Addresses (for logging/comparison with ETS flow)
  // These are NOT used in deployment when rewards are disabled
  referenceAddresses: {
    creator: "0xc2E3B4A0070eCbDE6c60Ce6262e983B68D5228a8" as Address,
    channelOwner: "0x3761fF0074b8209416abc3b312D4C691F920800B" as Address,
  },

  // Reward Configuration
  // Set enabled: true to distribute trading fees to creator/channelOwner
  rewards: {
    enabled: false,
    platformBps: 2500, // 25% to tokenAdmin
    creatorBps: 5000, // 50% to creator
    channelBps: 2500, // 25% to channelOwner
  },
};

// ============================================================================
// CLANKER V4 ADDRESSES (Base Mainnet)
// ============================================================================

const CLANKER = {
  factory: "0xE85A59c628F7d27878ACeB4bf3b35733630083a9" as Address,
  hook: "0x34a45c6B61876d739400Bd71228CbcbD4F53E8cC" as Address,
  pairedToken: "0x4200000000000000000000000000000000000006" as Address, // WETH
  locker: "0x63D2DfEA64b3433F4071A98665bcD7Ca14d93496" as Address,
  mevModule: "0xE143f9872A33c955F23cF442BB4B1EFB3A7402A2" as Address,
};

// ============================================================================
// FEE CONFIGURATION (from CODY token deployment)
// ============================================================================

const FEE_CONFIG = {
  baseFee: 10000, // 1%
  maxLpFee: 50000, // 5%
  referenceTickFilterPeriod: 30,
  resetPeriod: 120,
  resetTickFilter: 200,
  feeControlNumerator: 500000000,
  decayFilterBps: 7500, // 75%
};

// ============================================================================
// CLANKER FACTORY ABI (minimal for deployToken)
// ============================================================================

const CLANKER_FACTORY_ABI = [
  {
    name: "deployToken",
    type: "function",
    stateMutability: "payable",
    inputs: [
      {
        name: "deploymentConfig",
        type: "tuple",
        components: [
          {
            name: "tokenConfig",
            type: "tuple",
            components: [
              { name: "tokenAdmin", type: "address" },
              { name: "name", type: "string" },
              { name: "symbol", type: "string" },
              { name: "salt", type: "bytes32" },
              { name: "image", type: "string" },
              { name: "metadata", type: "string" },
              { name: "context", type: "string" },
              { name: "originatingChainId", type: "uint256" },
            ],
          },
          {
            name: "poolConfig",
            type: "tuple",
            components: [
              { name: "hook", type: "address" },
              { name: "pairedToken", type: "address" },
              { name: "tickIfToken0IsClanker", type: "int24" },
              { name: "tickSpacing", type: "int24" },
              { name: "poolData", type: "bytes" },
            ],
          },
          {
            name: "lockerConfig",
            type: "tuple",
            components: [
              { name: "locker", type: "address" },
              { name: "rewardAdmins", type: "address[]" },
              { name: "rewardRecipients", type: "address[]" },
              { name: "rewardBps", type: "uint16[]" },
              { name: "tickLower", type: "int24[]" },
              { name: "tickUpper", type: "int24[]" },
              { name: "positionBps", type: "uint16[]" },
              { name: "lockerData", type: "bytes" },
            ],
          },
          {
            name: "mevModuleConfig",
            type: "tuple",
            components: [
              { name: "mevModule", type: "address" },
              { name: "mevModuleData", type: "bytes" },
            ],
          },
          {
            name: "extensionConfigs",
            type: "tuple[]",
            components: [
              { name: "extension", type: "address" },
              { name: "msgValue", type: "uint256" },
              { name: "extensionBps", type: "uint16" },
              { name: "extensionData", type: "bytes" },
            ],
          },
        ],
      },
    ],
    outputs: [{ name: "tokenAddress", type: "address" }],
  },
  {
    name: "TokenCreated",
    type: "event",
    inputs: [
      { name: "msgSender", type: "address", indexed: false },
      { name: "tokenAddress", type: "address", indexed: true },
      { name: "tokenAdmin", type: "address", indexed: true },
      { name: "tokenImage", type: "string", indexed: false },
      { name: "tokenName", type: "string", indexed: false },
      { name: "tokenSymbol", type: "string", indexed: false },
      { name: "tokenMetadata", type: "string", indexed: false },
      { name: "tokenContext", type: "string", indexed: false },
      { name: "startingTick", type: "int24", indexed: false },
      { name: "poolHook", type: "address", indexed: false },
      { name: "poolId", type: "bytes32", indexed: false },
      { name: "pairedToken", type: "address", indexed: false },
      { name: "locker", type: "address", indexed: false },
      { name: "mevModule", type: "address", indexed: false },
      { name: "extensionsSupply", type: "uint256", indexed: false },
      { name: "extensions", type: "address[]", indexed: false },
    ],
  },
] as const;

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function encodePoolData(): `0x${string}` {
  // Encode fee config as poolData (PoolDynamicConfigVars)
  // This matches how ClankerAddressHelper encodes it
  const encoded = encodeAbiParameters(
    [
      { type: "uint24" }, // baseFee
      { type: "uint24" }, // maxLpFee
      { type: "uint256" }, // referenceTickFilterPeriod
      { type: "uint256" }, // resetPeriod
      { type: "int24" }, // resetTickFilter
      { type: "uint256" }, // feeControlNumerator
      { type: "uint24" }, // decayFilterBps
    ],
    [
      FEE_CONFIG.baseFee,
      FEE_CONFIG.maxLpFee,
      BigInt(FEE_CONFIG.referenceTickFilterPeriod),
      BigInt(FEE_CONFIG.resetPeriod),
      FEE_CONFIG.resetTickFilter,
      BigInt(FEE_CONFIG.feeControlNumerator),
      FEE_CONFIG.decayFilterBps,
    ],
  );

  return encoded;
}

// FeeIn enum from ClankerLpLockerFeeConversion
// FeeIn.Both = 0, FeeIn.Paired = 1 (WETH only), FeeIn.Clanker = 2 (TAG only)
const FEE_IN_PAIRED = 1; // Receive fees in WETH

function buildLockerData(recipientCount: number): `0x${string}` {
  // ClankerLpLockerFeeConversion expects LpFeeConversionInfo { FeeIn[] feePreference }
  // Each recipient needs a FeeIn preference
  const feePreferences = Array(recipientCount).fill(FEE_IN_PAIRED);

  // Encode as LpFeeConversionInfo struct: (uint8[])
  return encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [{ type: "uint8[]", name: "feePreference" }],
      },
    ],
    [{ feePreference: feePreferences }],
  );
}

function buildLockerConfig(tokenAdmin: Address) {
  const { rewards, referenceAddresses } = TEST_CONFIG;

  // Clanker requires rewardBps to sum to 10,000 (100%)
  // Even with "no rewards", we need at least one recipient

  // Build reward arrays
  const rewardAdmins: Address[] = [];
  const rewardRecipients: Address[] = [];
  const rewardBps: number[] = [];

  if (!rewards.enabled) {
    // When rewards disabled, tokenAdmin gets 100%
    rewardAdmins.push(tokenAdmin);
    rewardRecipients.push(tokenAdmin);
    rewardBps.push(10000); // 100%
  } else {
    // Platform share (goes to tokenAdmin)
    if (rewards.platformBps > 0) {
      rewardAdmins.push(tokenAdmin);
      rewardRecipients.push(tokenAdmin);
      rewardBps.push(rewards.platformBps);
    }

    // Creator share
    if (rewards.creatorBps > 0) {
      rewardAdmins.push(referenceAddresses.creator);
      rewardRecipients.push(referenceAddresses.creator);
      rewardBps.push(rewards.creatorBps);
    }

    // Channel owner share
    if (rewards.channelBps > 0) {
      rewardAdmins.push(referenceAddresses.channelOwner);
      rewardRecipients.push(referenceAddresses.channelOwner);
      rewardBps.push(rewards.channelBps);
    }
  }

  // Build lockerData with FeeIn preferences for each recipient
  const lockerData = buildLockerData(rewardRecipients.length);

  return {
    locker: CLANKER.locker,
    rewardAdmins: rewardAdmins as readonly Address[],
    rewardRecipients: rewardRecipients as readonly Address[],
    rewardBps: rewardBps as readonly number[],
    tickLower: [-230400] as readonly number[], // Standard Clanker lower tick
    tickUpper: [-120000] as readonly number[], // Standard Clanker upper tick
    positionBps: [10000] as readonly number[], // 100% in one position
    lockerData,
  };
}

function generateSalt(name: string): `0x${string}` {
  // Generate a unique salt from the token name + timestamp
  // This ensures each deployment gets a unique address
  const saltInput = `${name}-${Date.now()}`;
  return keccak256(toBytes(saltInput));
}

// ============================================================================
// MAIN DEPLOYMENT FUNCTION
// ============================================================================

async function main() {
  console.log("\n========================================");
  console.log("  Clanker Token Deployment Test");
  console.log("  Network: Base Mainnet (8453)");
  console.log("========================================\n");

  // Get private key from environment
  const privateKey = process.env.PRIVATE_KEY;
  if (!privateKey) {
    console.error("ERROR: PRIVATE_KEY environment variable not set");
    console.error("Usage: PRIVATE_KEY=0x... pnpm deploy:test");
    process.exit(1);
  }

  // Validate private key format
  if (!privateKey.startsWith("0x") || privateKey.length !== 66) {
    console.error("ERROR: Invalid private key format");
    console.error("Expected: 0x followed by 64 hex characters");
    process.exit(1);
  }

  // Create account from private key
  let account: ReturnType<typeof privateKeyToAccount>;
  try {
    account = privateKeyToAccount(privateKey as `0x${string}`);
  } catch {
    console.error("ERROR: Failed to create account from private key");
    console.error("Please verify the key is a valid 32-byte hex string");
    process.exit(1);
  }
  console.log(`Deployer Address: ${account.address}`);

  // Create clients
  const rpcUrl = process.env.BASE_RPC_URL || "https://mainnet.base.org";
  const publicClient = createPublicClient({
    chain: base,
    transport: http(rpcUrl),
  });

  const walletClient = createWalletClient({
    account,
    chain: base,
    transport: http(rpcUrl),
  });

  // Check balance
  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`Balance: ${formatEther(balance)} ETH`);

  if (balance === 0n) {
    console.error("\nERROR: Deployer wallet has no ETH");
    console.error("Please fund the wallet before deploying");
    process.exit(1);
  }

  // Generate unique salt
  const salt = generateSalt(TEST_CONFIG.token.name);
  console.log(`\nSalt: ${salt}`);

  // Build deployment config
  const deploymentConfig = {
    tokenConfig: {
      tokenAdmin: account.address, // Deployer is admin
      name: TEST_CONFIG.token.name,
      symbol: TEST_CONFIG.token.symbol,
      salt: salt,
      image: TEST_CONFIG.token.image,
      metadata: TEST_CONFIG.token.metadata,
      context: TEST_CONFIG.token.context,
      originatingChainId: BigInt(base.id),
    },
    poolConfig: {
      hook: CLANKER.hook,
      pairedToken: CLANKER.pairedToken,
      tickIfToken0IsClanker: -230400, // Standard Clanker starting tick
      tickSpacing: 200, // Standard tick spacing
      poolData: encodePoolData(),
    },
    lockerConfig: buildLockerConfig(account.address),
    mevModuleConfig: {
      mevModule: CLANKER.mevModule,
      mevModuleData: "0x" as `0x${string}`,
    },
    extensionConfigs: [],
  };

  // Print configuration summary
  console.log("\n--- Deployment Configuration ---");
  console.log(`Token Name: ${deploymentConfig.tokenConfig.name}`);
  console.log(`Token Symbol: ${deploymentConfig.tokenConfig.symbol}`);
  console.log(`Token Admin: ${deploymentConfig.tokenConfig.tokenAdmin}`);
  console.log(`Context: ${deploymentConfig.tokenConfig.context}`);
  console.log(`Chain ID: ${deploymentConfig.tokenConfig.originatingChainId}`);
  console.log(`\nPool Hook: ${deploymentConfig.poolConfig.hook}`);
  console.log(`Paired Token (WETH): ${deploymentConfig.poolConfig.pairedToken}`);
  console.log(`Tick Spacing: ${deploymentConfig.poolConfig.tickSpacing}`);
  console.log(`\nLocker: ${deploymentConfig.lockerConfig.locker}`);
  console.log(`Rewards Enabled: ${TEST_CONFIG.rewards.enabled}`);
  console.log(`\nMEV Module: ${deploymentConfig.mevModuleConfig.mevModule}`);
  console.log(`\nCreator (for reference): ${TEST_CONFIG.referenceAddresses.creator}`);
  console.log(`Channel Owner (for reference): ${TEST_CONFIG.referenceAddresses.channelOwner}`);

  // Estimate gas
  console.log("\n--- Estimating Gas ---");
  let gasEstimate: bigint;
  try {
    gasEstimate = await publicClient.estimateContractGas({
      address: CLANKER.factory,
      abi: CLANKER_FACTORY_ABI,
      functionName: "deployToken",
      args: [deploymentConfig],
      account: account.address,
    });
    console.log(`Estimated Gas: ${gasEstimate.toLocaleString()}`);
  } catch (error) {
    console.error("Gas estimation failed:", error);
    console.error("\nThis might indicate an issue with the deployment config.");
    process.exit(1);
  }

  // Get current gas price
  const gasPrice = await publicClient.getGasPrice();
  const estimatedCost = gasEstimate * gasPrice;
  console.log(`Gas Price: ${Number(gasPrice / 10n ** 9n)} Gwei`);
  console.log(`Estimated Cost: ${formatEther(estimatedCost)} ETH`);

  if (estimatedCost > balance) {
    console.error("\nERROR: Insufficient balance for deployment");
    console.error(`Required: ~${formatEther(estimatedCost)} ETH`);
    console.error(`Available: ${formatEther(balance)} ETH`);
    process.exit(1);
  }

  // Confirm deployment
  console.log("\n--- Ready to Deploy ---");
  console.log("Press Ctrl+C to cancel, or wait 5 seconds to proceed...");
  await new Promise((resolve) => setTimeout(resolve, 5000));

  // Execute deployment
  console.log("\n--- Deploying Token ---");
  let hash: Hash;
  try {
    hash = await walletClient.writeContract({
      chain: base,
      address: CLANKER.factory,
      abi: CLANKER_FACTORY_ABI,
      functionName: "deployToken",
      args: [deploymentConfig],
    });
    console.log(`Transaction Hash: ${hash}`);
  } catch (error) {
    console.error("Deployment failed:", error);
    process.exit(1);
  }

  // Wait for confirmation
  console.log("Waiting for confirmation...");
  const receipt = await publicClient.waitForTransactionReceipt({ hash });

  if (receipt.status === "success") {
    console.log("\n========================================");
    console.log("  DEPLOYMENT SUCCESSFUL!");
    console.log("========================================");
    console.log(`\nTransaction Hash: ${hash}`);
    console.log(`Block Number: ${receipt.blockNumber}`);
    console.log(`Gas Used: ${receipt.gasUsed.toLocaleString()}`);

    // Parse TokenCreated event to get token address
    const logs = parseEventLogs({
      abi: CLANKER_FACTORY_ABI,
      logs: receipt.logs,
      eventName: "TokenCreated",
    });

    if (logs.length > 0) {
      const event = logs[0];
      console.log(`\nToken Address: ${event.args.tokenAddress}`);
      console.log(`Pool ID: ${event.args.poolId}`);
      console.log("\n--- Clanker UI ---");
      console.log(`View on Clanker: https://clanker.world/clanker/${event.args.tokenAddress}`);
      console.log(`View on BaseScan: https://basescan.org/token/${event.args.tokenAddress}`);
    }
  } else {
    console.error("\n========================================");
    console.error("  DEPLOYMENT FAILED!");
    console.error("========================================");
    console.error(`Transaction reverted: ${hash}`);
    process.exit(1);
  }
}

// Run main function
main().catch((error) => {
  console.error("Unhandled error:", error);
  process.exit(1);
});
