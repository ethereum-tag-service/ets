/**
 * Status Command - Show system status
 */

import chalk from "chalk";
import { queueManager } from "../queue/manager.js";

export async function statusCommand(): Promise<void> {
  console.info(chalk.cyan("📊 Marketing Agent Status"));
  console.info(chalk.gray("━".repeat(50)));

  try {
    // Get queue statistics
    const stats = await queueManager.getStats();

    // Phase information
    console.info(`Phase: ${chalk.yellow("Deep Quiet Construction")}`);
    console.info(chalk.gray("Strategy: Building in silence, speaking in riddles"));
    console.info("");

    // Queue status
    console.info(chalk.white("Queue Status:"));
    console.info(`  Pending: ${chalk.yellow(stats.queue)}`);
    console.info(`  Approved: ${chalk.green(stats.approved)}`);
    console.info(`  Published: ${chalk.blue(stats.published)}`);
    console.info(`  Rejected: ${chalk.red(stats.rejected)}`);
    console.info("");

    // Rate limits
    console.info(chalk.white("Rate Limits:"));
    console.info(
      `  Today: ${chalk.cyan(stats.todayPublished)}/${stats.dailyLimit} (${chalk.green(stats.dailyRemaining)} remaining)`,
    );
    console.info(
      `  This week: ${chalk.cyan(stats.weekPublished)}/${stats.weeklyLimit} (${chalk.green(stats.weeklyRemaining)} remaining)`,
    );
    console.info("");

    // System components
    console.info(chalk.white("Components:"));
    console.info(`  Harvesters: ${chalk.gray("GitHub (ready)")}`);
    console.info(`  Voices: ${chalk.gray("@etsxyz (active)")}`);
    console.info(`  Publishers: ${chalk.yellow("Not configured (need API keys)")}`);

    console.info(chalk.gray("━".repeat(50)));

    // Next steps based on status
    if (stats.queue === 0) {
      console.info(chalk.dim("💡 Run 'ets-md harvest' to collect signals"));
    } else if (stats.approved === 0) {
      console.info(chalk.dim("💡 Run 'ets-md approve' to review queued content"));
    } else {
      console.info(chalk.dim("💡 Content approved and ready for publishing"));
    }
  } catch (error) {
    console.error(chalk.red("Error getting status:"), error);
    process.exit(1);
  }
}
