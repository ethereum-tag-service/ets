import { ChannelApiPolicyPluginABI } from "@ethereum-tag-service/contracts/abis";
import chalk from "chalk";
import type { Command } from "commander";
import ora from "ora";
import { type Address, isAddress } from "viem";
import {
  buildDelegation,
  encodeDelegationToken,
  normalizeForJson,
  parseUnixTimestamp,
  resolveChannelAddress,
  resolveChannelPolicyAddress,
} from "../core/channelApi.js";
import { createWriteContext } from "../core/context.js";
import { isJsonMode, renderResult } from "../output/renderer.js";

function parseOptionalSigner(signer?: string): Address | undefined {
  if (!signer) return undefined;
  if (!isAddress(signer)) throw new Error(`Invalid signer address "${signer}"`);
  return signer;
}

export function setupDelegationCommands(program: Command) {
  const delegation = program.command("delegation").description("Manage Channel API delegations");
  delegation.action(() => {
    delegation.outputHelp();
  });

  delegation
    .command("typed-data")
    .description("Build delegation typed data for the current tagger wallet")
    .argument("<channel>", "Channel name")
    .requiredOption("--valid-until <unix>", "Delegation expiry as a unix timestamp")
    .addHelpText(
      "after",
      `
Examples:
  $ ets delegation typed-data ETSChannel --valid-until 1798790400
  $ ets delegation typed-data MyChannel --valid-until 1798790400 --network baseSepolia`,
    )
    .action(async (channelName: string, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = isJsonMode() ? null : ora("Preparing delegation typed data...").start();

      try {
        const ctx = await createWriteContext(options.network, options.debug);
        const validUntil = parseUnixTimestamp(options.validUntil, "validUntil");
        const channelAddress = await resolveChannelAddress(ctx, channelName);
        const policyAddress = await resolveChannelPolicyAddress(ctx, channelAddress);
        const prepared = await buildDelegation({ ctx, channelName, validUntil });

        if (isJsonMode()) {
          renderResult({
            ok: true,
            command: "delegation.typed-data",
            data: normalizeForJson({
              channelName,
              channelAddress,
              policyAddress,
              delegation: prepared.delegation,
              typedData: prepared.typedData,
            }),
          });
          return;
        }

        spinner?.succeed("Delegation typed data prepared");
        console.log(chalk.cyan("\n🪪 Delegation Typed Data"));
        console.log(chalk.gray("─".repeat(60)));
        console.log(chalk.white(`   Channel: ${channelName} (${channelAddress})`));
        console.log(chalk.white(`   Policy: ${policyAddress}`));
        console.log(chalk.white(`   Tagger: ${prepared.delegation.tagger}`));
        console.log(chalk.white(`   Epoch: ${prepared.delegation.epoch}`));
        console.log(chalk.white(`   Valid Until: ${prepared.delegation.validUntil}`));
        console.log(
          chalk.gray(
            "\nDelegation bearer tokens authorize any currently-approved channel signer until expiry or bumpEpoch().",
          ),
        );
        console.log(chalk.cyan("\nJSON Payload:"));
        console.log(JSON.stringify(prepared.typedData, null, 2));
      } catch (error: any) {
        spinner?.fail("Failed to build delegation typed data");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  delegation
    .command("sign")
    .description("Sign a delegation with the current tagger wallet")
    .argument("<channel>", "Channel name")
    .requiredOption("--valid-until <unix>", "Delegation expiry as a unix timestamp")
    .option("--signer <address>", "Delegated signer expected to submit with this bearer")
    .addHelpText(
      "after",
      `
Examples:
  $ ets delegation sign ETSChannel --valid-until 1798790400 --signer 0x1234567890abcdef1234567890abcdef12345678
  $ ets delegation sign MyChannel --valid-until 1798790400 --output json`,
    )
    .action(async (channelName: string, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = isJsonMode() ? null : ora("Signing delegation...").start();

      try {
        const ctx = await createWriteContext(options.network, options.debug);
        const signer = parseOptionalSigner(options.signer);
        const prepared = await buildDelegation({
          ctx,
          channelName,
          validUntil: parseUnixTimestamp(options.validUntil, "validUntil"),
        });
        const delegationToken = encodeDelegationToken(prepared, signer);

        if (isJsonMode()) {
          renderResult({
            ok: true,
            command: "delegation.sign",
            data: normalizeForJson({
              channelName,
              channelAddress: prepared.channelAddress,
              policyAddress: prepared.policyAddress,
              signer,
              delegation: prepared.delegation,
              signature: prepared.signature,
              delegationToken,
            }),
          });
          return;
        }

        spinner?.succeed("Delegation signed");
        console.log(chalk.cyan("\n🪪 Delegation Signature"));
        console.log(chalk.gray("─".repeat(60)));
        console.log(chalk.white(`   Channel: ${channelName} (${prepared.channelAddress})`));
        console.log(chalk.white(`   Policy: ${prepared.policyAddress}`));
        console.log(chalk.white(`   Tagger: ${prepared.delegation.tagger}`));
        if (signer) console.log(chalk.white(`   Signer: ${signer}`));
        console.log(chalk.white(`   Epoch: ${prepared.delegation.epoch}`));
        console.log(chalk.white(`   Valid Until: ${prepared.delegation.validUntil}`));
        console.log(chalk.cyan("\nSignature:"));
        console.log(chalk.white(`   ${prepared.signature}`));
        process.stdout.write(`${chalk.cyan("\nDelegation Token:")}\n`);
        process.stdout.write(`${chalk.white(`   ${delegationToken}`)}\n`);
        console.log(
          chalk.gray(
            "\nUse with: ets tags apply <target> <tags...> --attribution delegated --delegation-token <token>",
          ),
        );
      } catch (error: any) {
        spinner?.fail("Failed to sign delegation");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  delegation
    .command("bump-epoch")
    .description("Invalidate all prior delegations for the current tagger wallet")
    .option("-r, --channel <name>", "Channel used to resolve the policy plugin", "ETSChannel")
    .addHelpText(
      "after",
      `
Examples:
  $ ets delegation bump-epoch
  $ ets delegation bump-epoch --channel MyChannel --network baseSepolia`,
    )
    .action(async (_options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Bumping tagger epoch...").start();

      try {
        const ctx = await createWriteContext(options.network, options.debug);
        const channelAddress = await resolveChannelAddress(ctx, options.channel);
        const policyAddress = await resolveChannelPolicyAddress(ctx, channelAddress);
        const hash = await ctx.walletClient.writeContract({
          address: policyAddress,
          abi: ChannelApiPolicyPluginABI,
          functionName: "bumpEpoch",
          args: [],
        });

        spinner.text = "Waiting for confirmation...";
        const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });

        if (receipt.status !== "success") {
          spinner.fail("Transaction failed");
          process.exit(1);
        }

        const newEpoch = (await ctx.publicClient.readContract({
          address: policyAddress,
          abi: ChannelApiPolicyPluginABI,
          functionName: "taggerEpoch",
          args: [ctx.account],
        })) as bigint;

        if (isJsonMode()) {
          renderResult({
            ok: true,
            command: "delegation.bump-epoch",
            data: normalizeForJson({
              channelName: options.channel,
              channelAddress,
              policyAddress,
              tagger: ctx.account,
              newEpoch: newEpoch.toString(),
              transactionHash: hash,
            }),
          });
          return;
        }

        spinner.succeed("Tagger epoch bumped");
        console.log(chalk.green(`\n✅ Delegations revoked for ${ctx.account}`));
        console.log(chalk.white(`   New epoch: ${newEpoch}`));
        console.log(chalk.gray(`   Transaction: ${hash}`));
      } catch (error: any) {
        spinner.fail("Failed to bump epoch");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });
}
