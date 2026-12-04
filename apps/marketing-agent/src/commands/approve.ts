/**
 * Approve Command - Review and approve queued content
 */

import readline from "node:readline/promises";
import chalk from "chalk";
import { queueManager } from "../queue/manager.js";

interface ApproveOptions {
  auto?: boolean;
  limit?: string;
}

export async function approveCommand(options: ApproveOptions): Promise<void> {
  console.info(chalk.cyan("👁️ Content Approval"));
  console.info(chalk.gray("━".repeat(50)));

  // Create readline interface for user input
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    // Get queue stats
    const stats = await queueManager.getStats();
    console.info(chalk.yellow("\n📊 Queue Status:"));
    console.info(`  Pending: ${chalk.yellow(stats.queue)}`);
    console.info(`  Daily remaining: ${chalk.green(stats.dailyRemaining)}/${stats.dailyLimit}`);
    console.info(`  Weekly remaining: ${chalk.green(stats.weeklyRemaining)}/${stats.weeklyLimit}`);

    if (stats.queue === 0) {
      console.info(chalk.yellow("\n⚠️ No content in queue"));
      console.info(chalk.gray("Run 'ets-md harvest' to generate content"));
      rl.close();
      return;
    }

    // Review items
    let reviewed = 0;
    let approved = 0;
    let rejected = 0;
    const limit = Number.parseInt(options.limit || "10");
    const reviewedIds = new Set<string>(); // Track reviewed items in this session

    console.info(chalk.gray(`\n${"─".repeat(50)}`));

    while (reviewed < limit && reviewed < stats.queue) {
      const item = await queueManager.getNextForApproval(reviewedIds);
      if (!item) break;

      reviewedIds.add(item.content.id); // Mark as seen

      reviewed++;
      console.info(chalk.cyan(`\n[${reviewed}/${Math.min(stats.queue, limit)}] Content Review:`));
      console.info(chalk.gray(`  ID: ${item.content.id}`));
      console.info(chalk.gray(`  Voice: ${chalk.blue(item.content.voice)}`));
      console.info(chalk.gray(`  Platform: ${item.content.platform}`));
      console.info(chalk.gray(`  Priority: ${item.priority}/10`));

      if (item.signal) {
        console.info(chalk.gray(`  Signal: ${item.signal.type}/${item.signal.subtype}`));
        console.info(chalk.gray(`  Significance: ${item.signal.significance}/10`));
      }

      console.info(chalk.white(`\n  "${item.content.content}"\n`));

      // Get user decision
      let action: string;
      if (options.auto) {
        action = "a";
        console.info(chalk.green("  → Auto-approved"));
      } else {
        const prompt = chalk.yellow("  [A]pprove, [R]eject, [S]kip, [Q]uit: ");
        const answer = await rl.question(prompt);
        action = answer.toLowerCase();
      }

      switch (action) {
        case "a":
        case "approve":
          await queueManager.approve(item.content.id);
          console.info(chalk.green("  ✓ Approved"));
          approved++;
          break;

        case "r":
        case "reject":
          if (!options.auto) {
            const reason = await rl.question(chalk.gray("  Reason (optional): "));
            await queueManager.reject(item.content.id, reason || undefined);
          } else {
            await queueManager.reject(item.content.id);
          }
          console.info(chalk.red("  ✗ Rejected"));
          rejected++;
          break;

        case "s":
        case "skip":
          console.info(chalk.gray("  → Skipped"));
          break;

        case "q":
        case "quit":
          console.info(chalk.yellow("\n⚠️ Exiting review"));
          rl.close();
          return;

        default:
          console.info(chalk.gray("  → Skipped (invalid input)"));
      }

      console.info(chalk.gray("─".repeat(50)));
    }

    // Final summary
    const finalStats = await queueManager.getStats();
    console.info(chalk.green("\n✓ Review complete"));
    console.info(chalk.gray(`  Reviewed: ${reviewed}`));
    console.info(chalk.gray(`  Approved: ${chalk.green(approved.toString())}`));
    console.info(chalk.gray(`  Rejected: ${chalk.red(rejected.toString())}`));
    console.info(chalk.gray(`  Remaining in queue: ${finalStats.queue}`));
    console.info(chalk.gray(`  Ready to publish: ${finalStats.approved}`));

    if (finalStats.approved > 0) {
      console.info(chalk.dim("\nContent approved and ready for publishing"));
      console.info(chalk.dim("(Publishing requires API keys to be configured)"));
    }

    rl.close();
  } catch (error) {
    console.error(chalk.red("\n❌ Error during approval:"), error);
    rl.close();
    process.exit(1);
  }
}
