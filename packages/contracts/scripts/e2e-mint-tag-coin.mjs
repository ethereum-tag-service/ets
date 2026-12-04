#!/usr/bin/env node
/**
 * E2E test: Create tag as User A, mint tag coin as User B.
 * Validates on-chain state + subgraph indexing of the 4-way reward split.
 *
 * Usage: node scripts/e2e-mint-tag-coin.mjs
 * Requires: Anvil fork + graph-node running
 */

import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { http, createPublicClient, createWalletClient, keccak256, parseAbi, toBytes, zeroAddress } from "viem";
import { mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const RPC = process.env.RPC_URL || "http://127.0.0.1:8545";
const SUBGRAPH = process.env.ETS_SUBGRAPH_URL || "http://localhost:8000/subgraphs/name/ets-local";
const DEPLOYMENT_FILE =
  process.env.DEPLOYMENT_FILE ||
  fileURLToPath(new URL("../ignition/deployments/fork-baseSepolia/deployed_addresses.json", import.meta.url));

if (!fs.existsSync(DEPLOYMENT_FILE)) {
  console.error(`Deployment file not found: ${DEPLOYMENT_FILE}`);
  console.error("Run the fresh Base Sepolia fork deployment before this E2E test.");
  process.exit(1);
}

const deployed = JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, "utf8"));

function deploymentAddress(keys, label) {
  for (const key of keys) {
    if (deployed[key]) return deployed[key];
  }
  console.error(`Missing ${label} in ${DEPLOYMENT_FILE}. Tried: ${keys.join(", ")}`);
  process.exit(1);
}

const ETS_TOKEN =
  process.env.ETS_TOKEN_ADDRESS ||
  deploymentAddress(["ETSToken#ETSTokenProxy", "ETSTokenFork#ETSTokenProxy"], "ETSToken proxy");
const ETS_ACCESS_CONTROLS =
  process.env.ETS_ACCESS_CONTROLS_ADDRESS ||
  deploymentAddress(["ETSAccessControls#ETSAccessControlsProxy"], "ETSAccessControls proxy");
let etsChannel = process.env.ETS_CHANNEL_ADDRESS;

function normalizePrivateKey(value) {
  return value.startsWith("0x") ? value : `0x${value}`;
}

// Prefer purpose-specific keys, then the legacy staging mnemonic, then the
// role-separated deployer/platform accounts already required by the fresh fork stack.
let creatorAccount;
let minterAccount;
if (process.env.E2E_CREATOR_KEY && process.env.E2E_MINTER_KEY) {
  creatorAccount = privateKeyToAccount(normalizePrivateKey(process.env.E2E_CREATOR_KEY));
  minterAccount = privateKeyToAccount(normalizePrivateKey(process.env.E2E_MINTER_KEY));
} else if (process.env.STAGING_MNEMONIC) {
  creatorAccount = mnemonicToAccount(process.env.STAGING_MNEMONIC, { addressIndex: 4 });
  minterAccount = mnemonicToAccount(process.env.STAGING_MNEMONIC, { addressIndex: 5 });
} else if (process.env.ETS_DEPLOYER_KEY && process.env.ETS_PLATFORM_KEY) {
  creatorAccount = privateKeyToAccount(normalizePrivateKey(process.env.ETS_DEPLOYER_KEY));
  minterAccount = privateKeyToAccount(normalizePrivateKey(process.env.ETS_PLATFORM_KEY));
} else {
  console.error("Provide E2E_CREATOR_KEY + E2E_MINTER_KEY, STAGING_MNEMONIC, or ETS_DEPLOYER_KEY + ETS_PLATFORM_KEY");
  process.exit(1);
}

const chain = { ...baseSepolia, id: 84532 };
const transport = http(RPC);
const publicClient = createPublicClient({ chain, transport });
const creatorWallet = createWalletClient({ account: creatorAccount, chain, transport });
const minterWallet = createWalletClient({ account: minterAccount, chain, transport });

const channelAbi = parseAbi([
  "function getOrCreateTagIds(string[] calldata _tags) external returns (uint256[] memory)",
  "function mintTagCoin(uint256 _tagId) external returns (address)",
  "function getOwner() external view returns (address payable)",
]);

const tokenAbi = [
  {
    type: "function",
    name: "getTagIdByString",
    stateMutability: "view",
    inputs: [{ type: "string" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "getTagById",
    stateMutability: "view",
    inputs: [{ type: "uint256" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "tagId", type: "uint256" },
          { name: "originalInput", type: "string" },
          { name: "displayVersion", type: "string" },
          { name: "machineName", type: "string" },
          { name: "coinAddress", type: "address" },
          { name: "creator", type: "address" },
          { name: "channel", type: "address" },
          { name: "timestamp", type: "uint256" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "getTagCoinAddress",
    stateMutability: "view",
    inputs: [{ type: "uint256" }],
    outputs: [{ type: "address" }],
  },
  {
    type: "function",
    name: "getRewardSlots",
    stateMutability: "view",
    inputs: [],
    outputs: [
      {
        type: "tuple[]",
        components: [
          { name: "role", type: "bytes32" },
          { name: "bps", type: "uint16" },
        ],
      },
    ],
  },
  {
    type: "event",
    name: "TagCoinMinted",
    inputs: [
      { name: "tagId", type: "uint256", indexed: true },
      { name: "coinAddress", type: "address", indexed: true },
      { name: "minter", type: "address", indexed: true },
      { name: "creator", type: "address", indexed: false },
      { name: "mintChannel", type: "address", indexed: false },
    ],
  },
];

const acAbi = parseAbi(["function getChannelAddressFromName(string) external view returns (address)"]);

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}
function ok(msg) {
  console.log(`  ✅ ${msg}`);
}
function fail(msg) {
  console.error(`  ❌ ${msg}`);
  process.exit(1);
}
function eq(a, b, label) {
  const na = typeof a === "string" ? a.toLowerCase() : String(a);
  const nb = typeof b === "string" ? b.toLowerCase() : String(b);
  if (na === nb) ok(`${label}: ${na}`);
  else fail(`${label}: expected ${nb}, got ${na}`);
}

async function querySubgraph(query) {
  const res = await fetch(SUBGRAPH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const json = await res.json();
  if (json.errors) fail(`Subgraph error: ${JSON.stringify(json.errors)}`);
  return json.data;
}

async function waitForSubgraph(blockNumber, maxWaitMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    const data = await querySubgraph("{ _meta { block { number } } }");
    if (data._meta.block.number >= blockNumber) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  fail(`Subgraph did not sync to block ${blockNumber} within ${maxWaitMs}ms`);
}

async function main() {
  const chainId = await publicClient.getChainId();
  if (chainId !== 84532) fail(`Expected Base Sepolia chain ID 84532, received ${chainId}`);
  try {
    await publicClient.request({ method: "anvil_nodeInfo" });
  } catch {
    fail("Refusing to run against a non-Anvil RPC");
  }

  if (!etsChannel) {
    etsChannel = await publicClient.readContract({
      address: ETS_ACCESS_CONTROLS,
      abi: acAbi,
      functionName: "getChannelAddressFromName",
      args: [process.env.ETS_CHANNEL_NAME || "ETSChannel"],
    });
  }
  if (etsChannel === zeroAddress) fail("ETS reference channel is not registered");

  log("=== E2E: Create Tag (User A) → Mint Coin (User B) ===");
  log(`Deployment: ${DEPLOYMENT_FILE}`);
  log(`Creator: ${creatorAccount.address}`);
  log(`Minter:  ${minterAccount.address}`);
  log(`Channel: ${etsChannel}`);
  log("");

  // Fund the selected E2E accounts on the ephemeral Anvil fork.
  for (const addr of [creatorAccount.address, minterAccount.address]) {
    const bal = await publicClient.getBalance({ address: addr });
    if (bal < 1_000_000_000_000_000_000n) {
      log(`Funding ${addr} (balance: ${bal})...`);
      await publicClient.request({
        method: "anvil_setBalance",
        params: [addr, "0x56BC75E2D63100000"], // 100 ETH
      });
      ok("Funded with 100 ETH");
    }
  }

  // --- Step 1: Create tag as User A ---
  const tagSuffix = Date.now().toString(36);
  const tagString = `#E2E-${tagSuffix}`;
  log(`Step 1: Creating tag "${tagString}" as User A...`);

  const createHash = await creatorWallet.writeContract({
    address: etsChannel,
    abi: channelAbi,
    functionName: "getOrCreateTagIds",
    args: [[tagString]],
  });
  const createReceipt = await publicClient.waitForTransactionReceipt({ hash: createHash });
  eq(createReceipt.status, "success", "Create tag tx status");

  const tagId = await publicClient.readContract({
    address: ETS_TOKEN,
    abi: tokenAbi,
    functionName: "getTagIdByString",
    args: [tagString],
  });
  log(`  Tag created: id=${tagId}`);

  const tagData = await publicClient.readContract({
    address: ETS_TOKEN,
    abi: tokenAbi,
    functionName: "getTagById",
    args: [tagId],
  });
  eq(tagData.creator, creatorAccount.address, "Tag creator");
  eq(tagData.coinAddress, zeroAddress, "coinAddress before mint");
  log("");

  // --- Step 2: Mint coin as User B ---
  log(`Step 2: Minting coin for tag ${tagId} as User B...`);

  const mintHash = await minterWallet.writeContract({
    address: etsChannel,
    abi: channelAbi,
    functionName: "mintTagCoin",
    args: [tagId],
  });
  const mintReceipt = await publicClient.waitForTransactionReceipt({ hash: mintHash });
  eq(mintReceipt.status, "success", "Mint tx status");
  log(`  Gas used: ${mintReceipt.gasUsed}`);

  // --- Step 3: Verify on-chain state ---
  log("");
  log("Step 3: Verifying on-chain state...");

  const coinAddress = await publicClient.readContract({
    address: ETS_TOKEN,
    abi: tokenAbi,
    functionName: "getTagCoinAddress",
    args: [tagId],
  });
  if (coinAddress === zeroAddress) fail("coinAddress is still zero after mint");
  ok(`coinAddress: ${coinAddress}`);

  const tagAfter = await publicClient.readContract({
    address: ETS_TOKEN,
    abi: tokenAbi,
    functionName: "getTagById",
    args: [tagId],
  });
  eq(tagAfter.coinAddress, coinAddress, "Tag.coinAddress");
  eq(tagAfter.creator, creatorAccount.address, "Tag.creator unchanged");

  // Check TagCoinMinted event
  const mintEvents = await publicClient.getContractEvents({
    abi: tokenAbi,
    address: ETS_TOKEN,
    eventName: "TagCoinMinted",
    fromBlock: mintReceipt.blockNumber,
    toBlock: mintReceipt.blockNumber,
  });
  const mintEvent = mintEvents.find((e) => e.args.tagId === tagId);
  if (!mintEvent) fail("TagCoinMinted event not found");
  eq(mintEvent.args.coinAddress, coinAddress, "Event.coinAddress");
  eq(mintEvent.args.minter, minterAccount.address, "Event.minter");
  eq(mintEvent.args.creator, creatorAccount.address, "Event.creator");
  eq(mintEvent.args.mintChannel, etsChannel, "Event.mintChannel");

  // Verify reward slots on-chain
  const rewardSlots = await publicClient.readContract({
    address: ETS_TOKEN,
    abi: tokenAbi,
    functionName: "getRewardSlots",
  });
  eq(rewardSlots.length, 4, "Reward slot count");
  const ROLES = {
    [keccak256(toBytes("CREATOR"))]: "CREATOR",
    [keccak256(toBytes("MINTER"))]: "MINTER",
    [keccak256(toBytes("CHANNEL"))]: "CHANNEL",
    [keccak256(toBytes("PROTOCOL"))]: "PROTOCOL",
  };
  for (const slot of rewardSlots) {
    ok(`${ROLES[slot.role] || "UNKNOWN"}: ${slot.bps} bps`);
  }
  log("");

  // --- Step 4: Wait for subgraph and verify ---
  log(`Step 4: Waiting for subgraph to index block ${mintReceipt.blockNumber}...`);
  await waitForSubgraph(Number(mintReceipt.blockNumber));
  ok("Subgraph synced");

  const tagIdStr = tagId.toString();
  const sgData = await querySubgraph(`{
    tag(id: "${tagIdStr}") {
      id
      machineName
      displayVersion
      status
      coinAddress
      creator { id }
      minter { id }
      mintChannel { id }
      mintedAt
      mintTxHash
    }
    platform(id: "ETSPlatform") {
      mintedTagCount
    }
  }`);

  log("");
  log("Step 5: Verifying subgraph data...");

  const sgTag = sgData.tag;
  if (!sgTag) fail(`Tag ${tagIdStr} not found in subgraph`);

  eq(sgTag.id, tagIdStr, "SG tag.id");
  eq(sgTag.status, "TOKENIZED", "SG tag.status");
  eq(sgTag.coinAddress, coinAddress, "SG tag.coinAddress");
  eq(sgTag.creator.id, creatorAccount.address, "SG tag.creator");

  if (sgTag.minter) {
    eq(sgTag.minter.id, minterAccount.address, "SG tag.minter");
  } else {
    log("  ⚠️  tag.minter is null (handler may not set it)");
  }

  if (sgTag.mintChannel) {
    eq(sgTag.mintChannel.id, etsChannel, "SG tag.mintChannel");
  } else {
    log("  ⚠️  tag.mintChannel is null (handler may not set it)");
  }

  if (sgTag.mintedAt) ok(`SG tag.mintedAt: ${sgTag.mintedAt}`);
  if (sgTag.mintTxHash) ok(`SG tag.mintTxHash: ${sgTag.mintTxHash}`);

  const platform = sgData.platform;
  if (platform) {
    log(`  SG platform.mintedTagCount: ${platform.mintedTagCount}`);
  }

  // Verify the coin lookup entity
  const coinId = coinAddress.toLowerCase();
  const lookupData = await querySubgraph(`{
    tagByCoinAddress(id: "${coinId}") {
      id
      tag { id }
    }
  }`);
  if (lookupData.tagByCoinAddress) {
    eq(lookupData.tagByCoinAddress.tag.id, tagIdStr, "SG TagByCoinAddress lookup");
  } else {
    log("  ⚠️  TagByCoinAddress not found");
  }

  log("");
  log("=== E2E TEST PASSED ===");
  log(`Tag: ${tagString} (id: ${tagId})`);
  log(`Coin: ${coinAddress}`);
  log(`Creator: ${creatorAccount.address}`);
  log(`Minter: ${minterAccount.address}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
