#!/usr/bin/env node

// Load config from ~/.config/ets/.env (inline env vars take precedence)
import { existsSync } from "node:fs";
import { join } from "node:path";
import dotenv from "dotenv";

const configDir = join(process.env.XDG_CONFIG_HOME || join(process.env.HOME || "~", ".config"), "ets");
const envFile = join(configDir, ".env");
if (existsSync(envFile)) dotenv.config({ path: envFile });

import chalk from "chalk";
import { Command } from "commander";
import { version } from "../package.json";
import { setupChannelCommands } from "./commands/channel.js";
import { setupDelegationCommands } from "./commands/delegation.js";
import { setupInfoCommands } from "./commands/info.js";
import { setupRoleCommands } from "./commands/roles.js";
import { setupTagCommands } from "./commands/tags.js";
import { setupTargetCommands } from "./commands/targets.js";
import { setupTestDataCommands } from "./commands/testdata.js";
import { setOutputFormat } from "./output/renderer.js";
import type { OutputFormat } from "./output/types.js";
import { getNetwork } from "./utils/network.js";

const program = new Command();

program
  .name("ets")
  .description("CLI for interacting with ETS (Ethereum Tag Service) smart contracts")
  .version(version)
  .option("-n, --network <network>", "Network to use", process.env.NETWORK || "localhost")
  .option("-d, --debug", "Enable debug output", process.env.DEBUG === "true")
  .option("-o, --output <format>", "Output format: text, json, quiet", "text")
  .hook("preAction", async (thisCommand, actionCommand) => {
    const options = thisCommand.opts();

    // Set output format before any command runs
    setOutputFormat(options.output as OutputFormat);

    // Skip network validation for config command
    if (actionCommand.name() === "config") return;

    if (options.debug) {
      console.log(chalk.gray("Debug mode enabled"));
      console.log(chalk.gray(`Network: ${options.network}`));
    }

    // Validate network configuration
    try {
      getNetwork(options.network);
    } catch (_error) {
      console.error(chalk.red(`❌ Error: Invalid network "${options.network}"`));
      console.log(chalk.yellow("Supported networks: localhost, anvilFork, baseSepolia, staging, base"));
      process.exit(1);
    }
  });

// Config command — show current settings
program
  .command("config")
  .description("Show current CLI configuration")
  .action(async (_options, command) => {
    const opts = command.optsWithGlobals();
    const network = opts.network;
    const hasKey = !!process.env.PRIVATE_KEY;
    const configLoaded = existsSync(envFile);

    console.log(chalk.cyan("\n⚙️  ETS CLI Configuration"));
    console.log(chalk.gray("─".repeat(50)));
    console.log(chalk.white(`  Config:      ${envFile}`) + (configLoaded ? "" : chalk.yellow(" (not found)")));
    console.log(
      chalk.white(`  Network:     ${network}`) +
        (process.env.NETWORK ? chalk.gray(" (from .env)") : chalk.gray(" (default)")),
    );
    console.log(
      chalk.white(`  Private Key: ${hasKey ? chalk.green("set") : chalk.yellow("not set")}`) +
        (!hasKey ? chalk.gray(" (read-only mode)") : ""),
    );

    let networkOk = false;
    try {
      const net = getNetwork(network);
      networkOk = true;
      console.log(chalk.white(`  Chain ID:    ${net.chainId}`));
      console.log(chalk.white(`  RPC URL:     ${net.rpcUrl}`));
    } catch (e: any) {
      console.log(chalk.yellow(`  Network:     "${network}" — ${e.message || "not configured"}`));
    }

    if (hasKey) {
      try {
        const { privateKeyToAccount } = await import("viem/accounts");
        const key = process.env.PRIVATE_KEY!.startsWith("0x")
          ? process.env.PRIVATE_KEY!
          : `0x${process.env.PRIVATE_KEY!}`;
        const account = privateKeyToAccount(key as `0x${string}`);
        console.log(chalk.white(`  Account:     ${account.address}`));
      } catch {
        console.log(chalk.yellow("  Account:     invalid key format"));
      }
    }

    console.log(chalk.cyan("\n📝 To configure:"));
    console.log(chalk.gray(`  Edit ${envFile}:`));
    console.log(chalk.gray(""));
    console.log(chalk.white("    NETWORK=baseSepolia"));
    console.log(chalk.white("    PRIVATE_KEY=0x...                  # for write commands"));
    console.log(chalk.white("    RPC_URL_BASE_SEPOLIA=https://...   # optional, default: sepolia.base.org"));
    console.log(chalk.white("    RPC_URL_BASE=https://...           # optional, default: mainnet.base.org"));

    if (!networkOk || network === "localhost") {
      console.log(chalk.yellow("\n⚠  Tip: Set NETWORK=baseSepolia in .env for the testnet launch."));
    }
  });

// Add command groups
setupChannelCommands(program);
setupDelegationCommands(program);
setupRoleCommands(program);
setupInfoCommands(program);
setupTagCommands(program);
setupTargetCommands(program);
setupTestDataCommands(program);

// Show help if no command provided (exit 0, not 1)
if (!process.argv.slice(2).length) {
  program.outputHelp();
  process.exit(0);
}

// Parse arguments — must use parseAsync for async command actions
await program.parseAsync();
