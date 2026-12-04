/**
 * GitHub Signal Harvester
 *
 * Monitors GitHub activity and extracts interesting signals:
 * - Commits with meaningful changes
 * - Pull requests and merges
 * - Issues and milestones
 * - Release notes
 *
 * Mad Max says: "Every commit tells a story. Some are worth sharing."
 */

import chalk from "chalk";
import { type LogResult, type SimpleGit, simpleGit } from "simple-git";
import { z } from "zod";

// Schema for GitHub signals
const GitHubSignalSchema = z.object({
  type: z.literal("github"),
  subtype: z.enum(["commit", "pr", "issue", "release"]),
  timestamp: z.date(),
  data: z.object({
    hash: z.string().optional(),
    message: z.string(),
    author: z.string(),
    files: z.array(z.string()).optional(),
    branch: z.string().optional(),
  }),
  significance: z.number().min(0).max(10), // How interesting is this?
  processed: z.boolean().default(false),
  id: z.string().optional(),
});

type GitHubSignal = z.infer<typeof GitHubSignalSchema>;

export class GitHubHarvester {
  private git: SimpleGit;

  constructor(repoPath = "/Users/User/Sites/ets") {
    this.git = simpleGit(repoPath);
  }

  /**
   * Harvest recent commits for interesting signals
   */
  async harvestCommits(since?: Date): Promise<GitHubSignal[]> {
    console.info(chalk.gray("🔍 Scanning commits..."));

    const signals: GitHubSignal[] = [];

    try {
      // Get recent commits
      const logOptions = since ? { from: since.toISOString(), to: "HEAD" } : { maxCount: 50 };

      const log: LogResult = await this.git.log(logOptions);

      for (const commit of log.all) {
        // Calculate significance based on commit characteristics
        const significance = this.calculateSignificance(commit.message, commit.diff?.files);

        // Only harvest significant commits
        if (significance >= 3) {
          signals.push({
            type: "github",
            subtype: "commit",
            timestamp: new Date(commit.date),
            data: {
              hash: commit.hash.slice(0, 7),
              message: commit.message,
              author: commit.author_name,
              files: commit.diff?.files.map((f) => f.file),
            },
            significance,
            processed: false,
          });
        }
      }

      console.info(chalk.green(`✓ Found ${signals.length} significant commits out of ${log.all.length} total`));
    } catch (error) {
      console.error(chalk.red("Error harvesting commits:"), error);
    }

    return signals;
  }

  /**
   * Calculate how significant/interesting a commit is
   * Mad Max: "Not every commit deserves attention. Choose wisely."
   */
  private calculateSignificance(message: string, files?: any): number {
    let score = 1; // Base score

    // Major features/fixes
    if (/feat|fix|breaking|major/i.test(message)) score += 3;

    // Infrastructure changes
    if (/refactor|architecture|migration/i.test(message)) score += 2;

    // Temporal processor or TAG Coins (hot topics)
    if (/temporal|tag.*coin/i.test(message)) score += 3;

    // Documentation (mild interest)
    if (/docs|readme/i.test(message)) score += 1;

    // Boring stuff (decrease score)
    if (/chore|lint|format|typo/i.test(message)) score -= 2;

    // WIP or incomplete (skip)
    if (/wip|todo|fixme/i.test(message)) score -= 3;

    // Many files changed (significant work)
    if (files && files.length > 10) score += 2;

    // Clamp between 0 and 10
    return Math.max(0, Math.min(10, score));
  }

  /**
   * Generate a cryptic teaser from a commit
   * Mad Max: "Leave breadcrumbs, not explanations."
   */
  generateTeaser(signal: GitHubSignal): string {
    const { message, hash } = signal.data;

    // Extract the essence, remove the details
    const essence = message
      .split("\n")[0] // First line only
      .replace(/\(#\d+\)/, "") // Remove issue numbers
      .replace(/^(feat|fix|chore|docs|refactor|test|style)(\([\w-]+\))?:\s*/i, "") // Remove conventional commit prefix
      .trim();

    // Cryptic variations based on significance
    const teasers = [
      "Something changed in the graph today.", // Very cryptic
      `${hash}: "${essence.slice(0, 30)}..."`, // Partial reveal
      `The ${signal.subtype}s continue. Quietly.`, // Meta
      `Infrastructure ${signal.significance >= 7 ? "evolves" : "persists"}.`, // Status
      `Day ${Math.floor(Math.random() * 100)}. ${essence.split(" ")[0]} works now.`, // Builder log
    ];

    // Pick based on significance (more significant = less cryptic)
    const index = Math.max(0, Math.min(teasers.length - 1, 10 - signal.significance));
    return teasers[index] || teasers[0];
  }

  /**
   * Get repository stats for ambient signals
   */
  async getRepoStats(): Promise<any> {
    try {
      const status = await this.git.status();
      const branchInfo = await this.git.branch();
      const log = await this.git.log({ maxCount: 1 });

      return {
        currentBranch: branchInfo.current,
        totalBranches: branchInfo.all.length,
        ahead: status.ahead,
        behind: status.behind,
        modified: status.modified.length,
        lastCommit: log.latest?.message.split("\n")[0],
        lastCommitDate: log.latest?.date,
      };
    } catch (error) {
      console.error(chalk.red("Error getting repo stats:"), error);
      return null;
    }
  }
}

// Export singleton instance
export const githubHarvester = new GitHubHarvester();
