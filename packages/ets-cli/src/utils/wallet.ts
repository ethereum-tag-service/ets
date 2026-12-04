import chalk from "chalk";
import {
  http,
  type Account,
  type Chain,
  type PublicClient,
  type Transport,
  type WalletClient,
  createPublicClient,
  createWalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { getNetwork } from "./network.js";

// Wallet client with chain and account guaranteed (created via privateKeyToAccount)
export type ConfiguredWalletClient = WalletClient<Transport, Chain, Account>;

// Cache clients per network to avoid recreating them while supporting multiple networks
const walletClients = new Map<string, ConfiguredWalletClient>();
const publicClients = new Map<string, PublicClient>();

export async function getWalletClient(network: string): Promise<ConfiguredWalletClient> {
  if (walletClients.has(network)) return walletClients.get(network)!;

  const chain = await getNetwork(network);
  const transport = http(chain.rpcUrl);

  // Get account from private key
  const privateKey = process.env.PRIVATE_KEY;
  if (!privateKey) {
    throw new Error(
      "PRIVATE_KEY is required for this command. Set it in .env or pass inline:\n" +
        '  PRIVATE_KEY="0x..." pnpm ets <command>',
    );
  }

  const formattedKey = privateKey.startsWith("0x")
    ? (privateKey as `0x${string}`)
    : (`0x${privateKey}` as `0x${string}`);

  const account = privateKeyToAccount(formattedKey);

  const client = createWalletClient({
    account,
    chain: chain.viemChain,
    transport,
  });

  walletClients.set(network, client);

  if (process.env.DEBUG === "true") {
    console.log(chalk.gray(`Wallet address: ${account.address}`));
  }

  return client;
}

export async function getPublicClient(network: string): Promise<PublicClient> {
  if (publicClients.has(network)) return publicClients.get(network)!;

  const chain = await getNetwork(network);
  const transport = http(chain.rpcUrl);

  const client = createPublicClient({
    chain: chain.viemChain,
    transport,
  });

  publicClients.set(network, client);

  return client;
}

export async function getAccount(network: string): Promise<string> {
  const wallet = await getWalletClient(network);
  return wallet.account.address;
}
