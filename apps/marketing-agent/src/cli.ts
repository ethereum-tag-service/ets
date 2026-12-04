#!/usr/bin/env node
/**
 * ETS Marketing & Distribution CLI
 *
 * Mad Max says: "Every signal, a potential story. Every story, a node in the network."
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import chalk from "chalk";
import { Command } from "commander";
import { config } from "dotenv";

// Load environment variables
config();

// Get package.json for version
const __dirname = dirname(fileURLToPath(import.meta.url));
const packageJson = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf-8"));

// ASCII Art Header
const header = `
███████╗████████╗███████╗      ███╗   ███╗██████╗
██╔════╝╚══██╔══╝██╔════╝      ████╗ ████║██╔══██╗
█████╗     ██║   ███████╗█████╗██╔████╔██║██║  ██║
██╔══╝     ██║   ╚════██║╚════╝██║╚██╔╝██║██║  ██║
███████╗   ██║   ███████║      ██║ ╚═╝ ██║██████╔╝
╚══════╝   ╚═╝   ╚══════╝      ╚═╝     ╚═╝╚═════╝

Marketing & Distribution · Quiet Construction Phase
`;

const program = new Command();

program
  .name("ets-md")
  .description("ETS Marketing & Distribution - Automated content generation and signal harvesting")
  .version(packageJson.version)
  .addHelpText("before", chalk.cyan(header))
  .addHelpText(
    "after",
    `
${chalk.gray("Examples:")}
  $ ets-md status              ${chalk.dim("# Check system status")}
  $ ets-md harvest             ${chalk.dim("# Harvest signals and generate content")}
  $ ets-md approve             ${chalk.dim("# Review and approve queued content")}
  $ ets-md publish             ${chalk.dim("# Publish approved content")}
  $ ets-md publish --dry-run   ${chalk.dim("# Preview what would be published")}
  $ ets-md queue list          ${chalk.dim("# List queued content")}

${chalk.gray("Mad Max says:")} ${chalk.italic('"The quiet construction continues. Signal by signal."')}
`,
  );

// Status command
program
  .command("status")
  .description("Show system status and queue statistics")
  .action(async () => {
    const { statusCommand } = await import("./commands/status.js");
    await statusCommand();
  });

// Harvest command
program
  .command("harvest")
  .description("Harvest signals from various sources and generate content")
  .option("-s, --source <source>", "Specific source to harvest (github|blockchain|all)", "all")
  .option("-d, --dry-run", "Preview what would be generated without saving")
  .option("-v, --verbose", "Show detailed signal information")
  .option("-l, --limit <n>", "Maximum number of content items to generate", "5")
  .action(async (options) => {
    const { harvestCommand } = await import("./commands/harvest.js");
    await harvestCommand(options);
  });

// Approve command
program
  .command("approve")
  .description("Review and approve queued content for publishing")
  .option("-a, --auto", "Auto-approve all content (use with caution)")
  .option("-l, --limit <n>", "Review only N items", "10")
  .action(async (options) => {
    const { approveCommand } = await import("./commands/approve.js");
    await approveCommand(options);
  });

// Publish command
program
  .command("publish")
  .description("Publish approved content to social platforms (interactive by default)")
  .option("-d, --dry-run", "Preview what would be published without actually posting")
  .option("-p, --platform <platform>", "Publish to specific platform (farcaster|twitter|all)", "all")
  .option("-l, --limit <n>", "Maximum number of items to publish (enables batch mode)")
  .option("-b, --batch", "Batch mode - publish multiple items without interactive review")
  .option("-a, --auto", "Auto-publish mode - skip interactive prompts")
  .option("-c, --channel <channel>", "Farcaster channel to publish to (default: ets)")
  .action(async (options) => {
    const { publishCommand } = await import("./commands/publish.js");
    await publishCommand(options);
  });

// Queue command with subcommands
const queueCmd = program.command("queue").description("Manage the content queue");

queueCmd
  .command("list")
  .description("List all queued content")
  .option("-s, --status <status>", "Filter by status (pending|approved|published|rejected)")
  .action(async (options) => {
    const { queueListCommand } = await import("./commands/queue.js");
    await queueListCommand(options);
  });

queueCmd
  .command("stats")
  .description("Show queue statistics and rate limits")
  .action(async () => {
    const { queueStatsCommand } = await import("./commands/queue.js");
    await queueStatsCommand();
  });

queueCmd
  .command("clear")
  .description("Clear rejected content older than N days")
  .option("-d, --days <n>", "Clear items older than N days", "30")
  .action(async (options) => {
    const { queueClearCommand } = await import("./commands/queue.js");
    await queueClearCommand(options);
  });

// Init command (future: set up data directories, config)
program
  .command("init")
  .description("Initialize marketing agent configuration and data directories")
  .action(async () => {
    const { initCommand } = await import("./commands/init.js");
    await initCommand();
  });

// Config command (future: manage API keys, settings)
program
  .command("config")
  .description("Manage configuration and API keys")
  .argument("[key]", "Configuration key to get/set")
  .argument("[value]", "Value to set")
  .action(async (key, value) => {
    const { configCommand } = await import("./commands/config.js");
    await configCommand(key, value);
  });

// Generate command (standalone content generation)
program
  .command("generate")
  .description("Generate content without harvesting signals")
  .option("-v, --voice <voice>", "Voice to use (etsxyz|mikepaler)", "etsxyz")
  .option("-c, --count <n>", "Number of posts to generate", "1")
  .action(async (options) => {
    const { generateCommand } = await import("./commands/generate.js");
    await generateCommand(options);
  });

// Parse command line arguments
program.parse(process.argv);

// Show help if no command provided
if (!process.argv.slice(2).length) {
  program.outputHelp();
}
