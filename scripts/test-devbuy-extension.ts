/**
 * Test script: Verify ClankerUniv4EthDevBuy extension works on Base Sepolia
 *
 * This uses eth_call (simulation) first, then optionally sends a real tx.
 * Run: npx tsx scripts/test-devbuy-extension.ts [--send]
 */

import { http, createPublicClient, createWalletClient, encodeAbiParameters, parseEther, zeroAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

// --- Config ---
const CLANKER_FACTORY = "0xE85A59c628F7d27878ACeB4bf3b35733630083a9" as const;
const CLANKER_HOOK = "0xE63b0A59100698f379F9B577441A561bAF9828cc" as const;
const CLANKER_LOCKER = "0x824bB048a5EC6e06a09aEd115E9eEA4618DC2c8f" as const;
const CLANKER_MEV_MODULE = "0x71DB365E93e170ba3B053339A917c11024e7a9d4" as const;
const CLANKER_DEVBUY = "0x691f97752E91feAcD7933F32a1FEdCeDae7bB59c" as const;
const WETH = "0x4200000000000000000000000000000000000006" as const;

const DEVBUY_ETH_AMOUNT = parseEther("0.001"); // Small test amount

// Clanker deployToken ABI (minimal)
const deployTokenAbi = [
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
] as const;

// Dynamic fee flag for Clanker hook
const _DYNAMIC_FEE_FLAG = 0x800000;

// Encode pool data (fee config)
function encodePoolData() {
  return encodeAbiParameters(
    [
      { type: "uint24" }, // baseFee
      { type: "uint24" }, // maxLpFee
      { type: "uint24" }, // referenceTickFilterPeriod
      { type: "uint24" }, // resetPeriod
      { type: "int24" }, // resetTickFilter
      { type: "uint256" }, // feeControlNumerator
      { type: "uint16" }, // decayFilterBps
    ],
    [10000, 50000, 30, 120, 200, 500000000n, 7500],
  );
}

// Encode locker data
function encodeLockerData(_slotCount: number) {
  return encodeAbiParameters(
    [{ type: "bool" }, { type: "bool" }],
    [true, true], // collectInToken0, collectInToken1
  );
}

// Encode DevBuy extension data
function encodeDevBuyData(recipient: `0x${string}`) {
  // PoolKey for the WETH paired pool (will be the new pool itself)
  // For WETH-paired tokens, use zero pool key (direct swap)
  return encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [
          { type: "address", name: "currency0" },
          { type: "address", name: "currency1" },
          { type: "uint24", name: "fee" },
          { type: "int24", name: "tickSpacing" },
          { type: "address", name: "hooks" },
        ],
      },
      { type: "uint128" }, // pairedTokenAmountOutMinimum
      { type: "address" }, // recipient
    ],
    [
      {
        currency0: zeroAddress,
        currency1: zeroAddress,
        fee: 0,
        tickSpacing: 0,
        hooks: zeroAddress,
      },
      0n, // no minimum (test only)
      recipient,
    ],
  );
}

async function main() {
  const sendReal = process.argv.includes("--send");
  const privateKey = process.env.ETS_PLATFORM_KEY as `0x${string}`;
  if (!privateKey) {
    console.error("Set ETS_PLATFORM_KEY in .env");
    process.exit(1);
  }

  const account = privateKeyToAccount(privateKey);
  console.log(`Account: ${account.address}`);

  const publicClient = createPublicClient({
    chain: baseSepolia,
    transport: http("https://sepolia.base.org"),
  });

  // Check balance
  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`Balance: ${Number(balance) / 1e18} ETH`);

  // Generate unique salt for this test
  const salt = `0x${Date.now().toString(16).padStart(64, "0")}` as `0x${string}`;
  const testName = `DevBuyTest_${Date.now()}`;

  const deploymentConfig = {
    tokenConfig: {
      tokenAdmin: account.address,
      name: `TAG Coin: #${testName}`,
      symbol: "TAG",
      salt,
      image: "",
      metadata: "{}",
      context: JSON.stringify({ source: "ets-devbuy-test" }),
      originatingChainId: 84532n,
    },
    poolConfig: {
      hook: CLANKER_HOOK,
      pairedToken: WETH,
      tickIfToken0IsClanker: -230400,
      tickSpacing: 200,
      poolData: encodePoolData(),
    },
    lockerConfig: {
      locker: CLANKER_LOCKER,
      rewardAdmins: [account.address],
      rewardRecipients: [account.address],
      rewardBps: [10000], // 100% to test account
      tickLower: [-230400],
      tickUpper: [-120000],
      positionBps: [10000], // 100% single position
      lockerData: encodeLockerData(1),
    },
    mevModuleConfig: {
      mevModule: CLANKER_MEV_MODULE,
      mevModuleData: "0x" as `0x${string}`,
    },
    extensionConfigs: process.argv.includes("--no-devbuy")
      ? []
      : [
          {
            extension: CLANKER_DEVBUY,
            msgValue: DEVBUY_ETH_AMOUNT,
            extensionBps: 0,
            extensionData: encodeDevBuyData(account.address),
          },
        ],
  };

  console.log("\n--- Deployment Config ---");
  console.log(`Token: ${testName}`);
  console.log(`DevBuy ETH: ${Number(DEVBUY_ETH_AMOUNT) / 1e18}`);
  console.log(`DevBuy extension: ${CLANKER_DEVBUY}`);
  console.log(`Recipient: ${account.address}`);

  // Step 1: Simulate via eth_call
  console.log("\n--- Simulating (eth_call) ---");
  try {
    const result = await publicClient.simulateContract({
      address: CLANKER_FACTORY,
      abi: deployTokenAbi,
      functionName: "deployToken",
      args: [deploymentConfig],
      value: process.argv.includes("--no-devbuy") ? 0n : DEVBUY_ETH_AMOUNT,
      account: account.address,
    });
    console.log(`✅ Simulation SUCCESS — token would deploy at: ${result.result}`);

    if (sendReal) {
      console.log("\n--- Sending REAL transaction ---");
      const walletClient = createWalletClient({
        chain: baseSepolia,
        transport: http("https://sepolia.base.org"),
        account,
      });

      const hash = await walletClient.writeContract({
        address: CLANKER_FACTORY,
        abi: deployTokenAbi,
        functionName: "deployToken",
        args: [deploymentConfig],
        value: DEVBUY_ETH_AMOUNT,
      });
      console.log(`Tx hash: ${hash}`);

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      console.log(`Status: ${receipt.status}`);
      console.log(`Gas used: ${receipt.gasUsed}`);
      console.log(`Block: ${receipt.blockNumber}`);
    } else {
      console.log("\nPass --send to execute for real.");
    }
  } catch (err: unknown) {
    const error = err as Error & { cause?: { data?: string; message?: string } };
    console.log("❌ Simulation FAILED");
    console.log(`Error: ${error.message}`);
    if (error.cause?.data) {
      console.log(`Revert data: ${error.cause.data}`);
    }
    // Check if it's specifically ExtensionNotEnabled
    if (error.message.includes("ExtensionNotEnabled")) {
      console.log("\n⚠️  DevBuy extension is NOT enabled on the factory.");
      console.log("Action: Contact Clanker team to enable it.");
    }
  }
}

main().catch(console.error);
