#!/usr/bin/env tsx
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { http, createPublicClient, createWalletClient, parseEther, zeroAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { getClankerAddresses } from "../../config/clanker.js";
import { deployments } from "../../src/deployments.js";

const DEVBUY_ETH_AMOUNT = parseEther("0.001");

const ERC20_BALANCE_ABI = [
  { type: "function", name: "balanceOf", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

const ETS_ACCESS_CONTROLS_ABI = [
  {
    type: "function",
    name: "getChannelAddressFromName",
    inputs: [{ type: "string", name: "_name" }],
    outputs: [{ type: "address" }],
    stateMutability: "view",
  },
] as const;

const ETS_CHANNEL_ABI = [
  {
    type: "function",
    name: "getOrCreateTagIds",
    inputs: [{ type: "string[]", name: "_tags" }],
    outputs: [{ type: "uint256[]", name: "_tagIds" }],
    stateMutability: "payable",
  },
  {
    type: "function",
    name: "mintTagCoin",
    inputs: [{ type: "uint256", name: "_tagId" }],
    outputs: [],
    stateMutability: "payable",
  },
  {
    type: "function",
    name: "createAndMintTagCoin",
    inputs: [{ type: "string", name: "_tag" }],
    outputs: [],
    stateMutability: "payable",
  },
] as const;

const ETS_TOKEN_ABI = [
  {
    type: "function",
    name: "getClankerDevBuyExtension",
    inputs: [],
    outputs: [{ type: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "setClankerDevBuyExtension",
    inputs: [{ type: "address", name: "_extension" }],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "getTagIdByString",
    inputs: [{ type: "string", name: "_tag" }],
    outputs: [{ type: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "getTagCoinAddress",
    inputs: [{ type: "uint256", name: "_tagId" }],
    outputs: [{ type: "address" }],
    stateMutability: "view",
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

function loadEnv(): void {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const contractsDir = path.resolve(__dirname, "../..");
  const rootDir = path.resolve(contractsDir, "../..");
  for (const envFile of [".env.local", ".env"]) {
    const envPath = path.join(rootDir, envFile);
    if (!fs.existsSync(envPath)) continue;
    const content = fs.readFileSync(envPath, "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx > 0) {
        const key = trimmed.slice(0, eqIdx).trim();
        const value = trimmed
          .slice(eqIdx + 1)
          .trim()
          .replace(/^["']|["']$/g, "");
        if (!process.env[key]) process.env[key] = value;
      }
    }
  }
}

async function main() {
  loadEnv();
  const deployerKey = process.env.ETS_DEPLOYER_KEY;
  if (!deployerKey) {
    throw new Error("ETS_DEPLOYER_KEY is not set in the environment");
  }

  const normalizedKey = deployerKey.startsWith("0x") ? deployerKey : `0x${deployerKey}`;
  const account = privateKeyToAccount(normalizedKey as `0x${string}`);

  const isFork = process.argv.includes("--fork");
  const rpcUrl = process.env.RPC_URL || (isFork ? "http://127.0.0.1:8545" : "https://sepolia.base.org");

  const publicClient = createPublicClient({
    chain: baseSepolia,
    transport: http(rpcUrl),
  });

  const walletClient = createWalletClient({
    chain: baseSepolia,
    transport: http(rpcUrl),
    account,
  });

  const deployment = deployments.baseSepolia;
  if (!deployment) throw new Error("Missing baseSepolia deployment in deployments.ts");

  const accessControlsAddress = deployment.contracts.accessControls;
  const tokenAddress = deployment.contracts.token;
  if (!accessControlsAddress || !tokenAddress) {
    throw new Error("Missing accessControls or token address for baseSepolia");
  }

  const accessControls = {
    address: accessControlsAddress,
    abi: ETS_ACCESS_CONTROLS_ABI,
  } as const;

  const token = {
    address: tokenAddress,
    abi: ETS_TOKEN_ABI,
  } as const;

  const clanker = getClankerAddresses("baseSepolia");
  const devBuyExtension = clanker.devBuyExtension;

  const channelAddress = (await publicClient.readContract({
    ...accessControls,
    functionName: "getChannelAddressFromName",
    args: ["ETSChannel"],
  })) as `0x${string}`;

  if (channelAddress === zeroAddress) {
    throw new Error("Default ETSChannel not found on baseSepolia");
  }

  const channel = {
    address: channelAddress,
    abi: ETS_CHANNEL_ABI,
  } as const;

  log(`Account: ${account.address}`);
  log(`RPC: ${rpcUrl}`);
  log(`ETSChannel: ${channelAddress}`);
  log(`ETSToken: ${tokenAddress}`);

  const currentDevBuy = (await publicClient.readContract({
    ...token,
    functionName: "getClankerDevBuyExtension",
  })) as `0x${string}`;

  if (currentDevBuy.toLowerCase() !== devBuyExtension.toLowerCase()) {
    log("Updating DevBuy extension config...");
    const setHash = await walletClient.writeContract({
      ...token,
      functionName: "setClankerDevBuyExtension",
      args: [devBuyExtension],
    });
    const setReceipt = await publicClient.waitForTransactionReceipt({ hash: setHash });
    log(`ClankerDevBuyExtensionSet tx: ${setReceipt.transactionHash}`);
  }

  async function getTagId(tagString: string): Promise<bigint> {
    return (await publicClient.readContract({
      ...token,
      functionName: "getTagIdByString",
      args: [tagString],
    })) as bigint;
  }

  async function getCoinAddress(tagId: bigint): Promise<`0x${string}`> {
    return (await publicClient.readContract({
      ...token,
      functionName: "getTagCoinAddress",
      args: [tagId],
    })) as `0x${string}`;
  }

  async function logMintEvents(label: string, receipt: any, tagId: bigint) {
    log(`[${label}] tx: ${receipt.transactionHash}`);
    log(`[${label}] status: ${receipt.status}`);
    log(`[${label}] gas used: ${receipt.gasUsed?.toString?.() ?? receipt.gasUsed}`);
    log(`[${label}] block: ${receipt.blockNumber}`);

    const coinAddress = await getCoinAddress(tagId);
    log(`[${label}] coinAddress: ${coinAddress}`);

    const mintEvents = await publicClient.getContractEvents({
      abi: ETS_TOKEN_ABI,
      address: tokenAddress,
      fromBlock: receipt.blockNumber,
      toBlock: receipt.blockNumber,
    });
    const mintEvent = mintEvents.find(
      (event) => event.eventName === "TagCoinMinted" && (event.args as any)?.tagId === tagId,
    );
    log(`[${label}] TagCoinMinted:`, mintEvent?.args);

    const tokenCreatedEvents = await publicClient.getContractEvents({
      abi: CLANKER_TOKEN_CREATED_ABI,
      address: clanker.factory,
      fromBlock: receipt.blockNumber,
      toBlock: receipt.blockNumber,
    });
    const tokenCreated = tokenCreatedEvents.find(
      (event) => (event.args as any)?.tokenAddress?.toLowerCase?.() === coinAddress.toLowerCase(),
    );
    log(`[${label}] TokenCreated:`, tokenCreated?.args);

    const devBuyLogs = await publicClient.getLogs({
      address: devBuyExtension,
      fromBlock: receipt.blockNumber,
      toBlock: receipt.blockNumber,
    });
    log(`[${label}] DevBuy logs:`, devBuyLogs);

    const minterBalance = (await publicClient.readContract({
      address: coinAddress,
      abi: ERC20_BALANCE_ABI,
      functionName: "balanceOf",
      args: [account.address],
    })) as bigint;
    log(`[${label}] minter balance: ${minterBalance}`);
  }

  async function mintTagCoinFlow(tagString: string, value: bigint) {
    const createHash = await walletClient.writeContract({
      ...channel,
      functionName: "getOrCreateTagIds",
      args: [[tagString]],
    });
    await publicClient.waitForTransactionReceipt({ hash: createHash });

    const tagId = await getTagId(tagString);
    log(`[mintTagCoin] tagId: ${tagId}`);

    const mintHash = await walletClient.writeContract({
      ...channel,
      functionName: "mintTagCoin",
      args: [tagId],
      value,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: mintHash });
    await logMintEvents(`mintTagCoin:${tagString}`, receipt, tagId);
  }

  async function createAndMintFlow(tagString: string, value: bigint) {
    const mintHash = await walletClient.writeContract({
      ...channel,
      functionName: "createAndMintTagCoin",
      args: [tagString],
      value,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: mintHash });
    const tagId = await getTagId(tagString);
    log(`[createAndMint] tagId: ${tagId}`);
    await logMintEvents(`createAndMint:${tagString}`, receipt, tagId);
  }

  if (isFork) {
    log("Running fork validation flows...");
    const tagSuffix = Date.now().toString(36);
    await mintTagCoinFlow(`#E2E-FORK-MINT-${tagSuffix}-A`, 0n);
    await mintTagCoinFlow(`#E2E-FORK-MINT-${tagSuffix}-B`, DEVBUY_ETH_AMOUNT);
    await createAndMintFlow(`#E2E-FORK-CREATE-${tagSuffix}-A`, 0n);
    await createAndMintFlow(`#E2E-FORK-CREATE-${tagSuffix}-B`, DEVBUY_ETH_AMOUNT);
    return;
  }

  const tagSuffix = Date.now().toString(36);
  const tagString = `#E2E-LIVE-${tagSuffix}`;

  log(`Minting live createAndMintTagCoin for ${tagString}...`);
  await createAndMintFlow(tagString, DEVBUY_ETH_AMOUNT);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
