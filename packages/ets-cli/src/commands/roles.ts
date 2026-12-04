import chalk from "chalk";
import type { Command } from "commander";
import ora from "ora";
import { formatEther } from "viem";
import { createReadContext, createWriteContext } from "../core/context.js";

export function setupRoleCommands(program: Command) {
  const roles = program.command("roles").description("Manage and check ETS roles");
  roles.action(() => {
    roles.outputHelp();
  });

  roles
    .command("check")
    .description("Check roles for an address")
    .argument("[address]", "Address to check (defaults to current wallet)")
    .action(async (address: string | undefined, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Checking roles...").start();

      try {
        const ctx = await createReadContext(options.network, options.debug);
        const { ETSAccessControlsABI } = await import("@ethereum-tag-service/contracts/abis");
        const abi = ETSAccessControlsABI;
        const acAddr = ctx.contracts.accessControls;

        // Use provided address or get from wallet
        let checkAddress: string;
        if (address) {
          checkAddress = address;
        } else {
          const writeCtx = await createWriteContext(options.network, options.debug);
          checkAddress = writeCtx.account;
        }

        // Get role hashes
        const [CHANNEL_ADMIN_ROLE, SMART_CONTRACT_ROLE, CHANNEL_FACTORY_ROLE, DEFAULT_ADMIN_ROLE] = await Promise.all([
          ctx.publicClient.readContract({ address: acAddr, abi, functionName: "CHANNEL_ADMIN_ROLE", args: [] }),
          ctx.publicClient.readContract({ address: acAddr, abi, functionName: "SMART_CONTRACT_ROLE", args: [] }),
          ctx.publicClient.readContract({ address: acAddr, abi, functionName: "CHANNEL_FACTORY_ROLE", args: [] }),
          ctx.publicClient.readContract({ address: acAddr, abi, functionName: "DEFAULT_ADMIN_ROLE", args: [] }),
        ]);

        // Check roles
        const roleChecks = await Promise.all([
          ctx.publicClient.readContract({
            address: acAddr,
            abi,
            functionName: "hasRole",
            args: [DEFAULT_ADMIN_ROLE, checkAddress],
          }),
          ctx.publicClient.readContract({
            address: acAddr,
            abi,
            functionName: "hasRole",
            args: [CHANNEL_ADMIN_ROLE, checkAddress],
          }),
          ctx.publicClient.readContract({
            address: acAddr,
            abi,
            functionName: "hasRole",
            args: [SMART_CONTRACT_ROLE, checkAddress],
          }),
          ctx.publicClient.readContract({
            address: acAddr,
            abi,
            functionName: "hasRole",
            args: [CHANNEL_FACTORY_ROLE, checkAddress],
          }),
        ]);

        // Check if owns channel
        const ownsChannel = await ctx.publicClient.readContract({
          address: acAddr,
          abi,
          functionName: "isChannelByOwner",
          args: [checkAddress],
        });

        spinner.succeed("Roles checked");

        console.log(chalk.cyan(`\n🔐 Roles for: ${checkAddress}`));
        console.log(chalk.gray("─".repeat(60)));

        const roleNames = ["DEFAULT_ADMIN_ROLE", "CHANNEL_ADMIN_ROLE", "SMART_CONTRACT_ROLE", "CHANNEL_FACTORY_ROLE"];

        let hasAnyRole = false;
        roleChecks.forEach((hasRole, index) => {
          if (hasRole) {
            console.log(chalk.green(`  ✅ ${roleNames[index]}`));
            hasAnyRole = true;
          }
        });

        if (!hasAnyRole) {
          console.log(chalk.yellow("  ❌ No roles assigned"));
        }

        if (ownsChannel) {
          const channelAddress = await ctx.publicClient.readContract({
            address: acAddr,
            abi,
            functionName: "getChannelAddressFromOwner",
            args: [checkAddress],
          });
          console.log(chalk.blue(`\n  📦 Owns channel: ${channelAddress}`));
        }

        // Also show balance
        const balance = await ctx.publicClient.getBalance({ address: checkAddress as `0x${string}` });
        console.log(chalk.gray(`\n  💰 Balance: ${formatEther(balance)} ETH`));
      } catch (error: any) {
        spinner.fail("Failed to check roles");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  roles
    .command("list")
    .description("List all role assignments")
    .action(async (_options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Loading role assignments...").start();

      try {
        const ctx = await createReadContext(options.network, options.debug);
        const { ETSAccessControlsABI } = await import("@ethereum-tag-service/contracts/abis");
        const abi = ETSAccessControlsABI;
        const acAddr = ctx.contracts.accessControls;
        const factoryAddress = ctx.contracts.channelFactory;

        // Check if factory has role
        const CHANNEL_FACTORY_ROLE = await ctx.publicClient.readContract({
          address: acAddr,
          abi,
          functionName: "CHANNEL_FACTORY_ROLE",
          args: [],
        });

        const factoryHasRole = await ctx.publicClient.readContract({
          address: acAddr,
          abi,
          functionName: "hasRole",
          args: [CHANNEL_FACTORY_ROLE, factoryAddress],
        });

        spinner.succeed("Role assignments loaded");

        console.log(chalk.cyan("\n📋 System Role Assignments"));
        console.log(chalk.gray("─".repeat(60)));

        console.log(chalk.white(`\nChannelFactory (${factoryAddress}):`));
        console.log(`  CHANNEL_FACTORY_ROLE: ${factoryHasRole ? chalk.green("✅") : chalk.red("❌")}`);

        console.log(chalk.yellow("\n💡 To check a specific address, use:"));
        console.log(chalk.gray("  ets roles check <address>"));
      } catch (error: any) {
        spinner.fail("Failed to list roles");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });
}
