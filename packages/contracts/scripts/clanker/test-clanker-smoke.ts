#!/usr/bin/env tsx
/**
 * Clanker Integration Smoke Test
 *
 * This script tests the Clanker integration on an Anvil fork:
 * 1. Creates a test tag via ETSToken
 * 2. Verifies the ClankerAddressHelper computes a valid address
 * 3. Emits TagCreated event with the predicted coin address
 *
 * Prerequisites:
 * - Anvil fork running on localhost:8545
 * - ETS contracts deployed via fork-test deployment
 * - ClankerToken creation code set on helper
 *
 * Run: npx tsx scripts/clanker/test-clanker-smoke.ts
 */

import * as dotenv from "dotenv";
import { http, type Address, createPublicClient, createWalletClient, decodeEventLog, parseEther } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { base } from "viem/chains";

dotenv.config({ path: ".env.local" });
dotenv.config();

// Contract addresses from fork-test deployment
const DEPLOYED = {
  etsToken: "0xFAEF86B0e77D33cc7d50593A038aD79fb69b8fa6" as Address,
  etsCore: "0x767423aC92873FC861cE57b9C8baF7eA1e4A58C7" as Address,
  accessControls: "0x35Ba8ACd668122822C0d747a2eBB7833057C3D98" as Address,
  clankerHelper: "0xD35B951EeDa166FfdD0DFC4689222Cd77E0fB8Cc" as Address,
  etsChannel: "0x771dDC7808499C72de6Bcb93927ABa32b49EA6d3" as Address,
};

// Simplified ABIs for the calls we need
const ETS_TOKEN_ABI = [
  {
    name: "getOrCreateTagId",
    type: "function",
    inputs: [
      { name: "_tag", type: "string" },
      { name: "_publisher", type: "address" },
      { name: "_creator", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
    stateMutability: "payable",
  },
  {
    name: "computeTagId",
    type: "function",
    inputs: [{ name: "_tag", type: "string" }],
    outputs: [{ name: "", type: "uint256" }],
    stateMutability: "pure",
  },
  {
    name: "tagExistsByString",
    type: "function",
    inputs: [{ name: "_tag", type: "string" }],
    outputs: [{ name: "", type: "bool" }],
    stateMutability: "view",
  },
  {
    name: "clankerAddressHelper",
    type: "function",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
    stateMutability: "view",
  },
] as const;

const CLANKER_HELPER_ABI = [
  {
    name: "computeClankerAddress",
    type: "function",
    inputs: [{ name: "_tag", type: "string" }],
    outputs: [{ name: "", type: "address" }],
    stateMutability: "view",
  },
  {
    name: "clankerFactory",
    type: "function",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
    stateMutability: "view",
  },
  {
    name: "clankerTokenBytecode",
    type: "function",
    inputs: [],
    outputs: [{ name: "", type: "bytes" }],
    stateMutability: "view",
  },
] as const;

const ACCESS_CONTROLS_ABI = [
  {
    name: "isSmartContract",
    type: "function",
    inputs: [{ name: "_addr", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
    stateMutability: "view",
  },
  {
    name: "SMART_CONTRACT_ROLE",
    type: "function",
    inputs: [],
    outputs: [{ name: "", type: "bytes32" }],
    stateMutability: "view",
  },
  {
    name: "hasRole",
    type: "function",
    inputs: [
      { name: "role", type: "bytes32" },
      { name: "account", type: "address" },
    ],
    outputs: [{ name: "", type: "bool" }],
    stateMutability: "view",
  },
] as const;

async function main() {
  console.log("\n🧪 Clanker Integration Smoke Test\n");
  console.log(`${"=".repeat(50)}\n`);

  const mnemonic = process.env.STAGING_MNEMONIC;
  if (!mnemonic) {
    throw new Error("STAGING_MNEMONIC not set in environment");
  }

  // Use ETSAdmin account (position 0) which has SMART_CONTRACT_ROLE
  const account = mnemonicToAccount(mnemonic, { addressIndex: 0 });

  const publicClient = createPublicClient({
    chain: base,
    transport: http("http://127.0.0.1:8545"),
  });

  const walletClient = createWalletClient({
    account,
    chain: base,
    transport: http("http://127.0.0.1:8545"),
  });

  console.log("📍 Test Configuration:");
  console.log(`   Account: ${account.address}`);
  console.log(`   ETSToken: ${DEPLOYED.etsToken}`);
  console.log(`   ClankerHelper: ${DEPLOYED.clankerHelper}`);
  console.log("");

  // Step 1: Verify ClankerAddressHelper is configured
  console.log("1️⃣ Checking ClankerAddressHelper configuration...");

  const helperAddress = await publicClient.readContract({
    address: DEPLOYED.etsToken,
    abi: ETS_TOKEN_ABI,
    functionName: "clankerAddressHelper",
  });

  if (helperAddress !== DEPLOYED.clankerHelper) {
    throw new Error(`Helper mismatch: ${helperAddress} vs expected ${DEPLOYED.clankerHelper}`);
  }
  console.log(`   ✅ Helper configured: ${helperAddress}`);

  const clankerFactory = await publicClient.readContract({
    address: DEPLOYED.clankerHelper,
    abi: CLANKER_HELPER_ABI,
    functionName: "clankerFactory",
  });
  console.log(`   ✅ Clanker Factory: ${clankerFactory}`);

  const bytecode = await publicClient.readContract({
    address: DEPLOYED.clankerHelper,
    abi: CLANKER_HELPER_ABI,
    functionName: "clankerTokenBytecode",
  });
  console.log(`   ✅ Bytecode set: ${bytecode.slice(0, 20)}... (${bytecode.length} chars)`);
  console.log("");

  // Step 2: Create a unique test tag
  const testTag = `#smoketest${Date.now()}`;
  console.log(`2️⃣ Creating test tag: ${testTag}`);

  // Check if tag exists
  const tagExists = await publicClient.readContract({
    address: DEPLOYED.etsToken,
    abi: ETS_TOKEN_ABI,
    functionName: "tagExistsByString",
    args: [testTag],
  });

  if (tagExists) {
    console.log("   ⚠️  Tag already exists, using different tag");
    throw new Error("Tag already exists");
  }
  console.log("   ✅ Tag does not exist yet");

  // Step 3: Compute predicted Clanker address BEFORE creating tag
  console.log("\n3️⃣ Computing predicted Clanker address...");

  const predictedAddress = await publicClient.readContract({
    address: DEPLOYED.clankerHelper,
    abi: CLANKER_HELPER_ABI,
    functionName: "computeClankerAddress",
    args: [testTag],
  });
  console.log(`   📊 Predicted address: ${predictedAddress}`);

  // Step 4: Create the tag
  console.log("\n4️⃣ Creating tag via getOrCreateTagId...");

  // Check if account has SMART_CONTRACT_ROLE
  const smartContractRole = await publicClient.readContract({
    address: DEPLOYED.accessControls,
    abi: ACCESS_CONTROLS_ABI,
    functionName: "SMART_CONTRACT_ROLE",
  });

  const hasRole = await publicClient.readContract({
    address: DEPLOYED.accessControls,
    abi: ACCESS_CONTROLS_ABI,
    functionName: "hasRole",
    args: [smartContractRole, account.address],
  });
  console.log(`   Account has SMART_CONTRACT_ROLE: ${hasRole}`);

  // Create the tag using ETSChannel as publisher
  const tx = await walletClient.writeContract({
    address: DEPLOYED.etsToken,
    abi: ETS_TOKEN_ABI,
    functionName: "getOrCreateTagId",
    args: [testTag, DEPLOYED.etsChannel, account.address],
    value: parseEther("0"), // No fee for now
  });

  console.log(`   📝 Transaction: ${tx}`);

  const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
  console.log(`   ✅ Status: ${receipt.status}`);

  // Step 5: Parse the TagCreated event
  console.log("\n5️⃣ Parsing TagCreated event...");

  // TagCreated event signature
  const TAG_CREATED_EVENT = {
    name: "TagCreated",
    type: "event",
    inputs: [
      { name: "tagId", type: "uint256", indexed: true },
      { name: "tag", type: "string", indexed: false },
      { name: "display", type: "string", indexed: false },
      { name: "creator", type: "address", indexed: true },
      { name: "publisher", type: "address", indexed: true },
      { name: "tagAddress", type: "address", indexed: false },
    ],
  } as const;

  for (const log of receipt.logs) {
    try {
      const decoded = decodeEventLog({
        abi: [TAG_CREATED_EVENT],
        data: log.data,
        topics: log.topics,
      });

      if (decoded.eventName === "TagCreated") {
        console.log("   📊 TagCreated Event:");
        console.log(`      Tag: ${decoded.args.tag}`);
        console.log(`      TagId: ${decoded.args.tagId}`);
        console.log(`      Creator: ${decoded.args.creator}`);
        console.log(`      Publisher: ${decoded.args.publisher}`);
        console.log(`      TagAddress: ${decoded.args.tagAddress}`);

        // Step 6: Verify address match
        console.log("\n6️⃣ Verifying address prediction...");
        if (decoded.args.tagAddress === predictedAddress) {
          console.log("   ✅ SUCCESS! Predicted address matches emitted tagAddress!");
          console.log(`      Predicted:  ${predictedAddress}`);
          console.log(`      Actual:     ${decoded.args.tagAddress}`);
        } else {
          console.log("   ❌ MISMATCH!");
          console.log(`      Predicted:  ${predictedAddress}`);
          console.log(`      Actual:     ${decoded.args.tagAddress}`);
        }
      }
    } catch {
      // Not the event we're looking for
    }
  }

  console.log(`\n${"=".repeat(50)}`);
  console.log("✅ Smoke test complete!\n");
}

main().catch((error) => {
  console.error("\n❌ Error:", error.message);
  process.exit(1);
});
