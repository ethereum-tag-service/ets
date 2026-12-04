import chalk from "chalk";
import type { Command } from "commander";
import ora from "ora";
import { http, createPublicClient, createWalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { prepareLocalAuthorizedAction } from "../core/channelApi.js";
import { isContractError } from "../utils/contractErrors.js";
import { getContractAddress, getNetwork } from "../utils/network.js";

// Hardhat default accounts for test data seeding
const TEST_PRIVATE_KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", // account0
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", // account1 (Platform)
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a", // account2
  "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e", // account6
] as const;

function getRandomWords(count = 1): string[] {
  const words = [
    "blockchain",
    "ethereum",
    "bitcoin",
    "defi",
    "web3",
    "nft",
    "dao",
    "protocol",
    "layer2",
    "zk",
    "rollup",
    "bridge",
    "swap",
    "yield",
    "vault",
    "stake",
    "governance",
    "token",
    "coin",
    "metaverse",
    "gamefi",
    "socialfi",
    "rwa",
    "oracle",
    "dex",
    "cex",
    "wallet",
    "security",
    "audit",
    "hack",
  ];
  const selected: string[] = [];
  for (let i = 0; i < count; i++) {
    selected.push(words[Math.floor(Math.random() * words.length)]);
  }
  return selected;
}

function getTestUrls(count: number): string[] {
  const urls = [
    "https://ethereum.org",
    "https://bitcoin.org",
    "https://uniswap.org",
    "https://aave.com",
    "https://compound.finance",
    "https://makerdao.com",
    "https://curve.fi",
    "https://yearn.finance",
    "https://sushi.com",
    "https://balancer.fi",
    "https://synthetix.io",
    "https://1inch.io",
  ];
  const result: string[] = [];
  for (let i = 0; i < count; i++) {
    result.push(i < urls.length ? urls[i] : `https://picsum.photos/800/600?random=${Math.floor(Math.random() * 1000)}`);
  }
  return result;
}

function wait(seconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, seconds * 1000));
}

/**
 * Create a wallet client for a specific test account on a given network.
 */
function createTestWalletClient(network: string, keyIndex: number) {
  const networkConfig = getNetwork(network);
  const account = privateKeyToAccount(TEST_PRIVATE_KEYS[keyIndex % TEST_PRIVATE_KEYS.length]);
  return createWalletClient({
    account,
    chain: networkConfig.viemChain,
    transport: http(networkConfig.rpcUrl),
  });
}

function createTestPublicClient(network: string) {
  const networkConfig = getNetwork(network);
  return createPublicClient({
    chain: networkConfig.viemChain,
    transport: http(networkConfig.rpcUrl),
  });
}

function createTestWriteContext(network: string, keyIndex: number) {
  const networkConfig = getNetwork(network);
  const walletClient = createTestWalletClient(network, keyIndex);

  return {
    network,
    chainId: networkConfig.chainId,
    chainName: networkConfig.name,
    chain: networkConfig.viemChain,
    rpcUrl: networkConfig.rpcUrl,
    publicClient: createTestPublicClient(network),
    walletClient,
    account: walletClient.account.address,
    contracts: {
      accessControls: getContractAddress(network, "accessControls"),
      token: getContractAddress(network, "token"),
      target: getContractAddress(network, "target"),
      core: getContractAddress(network, "core"),
      channelFactory: getContractAddress(network, "channelFactory"),
    },
    explorer: null,
    subgraphUrl: null,
    deploymentBlock: networkConfig.deploymentBlock ?? 0n,
    debug: false,
  } as const;
}

async function applyImplicitSelfRecord({
  network,
  channelName,
  targetURI,
  tagStrings,
  walletKeyIndex,
}: {
  network: string;
  channelName: string;
  targetURI: string;
  tagStrings: string[];
  walletKeyIndex: number;
}) {
  const ctx = createTestWriteContext(network, walletKeyIndex);
  const prepared = await prepareLocalAuthorizedAction({
    ctx: ctx as never,
    channelName,
    action: "applyTags",
    targetURI,
    tagStrings,
    recordType: "bookmark",
    targetDataVersion: 0,
    targetData: "0x",
    attributionMode: "implicit-self",
    deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
    maxTotalFeeWei: null,
  });

  if (prepared.quote.totalFeeWei > prepared.channelBalanceWei) {
    const depositHash = await createTestWalletClient(network, 1).writeContract({
      address: prepared.channelAddress,
      abi: (await import("@ethereum-tag-service/contracts/abis")).ETSChannelABI,
      functionName: "deposit",
      args: [],
      value: prepared.quote.totalFeeWei - prepared.channelBalanceWei,
    });
    const depositReceipt = await ctx.publicClient.waitForTransactionReceipt({ hash: depositHash });
    if (depositReceipt.status !== "success") {
      throw new Error(`Channel deposit reverted (tx: ${depositHash})`);
    }
  }

  const hash = await ctx.walletClient.writeContract({
    address: prepared.channelAddress,
    abi: (await import("@ethereum-tag-service/contracts/abis")).ETSChannelABI,
    functionName: "applyTags",
    args: [prepared.requestArgs, prepared.payloadArgs, prepared.authArgs],
  });
  const applyReceipt = await ctx.publicClient.waitForTransactionReceipt({ hash });
  if (applyReceipt.status !== "success") {
    throw new Error(`applyTags reverted (tx: ${hash})`);
  }
}

export function setupTestDataCommands(program: Command) {
  const testdata = program.command("testdata").description("Generate test data for ETS");
  testdata.action(() => {
    testdata.outputHelp();
  });

  testdata
    .command("all")
    .description("Create a complete set of test data")
    .option("--tags <number>", "Number of tags to create", "10")
    .option("--targets <number>", "Number of targets to create", "5")
    .option("--records <number>", "Number of tagging records to create", "10")
    .option("--channels <number>", "Number of channels to create", "2")
    .action(async (_options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Creating test data...").start();
      const publicClient = createTestPublicClient(options.network);

      try {
        const factoryAddress = getContractAddress(options.network, "channelFactory");
        const accessControlsAddress = getContractAddress(options.network, "accessControls");
        const { ETSChannelFactoryABI, ETSAccessControlsABI, ETSChannelABI } = await import(
          "@ethereum-tag-service/contracts/abis"
        );

        // 1. Create channels
        if (options.channels > 0) {
          spinner.text = `Creating ${options.channels} channels...`;
          for (let i = 1; i <= options.channels; i++) {
            const walletClient = createTestWalletClient(options.network, 1); // Platform account
            const channelName = `TestChannel${i}`;
            try {
              const hash = await walletClient.writeContract({
                address: factoryAddress,
                abi: ETSChannelFactoryABI,
                functionName: "addChannel",
                args: [channelName],
              });
              const receipt = await publicClient.waitForTransactionReceipt({ hash });
              if (receipt.status !== "success") {
                throw new Error(`addChannel(${channelName}) reverted (tx: ${hash})`);
              }
              spinner.text = `Created channel: ${channelName}`;
            } catch (e: unknown) {
              if (isContractError(e, "ChannelNameExists")) {
                spinner.text = `Channel ${channelName} already exists, skipping`;
              } else {
                throw e;
              }
            }
            await wait(1);
          }
        }

        // 2. Create tags
        if (options.tags > 0) {
          spinner.text = `Creating ${options.tags} tags...`;
          for (let i = 0; i < options.tags; i += 5) {
            const batchSize = Math.min(5, options.tags - i);
            const words = getRandomWords(batchSize);
            const tags = words.map((w) => `#${w}`);
            const signerIndex = i % TEST_PRIVATE_KEYS.length;
            const walletClient = createTestWalletClient(options.network, signerIndex);

            // Get ETSChannel address for tag creation
            const channelAddress = (await publicClient.readContract({
              address: accessControlsAddress,
              abi: ETSAccessControlsABI,
              functionName: "getChannelAddressFromName",
              args: ["ETSChannel"],
            })) as `0x${string}`;

            try {
              const hash = await walletClient.writeContract({
                address: channelAddress,
                abi: ETSChannelABI,
                functionName: "getOrCreateTagIds",
                args: [tags],
              });
              const receipt = await publicClient.waitForTransactionReceipt({ hash });
              if (receipt.status !== "success") {
                throw new Error(`getOrCreateTagIds(${tags.join(", ")}) reverted (tx: ${hash})`);
              }
              spinner.text = `Created tags: ${tags.join(", ")}`;
            } catch (e: unknown) {
              if (isContractError(e, "TagAlreadyExists")) {
                spinner.text = "Some tags already exist, continuing...";
              } else {
                throw e;
              }
            }
            await wait(1);
          }
        }

        // 3. Create targets
        if (options.targets > 0) {
          spinner.text = `Creating ${options.targets} targets...`;
          const { ETSTargetABI } = await import("@ethereum-tag-service/contracts/abis");
          const targetAddress = getContractAddress(options.network, "target");
          const urls = getTestUrls(options.targets);

          for (let i = 0; i < urls.length; i++) {
            const walletClient = createTestWalletClient(options.network, i);
            try {
              const hash = await walletClient.writeContract({
                address: targetAddress,
                abi: ETSTargetABI,
                functionName: "createTarget",
                args: [urls[i]],
              });
              const receipt = await publicClient.waitForTransactionReceipt({ hash });
              if (receipt.status !== "success") {
                throw new Error(`createTarget(${urls[i]}) reverted (tx: ${hash})`);
              }
              spinner.text = `Created target: ${urls[i]}`;
            } catch (e: unknown) {
              if (isContractError(e, "TargetIdExists")) {
                spinner.text = `Target already exists: ${urls[i]}`;
              } else {
                throw e;
              }
            }
            await wait(1);
          }
        }

        // 4. Create tagging records
        const recordFailures: Array<{ index: number; reason: string }> = [];
        if (options.records > 0) {
          spinner.text = `Creating ${options.records} tagging records...`;
          const urls = getTestUrls(options.records);

          for (let i = 0; i < options.records; i++) {
            const tagCount = Math.floor(Math.random() * 4) + 1;
            const words = getRandomWords(tagCount);
            const tags = words.map((w) => `#${w}`);
            const signerIndex = i % TEST_PRIVATE_KEYS.length;
            const channelIndex = i % Math.max(1, options.channels);
            const channelName = channelIndex === 0 ? "ETSChannel" : `TestChannel${channelIndex}`;
            try {
              await applyImplicitSelfRecord({
                network: options.network,
                channelName,
                targetURI: urls[i],
                tagStrings: tags,
                walletKeyIndex: signerIndex,
              });
              spinner.text = `Created record ${i + 1}/${options.records}`;
            } catch (e: unknown) {
              const reason = e instanceof Error ? e.message : String(e);
              recordFailures.push({ index: i + 1, reason });
              spinner.text = `Record ${i + 1} failed (will summarize at end), continuing...`;
            }
            await wait(2);
          }
        }

        if (recordFailures.length > 0) {
          spinner.warn(`Test data partially created — ${recordFailures.length}/${options.records} records failed`);
        } else {
          spinner.succeed("Test data created successfully!");
        }
        console.log(chalk.cyan("\n📊 Test Data Summary:"));
        console.log(chalk.gray("─".repeat(60)));
        console.log(chalk.white(`  Channels created: ${options.channels}`));
        console.log(chalk.white(`  Tags created: ${options.tags}`));
        console.log(chalk.white(`  Targets created: ${options.targets}`));
        console.log(
          chalk.white(`  Tagging records created: ${options.records - recordFailures.length}/${options.records}`),
        );

        if (recordFailures.length > 0) {
          console.log(chalk.yellow(`\n⚠️  ${recordFailures.length} record(s) failed:`));
          for (const { index, reason } of recordFailures) {
            console.log(chalk.yellow(`  • record ${index}: ${reason}`));
          }
          process.exit(1);
        }
      } catch (error: unknown) {
        spinner.fail("Failed to create test data");
        const message = error instanceof Error ? error.message : String(error);
        console.error(chalk.red(`❌ Error: ${message}`));
        process.exit(1);
      }
    });

  testdata
    .command("tags")
    .description("Create random tags")
    .option("-q, --quantity <number>", "Number of tags to create", "10")
    .option("-r, --channel <name>", "Channel to use", "ETSChannel")
    .action(async (_options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora(`Creating ${options.quantity} tags...`).start();
      const publicClient = createTestPublicClient(options.network);

      try {
        const accessControlsAddress = getContractAddress(options.network, "accessControls");
        const { ETSAccessControlsABI, ETSChannelABI } = await import("@ethereum-tag-service/contracts/abis");

        const channelAddress = (await publicClient.readContract({
          address: accessControlsAddress,
          abi: ETSAccessControlsABI,
          functionName: "getChannelAddressFromName",
          args: [options.channel],
        })) as `0x${string}`;

        for (let i = 0; i < options.quantity; i++) {
          const word = getRandomWords(1)[0];
          const tag = `#${word}`;
          const signerIndex = i % TEST_PRIVATE_KEYS.length;
          const walletClient = createTestWalletClient(options.network, signerIndex);

          try {
            const hash = await walletClient.writeContract({
              address: channelAddress,
              abi: ETSChannelABI,
              functionName: "getOrCreateTagIds",
              args: [[tag]],
            });
            const receipt = await publicClient.waitForTransactionReceipt({ hash });
            if (receipt.status !== "success") {
              throw new Error(`getOrCreateTagIds(${tag}) reverted (tx: ${hash})`);
            }
            spinner.text = `Created tag ${i + 1}/${options.quantity}: ${tag}`;
          } catch (e: unknown) {
            if (isContractError(e, "TagAlreadyExists")) {
              spinner.text = `Tag ${tag} already exists, continuing...`;
            } else {
              throw e;
            }
          }
          await wait(1);
        }

        spinner.succeed(`Created ${options.quantity} tags successfully!`);
      } catch (error: unknown) {
        spinner.fail("Failed to create tags");
        const message = error instanceof Error ? error.message : String(error);
        console.error(chalk.red(`❌ Error: ${message}`));
        process.exit(1);
      }
    });

  testdata
    .command("records")
    .description("Create random tagging records")
    .option("-q, --quantity <number>", "Number of records to create", "10")
    .option("-r, --channel <name>", "Channel to use", "ETSChannel")
    .action(async (_options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora(`Creating ${options.quantity} tagging records...`).start();
      const publicClient = createTestPublicClient(options.network);

      try {
        const accessControlsAddress = getContractAddress(options.network, "accessControls");
        const { ETSAccessControlsABI } = await import("@ethereum-tag-service/contracts/abis");

        await publicClient.readContract({
          address: accessControlsAddress,
          abi: ETSAccessControlsABI,
          functionName: "getChannelAddressFromName",
          args: [options.channel],
        });

        const urls = getTestUrls(options.quantity);
        const recordFailures: Array<{ index: number; reason: string }> = [];

        for (let i = 0; i < options.quantity; i++) {
          const tagCount = Math.floor(Math.random() * 4) + 1;
          const words = getRandomWords(tagCount);
          const tags = words.map((w) => `#${w}`);
          const signerIndex = i % TEST_PRIVATE_KEYS.length;
          spinner.text = `Creating record ${i + 1}/${options.quantity}...`;

          try {
            await applyImplicitSelfRecord({
              network: options.network,
              channelName: options.channel,
              targetURI: urls[i],
              tagStrings: tags,
              walletKeyIndex: signerIndex,
            });
          } catch (e: unknown) {
            const reason = e instanceof Error ? e.message : String(e);
            recordFailures.push({ index: i + 1, reason });
            spinner.text = `Record ${i + 1} failed (will summarize at end), continuing...`;
          }
          await wait(2);
        }

        if (recordFailures.length > 0) {
          spinner.warn(`Tagging records partially created — ${recordFailures.length}/${options.quantity} failed`);
          console.log(chalk.yellow(`\n⚠️  ${recordFailures.length} record(s) failed:`));
          for (const { index, reason } of recordFailures) {
            console.log(chalk.yellow(`  • record ${index}: ${reason}`));
          }
          process.exit(1);
        }

        spinner.succeed(`Created ${options.quantity} tagging records successfully!`);
      } catch (error: unknown) {
        spinner.fail("Failed to create tagging records");
        const message = error instanceof Error ? error.message : String(error);
        console.error(chalk.red(`❌ Error: ${message}`));
        process.exit(1);
      }
    });
}
