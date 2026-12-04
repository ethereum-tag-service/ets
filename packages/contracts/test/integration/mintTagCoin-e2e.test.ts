import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { network } from "hardhat";
import { type Address, type Hex, keccak256, parseEther, toBytes, zeroAddress } from "viem";
import { type ClankerChain, getClankerAddresses } from "../../config/clanker.js";
import ETSTokenMintUpgradeModule from "../../ignition/modules/ETSTokenMintUpgrade.js";
import { getTestAccounts } from "../../utils/accounts.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ZERO_BYTES32 = `0x${"0".repeat(64)}` as Hex;
const MAX_GAS_USED = 15_000_000n;
const DEVBUY_ETH_AMOUNT = parseEther("0.001");

const ERC20_METADATA_ABI = [
  { type: "function", name: "name", inputs: [], outputs: [{ type: "string" }], stateMutability: "view" },
  { type: "function", name: "symbol", inputs: [], outputs: [{ type: "string" }], stateMutability: "view" },
  { type: "function", name: "decimals", inputs: [], outputs: [{ type: "uint8" }], stateMutability: "view" },
  { type: "function", name: "totalSupply", inputs: [], outputs: [{ type: "uint256" }], stateMutability: "view" },
  { type: "function", name: "balanceOf", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

const CLANKER_TOKEN_CREATED_ABI = [
  {
    type: "event",
    name: "TokenCreated",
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

function log(message: string, ...rest: unknown[]) {
  const stamp = new Date().toISOString();
  if (rest.length > 0) {
    console.log(`[${stamp}] ${message}`, ...rest);
    return;
  }
  console.log(`[${stamp}] ${message}`);
}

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
    log(`Waiting for ${description} (retry in ${backoffMs}ms)...`);
    await new Promise((resolve) => setTimeout(resolve, backoffMs));
    backoffMs = Math.min(backoffMs * 2, maxWaitMs - (Date.now() - startTime));
  }

  return lastResult!;
}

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

      log(`${description} failed (attempt ${attempt}/${maxRetries}), retrying in ${backoffMs}ms...`);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      backoffMs *= 2;
    }
  }

  throw lastError;
}

function resolveClankerChain(chainId: number): ClankerChain {
  if (chainId === 8453) return "base";
  return "baseSepolia";
}

function resolveDeploymentPath(chainId: number): string | null {
  const hardhatNetwork = process.env.HARDHAT_NETWORK || "";
  const deploymentId = process.env.DEPLOYMENT_ID;

  const forkFolderMap: Record<string, string> = {
    forkBaseSepolia: "fork-baseSepolia",
    forkBase: "fork-base",
  };

  const forkFolder = forkFolderMap[hardhatNetwork];
  const folderName = deploymentId ? `chain-${chainId}-${deploymentId}` : `chain-${chainId}`;

  const candidates = [
    forkFolder ? path.join(__dirname, `../../ignition/deployments/${forkFolder}/deployed_addresses.json`) : null,
    path.join(__dirname, `../../ignition/deployments/${folderName}/deployed_addresses.json`),
    deploymentId ? path.join(__dirname, `../../ignition/deployments/${deploymentId}/deployed_addresses.json`) : null,
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      log(`Using deployment file: ${candidate}`);
      return candidate;
    }
  }

  log(`No deployment found. Checked: ${candidates.join(", ")}`);
  return null;
}

function getAddress(deployed: Record<string, string>, keys: string[], label: string): Address {
  for (const key of keys) {
    const value = deployed[key];
    if (value) {
      return value as Address;
    }
  }
  throw new Error(`Missing ${label}. Tried keys: ${keys.join(", ")}`);
}

function loadDeployedAddresses(deploymentPath: string) {
  const deployed = JSON.parse(fs.readFileSync(deploymentPath, "utf8")) as Record<string, string>;

  return {
    etsAccessControls: getAddress(deployed, ["ETSAccessControls#ETSAccessControlsProxy"], "ETSAccessControls proxy"),
    etsToken: getAddress(deployed, ["ETSToken#ETSTokenProxy", "ETSTokenFork#ETSTokenProxy"], "ETSToken proxy"),
    etsCore: getAddress(deployed, ["ETSCore#ETSCoreProxy", "ETSCoreFork#ETSCoreProxy"], "ETS Core proxy"),
    channelBeacon: getAddress(
      deployed,
      [
        "ETSChannelFactory#ETSChannelBeacon",
        "ETSChannelFactoryFork#ETSChannelBeacon",
        "ETSChannelBeacon#ETSChannelBeacon",
      ],
      "ETSChannel beacon",
    ),
  };
}

async function dumpReceipt(receipt: any) {
  if (!receipt) {
    log("No receipt available to dump.");
    return;
  }
  log(
    "Receipt dump:",
    JSON.stringify(
      {
        status: receipt.status,
        transactionHash: receipt.transactionHash,
        blockNumber: receipt.blockNumber?.toString?.() ?? receipt.blockNumber,
        gasUsed: receipt.gasUsed?.toString?.() ?? receipt.gasUsed,
        effectiveGasPrice: receipt.effectiveGasPrice?.toString?.() ?? receipt.effectiveGasPrice,
        logs: receipt.logs?.length ?? 0,
      },
      null,
      2,
    ),
  );
}

describe("mintTagCoin E2E (fork + real Clanker)", async () => {
  const { ignition, viem } = await network.connect();
  const publicClient = await viem.getPublicClient();
  const chainId = await publicClient.getChainId();
  const hardhatNetwork = process.env.HARDHAT_NETWORK || "";

  if (chainId === 31337) {
    log("Skipping: not running on fork (chainId 31337)");
    return;
  }

  if (!hardhatNetwork.startsWith("fork")) {
    log(`Skipping: requires fork network. HARDHAT_NETWORK=${hardhatNetwork || "<unset>"}`);
    return;
  }

  log(`Running on chain ${chainId} (${hardhatNetwork})`);

  const deploymentPath = resolveDeploymentPath(chainId);
  if (!deploymentPath) {
    log("Run `pnpm deploy:fork:baseSepolia` before executing this test.");
    return;
  }

  const addresses = loadDeployedAddresses(deploymentPath);
  log("Deployment addresses:");
  log(`- ETSAccessControls: ${addresses.etsAccessControls}`);
  log(`- ETSToken proxy: ${addresses.etsToken}`);
  log(`- ETS core proxy: ${addresses.etsCore}`);
  log(`- ETSChannel beacon: ${addresses.channelBeacon}`);

  const clankerChain = resolveClankerChain(chainId);
  const clankerAddresses = getClankerAddresses(clankerChain);
  const clankerConfig = {
    factory: clankerAddresses.factory,
    hook: clankerAddresses.hook,
    pairedToken: clankerAddresses.pairedToken,
    locker: clankerAddresses.locker,
    mevModule: clankerAddresses.mevModule,
  };

  log("Upgrading via ETSTokenMintUpgrade (upgradeToAndCall + initializeV2ClankerConfig)...");
  try {
    await ignition.deploy(ETSTokenMintUpgradeModule, {
      parameters: {
        ETSTokenMintUpgrade: {
          tokenProxyAddress: addresses.etsToken,
          etsProxyAddress: addresses.etsCore,
          channelBeaconAddress: addresses.channelBeacon,
          clankerChain,
          clankerFactory: clankerConfig.factory,
          clankerHook: clankerConfig.hook,
          clankerPairedToken: clankerConfig.pairedToken,
          clankerLocker: clankerConfig.locker,
          clankerMevModule: clankerConfig.mevModule,
          rewardCreatorBps: 2000,
          rewardMinterBps: 2000,
          rewardChannelBps: 2000,
          rewardProtocolBps: 4000,
        },
      },
    });
    log("Upgrade module executed.");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`Upgrade module failed (continuing): ${message}`);
  }

  const wallets = await viem.getWalletClients();
  const accounts = getTestAccounts(wallets);

  const etsAccessControls = await viem.getContractAt("ETSAccessControls", addresses.etsAccessControls);
  const etsToken = await viem.getContractAt("ETSToken", addresses.etsToken);

  const defaultChannelAddress = await etsAccessControls.read.getChannelAddressFromName(["ETSChannel"]);
  if (defaultChannelAddress === zeroAddress) {
    log("Default ETSChannel not found. Run configure-ets.ts before testing.");
    return;
  }

  const etsChannel = await viem.getContractAt("ETSChannel", defaultChannelAddress);

  const defaultAdminRole = await etsAccessControls.read.DEFAULT_ADMIN_ROLE();
  const hasAdmin = await etsAccessControls.read.hasRole([defaultAdminRole, accounts.ETSAdmin.account.address]);
  const adminAccount = hasAdmin ? accounts.ETSAdmin : accounts.ETSPlatform;

  const currentFactory = await etsToken.read.clankerFactory();
  if (currentFactory === zeroAddress || currentFactory.toLowerCase() !== clankerConfig.factory.toLowerCase()) {
    log("Clanker config missing or mismatched; applying setClankerConfig...");
    const configHash = await etsToken.write.setClankerConfig([clankerConfig], {
      account: adminAccount.account,
    });
    const configReceipt = await publicClient.waitForTransactionReceipt({ hash: configHash });
    log(`ClankerConfigSet tx: ${configReceipt.transactionHash}`);
  }

  // Ensure reward slots are configured
  const currentSlots = await etsToken.read.getRewardSlots();
  if (currentSlots.length === 0) {
    log("Reward slots not configured; applying setRewardSlots...");
    const rewardSlots = [
      { role: keccak256(toBytes("CREATOR")), bps: 2000 },
      { role: keccak256(toBytes("MINTER")), bps: 2000 },
      { role: keccak256(toBytes("CHANNEL")), bps: 2000 },
      { role: keccak256(toBytes("PROTOCOL")), bps: 4000 },
    ];
    const slotsHash = await etsToken.write.setRewardSlots([rewardSlots], {
      account: adminAccount.account,
    });
    const slotsReceipt = await publicClient.waitForTransactionReceipt({ hash: slotsHash });
    log(`RewardSlotsSet tx: ${slotsReceipt.transactionHash}`);
  }

  const finalFactory = await etsToken.read.clankerFactory();
  assert.notEqual(finalFactory, zeroAddress, "Clanker factory must be configured");

  log("Clanker config:");
  log(`- factory: ${finalFactory}`);
  log(`- hook: ${await etsToken.read.clankerHook()}`);
  log(`- pairedToken: ${await etsToken.read.clankerPairedToken()}`);
  log(`- locker: ${await etsToken.read.clankerLocker()}`);
  log(`- mevModule: ${await etsToken.read.clankerMevModule()}`);
  const rewardSlots = await etsToken.read.getRewardSlots();
  log(`- rewardSlots: ${rewardSlots.length} roles configured`);

  const devBuyExtension = clankerAddresses.devBuyExtension;
  const currentDevBuy = await etsToken.read.getClankerDevBuyExtension();
  if (currentDevBuy.toLowerCase() !== devBuyExtension.toLowerCase()) {
    log("DevBuy extension mismatch; applying setClankerDevBuyExtension...");
    const devBuyHash = await etsToken.write.setClankerDevBuyExtension([devBuyExtension], {
      account: adminAccount.account,
    });
    const devBuyReceipt = await publicClient.waitForTransactionReceipt({ hash: devBuyHash });
    log(`ClankerDevBuyExtensionSet tx: ${devBuyReceipt.transactionHash}`);
  }

  log(`- devBuyExtension: ${await etsToken.read.getClankerDevBuyExtension()}`);

  async function createTag(tagString: string): Promise<bigint> {
    log(`Creating tag ${tagString}...`);
    const createHash = await retryOperation(
      () => etsChannel.write.getOrCreateTagIds([[tagString]], { account: accounts.User1.account }),
      "create tag",
    );
    await publicClient.waitForTransactionReceipt({ hash: createHash });
    const tagId = await waitForCondition(
      () => etsToken.read.getTagIdByString([tagString]),
      (value) => value > 0n,
      "tag ID",
      20000,
    );
    log(`Tag created: ${tagString} (id: ${tagId})`);
    return tagId;
  }

  async function logMintEvents(params: {
    label: string;
    receipt: any;
    tagId: bigint;
    minter: Address;
    expectDevBuy: boolean;
    verifyMetadata?: boolean;
  }) {
    const { label, receipt, tagId, minter, expectDevBuy, verifyMetadata } = params;

    log(`[${label}] tx: ${receipt.transactionHash}`);
    log(`[${label}] status: ${receipt.status}`);
    log(`[${label}] gas used: ${receipt.gasUsed?.toString?.() ?? receipt.gasUsed}`);
    const mintBlock = await publicClient.getBlock({ blockNumber: receipt.blockNumber });
    log(`[${label}] block: ${receipt.blockNumber} (timestamp: ${mintBlock.timestamp})`);

    if (receipt.status !== "success") {
      await dumpReceipt(receipt);
      assert.fail(`${label} reverted`);
    }

    assert.ok(receipt.gasUsed < MAX_GAS_USED, `${label} gasUsed ${receipt.gasUsed} > ${MAX_GAS_USED}`);

    const coinAddress = await etsToken.read.getTagCoinAddress([tagId]);
    assert.notEqual(coinAddress, zeroAddress, "coinAddress must be set");

    const tag = await etsToken.read.getTagById([tagId]);
    assert.equal(tag.tagId, tagId);
    assert.equal(tag.coinAddress.toLowerCase(), coinAddress.toLowerCase());

    const mintEvents = await publicClient.getContractEvents({
      abi: etsToken.abi,
      address: etsToken.address,
      fromBlock: receipt.blockNumber,
      toBlock: receipt.blockNumber,
    });
    const mintEvent = mintEvents.find(
      (event) => event.eventName === "TagCoinMinted" && (event.args as any)?.tagId === tagId,
    );
    assert.ok(mintEvent, "TagCoinMinted event not found");

    const mintArgs = (mintEvent as any).args;
    log(`[${label}] TagCoinMinted:`, mintArgs);
    assert.equal(mintArgs.coinAddress.toLowerCase(), coinAddress.toLowerCase());
    assert.equal(mintArgs.minter.toLowerCase(), minter.toLowerCase());

    const clankerEvents = await publicClient.getContractEvents({
      abi: CLANKER_TOKEN_CREATED_ABI,
      address: clankerConfig.factory,
      fromBlock: receipt.blockNumber,
      toBlock: receipt.blockNumber,
    });
    const tokenCreated = clankerEvents.find(
      (event) => (event.args as any)?.tokenAddress?.toLowerCase?.() === coinAddress.toLowerCase(),
    );
    assert.ok(tokenCreated, "Clanker TokenCreated event not found");

    const tokenArgs = (tokenCreated as any).args;
    log(`[${label}] TokenCreated:`, tokenArgs);
    assert.equal(tokenArgs.tokenAddress.toLowerCase(), coinAddress.toLowerCase());
    assert.notEqual(tokenArgs.poolId, ZERO_BYTES32);

    const extensions = (tokenArgs.extensions || []) as string[];
    if (expectDevBuy) {
      assert.ok(
        extensions.some((extension) => extension.toLowerCase() === devBuyExtension.toLowerCase()),
        "DevBuy extension missing from TokenCreated",
      );
    }

    const devBuyLogs = await publicClient.getLogs({
      address: devBuyExtension,
      fromBlock: receipt.blockNumber,
      toBlock: receipt.blockNumber,
    });
    log(`[${label}] DevBuy logs:`, devBuyLogs);
    if (expectDevBuy) {
      assert.ok(devBuyLogs.length > 0, "Expected DevBuy logs but found none");
      const minterBalance = await publicClient.readContract({
        address: coinAddress,
        abi: ERC20_METADATA_ABI,
        functionName: "balanceOf",
        args: [minter],
      });
      log(`[${label}] minter balance: ${minterBalance}`);
      assert.ok(minterBalance > 0n, "Minter should receive tokens from DevBuy");
    }

    if (verifyMetadata) {
      const tokenName = await publicClient.readContract({
        address: coinAddress,
        abi: ERC20_METADATA_ABI,
        functionName: "name",
      });
      const tokenSymbol = await publicClient.readContract({
        address: coinAddress,
        abi: ERC20_METADATA_ABI,
        functionName: "symbol",
      });
      const tokenDecimals = await publicClient.readContract({
        address: coinAddress,
        abi: ERC20_METADATA_ABI,
        functionName: "decimals",
      });
      const tokenSupply = await publicClient.readContract({
        address: coinAddress,
        abi: ERC20_METADATA_ABI,
        functionName: "totalSupply",
      });

      const expectedName = `TAG Coin: ${tag.displayVersion}`;
      const expectedSymbol = `$${tag.machineName.replace(/^#/, "").toUpperCase()}`;

      log(`[${label}] ERC-20 metadata:`);
      log(`- name: ${tokenName}`);
      log(`- symbol: ${tokenSymbol}`);
      log(`- decimals: ${tokenDecimals}`);
      log(`- totalSupply: ${tokenSupply}`);

      assert.equal(tokenName, expectedName);
      assert.equal(tokenSymbol, expectedSymbol);
      assert.equal(tokenDecimals, 18);
      assert.equal(tokenSupply, 100_000_000_000n * 10n ** 18n);
    }

    return { coinAddress };
  }

  async function mintTagCoinFlow(
    tagString: string,
    minter: { account: { address: Address } },
    value: bigint,
    expectDevBuy: boolean,
    verifyMetadata = false,
  ) {
    const tagId = await createTag(tagString);
    const mintHash = await retryOperation(
      () =>
        etsChannel.write.mintTagCoin([tagId], {
          account: minter.account,
          value,
        }),
      "mintTagCoin",
    );
    const receipt = await publicClient.waitForTransactionReceipt({ hash: mintHash });
    await logMintEvents({
      label: `mintTagCoin:${tagString}`,
      receipt,
      tagId,
      minter: minter.account.address,
      expectDevBuy,
      verifyMetadata,
    });
  }

  async function createAndMintFlow(
    tagString: string,
    minter: { account: { address: Address } },
    value: bigint,
    expectDevBuy: boolean,
  ) {
    const mintHash = await retryOperation(
      () =>
        etsChannel.write.createAndMintTagCoin([tagString], {
          account: minter.account,
          value,
        }),
      "createAndMintTagCoin",
    );
    const receipt = await publicClient.waitForTransactionReceipt({ hash: mintHash });
    const tagId = await waitForCondition(
      () => etsToken.read.getTagIdByString([tagString]),
      (value) => value > 0n,
      "tag ID (createAndMintTagCoin)",
      20000,
    );
    await logMintEvents({
      label: `createAndMint:${tagString}`,
      receipt,
      tagId,
      minter: minter.account.address,
      expectDevBuy,
    });
  }

  const tagSuffix = Date.now().toString(36);

  await mintTagCoinFlow(`#E2E-MINT-${tagSuffix}-A`, accounts.User2, 0n, false, true);
  await mintTagCoinFlow(`#E2E-MINT-${tagSuffix}-B`, accounts.User2, DEVBUY_ETH_AMOUNT, true);
  await createAndMintFlow(`#E2E-CREATE-${tagSuffix}-A`, accounts.User3, 0n, false);
  await createAndMintFlow(`#E2E-CREATE-${tagSuffix}-B`, accounts.User3, DEVBUY_ETH_AMOUNT, true);

  log("E2E mint + DevBuy flows complete.");
});
