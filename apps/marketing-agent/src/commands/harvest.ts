/**
 * Harvest Command - Collect signals and generate content
 */

import chalk from "chalk";
import { etsxyzVoice } from "../generators/voice-etsxyz.js";
import { mikePalerVoice } from "../generators/voice-mikepaler.js";
import { githubHarvester } from "../harvesters/github.js";
import { graphHarvester } from "../harvesters/graph.js";
import { queueManager } from "../queue/manager.js";
import type { GraphData } from "../services/llm-service.js";
import type { Signal } from "../types.js";

interface HarvestOptions {
  source: string;
  dryRun?: boolean;
  verbose?: boolean;
  limit?: string;
}

export async function harvestCommand(options: HarvestOptions): Promise<void> {
  console.info(chalk.cyan("🌾 Signal Harvester"));
  console.info(chalk.gray("━".repeat(50)));

  try {
    // Collect signals based on source
    const signals: Signal[] = [];
    let graphData: GraphData | undefined;

    // Collect Graph data (always useful for context)
    try {
      console.info(chalk.yellow("\n📊 Collecting data from The Graph..."));
      graphData = await graphHarvester.collectGraphData();

      if (options.verbose && graphData) {
        console.info(chalk.gray("\nGraph Data:"));
        if (graphData.recentTags && graphData.recentTags.length > 0) {
          console.info(
            chalk.gray(
              `  - Recent tags: ${graphData.recentTags
                .slice(0, 3)
                .map((t) => t.tag)
                .join(", ")}`,
            ),
          );
        }
        if (graphData.protocolStats) {
          console.info(chalk.gray(`  - Total tags: ${graphData.protocolStats.totalTags}`));
          console.info(chalk.gray(`  - Active creators: ${graphData.protocolStats.activeCreators}`));
        }
      }
    } catch (error) {
      console.warn(chalk.yellow("⚠️ Could not connect to The Graph, continuing without on-chain data"));
      if (options.verbose) {
        console.error(chalk.gray(`  Error: ${error}`));
      }
    }

    if (options.source === "all" || options.source === "github") {
      console.info(chalk.yellow("\n📊 Harvesting GitHub signals..."));
      const githubSignals = await githubHarvester.harvestCommits();
      signals.push(...githubSignals);

      if (options.verbose && githubSignals.length > 0) {
        console.info(chalk.gray("\nGitHub Signals:"));
        for (const signal of githubSignals) {
          const message = signal.data.message?.split("\n")[0] || "No message";
          console.info(chalk.gray(`  - [${signal.significance}/10] ${message.slice(0, 60)}...`));
        }
      }
    }

    if (options.source === "all" || options.source === "blockchain" || options.source === "graph") {
      console.info(chalk.yellow("\n⛓️ Harvesting blockchain signals..."));
      const graphSignals = await graphHarvester.generateSignals();
      signals.push(...graphSignals);

      if (options.verbose && graphSignals.length > 0) {
        console.info(chalk.gray("\nBlockchain Signals:"));
        for (const signal of graphSignals) {
          const details = signal.data.details as any;
          const desc = details?.tag || details?.totalTags || "Event";
          console.info(chalk.gray(`  - [${signal.significance}/10] ${signal.data.eventType}: ${desc}`));
        }
      }
    }

    if (signals.length === 0 && !graphData) {
      console.info(chalk.yellow("\n⚠️ No significant signals or data found"));
      console.info(chalk.gray("Try making some commits or checking The Graph connection"));
      return;
    }

    console.info(chalk.green(`\n✓ Found ${signals.length} signals`));
    if (graphData) {
      console.info(chalk.green("✓ Collected graph context"));
    }

    // Generate content from signals and graph data
    console.info(chalk.yellow("\n🤖 Generating content..."));
    const contentItems = [];
    const limit = Number.parseInt(options.limit || "5");

    // Generate content from signals
    for (const signal of signals) {
      // Check if we've hit the limit
      if (contentItems.length >= limit) {
        console.info(chalk.yellow(`\n⚠️ Reached limit of ${limit} content items`));
        break;
      }

      // Try @etsxyz voice (significance 6+) with graph context
      const etsContent = await etsxyzVoice.generateFromSignal(signal, graphData);
      if (etsContent) {
        contentItems.push(etsContent);
        if (options.verbose) {
          console.info(chalk.blue(`  ✓ @etsxyz: "${etsContent.content}"`));
        }
      }

      // Check limit again before mikepaler
      if (contentItems.length >= limit) {
        console.info(chalk.yellow(`\n⚠️ Reached limit of ${limit} content items`));
        break;
      }

      // Try @mikepaler voice (significance 4+) with graph context
      const mpContent = await mikePalerVoice.generateFromSignal(signal, graphData);
      if (mpContent) {
        contentItems.push(mpContent);
        if (options.verbose) {
          console.info(chalk.blue(`  ✓ @mikepaler: "${mpContent.content}"`));
        }
      }
    }

    // If no signals but we have graph data, generate standalone content
    if (signals.length === 0 && graphData) {
      console.info(chalk.yellow("\n🎲 Generating standalone content from graph data..."));
      const standaloneContent = await etsxyzVoice.generateStandalone(graphData);
      if (standaloneContent) {
        contentItems.push(standaloneContent);
        if (options.verbose) {
          console.info(chalk.blue(`  ✓ @etsxyz: "${standaloneContent.content}"`));
        }
      }
    }

    if (contentItems.length === 0) {
      console.info(chalk.yellow("\n⚠️ No content generated"));
      console.info(chalk.gray("Signals not significant enough for the oracle to speak"));
      return;
    }

    console.info(chalk.green(`\n✓ Generated ${contentItems.length} content items`));

    // Save to queue (unless dry run)
    if (!options.dryRun) {
      console.info(chalk.yellow("\n💾 Saving to queue..."));

      let saved = 0;
      for (const content of contentItems) {
        try {
          await queueManager.addToQueue(
            content,
            signals.find((s) => s.id === content.signalId),
          );
          saved++;
        } catch (error) {
          // Likely a duplicate or rate limit
          if (options.verbose) {
            console.info(chalk.gray(`  Skipped: ${error}`));
          }
        }
      }

      console.info(chalk.green(`✓ Saved ${saved} new items to queue`));

      // Show queue stats
      const stats = await queueManager.getStats();
      console.info(chalk.cyan("\n📊 Queue Status:"));
      console.info(chalk.gray(`  Pending: ${stats.queue}`));
      console.info(chalk.gray(`  Daily remaining: ${stats.dailyRemaining}/${stats.dailyLimit}`));
      console.info(chalk.gray(`  Weekly remaining: ${stats.weeklyRemaining}/${stats.weeklyLimit}`));
    } else {
      console.info(chalk.yellow("\n⚠️ Dry run - content not saved"));
      console.info(chalk.gray(`Would have generated ${contentItems.length} posts`));
    }

    console.info(chalk.gray("\n━".repeat(50)));
    console.info(chalk.green("✓ Harvest complete"));

    if (!options.dryRun && contentItems.length > 0) {
      console.info(chalk.dim("Run 'ets-md approve' to review queued content"));
    }
  } catch (error) {
    console.error(chalk.red("\n❌ Error during harvest:"), error);
    process.exit(1);
  }
}
