/**
 * Generate Command - Generate content without harvesting
 */

import chalk from "chalk";
import { etsxyzVoice } from "../generators/voice-etsxyz.js";
import { mikePalerVoice } from "../generators/voice-mikepaler.js";
import { queueManager } from "../queue/manager.js";

interface GenerateOptions {
  voice?: string;
  count?: string;
}

export async function generateCommand(options: GenerateOptions): Promise<void> {
  console.info(chalk.cyan("✨ Content Generator"));
  console.info(chalk.gray("━".repeat(50)));

  try {
    const voice = options.voice || "etsxyz";
    const count = Number.parseInt(options.count || "1");

    console.info(chalk.yellow(`\n🤖 Generating ${count} post(s) with ${voice} voice...\n`));

    const generated = [];

    for (let i = 0; i < count; i++) {
      let content: any;

      switch (voice) {
        case "etsxyz":
          content = await etsxyzVoice.generateStandalone();
          break;
        case "mikepaler":
          content = await mikePalerVoice.generateStandalone();
          break;
        default:
          console.info(chalk.red(`❌ Unknown voice: ${voice}`));
          continue;
      }

      if (content) {
        generated.push(content);
        console.info(chalk.green(`✓ Generated: "${content.content}"`));
      }
    }

    if (generated.length === 0) {
      console.info(chalk.yellow("\n⚠️ No content generated"));
      return;
    }

    // Add to queue
    console.info(chalk.yellow("\n💾 Adding to queue..."));

    let saved = 0;
    for (const content of generated) {
      try {
        await queueManager.addToQueue(content);
        saved++;
      } catch (error) {
        console.info(chalk.gray(`  Skipped: ${error}`));
      }
    }

    console.info(chalk.green(`✓ Added ${saved} items to queue`));

    // Show stats
    const stats = await queueManager.getStats();
    console.info(chalk.cyan("\n📊 Queue Status:"));
    console.info(chalk.gray(`  Pending: ${stats.queue}`));
    console.info(chalk.gray(`  Daily remaining: ${stats.dailyRemaining}/${stats.dailyLimit}`));

    console.info(chalk.gray("\n━".repeat(50)));
    console.info(chalk.dim("Run 'ets-md approve' to review queued content"));
  } catch (error) {
    console.error(chalk.red("Error generating content:"), error);
    process.exit(1);
  }
}
