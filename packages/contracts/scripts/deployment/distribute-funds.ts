#!/usr/bin/env tsx
import { http, type Hex, createPublicClient, createWalletClient, formatEther, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";

/**
 * Script to distribute ETH equally among operational PK accounts
 * Takes the balance from ETSAdmin and divides it among ETSAdmin and ETSPlatform
 *
 * Usage:
 *   npx tsx scripts/deployment/distribute-funds.ts                  # Base Mainnet (default)
 *   npx tsx scripts/deployment/distribute-funds.ts --network sepolia # Base Sepolia
 *
 * Requires:
 * - ETS_DEPLOYER_KEY and ETS_PLATFORM_KEY environment variables
 * - RPC endpoint (via env vars or --rpc flag)
 */

const normalizeKey = (key: string): Hex => (key.startsWith("0x") ? (key as Hex) : (`0x${key}` as Hex));

async function main() {
  console.log("\n💰 ETH Distribution Script");
  console.log("=====================================\n");

  const args = process.argv.slice(2);
  const networkFlag = args.indexOf("--network");
  const networkArg = networkFlag >= 0 ? args[networkFlag + 1] : undefined;
  const isSepolia = networkArg === "sepolia" || networkArg === "baseSepolia";
  const chain = isSepolia ? baseSepolia : base;

  const rpcFlag = args.indexOf("--rpc");
  const rpcArg = rpcFlag >= 0 ? args[rpcFlag + 1] : undefined;

  const deployerKey = process.env.ETS_DEPLOYER_KEY;
  const platformKey = process.env.ETS_PLATFORM_KEY;

  if (!deployerKey || !platformKey) {
    throw new Error("ETS_DEPLOYER_KEY and ETS_PLATFORM_KEY must be set");
  }

  let rpcUrl: string;
  if (rpcArg) {
    rpcUrl = rpcArg;
  } else if (isSepolia) {
    rpcUrl =
      process.env.BASE_SEPOLIA_RPC_URL ||
      (process.env.ALCHEMY_API_KEY ? `https://base-sepolia.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}` : "");
  } else {
    rpcUrl =
      process.env.PRODUCTION_RPC_URL ||
      (process.env.INFURA_API_KEY ? `https://base-mainnet.infura.io/v3/${process.env.INFURA_API_KEY}` : "");
  }

  if (!rpcUrl) {
    throw new Error(
      isSepolia
        ? "Set BASE_SEPOLIA_RPC_URL or ALCHEMY_API_KEY, or use --rpc <url>"
        : "Set PRODUCTION_RPC_URL or INFURA_API_KEY, or use --rpc <url>",
    );
  }

  console.log(`Network: ${chain.name} (${chain.id})`);
  console.log(`RPC: ${rpcUrl}`);

  const accounts = [privateKeyToAccount(normalizeKey(deployerKey)), privateKeyToAccount(normalizeKey(platformKey))];

  const publicClient = createPublicClient({
    chain,
    transport: http(rpcUrl),
  });

  const walletClient = createWalletClient({
    chain,
    transport: http(rpcUrl),
    account: accounts[0],
  });

  const accountNames = ["ETSAdmin", "ETSPlatform"];

  console.log("\n📊 Current Balances:");
  console.log("-------------------");

  const balances: bigint[] = [];
  for (let i = 0; i < accounts.length; i++) {
    const balance = await publicClient.getBalance({ address: accounts[i].address });
    balances.push(balance);
    console.log(`Position ${i} (${accountNames[i]}): ${accounts[i].address}`);
    console.log(`  Balance: ${formatEther(balance)} ETH`);
  }

  const totalBalance = balances[0];
  console.log(`\n💼 Total to distribute: ${formatEther(totalBalance)} ETH`);

  const gasReserve = parseEther("0.003");
  if (totalBalance <= gasReserve) {
    console.log("❌ Insufficient balance to cover gas fees (need at least 0.003 ETH)");
    process.exit(1);
  }

  const distributableAmount = totalBalance - gasReserve;
  const amountPerAccount = distributableAmount / 2n;

  console.log("\n📈 Distribution Plan:");
  console.log(`  Gas reserve: ${formatEther(gasReserve)} ETH`);
  console.log(`  Distributable: ${formatEther(distributableAmount)} ETH`);
  console.log(`  Per account: ${formatEther(amountPerAccount)} ETH`);

  console.log(`\n⚠️  This will send transactions on ${chain.name}!`);
  console.log("Press Ctrl+C to cancel, or wait 5 seconds to continue...");
  await new Promise((resolve) => setTimeout(resolve, 5000));

  console.log("\n🚀 Starting distribution...\n");

  const failures: string[] = [];
  for (let i = 1; i < accounts.length; i++) {
    try {
      console.log(`Sending ${formatEther(amountPerAccount)} ETH to ${accountNames[i]}...`);

      const hash = await walletClient.sendTransaction({
        to: accounts[i].address,
        value: amountPerAccount,
      });

      console.log(`  ✅ Transaction sent: ${hash}`);

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      console.log(`  ✅ Confirmed in block ${receipt.blockNumber}`);
    } catch (error) {
      console.error(`  ❌ Failed to send to ${accountNames[i]}:`, error);
      failures.push(accountNames[i]);
    }
  }

  console.log("\n📊 Final Balances:");
  console.log("-----------------");

  for (let i = 0; i < accounts.length; i++) {
    const balance = await publicClient.getBalance({ address: accounts[i].address });
    console.log(`Position ${i} (${accountNames[i]}): ${formatEther(balance)} ETH`);
  }

  if (failures.length > 0) {
    console.error(`\n❌ Distribution incomplete — failed transfers: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n✅ Distribution complete!");
}

main().catch((error) => {
  console.error("Error:", error);
  process.exit(1);
});
