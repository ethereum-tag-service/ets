/**
 * Content Queue Manager
 *
 * Manages the content approval queue with rate limiting.
 * Mad Max: "Control the flow. Too much signal becomes noise."
 */

import chalk from "chalk";
import type { Content, QueueItem, Signal } from "../types.js";
import { FileStorage } from "./storage.js";

interface RateLimits {
  daily: number;
  weekly: number;
}

export class QueueManager {
  private storage: FileStorage;
  private rateLimits: RateLimits = {
    daily: 3,
    weekly: 10,
  };

  constructor(dataPath = "/Users/User/Sites/ets/apps/marketing-agent/data") {
    this.storage = new FileStorage(dataPath);
  }

  /**
   * Add content to the queue
   */
  async addToQueue(content: Content, signal?: Signal): Promise<void> {
    // Check rate limits
    if (!(await this.checkRateLimits())) {
      console.warn(chalk.yellow("⚠️ Rate limit reached. Content saved but not queued."));
      await this.storage.saveContent(content, "overflow");
      return;
    }

    // Check for duplicates
    if (await this.isDuplicate(content)) {
      console.warn(chalk.yellow("⚠️ Similar content already exists. Skipping."));
      return;
    }

    const queueItem: QueueItem = {
      content,
      signal,
      priority: this.calculatePriority(content, signal),
    };

    await this.storage.saveQueueItem(queueItem);
    console.info(chalk.green(`✓ Added to queue: ${content.voice} - "${content.content.slice(0, 50)}..."`));
  }

  /**
   * Get next item for approval
   * @param excludeIds - Set of content IDs to exclude (already reviewed in this session)
   */
  async getNextForApproval(excludeIds?: Set<string>): Promise<QueueItem | null> {
    const items = await this.storage.getQueueItems();

    if (items.length === 0) {
      return null;
    }

    // Filter out already reviewed items if excludeIds provided
    const availableItems = excludeIds ? items.filter((item) => !excludeIds.has(item.content.id)) : items;

    if (availableItems.length === 0) {
      return null;
    }

    // Sort by priority (highest first) and timestamp (oldest first)
    availableItems.sort((a, b) => {
      if (a.priority !== b.priority) {
        return b.priority - a.priority;
      }
      return a.content.createdAt.getTime() - b.content.createdAt.getTime();
    });

    return availableItems[0];
  }

  /**
   * Approve content for publishing
   */
  async approve(contentId: string): Promise<void> {
    const item = await this.storage.getQueueItem(contentId);
    if (!item) {
      throw new Error(`Content ${contentId} not found`);
    }

    item.content.status = "approved";
    await this.storage.moveToApproved(contentId);
    console.info(chalk.green(`✓ Approved: ${contentId}`));
  }

  /**
   * Reject content
   */
  async reject(contentId: string, reason?: string): Promise<void> {
    const item = await this.storage.getQueueItem(contentId);
    if (!item) {
      throw new Error(`Content ${contentId} not found`);
    }

    item.content.status = "rejected";

    // Pass reason to storage layer for saving
    await this.storage.moveToRejected(contentId, reason);
    console.info(chalk.red(`✗ Rejected: ${contentId}`));
  }

  /**
   * Check if we're within rate limits
   */
  private async checkRateLimits(): Promise<boolean> {
    const published = await this.storage.getPublishedContent();
    const now = new Date();

    // Check daily limit
    const todayCount = published.filter((c) => {
      const publishDate = c.publishedAt || c.createdAt;
      return publishDate.toDateString() === now.toDateString();
    }).length;

    if (todayCount >= this.rateLimits.daily) {
      console.info(chalk.yellow(`Daily limit reached: ${todayCount}/${this.rateLimits.daily}`));
      return false;
    }

    // Check weekly limit
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const weekCount = published.filter((c) => {
      const publishDate = c.publishedAt || c.createdAt;
      return publishDate >= weekAgo;
    }).length;

    if (weekCount >= this.rateLimits.weekly) {
      console.info(chalk.yellow(`Weekly limit reached: ${weekCount}/${this.rateLimits.weekly}`));
      return false;
    }

    return true;
  }

  /**
   * Check for duplicate or similar content
   */
  private async isDuplicate(content: Content): Promise<boolean> {
    const existing = await this.storage.getAllContent();

    // Simple duplicate check - can be made more sophisticated
    const isDupe = existing.some((item) => {
      // Exact match
      if (item.content === content.content) return true;

      // Very similar (first 100 chars match)
      if (item.content.slice(0, 100) === content.content.slice(0, 100) && item.voice === content.voice) {
        return true;
      }

      return false;
    });

    return isDupe;
  }

  /**
   * Calculate priority for queue item
   */
  private calculatePriority(content: Content, signal?: Signal): number {
    let priority = 5; // Base priority

    // Voice priorities (during quiet construction)
    if (content.voice === "etsxyz") priority += 2; // Protocol voice is key
    if (content.voice === "mikepaler") priority += 1; // Builder voice supports

    // Signal significance
    if (signal?.significance) {
      priority += Math.floor(signal.significance / 2);
    }

    // Platform priorities
    if (content.platform === "farcaster") priority += 1; // Farcaster is primary platform
    if (content.platform === "paragraph") priority -= 1; // Long-form can wait

    return Math.max(1, Math.min(10, priority));
  }

  /**
   * Get queue statistics
   */
  async getStats(): Promise<any> {
    const queue = await this.storage.getQueueItems();
    const approved = await this.storage.getApprovedContent();
    const published = await this.storage.getPublishedContent();
    const rejected = await this.storage.getRejectedContent();

    const now = new Date();
    const todayCount = published.filter((c) => {
      const publishDate = c.publishedAt || c.createdAt;
      return publishDate.toDateString() === now.toDateString();
    }).length;

    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const weekCount = published.filter((c) => {
      const publishDate = c.publishedAt || c.createdAt;
      return publishDate >= weekAgo;
    }).length;

    return {
      queue: queue.length,
      approved: approved.length,
      published: published.length,
      rejected: rejected.length,
      todayPublished: todayCount,
      weekPublished: weekCount,
      dailyLimit: this.rateLimits.daily,
      weeklyLimit: this.rateLimits.weekly,
      dailyRemaining: Math.max(0, this.rateLimits.daily - todayCount),
      weeklyRemaining: Math.max(0, this.rateLimits.weekly - weekCount),
    };
  }
}

// Export singleton instance
export const queueManager = new QueueManager();
