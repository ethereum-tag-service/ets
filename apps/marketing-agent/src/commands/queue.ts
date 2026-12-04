/**
 * Queue Commands - Manage the content queue
 */

import chalk from "chalk";
import { queueManager } from "../queue/manager.js";
import { FileStorage } from "../queue/storage.js";

interface ListOptions {
  status?: string;
}

interface ClearOptions {
  days?: string;
}

/**
 * List queued content
 */
export async function queueListCommand(options: ListOptions): Promise<void> {
  console.info(chalk.cyan("📝 Content Queue"));
  console.info(chalk.gray("━".repeat(50)));

  try {
    const storage = new FileStorage("/Users/User/Sites/ets/apps/marketing-agent/data");
    let items = [];

    // Get items based on status filter
    switch (options.status) {
      case "pending":
        items = await storage.getQueueItems();
        break;
      case "approved":
        items = await storage.getApprovedContent();
        break;
      case "published":
        items = await storage.getPublishedContent();
        break;
      case "rejected":
        items = await storage.getRejectedContent();
        break;
      default: {
        // Get all
        const queue = await storage.getQueueItems();
        const approved = await storage.getApprovedContent();
        items = [...queue, ...approved];
      }
    }

    if (items.length === 0) {
      console.info(chalk.yellow("\n⚠️ No content found"));
      if (options.status) {
        console.info(chalk.gray(`No ${options.status} items`));
      } else {
        console.info(chalk.gray("Queue is empty. Run 'ets-md harvest' to generate content"));
      }
      return;
    }

    console.info(chalk.white(`\nFound ${items.length} items:\n`));

    // Display items
    for (const item of items) {
      // Check if this is a QueueItem (has content property that's an object) or a Content object directly
      const isQueueItem =
        typeof item === "object" &&
        "content" in item &&
        typeof item.content === "object" &&
        item.content !== null &&
        "id" in item.content;
      const content = isQueueItem ? item.content : item;
      const priority = isQueueItem && "priority" in item ? item.priority : 5;

      // Type guard for Content
      if (typeof content === "object" && "id" in content) {
        console.info(chalk.gray("─".repeat(50)));
        console.info(chalk.cyan(`ID: ${content.id}`));
        console.info(`Voice: ${chalk.blue(content.voice)}`);
        console.info(`Status: ${getStatusColor(content.status)}`);
        console.info(`Platform: ${content.platform}`);
        console.info(`Priority: ${priority}/10`);
        console.info(`Created: ${new Date(content.createdAt).toLocaleString()}`);
        console.info(chalk.white(`\n"${content.content}"\n`));
      }
    }

    console.info(chalk.gray("━".repeat(50)));
  } catch (error) {
    console.error(chalk.red("Error listing queue:"), error);
    process.exit(1);
  }
}

/**
 * Show queue statistics
 */
export async function queueStatsCommand(): Promise<void> {
  console.info(chalk.cyan("📊 Queue Statistics"));
  console.info(chalk.gray("━".repeat(50)));

  try {
    const stats = await queueManager.getStats();

    console.info(chalk.white("\nContent Status:"));
    console.info(`  Pending: ${chalk.yellow(stats.queue)}`);
    console.info(`  Approved: ${chalk.green(stats.approved)}`);
    console.info(`  Published: ${chalk.blue(stats.published)}`);
    console.info(`  Rejected: ${chalk.red(stats.rejected)}`);
    console.info(`  Total: ${stats.queue + stats.approved + stats.published + stats.rejected}`);

    console.info(chalk.white("\nRate Limits:"));
    console.info(
      `  Daily: ${stats.todayPublished}/${stats.dailyLimit} (${chalk.green(`${stats.dailyRemaining} remaining`)})`,
    );
    console.info(
      `  Weekly: ${stats.weekPublished}/${stats.weeklyLimit} (${chalk.green(`${stats.weeklyRemaining} remaining`)})`,
    );

    if (stats.dailyRemaining === 0) {
      console.info(chalk.yellow("\n⚠️ Daily limit reached. Content will be queued for tomorrow."));
    }

    if (stats.weeklyRemaining === 0) {
      console.info(chalk.yellow("\n⚠️ Weekly limit reached. Content will be queued for next week."));
    }

    console.info(chalk.gray("\n━".repeat(50)));

    // Recommendations
    if (stats.queue === 0 && stats.approved === 0) {
      console.info(chalk.dim("💡 Run 'ets-md harvest' to generate content"));
    } else if (stats.queue > 0) {
      console.info(chalk.dim(`💡 Run 'ets-md approve' to review ${stats.queue} pending items`));
    } else if (stats.approved > 0) {
      console.info(chalk.dim(`💡 ${stats.approved} items approved and ready for publishing`));
    }
  } catch (error) {
    console.error(chalk.red("Error getting stats:"), error);
    process.exit(1);
  }
}

/**
 * Clear old rejected content
 */
export async function queueClearCommand(options: ClearOptions): Promise<void> {
  console.info(chalk.cyan("🗑️ Clear Rejected Content"));
  console.info(chalk.gray("━".repeat(50)));

  try {
    const days = Number.parseInt(options.days || "30");
    const storage = new FileStorage("/Users/User/Sites/ets/apps/marketing-agent/data");

    console.info(chalk.yellow(`\n⚠️ This will delete rejected content older than ${days} days`));

    const deleted = await storage.cleanupRejected(days);

    if (deleted === 0) {
      console.info(chalk.gray("\nNo old rejected content to clear"));
    } else {
      console.info(chalk.green(`\n✓ Deleted ${deleted} rejected items`));
    }

    console.info(chalk.gray("\n━".repeat(50)));
  } catch (error) {
    console.error(chalk.red("Error clearing content:"), error);
    process.exit(1);
  }
}

/**
 * Helper: Get colored status
 */
function getStatusColor(status: string): string {
  switch (status) {
    case "draft":
    case "queued":
      return chalk.yellow(status);
    case "approved":
      return chalk.green(status);
    case "published":
      return chalk.blue(status);
    case "rejected":
      return chalk.red(status);
    default:
      return chalk.gray(status);
  }
}
