import { ETSChannelABI, ETSCoreABI, ETSTokenABI } from "@ethereum-tag-service/contracts/abis";
import chalk from "chalk";
import type { Command } from "commander";
import ora from "ora";
import {
  type ChannelActionMethod,
  type DirectAttributionMode,
  type SelfModifyAction,
  computeTaggingRecordId,
  decodeDelegationToken,
  parseDirectAttributionMode,
  parseOptionalBigInt,
  prepareLocalAuthorizedAction,
  resolveChannelAddress,
  resolveTagIds,
  resolveTargetDataEnvelope,
  selfModifyActionCode,
} from "../core/channelApi.js";
import { createReadContext, createWriteContext } from "../core/context.js";

function parseTags(tagList: string[]): string[] {
  if (tagList.length === 1 && tagList[0].includes(" ")) {
    return tagList[0].split(/\s+/).filter((tag) => tag.length > 0);
  }

  return tagList;
}

function validateTags(tags: string[], spinner?: ReturnType<typeof ora>): void {
  const invalidTags = tags.filter((tag) => !tag.startsWith("#"));
  if (invalidTags.length > 0) {
    spinner?.fail("Invalid tag format");
    console.error(chalk.red(`\n❌ Tags must start with '#'. Invalid tags: ${invalidTags.join(", ")}`));
    console.log(chalk.yellow(`\n💡 Try using tags like: ${invalidTags.map((tag) => `#${tag}`).join(", ")}`));
    process.exit(1);
  }
}

function formatCliArg(value: string): string {
  return JSON.stringify(value);
}

function formatTagCount(count: number): string {
  return `${count} ${count === 1 ? "tag" : "tags"}`;
}

function parseDeadline(options: { expiresIn?: string }): bigint {
  const expiresIn = Number.parseInt(options.expiresIn ?? "3600", 10);
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new Error(`Invalid expires-in value "${options.expiresIn}"`);
  }

  return BigInt(Math.floor(Date.now() / 1000) + expiresIn);
}

function parseSelfModifyAction(mode: string): SelfModifyAction {
  if (mode === "append" || mode === "replace" || mode === "remove") return mode;
  throw new Error(`Unsupported self-modify mode "${mode}". Expected "append", "replace", or "remove".`);
}

async function executeUnifiedLocalAction({
  action,
  failureVerb,
  label,
  successVerb,
  targetURI,
  tagList,
  options,
}: {
  action: ChannelActionMethod;
  failureVerb: string;
  label: string;
  successVerb: string;
  targetURI: string;
  tagList: string[];
  options: {
    channel: string;
    recordType?: string;
    attribution?: string;
    delegationToken?: string;
    expiresIn?: string;
    maxTotalFeeWei?: string;
    requestId?: string;
    targetData?: string;
    targetDataFile?: string;
    targetDataVersion?: string;
    selfFund?: boolean;
    network: string;
    debug: boolean;
  };
}) {
  const spinner = ora(`${label}...`).start();

  try {
    const tags = parseTags(tagList);
    validateTags(tags, spinner);

    const ctx = await createWriteContext(options.network, options.debug);
    const attributionMode: DirectAttributionMode = parseDirectAttributionMode(options.attribution ?? "implicit-self");
    const delegationToken = options.delegationToken ? decodeDelegationToken(options.delegationToken) : undefined;
    const envelope = resolveTargetDataEnvelope(options);
    if (envelope.targetData !== "0x") {
      spinner.stopAndPersist({
        symbol: "⚠️ ",
        text: "Target data becomes public, permanent onchain calldata. Never include secrets, credentials, private URLs, or personal data.",
      });
      spinner.start(`${label}...`);
    }
    const prepared = await prepareLocalAuthorizedAction({
      ctx,
      channelName: options.channel,
      action,
      targetURI,
      tagStrings: tags,
      recordType: options.recordType || "bookmark",
      targetDataVersion: envelope.targetDataVersion,
      targetData: envelope.targetData,
      attributionMode,
      deadline: parseDeadline(options),
      maxTotalFeeWei: parseOptionalBigInt(options.maxTotalFeeWei, "maxTotalFeeWei"),
      clientRequestId: options.requestId,
      delegationToken,
    });

    // Self-funded path: the caller attaches the quoted fee as msg.value, so
    // the write works with zero channel balance and no Channel API service.
    const selfFundValueWei = options.selfFund ? prepared.quote.totalFeeWei : 0n;
    if (!options.selfFund && prepared.channelBalanceWei < prepared.quote.totalFeeWei) {
      spinner.fail("Channel balance is too low for the unified request");
      console.error(chalk.red(`\n❌ Channel balance: ${prepared.channelBalanceWei} wei`));
      console.error(chalk.red(`   Required quote:  ${prepared.quote.totalFeeWei} wei`));
      console.log(
        chalk.yellow(
          `\n💡 Fund ${options.channel} before retrying, or pass --self-fund to pay the quoted fee from your own wallet as msg.value.`,
        ),
      );
      process.exit(1);
    }

    spinner.text = `${label} via unified channel envelope...`;
    const hash = await ctx.walletClient.writeContract({
      address: prepared.channelAddress,
      abi: ETSChannelABI,
      functionName: action,
      args: [prepared.requestArgs, prepared.payloadArgs, prepared.authArgs],
      value: selfFundValueWei,
    });

    spinner.text = "Waiting for confirmation...";
    const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });

    if (receipt.status !== "success") {
      spinner.fail("Transaction failed");
      process.exit(1);
    }

    spinner.succeed(`${successVerb} successfully!`);
    console.log(chalk.green(`\n✅ ${successVerb}`));
    console.log(chalk.white(`   Channel: ${options.channel}`));
    console.log(chalk.white(`   Target: ${targetURI}`));
    console.log(chalk.white(`   Tags: ${tags.join(", ")}`));
    console.log(chalk.white(`   Attribution: ${attributionMode}`));
    console.log(chalk.white(`   Request Hash: ${prepared.requestHash}`));
    console.log(chalk.white(`   Fee Quote: ${prepared.quote.totalFeeWei} wei`));
    if (envelope.targetData !== "0x") {
      const byteLength = (envelope.targetData.length - 2) / 2;
      console.log(
        chalk.white(`   Target Data: version ${envelope.targetDataVersion}, ${byteLength} bytes (observation emitted)`),
      );
    } else {
      console.log(chalk.gray("   Target Data: empty envelope (no observation)"));
    }
    console.log(chalk.gray(`   Transaction: ${hash}`));
    console.log(chalk.gray(`   Block: ${receipt.blockNumber}`));
    console.log(
      chalk.gray(
        `   Path: channel.${action}(request, payload, auth) — ${
          options.selfFund ? "self-funded via msg.value" : "channel-funded"
        }, policy-aware, locally signed, no Channel API service involved`,
      ),
    );
    console.log(chalk.cyan(`\n💡 Tip: View target details with 'ets targets info ${formatCliArg(targetURI)}'`));
  } catch (error: any) {
    spinner.fail(`Failed to ${failureVerb}`);
    console.error(chalk.red(`❌ Error: ${error.message}`));
    process.exit(1);
  }
}

export function setupTagCommands(program: Command) {
  const tags = program.command("tags").description("Manage ETS tags");
  tags.action(() => {
    tags.outputHelp();
  });

  tags
    .command("create")
    .description("Create new tags")
    .argument("<tags...>", "Tags to create (space-separated)")
    .option("-r, --channel <name>", "Channel to use", "ETSChannel")
    .addHelpText(
      "after",
      `
Examples:
  $ ets tags create "#defi #ethereum #protocol"
  $ ets tags create "#defi" "#ethereum" "#protocol"
  $ ets tags create "#nft #art" --channel "My Channel"
  $ ets tags create "#bitcoin" --network base`,
    )
    .action(async (tagList: string[], _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Creating tags...").start();

      try {
        const tagsToCreate = parseTags(tagList);
        validateTags(tagsToCreate, spinner);

        const ctx = await createWriteContext(options.network, options.debug);
        const channelAddress = await resolveChannelAddress(ctx, options.channel);
        const existsByTag = await Promise.all(
          tagsToCreate.map(async (tag) => {
            const exists = (await ctx.publicClient.readContract({
              address: ctx.contracts.token,
              abi: ETSTokenABI,
              functionName: "tagExistsByString",
              args: [tag],
            })) as boolean;
            return { tag, exists };
          }),
        );

        const missing = existsByTag.filter((entry) => !entry.exists).map((entry) => entry.tag);
        if (missing.length === 0) {
          spinner.succeed("All tags already exist!");
          return;
        }

        const hash = await ctx.walletClient.writeContract({
          address: channelAddress,
          abi: ETSChannelABI,
          functionName: "getOrCreateTagIds",
          args: [missing],
        });

        spinner.text = "Waiting for confirmation...";
        const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });

        if (receipt.status !== "success") {
          spinner.fail("Transaction failed");
          process.exit(1);
        }

        spinner.succeed(`Registered ${formatTagCount(missing.length)}`);
        console.log(chalk.green(`\n✅ Tags: ${missing.join(", ")}`));
        console.log(chalk.gray(`   Transaction: ${hash}`));
        console.log(chalk.gray(`   Block: ${receipt.blockNumber}`));
        console.log(chalk.cyan(`\n💡 Tip: View tag details with 'ets tags info ${formatCliArg(missing[0])}'`));
      } catch (error: any) {
        spinner.fail("Failed to create tags");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  tags
    .command("apply")
    .description("Apply tags through the unified Channel API envelope")
    .argument("<target>", "Target URL or identifier")
    .argument("<tags...>", "Tags to apply (space-separated)")
    .option("-r, --channel <name>", "Channel to use", "ETSChannel")
    .option("-t, --record-type <type>", "Record type", "bookmark")
    .option("-a, --attribution <mode>", "Attribution mode: implicit-self, self, or delegated", "implicit-self")
    .option("--delegation-token <bearer>", "Delegation bearer from ets delegation sign")
    .option("--expires-in <seconds>", "Request lifetime in seconds", "3600")
    .option("--max-total-fee-wei <wei>", "Explicit fee ceiling for the signed request")
    .option("--request-id <id>", "Optional client request id seed")
    .option(
      "--target-data <value>",
      "Target-data observation bytes: 0x-prefixed hex is used verbatim, anything else is UTF-8 encoded exactly as given",
    )
    .option("--target-data-file <path>", "Read the exact target-data bytes from a file")
    .option(
      "--target-data-version <n>",
      "Target-data envelope version (default: 1 when data is supplied, 0 when it is not)",
    )
    .option("--self-fund", "Pay the quoted protocol fee from your own wallet as msg.value instead of channel balance")
    .addHelpText(
      "after",
      `
Examples:
  $ ets tags apply "https://ethereum.org" "#ethereum" "#web3"
  $ ets tags apply "https://ethereum.org" "#ethereum #web3" --attribution self
  $ ets tags apply "https://example.com" "#bot" --attribution delegated --delegation-token <bearer>
  $ ets tags apply "https://example.com" "#bookmark" --channel "My Channel" --max-total-fee-wei 1000000000000000
  $ ets tags apply "https://example.com" "#news" --attribution self --target-data '{"title":"Example"}'
  $ ets tags apply "https://example.com" "#news" --attribution self --target-data-file ./metadata.json --self-fund`,
    )
    .action(async (targetURI: string, tagList: string[], _options, command) => {
      await executeUnifiedLocalAction({
        action: "applyTags",
        failureVerb: "apply tags",
        label: "Applying tags",
        successVerb: "Tags applied",
        targetURI,
        tagList,
        options: command.optsWithGlobals(),
      });
    });

  tags
    .command("remove")
    .description("Remove tags through the unified Channel API envelope")
    .argument("<target>", "Target URL or identifier")
    .argument("<tags...>", "Tags to remove (space-separated)")
    .option("-r, --channel <name>", "Channel to use", "ETSChannel")
    .option("-t, --record-type <type>", "Record type", "bookmark")
    .option("-a, --attribution <mode>", "Attribution mode: implicit-self, self, or delegated", "implicit-self")
    .option("--delegation-token <bearer>", "Delegation bearer from ets delegation sign")
    .option("--expires-in <seconds>", "Request lifetime in seconds", "3600")
    .option("--max-total-fee-wei <wei>", "Explicit fee ceiling for the signed request")
    .option("--request-id <id>", "Optional client request id seed")
    .option(
      "--target-data <value>",
      "Target-data observation bytes: 0x-prefixed hex is used verbatim, anything else is UTF-8 encoded exactly as given",
    )
    .option("--target-data-file <path>", "Read the exact target-data bytes from a file")
    .option(
      "--target-data-version <n>",
      "Target-data envelope version (default: 1 when data is supplied, 0 when it is not)",
    )
    .option("--self-fund", "Pay the quoted protocol fee from your own wallet as msg.value instead of channel balance")
    .addHelpText(
      "after",
      `
Examples:
  $ ets tags remove "https://ethereum.org" "#old" "#outdated"
  $ ets tags remove "https://ethereum.org" "#old #outdated" --attribution self
  $ ets tags remove "https://example.com" "#bot" --attribution delegated --delegation-token <bearer>
  $ ets tags remove "https://bitcoin.org" "#test" --channel "My Channel"`,
    )
    .action(async (targetURI: string, tagList: string[], _options, command) => {
      await executeUnifiedLocalAction({
        action: "removeTags",
        failureVerb: "remove tags",
        label: "Removing tags",
        successVerb: "Tags removed",
        targetURI,
        tagList,
        options: command.optsWithGlobals(),
      });
    });

  tags
    .command("replace")
    .description("Replace tags through the unified Channel API envelope")
    .argument("<target>", "Target URL or identifier")
    .argument("<tags...>", "New tags to replace with (space-separated)")
    .option("-r, --channel <name>", "Channel to use", "ETSChannel")
    .option("-t, --record-type <type>", "Record type", "bookmark")
    .option("-a, --attribution <mode>", "Attribution mode: implicit-self, self, or delegated", "implicit-self")
    .option("--delegation-token <bearer>", "Delegation bearer from ets delegation sign")
    .option("--expires-in <seconds>", "Request lifetime in seconds", "3600")
    .option("--max-total-fee-wei <wei>", "Explicit fee ceiling for the signed request")
    .option("--request-id <id>", "Optional client request id seed")
    .option(
      "--target-data <value>",
      "Target-data observation bytes: 0x-prefixed hex is used verbatim, anything else is UTF-8 encoded exactly as given",
    )
    .option("--target-data-file <path>", "Read the exact target-data bytes from a file")
    .option(
      "--target-data-version <n>",
      "Target-data envelope version (default: 1 when data is supplied, 0 when it is not)",
    )
    .option("--self-fund", "Pay the quoted protocol fee from your own wallet as msg.value instead of channel balance")
    .addHelpText(
      "after",
      `
Examples:
  $ ets tags replace "https://ethereum.org" "#defi" "#layer2" "#zk"
  $ ets tags replace "https://ethereum.org" "#defi #layer2 #zk" --attribution self
  $ ets tags replace "https://example.com" "#bot #service" --attribution delegated --delegation-token <bearer>
  $ ets tags replace "https://bitcoin.org" "#crypto #btc" --channel "My Channel"`,
    )
    .action(async (targetURI: string, tagList: string[], _options, command) => {
      await executeUnifiedLocalAction({
        action: "replaceTags",
        failureVerb: "replace tags",
        label: "Replacing tags",
        successVerb: "Tags replaced",
        targetURI,
        tagList,
        options: command.optsWithGlobals(),
      });
    });

  tags
    .command("self-modify")
    .description("Explicit sovereignty path: call ETS.taggerModifyTags() directly")
    .argument("<target>", "Target URL or identifier")
    .argument("<tags...>", "Tags to append, replace, or remove")
    .option("-r, --channel <name>", "Channel to use", "ETSChannel")
    .option("-t, --record-type <type>", "Record type", "bookmark")
    .option("-m, --mode <mode>", "Self-modify mode: append, replace, remove", "append")
    .addHelpText(
      "after",
      `
Examples:
  $ ets tags self-modify "https://ethereum.org" "#curated" --mode append
  $ ets tags self-modify "https://ethereum.org" "#defi #layer2" --mode replace
  $ ets tags self-modify "https://ethereum.org" "#outdated" --mode remove`,
    )
    .action(async (targetURI: string, tagList: string[], _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Submitting tagger self-modify...").start();

      try {
        const tags = parseTags(tagList);
        validateTags(tags, spinner);

        const ctx = await createWriteContext(options.network, options.debug);
        const channelAddress = await resolveChannelAddress(ctx, options.channel);
        const mode = parseSelfModifyAction(options.mode ?? "append");
        const input = {
          targetURI,
          tagStrings: tags,
          recordType: options.recordType || "bookmark",
          // Record-id computation ignores the envelope; the ABI still
          // requires the fields, and self-modify makes no observation.
          targetDataVersion: 0,
          targetData: "0x" as const,
        };
        const taggingRecordId = await computeTaggingRecordId(ctx, input, channelAddress, ctx.account);
        const exists = (await ctx.publicClient.readContract({
          address: ctx.contracts.core,
          abi: ETSCoreABI,
          functionName: "taggingRecordExists",
          args: [taggingRecordId],
        })) as boolean;

        if (!exists) {
          spinner.fail("Tagging record not found");
          console.error(
            chalk.red("\n❌ Self-modify only works on an existing tagging record owned by the current tagger."),
          );
          process.exit(1);
        }

        const tagIds = await resolveTagIds(ctx, tags);
        const hash = await ctx.walletClient.writeContract({
          address: ctx.contracts.core,
          abi: ETSCoreABI,
          functionName: "taggerModifyTags",
          args: [taggingRecordId, tagIds, selfModifyActionCode(mode)],
        });

        spinner.text = "Waiting for confirmation...";
        const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });

        if (receipt.status !== "success") {
          spinner.fail("Transaction failed");
          process.exit(1);
        }

        spinner.succeed("Tagger self-modify completed");
        console.log(chalk.green("\n✅ Tagger self-modify completed"));
        console.log(chalk.white(`   Channel: ${options.channel}`));
        console.log(chalk.white(`   Tagging Record ID: ${taggingRecordId}`));
        console.log(chalk.white(`   Mode: ${mode}`));
        console.log(chalk.white(`   Tags: ${tags.join(", ")}`));
        console.log(chalk.gray(`   Transaction: ${hash}`));
        console.log(
          chalk.gray("   Path: ETS.taggerModifyTags() — explicit sovereignty primitive, bypasses channel policy"),
        );
      } catch (error: any) {
        spinner.fail("Failed to self-modify tags");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  tags
    .command("info")
    .description("Get information about a tag")
    .argument("<tag>", "Tag to look up")
    .action(async (tag: string, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Loading tag info...").start();

      try {
        const ctx = await createReadContext(options.network, options.debug);
        const exists = (await ctx.publicClient.readContract({
          address: ctx.contracts.token,
          abi: ETSTokenABI,
          functionName: "tagExistsByString",
          args: [tag],
        })) as boolean;

        spinner.succeed("Tag info loaded");
        console.log(chalk.cyan(`\n🏷️  Tag: "${tag}"`));
        console.log(chalk.gray("─".repeat(60)));
        console.log(chalk.white(`  Status: ${exists ? chalk.green("Exists") : chalk.yellow("Not created")}`));

        if (!exists) return;

        const tagId = (await ctx.publicClient.readContract({
          address: ctx.contracts.token,
          abi: ETSTokenABI,
          functionName: "getTagIdByString",
          args: [tag],
        })) as bigint;
        const coinAddress = (await ctx.publicClient.readContract({
          address: ctx.contracts.token,
          abi: ETSTokenABI,
          functionName: "getTagCoinAddress",
          args: [tagId],
        })) as `0x${string}`;
        const tagData = (await ctx.publicClient.readContract({
          address: ctx.contracts.token,
          abi: ETSTokenABI,
          functionName: "getTagById",
          args: [tagId],
        })) as {
          displayVersion: string;
          machineName: string;
          creator: `0x${string}`;
          channel: `0x${string}`;
          timestamp: bigint;
        };

        console.log(chalk.white(`  Tag ID: ${tagId}`));
        console.log(chalk.white(`  Display: ${tagData.displayVersion}`));
        console.log(chalk.white(`  Machine Name: ${tagData.machineName}`));
        console.log(chalk.gray(`  Creator: ${tagData.creator}`));
        console.log(chalk.gray(`  Channel: ${tagData.channel}`));
        if (coinAddress !== "0x0000000000000000000000000000000000000000") {
          console.log(chalk.white(`  Coin Address: ${coinAddress}`));
          if (ctx.explorer) {
            console.log(chalk.blue(`  Explorer: ${ctx.explorer.tokenUrl(coinAddress)}`));
          }
        } else {
          console.log(chalk.yellow("  Coin Address: Pending deployment"));
        }
      } catch (error: any) {
        spinner.fail("Failed to load tag info");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  tags
    .command("list")
    .description("List tags")
    .option("-l, --limit <number>", "Number of tags to show", "20")
    .action(async (_options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Loading tags...").start();

      try {
        const ctx = await createReadContext(options.network, options.debug);
        const limit = Number.parseInt(options.limit, 10);

        if (!ctx.subgraphUrl) {
          spinner.fail("Tag listing requires a subgraph connection");
          console.error(
            chalk.yellow(`No subgraph is configured for ${ctx.network}. Set ETS_SUBGRAPH_URL to enable tag listing.`),
          );
          process.exit(1);
        }

        const { SubgraphClient } = await import("../read-model/client.js");
        const client = new SubgraphClient(ctx.subgraphUrl);
        const data = await client.query<{
          tags: Array<{
            id: string;
            machineName: string;
            displayVersion: string;
            coinAddress: string | null;
            creator: { id: string };
            timestamp: string;
          }>;
        }>(
          `query Tags($first: Int!) {
            tags(first: $first, orderBy: timestamp, orderDirection: desc) {
              id machineName displayVersion coinAddress
              creator { id }
              timestamp
            }
          }`,
          { first: limit },
        );

        spinner.succeed("Tags loaded (via subgraph)");
        if (data.tags.length === 0) {
          console.log(chalk.yellow("\nNo tags found"));
          return;
        }

        console.log(chalk.cyan(`\n🏷️  Tags (${data.tags.length})`));
        console.log(chalk.gray("─".repeat(60)));

        for (const tag of data.tags) {
          const createdDate = new Date(Number(tag.timestamp) * 1000).toLocaleDateString();
          const hasCoin = tag.coinAddress && tag.coinAddress !== "0x0000000000000000000000000000000000000000";
          console.log(
            chalk.white(`\n  ${tag.displayVersion}`) +
              chalk.gray(` (ID: ${tag.id})  ${hasCoin ? chalk.green("Minted") : chalk.gray("No coin")}`),
          );
          console.log(chalk.gray(`    Created: ${createdDate} by ${tag.creator.id.slice(0, 10)}...`));
          if (hasCoin && ctx.explorer) {
            console.log(chalk.blue(`    Coin: ${ctx.explorer.tokenUrl(tag.coinAddress!)}`));
          }
        }
      } catch (error: any) {
        spinner.fail("Failed to list tags");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  tags
    .command("mint-coin")
    .description("Mint a TAG coin for an existing tag")
    .argument("<tag>", "Tag to mint (e.g. #ets)")
    .option("-r, --channel <name>", "Channel to use", "ETSChannel")
    .addHelpText(
      "after",
      `
Examples:
  $ ets tags mint-coin "#defi" --channel ETSChannel
  $ ets tags mint-coin "#bitcoin" --channel "My Channel" --network baseSepolia`,
    )
    .action(async (tag: string, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora(`Minting TAG coin for ${tag}...`).start();

      try {
        validateTags([tag], spinner);
        const ctx = await createWriteContext(options.network, options.debug);
        const exists = (await ctx.publicClient.readContract({
          address: ctx.contracts.token,
          abi: ETSTokenABI,
          functionName: "tagExistsByString",
          args: [tag],
        })) as boolean;

        if (!exists) {
          spinner.fail(`Tag "${tag}" does not exist`);
          console.error(chalk.yellow(`\n💡 Create it first: ets tags create "${tag}"`));
          process.exit(1);
        }

        const tagId = (await ctx.publicClient.readContract({
          address: ctx.contracts.token,
          abi: ETSTokenABI,
          functionName: "getTagIdByString",
          args: [tag],
        })) as bigint;
        const coinAddress = (await ctx.publicClient.readContract({
          address: ctx.contracts.token,
          abi: ETSTokenABI,
          functionName: "getTagCoinAddress",
          args: [tagId],
        })) as `0x${string}`;

        if (coinAddress !== "0x0000000000000000000000000000000000000000") {
          spinner.warn(`TAG coin already exists for ${tag}`);
          console.log(chalk.white(`  Coin Address: ${coinAddress}`));
          if (ctx.explorer) {
            console.log(chalk.blue(`  Explorer: ${ctx.explorer.tokenUrl(coinAddress)}`));
          }
          return;
        }

        const channelAddress = await resolveChannelAddress(ctx, options.channel);
        const hash = await ctx.walletClient.writeContract({
          address: channelAddress,
          abi: ETSChannelABI,
          functionName: "mintTagCoin",
          args: [tagId],
        });

        spinner.text = "Waiting for confirmation...";
        const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });

        if (receipt.status !== "success") {
          spinner.fail("Transaction failed");
          process.exit(1);
        }

        const newCoinAddress = (await ctx.publicClient.readContract({
          address: ctx.contracts.token,
          abi: ETSTokenABI,
          functionName: "getTagCoinAddress",
          args: [tagId],
        })) as `0x${string}`;

        spinner.succeed(`TAG coin minted for ${tag}!`);
        console.log(chalk.green("\n✅ TAG Coin created"));
        console.log(chalk.white(`   Tag: ${tag} (TAG #${tagId})`));
        console.log(chalk.white(`   Coin Address: ${newCoinAddress}`));
        console.log(chalk.gray(`   Transaction: ${hash}`));
        console.log(chalk.gray(`   Block: ${receipt.blockNumber}`));
      } catch (error: any) {
        spinner.fail("Failed to mint TAG coin");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });
}
