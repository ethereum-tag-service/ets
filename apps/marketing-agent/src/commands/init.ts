/**
 * Init Command - Initialize marketing agent
 */

import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";
import { join } from "node:path";
import chalk from "chalk";

const DATA_DIR = "/Users/User/Sites/ets/apps/marketing-agent/data";

export async function initCommand(): Promise<void> {
  console.info(chalk.cyan("🚀 Initializing Marketing Agent"));
  console.info(chalk.gray("━".repeat(50)));

  try {
    // Create data directories
    const dirs = [
      join(DATA_DIR, "queue"),
      join(DATA_DIR, "approved"),
      join(DATA_DIR, "published"),
      join(DATA_DIR, "rejected"),
      join(DATA_DIR, "overflow"),
    ];

    console.info(chalk.yellow("\n📁 Creating data directories..."));

    for (const dir of dirs) {
      if (existsSync(dir)) {
        console.info(chalk.gray(`  ✓ ${dir.split("/").pop()} (exists)`));
      } else {
        await fs.mkdir(dir, { recursive: true });
        console.info(chalk.green(`  ✓ ${dir.split("/").pop()} (created)`));
      }
    }

    // Check for config file
    const configPath = join(DATA_DIR, "..", "config", "settings.json");
    if (!existsSync(configPath)) {
      console.info(chalk.yellow("\n⚙️ Creating default configuration..."));

      const defaultConfig = {
        phase: "quiet-construction",
        rateLimits: {
          daily: 3,
          weekly: 10,
        },
        voices: {
          etsxyz: {
            enabled: true,
            frequency: { min: 1, max: 3, unit: "week" },
          },
          mikepaler: {
            enabled: false,
            frequency: { min: 1, max: 2, unit: "week" },
          },
        },
        harvesters: {
          github: { enabled: true },
          blockchain: { enabled: false },
          development: { enabled: false },
        },
        significanceThreshold: 3,
      };

      await fs.mkdir(join(DATA_DIR, "..", "config"), { recursive: true });
      await fs.writeFile(configPath, JSON.stringify(defaultConfig, null, 2), "utf-8");
      console.info(chalk.green("  ✓ Created default configuration"));
    } else {
      console.info(chalk.gray("\n⚙️ Configuration already exists"));
    }

    console.info(chalk.green("\n✓ Marketing agent initialized"));
    console.info(chalk.gray("\n━".repeat(50)));

    console.info(chalk.white("\nNext steps:"));
    console.info(chalk.dim("  1. Run 'ets-md config' to set up API keys (when available)"));
    console.info(chalk.dim("  2. Run 'ets-md harvest' to generate your first content"));
    console.info(chalk.dim("  3. Run 'ets-md approve' to review generated content"));
    console.info(chalk.dim('\nMad Max says: "The quiet construction begins."'));
  } catch (error) {
    console.error(chalk.red("Error during initialization:"), error);
    process.exit(1);
  }
}
