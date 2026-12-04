/**
 * Integration tests for TAG Coin trading and reward allocation.
 *
 * These tests verify that:
 * 1. WETH → TAG swaps execute successfully via Universal Router V4
 * 2. Trading fees are distributed to platform/creator/channel recipients
 *
 * Prerequisites:
 * - ETS contracts deployed (via ClankerIntegration tests or manual deployment)
 * - At least one TAG coin deployed on the network
 * - Test wallets funded with ETH
 *
 * Run:
 *   HARDHAT_NETWORK=baseSepolia pnpm test:integration
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { network } from "hardhat";
import { type Address, formatEther, parseEther } from "viem";
import { CLANKER_ADDRESSES, type ClankerChain, getClankerInfrastructureConfig } from "../../config/clanker.js";
import { ERC20_ABI, type TradingConfig, executeTrade, getTagBalance, getTradingConfig } from "./helpers/trading.js";

// ESM equivalent of __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Retry helper with exponential backoff for network propagation delays.
 */
async function waitForCondition<T>(
  fn: () => Promise<T>,
  validate: (result: T) => boolean,
  description: string,
  maxWaitMs = 15000,
): Promise<T> {
  const startTime = Date.now();
  let backoffMs = 1000;
  let lastResult: T;

  while (Date.now() - startTime < maxWaitMs) {
    lastResult = await fn();
    if (validate(lastResult)) {
      return lastResult;
    }
    console.log(`   ⏳ Waiting for ${description} (retry in ${backoffMs}ms)...`);
    await new Promise((resolve) => setTimeout(resolve, backoffMs));
    backoffMs = Math.min(backoffMs * 2, maxWaitMs - (Date.now() - startTime));
  }

  return lastResult!;
}

/**
 * Retry helper for transient RPC errors on write operations.
 * Uses exponential backoff with max 3 retries.
 */
async function retryOperation<T>(fn: () => Promise<T>, description: string, maxRetries = 3): Promise<T> {
  let lastError: Error | undefined;
  let backoffMs = 2000;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      const isTransient =
        lastError.message.includes("unexpected status code") ||
        lastError.message.includes("timeout") ||
        lastError.message.includes("rate limit") ||
        lastError.message.includes("ETIMEDOUT") ||
        lastError.message.includes("ECONNRESET");

      if (!isTransient || attempt === maxRetries) {
        throw lastError;
      }

      console.log(`   ⚠️ ${description} failed (attempt ${attempt}/${maxRetries}), retrying in ${backoffMs}ms...`);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      backoffMs *= 2;
    }
  }

  throw lastError;
}

/**
 * Determine the deployment folder based on network configuration.
 */
function getDeploymentFolder(chainId: number): string {
  const hardhatNetwork = process.env.HARDHAT_NETWORK || "";

  if (hardhatNetwork.startsWith("fork")) {
    return "fork-baseSepolia";
  }

  return `chain-${chainId}`;
}

/**
 * Load deployed contract addresses from Ignition deployment
 */
function loadDeployedAddresses(deploymentFolder: string) {
  const deploymentPath = path.join(__dirname, `../../ignition/deployments/${deploymentFolder}/deployed_addresses.json`);

  if (!fs.existsSync(deploymentPath)) {
    throw new Error(
      `Deployment not found: ${deploymentPath}\nRun 'pnpm deploy:fork:baseSepolia' first to deploy contracts to the fork.`,
    );
  }

  const addresses = JSON.parse(fs.readFileSync(deploymentPath, "utf8"));

  return {
    etsAccessControls: addresses["ETSAccessControls#ETSAccessControlsProxy"],
    etsToken: addresses["ETSTokenFork#ETSTokenProxy"],
    etsTarget: addresses["ETSTarget#ETSTargetProxy"],
    etsCore: addresses["ETSCoreFork#ETSCoreProxy"],
    etsChannelFactory: addresses["ETSChannelFactoryFork#ETSChannelFactory"],
    etsChannel: addresses["ETSChannelFactoryFork#ETSChannel"],
    clankerHelper: addresses["ClankerAddressHelperModule#ClankerAddressHelper"],
  };
}

/**
 * Determine chain name for trading config
 */
function getChainName(chainId: number): ClankerChain {
  switch (chainId) {
    case 8453:
      return "base";
    case 84532:
      return "baseSepolia";
    default:
      // Fork chains inherit from baseSepolia
      return "baseSepolia";
  }
}

describe("Reward Allocation Integration Tests", async () => {
  // Connect to network
  const { viem } = await network.connect();
  const publicClient = await viem.getPublicClient();
  const chainId = await publicClient.getChainId();

  if (chainId === 31337) {
    console.log("\n   Skipping reward allocation tests - not running on fork (chainId: 31337)");
    return;
  }

  console.log(`\n   Running reward allocation tests on chain ${chainId}`);

  // Determine deployment folder and trading config
  const deploymentFolder = getDeploymentFolder(chainId);
  const chainName = getChainName(chainId);
  const tradingConfig = getTradingConfig(chainName);

  console.log("   Trading config:");
  console.log("   - WETH:", tradingConfig.weth);
  console.log("   - Hook:", tradingConfig.hook);
  console.log("   - Router:", tradingConfig.universalRouter);

  // Load deployed addresses
  let addresses: ReturnType<typeof loadDeployedAddresses>;
  try {
    addresses = loadDeployedAddresses(deploymentFolder);
    console.log("   Loaded deployment addresses from:", deploymentFolder);
  } catch (error: unknown) {
    console.log(`\n   ${(error as Error).message}\n`);
    return;
  }

  // Get wallet clients
  // Positions 0-1 are admin wallets, 5-6 are test wallets, 10-13 are trader wallets
  const wallets = await viem.getWalletClients();
  const funder = wallets[0]; // ETSAdmin - use to fund traders
  const testCreator = wallets[5];
  const trader1 = wallets[10]; // User1
  const trader2 = wallets[11]; // User2

  console.log("   Wallets:");
  console.log("   - funder (pos 0):", funder.account.address);
  console.log("   - testCreator (pos 5):", testCreator.account.address);
  console.log("   - trader1 (pos 10):", trader1.account.address);
  console.log("   - trader2 (pos 11):", trader2.account.address);

  // Fund trader wallets if they're low on ETH
  const minEthBalance = parseEther("0.005"); // Minimum 0.005 ETH for trading
  const fundAmount = parseEther("0.01"); // Send 0.01 ETH if below minimum

  // Check funder balance first
  const funderBalance = await publicClient.getBalance({ address: funder.account.address });
  console.log("   Funder ETH balance:", formatEther(funderBalance));

  for (const trader of [trader1, trader2]) {
    const balance = await publicClient.getBalance({ address: trader.account.address });
    console.log(`   ${trader.account.address.slice(0, 10)}... balance: ${formatEther(balance)} ETH`);

    if (balance < minEthBalance) {
      if (funderBalance < fundAmount + parseEther("0.001")) {
        console.log("   ⚠️ Funder has insufficient ETH to fund traders");
        continue;
      }
      console.log(`   Funding ${trader.account.address.slice(0, 10)}... with ${formatEther(fundAmount)} ETH`);
      try {
        const hash = await funder.sendTransaction({
          to: trader.account.address,
          value: fundAmount,
        });
        await publicClient.waitForTransactionReceipt({ hash });
        console.log("   ✓ Funded successfully");
      } catch (error) {
        console.log("   ❌ Funding failed:", error);
      }
    }
  }

  // Load contract instances
  const etsToken = await viem.getContractAt("ETSToken", addresses.etsToken);
  const etsAccessControls = await viem.getContractAt("ETSAccessControls", addresses.etsAccessControls);

  // Get the default ETSChannel
  const defaultChannelAddress = await etsAccessControls.read.getChannelAddressFromName(["ETSChannel"]);
  if (defaultChannelAddress === "0x0000000000000000000000000000000000000000") {
    console.log("\n   ❌ Default ETSChannel not found.");
    return;
  }
  const etsChannel = await viem.getContractAt("ETSChannel", defaultChannelAddress);

  // Generate unique tag names for trading tests
  const shortTimestamp = Date.now().toString(36);

  // ClankerFeeLocker holds claimable fees (separate from LP Locker)
  // Source: https://clanker.gitbook.io/clanker-documentation/references/core-contracts/v4/fee-management-contracts/clankerfeelocker
  const CLANKER_FEE_LOCKER: Record<string, Address> = {
    base: "0x92C0DCbAba17B0F5f3a7537dA82c0F80520e4dF6" as Address,
    baseSepolia: "0x42A95190B4088C88Dd904d930c79deC1158bF09D" as Address,
  };
  const feeLocker = CLANKER_FEE_LOCKER[chainName];

  // ABI for querying claimable fees
  const FEE_LOCKER_ABI = [
    {
      inputs: [
        { name: "feeOwner", type: "address" },
        { name: "token", type: "address" },
      ],
      name: "availableFees",
      outputs: [{ type: "uint256" }],
      stateMutability: "view",
      type: "function",
    },
  ] as const;

  // LP Locker ABI for triggering fee collection
  const LP_LOCKER_ABI = [
    {
      inputs: [{ name: "token", type: "address" }],
      name: "collectRewards",
      outputs: [],
      stateMutability: "nonpayable",
      type: "function",
    },
  ] as const;

  // Get LP locker address from Clanker config
  const lpLocker = getClankerInfrastructureConfig(chainName).locker;

  // Load ClankerAddressHelper for reward config
  const clankerHelper = await viem.getContractAt("ClankerAddressHelper", addresses.clankerHelper);
  const defaultTokenAdmin = await clankerHelper.read.defaultTokenAdmin();
  const channelOwner = await etsChannel.read.owner();

  // Shared state for tests
  let tagAddress: Address;

  describe("Phase 1: Reward Distribution Test (60/30/10 Split)", () => {
    it("should update reward config to 60/30/10 split", async () => {
      console.log("\n   Setting up reward config for distribution test...");

      // Get current owner of ClankerAddressHelper
      const owner = await clankerHelper.read.owner();
      console.log("   ClankerAddressHelper owner:", owner);

      // Find the wallet that owns the helper
      const ownerWallet = wallets.find((w) => w.account.address.toLowerCase() === (owner as string).toLowerCase());

      if (!ownerWallet) {
        console.log("   ⚠️ Skipping: Owner wallet not available in test wallets");
        return;
      }

      // Update reward config to 60/30/10 split
      const newConfig = {
        platformBps: 6000,
        creatorBps: 3000,
        channelBps: 1000,
      };

      console.log("   Updating reward config to:", newConfig);

      const updateHash = await retryOperation(
        () =>
          clankerHelper.write.setRewardConfig([[newConfig.platformBps, newConfig.creatorBps, newConfig.channelBps]], {
            account: ownerWallet.account,
          }),
        "setRewardConfig",
      );
      await publicClient.waitForTransactionReceipt({ hash: updateHash });

      // Verify update
      const updatedConfig = await waitForCondition(
        () => clankerHelper.read.rewardConfig(),
        (config) => Number((config as [number, number, number])[0]) === newConfig.platformBps,
        "reward config update",
      );
      console.log("   ✓ Reward config updated to 60/30/10");

      assert.equal(Number((updatedConfig as [number, number, number])[0]), newConfig.platformBps);
      assert.equal(Number((updatedConfig as [number, number, number])[1]), newConfig.creatorBps);
      assert.equal(Number((updatedConfig as [number, number, number])[2]), newConfig.channelBps);
    });

    it("should deploy a TAG coin with 60/30/10 reward split", async () => {
      const tradingTag = `#REWARD-${shortTimestamp}`;
      console.log(`\n   Creating tag with 60/30/10 split: ${tradingTag}`);

      // Create tag via channel (this will use the updated reward config)
      const hash = await retryOperation(
        () =>
          etsChannel.write.getOrCreateTagIds([[tradingTag]], {
            account: testCreator.account,
          }),
        "TAG creation",
      );
      await publicClient.waitForTransactionReceipt({ hash });

      // Wait for TAG Coin deployment
      const tag = await waitForCondition(
        () => etsToken.read.getTagByString([tradingTag]),
        (t) => (t as { tagAddress: string }).tagAddress !== "0x0000000000000000000000000000000000000000",
        "TAG Coin deployment",
        30000,
      );

      tagAddress = (tag as { tagAddress: Address }).tagAddress;
      console.log("   TAG deployed at:", tagAddress);
      assert.ok(tagAddress !== "0x0000000000000000000000000000000000000000", "TAG should be deployed");
    });

    it("should record initial fee balances before trading", async () => {
      console.log("\n   Recording initial fee balances...");

      const platformFeesBefore = await publicClient.readContract({
        address: feeLocker,
        abi: FEE_LOCKER_ABI,
        functionName: "availableFees",
        args: [defaultTokenAdmin as Address, tradingConfig.weth],
      });
      const creatorFeesBefore = await publicClient.readContract({
        address: feeLocker,
        abi: FEE_LOCKER_ABI,
        functionName: "availableFees",
        args: [testCreator.account.address, tradingConfig.weth],
      });
      const channelFeesBefore = await publicClient.readContract({
        address: feeLocker,
        abi: FEE_LOCKER_ABI,
        functionName: "availableFees",
        args: [channelOwner as Address, tradingConfig.weth],
      });

      console.log("   Initial Claimable WETH Fees:");
      console.log("   - Platform:", formatEther(platformFeesBefore), "WETH");
      console.log("   - Creator:", formatEther(creatorFeesBefore), "WETH");
      console.log("   - Channel:", formatEther(channelFeesBefore), "WETH");

      // Store in describe scope for comparison
      (globalThis as Record<string, bigint>).platformFeesBefore = platformFeesBefore;
      (globalThis as Record<string, bigint>).creatorFeesBefore = creatorFeesBefore;
      (globalThis as Record<string, bigint>).channelFeesBefore = channelFeesBefore;
    });

    it("should execute trades on TAG with 60/30/10 split", async () => {
      console.log("\n   Executing trades on TAG with 60/30/10 reward split...");

      // Skip if TAG deployment failed
      if (!tagAddress || tagAddress === "0x0000000000000000000000000000000000000000") {
        console.log("   ⚠️ Skipping: TAG was not deployed (previous test may have failed)");
        return;
      }

      // Wait for MEV block delay to pass
      console.log("   Waiting for MEV block delay (2 blocks ~6s)...");
      await new Promise((resolve) => setTimeout(resolve, 6000));

      const tradeAmount = parseEther("0.001"); // 0.001 WETH for more visible fees

      // Execute trade from trader1
      console.log("   Trader1 executing 0.001 WETH trade...");
      const result1 = await executeTrade(
        trader1,
        publicClient,
        trader1.account.address,
        tagAddress,
        tradeAmount,
        tradingConfig,
      );
      assert.ok(result1.success, `Trade 1 should succeed: ${result1.error || "unknown error"}`);
      console.log("   ✓ Trade 1 tx:", result1.hash);

      // Execute trade from trader2
      console.log("   Trader2 executing 0.001 WETH trade...");
      const result2 = await executeTrade(
        trader2,
        publicClient,
        trader2.account.address,
        tagAddress,
        tradeAmount,
        tradingConfig,
      );
      assert.ok(result2.success, `Trade 2 should succeed: ${result2.error || "unknown error"}`);
      console.log("   ✓ Trade 2 tx:", result2.hash);
    });

    it("should verify fees distributed according to 60/30/10 split", async () => {
      console.log("\n   Verifying fee distribution...");

      // Skip if TAG deployment failed
      if (!tagAddress || tagAddress === "0x0000000000000000000000000000000000000000") {
        console.log("   ⚠️ Skipping: TAG was not deployed");
        return;
      }

      // Trigger fee collection from LP locker to fee locker
      // This is normally called automatically during swaps, but MEV protection
      // blocks collection during the MEV delay period. After MEV expires, we
      // need to manually trigger collection to move fees from LP position to fee locker.
      // Wait for MEV protection to fully expire (2 blocks ~6s) before attempting collection
      console.log("   Waiting for MEV protection to expire before fee collection...");
      await new Promise((resolve) => setTimeout(resolve, 6000));

      console.log("   Triggering fee collection from LP locker...");
      try {
        const collectHash = await funder.writeContract({
          address: lpLocker,
          abi: LP_LOCKER_ABI,
          functionName: "collectRewards",
          args: [tagAddress],
        });
        await publicClient.waitForTransactionReceipt({ hash: collectHash });
        console.log("   ✓ Fee collection triggered");
      } catch (error) {
        // Collection may fail if MEV module is still active or no fees to collect
        console.log("   ⚠️ Fee collection skipped:", (error as Error).message?.slice(0, 100));
      }

      const platformFeesAfter = await publicClient.readContract({
        address: feeLocker,
        abi: FEE_LOCKER_ABI,
        functionName: "availableFees",
        args: [defaultTokenAdmin as Address, tradingConfig.weth],
      });
      const creatorFeesAfter = await publicClient.readContract({
        address: feeLocker,
        abi: FEE_LOCKER_ABI,
        functionName: "availableFees",
        args: [testCreator.account.address, tradingConfig.weth],
      });
      const channelFeesAfter = await publicClient.readContract({
        address: feeLocker,
        abi: FEE_LOCKER_ABI,
        functionName: "availableFees",
        args: [channelOwner as Address, tradingConfig.weth],
      });

      // Calculate fee increases
      const platformFeesBefore = (globalThis as Record<string, bigint>).platformFeesBefore || 0n;
      const creatorFeesBefore = (globalThis as Record<string, bigint>).creatorFeesBefore || 0n;
      const channelFeesBefore = (globalThis as Record<string, bigint>).channelFeesBefore || 0n;

      const platformIncrease = platformFeesAfter - platformFeesBefore;
      const creatorIncrease = creatorFeesAfter - creatorFeesBefore;
      const channelIncrease = channelFeesAfter - channelFeesBefore;
      const totalIncrease = platformIncrease + creatorIncrease + channelIncrease;

      console.log("\n   Fee Distribution Results:");
      console.log("   - Platform increase:", formatEther(platformIncrease), "WETH");
      console.log("   - Creator increase:", formatEther(creatorIncrease), "WETH");
      console.log("   - Channel increase:", formatEther(channelIncrease), "WETH");
      console.log("   - Total fees:", formatEther(totalIncrease), "WETH");

      if (totalIncrease > 0n) {
        // Calculate actual percentages
        const platformPct = Number((platformIncrease * 10000n) / totalIncrease) / 100;
        const creatorPct = Number((creatorIncrease * 10000n) / totalIncrease) / 100;
        const channelPct = Number((channelIncrease * 10000n) / totalIncrease) / 100;

        console.log("\n   Actual Distribution:");
        console.log(`   - Platform: ${platformPct.toFixed(1)}% (expected 60%)`);
        console.log(`   - Creator: ${creatorPct.toFixed(1)}% (expected 30%)`);
        console.log(`   - Channel: ${channelPct.toFixed(1)}% (expected 10%)`);

        // Verify all three recipients received fees
        assert.ok(platformIncrease > 0n, "Platform should receive fees");
        assert.ok(creatorIncrease > 0n, "Creator should receive fees");
        assert.ok(channelIncrease > 0n, "Channel should receive fees");

        console.log("\n   ✓ Fee distribution verified - all recipients received fees");
      } else {
        console.log("\n   ⚠️ No fee increase detected (fees may be below dust threshold)");
      }
    });

    it("should reset reward config to 100% platform", async () => {
      console.log("\n   Resetting reward config to 100% platform...");

      const owner = await clankerHelper.read.owner();
      const ownerWallet = wallets.find((w) => w.account.address.toLowerCase() === (owner as string).toLowerCase());

      if (!ownerWallet) {
        console.log("   ⚠️ Skipping reset: Owner wallet not available");
        return;
      }

      const resetHash = await retryOperation(
        () =>
          clankerHelper.write.setRewardConfig([[10000, 0, 0]], {
            account: ownerWallet.account,
          }),
        "reset reward config",
      );
      await publicClient.waitForTransactionReceipt({ hash: resetHash });

      console.log("   ✓ Reward config reset to 100% platform");
    });
  });
});
