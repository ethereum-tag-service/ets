/**
 * Publish Command - Publish approved content to social platforms
 */

import readline from "node:readline/promises";
import chalk from "chalk";
import { FarcasterPublisher } from "../publishers/farcaster.js";
import { queueManager } from "../queue/manager.js";
import { FileStorage } from "../queue/storage.js";
import type { Content, PublishResult } from "../types.js";

interface PublishOptions {
  dryRun?: boolean;
  platform?: "farcaster" | "twitter" | "all";
  limit?: string;
  channel?: string;
  batch?: boolean; // Batch mode (publish multiple at once)
  auto?: boolean; // Auto-publish without prompting
}

// Initialize storage
const storage = new FileStorage("/Users/User/Sites/ets/apps/marketing-agent/data");

/**
 * Initialize publishers based on environment configuration
 */
function initializePublishers() {
  const publishers: {
    farcaster?: FarcasterPublisher;
    twitter?: any; // Will add TwitterPublisher later
  } = {};

  // Initialize Farcaster publisher if credentials exist
  if (process.env.NEYNAR_API_KEY && process.env.FARCASTER_SIGNER_UUID) {
    publishers.farcaster = new FarcasterPublisher({
      apiKey: process.env.NEYNAR_API_KEY,
      signerUuid: process.env.FARCASTER_SIGNER_UUID,
      defaultChannel: process.env.FARCASTER_DEFAULT_CHANNEL || "ets",
    });
  }

  // TODO: Initialize Twitter publisher when implemented
  // if (process.env.TWITTER_API_KEY && process.env.TWITTER_API_SECRET) {
  //   publishers.twitter = new TwitterPublisher({...});
  // }

  return publishers;
}

/**
 * Publish content to the appropriate platform
 */
async function publishContent(
  content: Content,
  publishers: ReturnType<typeof initializePublishers>,
  options: PublishOptions,
): Promise<PublishResult> {
  // Determine which platform to use
  const targetPlatform =
    options.platform && options.platform !== "all"
      ? options.platform
      : content.platform === "farcaster"
        ? "farcaster"
        : content.platform === "twitter"
          ? "twitter"
          : "farcaster"; // Default to Farcaster if "all"

  // If channel is specified, add to content metadata
  if (options.channel && targetPlatform === "farcaster") {
    content.metadata = {
      ...content.metadata,
      channel: options.channel,
    };
  }

  // Publish to platform
  if (targetPlatform === "farcaster") {
    if (!publishers.farcaster) {
      return {
        success: false,
        platform: "farcaster",
        error: "Farcaster publisher not configured. Set NEYNAR_API_KEY and FARCASTER_SIGNER_UUID.",
        timestamp: new Date(),
      };
    }
    return publishers.farcaster.publish(content);
  }

  if (targetPlatform === "twitter") {
    return {
      success: false,
      platform: "twitter",
      error: "Twitter publisher not implemented yet",
      timestamp: new Date(),
    };
  }

  return {
    success: false,
    platform: targetPlatform,
    error: `Unknown platform: ${targetPlatform}`,
    timestamp: new Date(),
  };
}

/**
 * Main publish command
 */
export async function publishCommand(options: PublishOptions): Promise<void> {
  console.info(chalk.cyan("📡 Publishing Content"));
  console.info(chalk.gray("━".repeat(50)));

  // Check if dry run
  if (options.dryRun) {
    console.info(chalk.yellow("🔍 DRY RUN MODE - No content will be published\n"));
  }

  // Use batch mode for backward compatibility if limit is specified
  if (options.batch || options.limit) {
    return publishBatch(options);
  }

  // Interactive mode (default)
  return publishInteractive(options);
}

/**
 * Interactive publishing mode - review and publish one by one
 */
async function publishInteractive(options: PublishOptions): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    // Get stats
    const stats = await queueManager.getStats();
    console.info(chalk.yellow("📊 Publishing Status:"));
    console.info(`  Approved: ${chalk.green(stats.approved)}`);
    console.info(`  Daily remaining: ${chalk.green(stats.dailyRemaining)}/${stats.dailyLimit}`);
    console.info(`  Weekly remaining: ${chalk.green(stats.weeklyRemaining)}/${stats.weeklyLimit}`);

    if (stats.approved === 0) {
      console.info(chalk.yellow("\n⚠️ No approved content to publish"));
      console.info(chalk.gray("Run 'ets-md approve' to review content"));
      rl.close();
      return;
    }

    // Check rate limits
    if (stats.dailyRemaining === 0 && !options.dryRun) {
      console.info(chalk.red("\n❌ Daily rate limit reached"));
      console.info(chalk.gray("Wait until tomorrow to publish more content"));
      rl.close();
      return;
    }

    // Initialize publishers
    const publishers = initializePublishers();

    // Validate publisher availability
    if (options.platform === "farcaster" && !publishers.farcaster && !options.dryRun) {
      console.error(chalk.red("\n❌ Farcaster publisher not configured"));
      console.info(chalk.gray("Set NEYNAR_API_KEY and FARCASTER_SIGNER_UUID environment variables"));
      rl.close();
      return;
    }

    console.info(chalk.gray(`\n${"─".repeat(50)}`));
    console.info(chalk.cyan("📝 Review approved content for publishing"));
    console.info(chalk.gray("(Interactive mode - review each item)"));

    let reviewed = 0;
    let published = 0;
    let rejected = 0;
    const reviewedIds = new Set<string>();

    // Get approved content
    let approvedContent = await storage.getApprovedContent();

    // Filter by platform if specified
    if (options.platform && options.platform !== "all") {
      approvedContent = approvedContent.filter((c) => c.platform === options.platform || c.platform === "all");
    }

    // Review each item
    for (const content of approvedContent) {
      if (reviewedIds.has(content.id)) continue;

      reviewedIds.add(content.id);
      reviewed++;

      console.info(chalk.cyan(`\n[${reviewed}/${approvedContent.length}] Content Review:`));
      console.info(chalk.gray(`  ID: ${content.id}`));
      console.info(chalk.gray(`  Voice: ${chalk.blue(content.voice)}`));
      console.info(chalk.gray(`  Platform: ${content.platform}`));

      if (content.metadata?.llmGenerated) {
        console.info(chalk.gray(`  Type: ${chalk.green("AI Generated")}`));
      }

      console.info(chalk.white(`\n  "${content.content}"\n`));

      // Get user decision
      let action: string;
      if (options.auto) {
        action = "p";
        console.info(chalk.green("  → Auto-publishing"));
      } else {
        const prompt = chalk.yellow("  [P]ublish, [R]eject, [S]kip, [Q]uit: ");
        const answer = await rl.question(prompt);
        action = answer.toLowerCase();
      }

      switch (action) {
        case "p":
        case "publish":
          if (options.dryRun) {
            console.info(chalk.yellow("  → [DRY RUN] Would publish to platform"));
            published++;
          } else {
            const result = await publishContent(content, publishers, options);
            if (result.success) {
              // Update content
              content.status = "published";
              content.publishedAt = result.timestamp;
              if (result.url) {
                content.metadata = { ...content.metadata, publishedUrl: result.url };
              }

              // Save and move to published
              await storage.saveContent(content, "approved");
              await storage.moveToPublished(content.id);

              console.info(chalk.green("  ✓ Published successfully"));
              if (result.url) {
                console.info(chalk.gray(`  URL: ${result.url}`));
              }
              published++;

              // Check if we hit the daily limit
              const currentStats = await queueManager.getStats();
              if (currentStats.dailyRemaining === 0) {
                console.info(chalk.yellow("\n⚠️ Daily limit reached"));
                rl.close();
                return;
              }
            } else {
              console.error(chalk.red(`  ✗ Failed to publish: ${result.error}`));
            }
          }
          break;

        case "r":
        case "reject": {
          // Prompt for rejection reason
          let reason: string | undefined;
          if (!options.auto) {
            const reasonPrompt = chalk.gray("  Reason (optional): ");
            const reasonInput = await rl.question(reasonPrompt);
            reason = reasonInput.trim() || undefined;
          }

          // Add rejection reason to metadata if provided
          content.status = "rejected";
          if (reason) {
            content.metadata = { ...content.metadata, rejectionReason: reason };
          }

          // Save with updated metadata and move to rejected
          await storage.saveContent(content, "rejected");
          await storage.moveContent(content.id, "approved", "rejected");
          console.info(chalk.red("  ✗ Rejected (moved back to rejected folder)"));
          if (reason) {
            console.info(chalk.gray(`  Reason: ${reason}`));
          }
          rejected++;
          break;
        }

        case "s":
        case "skip":
          console.info(chalk.gray("  → Skipped"));
          break;

        case "q":
        case "quit":
          console.info(chalk.yellow("\n⚠️ Exiting publish review"));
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
    console.info(chalk.gray(`  Published: ${chalk.green(published.toString())}`));
    console.info(chalk.gray(`  Rejected: ${chalk.red(rejected.toString())}`));
    console.info(chalk.gray(`  Remaining approved: ${finalStats.approved}`));
    console.info(chalk.gray(`  Daily remaining: ${finalStats.dailyRemaining}/${finalStats.dailyLimit}`));

    if (!options.dryRun && published > 0) {
      console.info(chalk.dim("\n🎉 Content live on social platforms"));
    }

    rl.close();
  } catch (error) {
    console.error(chalk.red("\n❌ Error during publishing:"), error);
    rl.close();
    process.exit(1);
  }
}

/**
 * Batch publishing mode - publish multiple at once
 */
async function publishBatch(options: PublishOptions): Promise<void> {
  try {
    // Get stats
    const stats = await queueManager.getStats();
    console.info(chalk.yellow("📊 Publishing Status:"));
    console.info(`  Approved: ${chalk.green(stats.approved)}`);
    console.info(`  Daily remaining: ${chalk.green(stats.dailyRemaining)}/${stats.dailyLimit}`);
    console.info(`  Weekly remaining: ${chalk.green(stats.weeklyRemaining)}/${stats.weeklyLimit}`);

    if (stats.approved === 0) {
      console.info(chalk.yellow("\n⚠️ No approved content to publish"));
      console.info(chalk.gray("Run 'ets-md approve' to review content"));
      return;
    }

    // Check rate limits
    if (stats.dailyRemaining === 0) {
      console.info(chalk.red("\n❌ Daily rate limit reached"));
      console.info(chalk.gray("Wait until tomorrow to publish more content"));
      return;
    }

    // Initialize publishers
    const publishers = initializePublishers();

    // Validate publisher availability
    if (options.platform === "farcaster" && !publishers.farcaster) {
      console.error(chalk.red("\n❌ Farcaster publisher not configured"));
      console.info(chalk.gray("Set NEYNAR_API_KEY and FARCASTER_SIGNER_UUID environment variables"));
      return;
    }

    // Get approved content
    let approvedContent = await storage.getApprovedContent();

    // Filter by platform if specified
    if (options.platform && options.platform !== "all") {
      approvedContent = approvedContent.filter((c) => c.platform === options.platform || c.platform === "all");
    }

    if (approvedContent.length === 0) {
      console.info(chalk.yellow(`\n⚠️ No approved content for ${options.platform || "any platform"}`));
      return;
    }

    // Limit number to publish
    const limit = Number.parseInt(options.limit || "1"); // Default to 1 in batch mode
    const toPublish = approvedContent.slice(0, limit);

    console.info(chalk.gray(`\n${"─".repeat(50)}`));
    console.info(chalk.cyan(`\n📤 Batch publishing ${toPublish.length} item(s)...\n`));

    // Publish each item
    let published = 0;
    let failed = 0;

    for (const content of toPublish) {
      console.info(chalk.gray(`\nPublishing ${content.id}...`));
      console.info(chalk.gray(`  Voice: ${content.voice}`));
      console.info(chalk.gray(`  Platform: ${content.platform}`));
      console.info(chalk.white(`  "${content.content.slice(0, 80)}${content.content.length > 80 ? "..." : ""}"`));

      if (options.dryRun) {
        console.info(chalk.yellow("  → [DRY RUN] Would publish to platform"));
        published++;
        continue;
      }

      // Publish content
      const result = await publishContent(content, publishers, options);

      if (result.success) {
        // Update content
        content.status = "published";
        content.publishedAt = result.timestamp;
        if (result.url) {
          content.metadata = { ...content.metadata, publishedUrl: result.url };
        }

        // Save updated content and move to published folder
        await storage.saveContent(content, "approved");
        await storage.moveToPublished(content.id);

        console.info(chalk.green("  ✓ Published successfully"));
        if (result.url) {
          console.info(chalk.gray(`  URL: ${result.url}`));
        }
        published++;
      } else {
        console.error(chalk.red(`  ✗ Failed to publish: ${result.error}`));
        failed++;
      }

      console.info(chalk.gray("─".repeat(50)));
    }

    // Final summary
    const finalStats = await queueManager.getStats();
    console.info(chalk.green("\n✓ Batch publishing complete"));
    console.info(chalk.gray(`  Successfully published: ${chalk.green(published.toString())}`));
    if (failed > 0) {
      console.info(chalk.gray(`  Failed: ${chalk.red(failed.toString())}`));
    }
    console.info(chalk.gray(`  Remaining approved: ${finalStats.approved}`));
    console.info(chalk.gray(`  Daily remaining: ${finalStats.dailyRemaining}/${finalStats.dailyLimit}`));

    if (!options.dryRun && published > 0) {
      console.info(chalk.dim("\n🎉 Content live on social platforms"));
    }
  } catch (error) {
    console.error(chalk.red("\n❌ Error during batch publishing:"), error);
    process.exit(1);
  }
}
