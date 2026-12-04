/**
 * Config Command - Manage configuration
 */

import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";
import chalk from "chalk";

const CONFIG_PATH = "/Users/User/Sites/ets/apps/marketing-agent/config/settings.json";

export async function configCommand(key?: string, value?: string): Promise<void> {
  console.info(chalk.cyan("⚙️ Configuration Manager"));
  console.info(chalk.gray("━".repeat(50)));

  try {
    // Ensure config exists
    if (!existsSync(CONFIG_PATH)) {
      console.info(chalk.yellow("\n⚠️ No configuration found"));
      console.info(chalk.gray("Run 'ets-md init' to create default configuration"));
      return;
    }

    // Read current config
    const configData = await fs.readFile(CONFIG_PATH, "utf-8");
    const config = JSON.parse(configData);

    // If no arguments, show all config
    if (!key) {
      console.info(chalk.white("\nCurrent Configuration:\n"));
      console.info(formatConfig(config));
      console.info(chalk.gray("\n━".repeat(50)));
      console.info(chalk.dim("Use 'ets-md config <key> <value>' to update settings"));
      console.info(chalk.dim("Example: ets-md config rateLimits.daily 5"));
      return;
    }

    // Get specific key
    if (!value) {
      const val = getNestedValue(config, key);
      if (val === undefined) {
        console.info(chalk.red(`\n❌ Configuration key '${key}' not found`));
      } else {
        console.info(chalk.white(`\n${key}:`));
        console.info(chalk.green(JSON.stringify(val, null, 2)));
      }
      return;
    }

    // Set value
    console.info(chalk.yellow(`\n⚙️ Setting ${key} = ${value}`));

    // Parse value (handle booleans, numbers, etc.)
    let parsedValue: any = value;
    if (value === "true") parsedValue = true;
    else if (value === "false") parsedValue = false;
    else if (!Number.isNaN(Number(value))) parsedValue = Number(value);

    // Set nested value
    setNestedValue(config, key, parsedValue);

    // Save config
    await fs.writeFile(CONFIG_PATH, JSON.stringify(config, null, 2), "utf-8");
    console.info(chalk.green("✓ Configuration updated"));

    // Show new value
    console.info(chalk.white(`\nNew value for ${key}:`));
    console.info(chalk.green(JSON.stringify(getNestedValue(config, key), null, 2)));

    console.info(chalk.gray("\n━".repeat(50)));

    // Special messages for API keys
    if (key.includes("apiKeys")) {
      console.info(chalk.yellow("⚠️ API keys detected"));
      console.info(chalk.gray("Consider using environment variables for sensitive data"));
      console.info(chalk.gray("Export as: OPENAI_API_KEY, TWITTER_API_KEY, etc."));
    }
  } catch (error) {
    console.error(chalk.red("Error managing config:"), error);
    process.exit(1);
  }
}

/**
 * Format config for display
 */
function formatConfig(obj: any, indent = ""): string {
  let output = "";
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === "object" && value !== null) {
      output += chalk.yellow(`${indent}${key}:\n`);
      output += formatConfig(value, `${indent}  `);
    } else {
      output += `${indent}${chalk.cyan(key)}: ${chalk.white(JSON.stringify(value))}\n`;
    }
  }
  return output;
}

/**
 * Get nested value from object using dot notation
 */
function getNestedValue(obj: any, path: string): any {
  return path.split(".").reduce((current, key) => current?.[key], obj);
}

/**
 * Set nested value in object using dot notation
 */
function setNestedValue(obj: any, path: string, value: any): void {
  const keys = path.split(".");
  const lastKey = keys.pop()!;
  const target = keys.reduce((current, key) => {
    if (!(key in current)) {
      current[key] = {};
    }
    return current[key];
  }, obj);
  target[lastKey] = value;
}
