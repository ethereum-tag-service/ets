import { ETSTargetABI } from "@ethereum-tag-service/contracts/abis";
import chalk from "chalk";
import type { Command } from "commander";
import ora from "ora";
import { keccak256, toBytes } from "viem";
import { createReadContext, createWriteContext } from "../core/context.js";
import { SubgraphClient } from "../read-model/client.js";
import { fetchTargets as fetchTargetsFromSubgraph } from "../read-model/targets.js";

interface TargetData {
  targetURI: string;
  createdBy: string;
}

function isNumericTargetId(input: string): boolean {
  return /^\d+$/.test(input.trim());
}

function isHexTargetId(input: string): boolean {
  return /^0x[0-9a-fA-F]+$/.test(input.trim());
}

async function resolveTargetId(ctx: Awaited<ReturnType<typeof createReadContext>>, target: string): Promise<bigint> {
  const trimmed = target.trim();
  if (isNumericTargetId(trimmed) || isHexTargetId(trimmed)) return BigInt(trimmed);

  return (await ctx.publicClient.readContract({
    address: ctx.contracts.target,
    abi: ETSTargetABI,
    functionName: "computeTargetId",
    args: [target],
  })) as bigint;
}

function formatTargetOrigin(
  ctx: Awaited<ReturnType<typeof createReadContext>>,
  creator: string,
  indent: string,
): string {
  const isImplicit = creator.toLowerCase() === ctx.contracts.core.toLowerCase();
  if (isImplicit) return chalk.gray(`${indent}Origin: tagging (created implicitly via applyTags)`);
  return chalk.gray(`${indent}Creator: ${creator} (explicit registration)`);
}

export function setupTargetCommands(program: Command) {
  const targets = program.command("targets").description("Manage ETS targets");
  targets.action(() => {
    targets.outputHelp();
  });

  targets
    .command("create")
    .description("Create a new target")
    .argument("[url]", "Target URL (auto-generates if not provided)")
    .addHelpText(
      "after",
      `
Examples:
  $ ets targets create "https://ethereum.org"
  $ ets targets create "ipfs://QmXxx..."
  $ ets targets create  # Auto-generates a random image URL

Target metadata is supplied with the tagging transaction itself:
  $ ets tags apply <url> <tags...> --target-data '{"title":"..."}'`,
    )
    .action(async (url: string | undefined, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Creating target...").start();

      try {
        const ctx = await createWriteContext(options.network, options.debug);

        // Auto-generate URL if not provided - use picsum.photos for real images
        const targetURL = url || `https://picsum.photos/800/600?random=${Date.now()}`;
        spinner.text = `Creating target: ${targetURL}`;

        // Check if target already exists by URI
        const targetExists = await ctx.publicClient.readContract({
          address: ctx.contracts.target,
          abi: ETSTargetABI,
          functionName: "targetExistsByURI",
          args: [targetURL],
        });

        if (targetExists) {
          // Get the target ID for display
          const targetId = await ctx.publicClient.readContract({
            address: ctx.contracts.target,
            abi: ETSTargetABI,
            functionName: "computeTargetId",
            args: [targetURL],
          });

          spinner.warn("Target already exists!");
          console.log(chalk.yellow(`\n⚠️  Target ID: ${targetId}`));
          console.log(chalk.yellow(`   URL: ${targetURL}`));
          return;
        }

        // Create the target
        const hash = await ctx.walletClient.writeContract({
          address: ctx.contracts.target,
          abi: ETSTargetABI,
          functionName: "createTarget",
          args: [targetURL],
        });

        spinner.text = "Waiting for confirmation...";
        const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });

        if (receipt.status === "success") {
          // Find TargetCreated event
          const targetCreatedEvent = receipt.logs.find(
            (log) => log.topics[0] === keccak256(toBytes("TargetCreated(uint256)")),
          );

          let targetId: bigint;
          if (targetCreatedEvent?.topics[1]) {
            targetId = BigInt(targetCreatedEvent.topics[1]);
          } else {
            // Compute target ID if event not found
            targetId = (await ctx.publicClient.readContract({
              address: ctx.contracts.target,
              abi: ETSTargetABI,
              functionName: "computeTargetId",
              args: [targetURL],
            })) as bigint;
          }

          spinner.succeed("Target created successfully!");
          console.log(chalk.green("\n✅ Target Details:"));
          console.log(chalk.white(`   Target ID: ${targetId}`));
          console.log(chalk.white(`   URL: ${targetURL}`));
          console.log(chalk.gray(`   Transaction: ${hash}`));
          console.log(chalk.gray(`   Block: ${receipt.blockNumber}`));
          console.log(
            chalk.gray("   Metadata: supply target data with the tagging input (ets tags apply --target-data ...)"),
          );
        } else {
          spinner.fail("Transaction failed");
        }
      } catch (error: any) {
        spinner.fail("Failed to create target");

        if (error.message?.includes("Target already exists")) {
          console.error(chalk.yellow("⚠️  Target with this URL already exists"));
        } else {
          console.error(chalk.red(`❌ Error: ${error.message}`));
        }
        process.exit(1);
      }
    });

  targets
    .command("info")
    .description("Get target information")
    .argument("<target>", "Target URI, numeric ID, or hex ID")
    .addHelpText(
      "after",
      `
Examples:
  $ ets targets info "https://ets.xyz"
  $ ets targets info 12345
  $ ets targets info 0x1234...  # Hex ID also accepted`,
    )
    .action(async (targetInput: string, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Loading target info...").start();

      try {
        const ctx = await createReadContext(options.network, options.debug);
        const targetId = await resolveTargetId(ctx, targetInput);

        // Check if target exists
        const targetExists = await ctx.publicClient.readContract({
          address: ctx.contracts.target,
          abi: ETSTargetABI,
          functionName: "targetExistsById",
          args: [targetId],
        });

        if (!targetExists) {
          spinner.fail("Target not found");
          console.error(chalk.red(`❌ No target found for: ${targetInput}`));
          console.error(chalk.gray(`   Target ID: ${targetId}`));
          process.exit(1);
        }

        // Get target details
        const target = (await ctx.publicClient.readContract({
          address: ctx.contracts.target,
          abi: ETSTargetABI,
          functionName: "getTargetById",
          args: [targetId],
        })) as TargetData;

        spinner.succeed("Target info loaded");

        console.log(chalk.cyan(`\n🎯 Target ID: ${targetId}`));
        console.log(chalk.gray("─".repeat(60)));
        console.log(chalk.white(`  URI: ${target.targetURI}`));
        console.log(formatTargetOrigin(ctx, target.createdBy, "  "));
        console.log(
          chalk.gray(
            "  Metadata: carried as immutable TargetDataObserved observations; query the subgraph for this target's observations",
          ),
        );
      } catch (error: any) {
        spinner.fail("Failed to load target info");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  targets
    .command("list")
    .description("List recent targets")
    .option("-l, --limit <number>", "Number of targets to show", "10")
    .action(async (_options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Loading targets...").start();

      try {
        const ctx = await createReadContext(options.network, options.debug);
        const limit = Number.parseInt(options.limit);

        // Try subgraph first (fast, paginated), fall back to RPC
        if (ctx.subgraphUrl) {
          try {
            const client = new SubgraphClient(ctx.subgraphUrl);
            const targets = await fetchTargetsFromSubgraph(client, { first: limit });
            spinner.succeed("Targets loaded (via subgraph)");

            if (targets.length === 0) {
              console.log(chalk.yellow("\nNo targets found"));
              console.log(chalk.gray("Use 'ets targets create <url>' to create a target"));
            } else {
              console.log(chalk.cyan(`\n🎯 Recent Targets (${targets.length})`));
              console.log(chalk.gray("─".repeat(60)));

              for (const t of targets) {
                const createdDate = new Date(Number(t.created) * 1000).toLocaleDateString();
                console.log(chalk.white(`\n  ID: ${t.id}`));
                console.log(chalk.gray(`    URI: ${t.targetURI}`));
                console.log(chalk.gray(`    Created: ${createdDate}`));
                console.log(formatTargetOrigin(ctx, t.createdBy, "    "));
              }
            }
            return;
          } catch (subgraphError: any) {
            spinner.warn("Subgraph unavailable; falling back to RPC log scan");
            console.warn(
              chalk.yellow(`⚠️  subgraph unavailable: ${subgraphError.message}; falling back to RPC log scan.`),
            );
            spinner.text = "Loading targets via RPC (slower)...";
          }
        }

        // RPC fallback: event log scan (slower, unbounded)
        const publicClient = ctx.publicClient;
        const targetAddress = ctx.contracts.target;

        const events = await publicClient.getLogs({
          address: targetAddress,
          event: {
            type: "event",
            name: "TargetCreated",
            inputs: [{ type: "uint256", name: "targetId", indexed: false }],
          },
          fromBlock: ctx.deploymentBlock,
          toBlock: "latest",
        });

        spinner.succeed("Targets loaded (via RPC)");

        if (events.length === 0) {
          console.log(chalk.yellow("\nNo targets found"));
          console.log(chalk.gray("Use 'ets targets create <url>' to create a target"));
        } else {
          const shown = Math.min(limit, events.length);
          const recentEvents = events.slice(-shown).reverse();

          console.log(chalk.cyan(`\n🎯 Recent Targets (showing ${shown} of ${events.length} total)`));
          console.log(chalk.gray("─".repeat(60)));

          for (const event of recentEvents) {
            try {
              let targetId: bigint;
              if (event.args?.targetId) {
                targetId = event.args.targetId as bigint;
              } else if (event.topics?.[1]) {
                targetId = BigInt(event.topics[1]);
              } else {
                continue;
              }
              if (targetId === 0n) continue;

              const target = (await publicClient.readContract({
                address: targetAddress,
                abi: ETSTargetABI,
                functionName: "getTargetById",
                args: [targetId],
              })) as TargetData;

              const block = await publicClient.getBlock({ blockNumber: event.blockNumber });
              const createdDate = new Date(Number(block.timestamp) * 1000).toLocaleDateString();

              console.log(chalk.white(`\n  ID: ${targetId}`));
              console.log(chalk.gray(`    URI: ${target.targetURI}`));
              console.log(chalk.gray(`    Created: ${createdDate}`));
              console.log(formatTargetOrigin(ctx, target.createdBy, "    "));
            } catch (error: any) {
              console.log(chalk.red(`    Error loading target: ${error.message}`));
            }
          }
        }
      } catch (error: any) {
        spinner.fail("Failed to list targets");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });
}
