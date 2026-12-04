/**
 * File-based Storage for Content Queue
 *
 * Simple JSON file storage. Will migrate to database later.
 * Mad Max: "Start simple. Complexity is earned, not assumed."
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import chalk from "chalk";
import type { Content, QueueItem } from "../types.js";
import { ContentSchema, QueueItemSchema } from "../types.js";

export class FileStorage {
  private paths: {
    queue: string;
    approved: string;
    published: string;
    rejected: string;
    overflow: string;
  };

  constructor(dataPath: string) {
    this.paths = {
      queue: path.join(dataPath, "queue"),
      approved: path.join(dataPath, "approved"),
      published: path.join(dataPath, "published"),
      rejected: path.join(dataPath, "rejected"),
      overflow: path.join(dataPath, "overflow"),
    };

    // Ensure directories exist
    this.ensureDirectories();
  }

  /**
   * Ensure all storage directories exist
   */
  private async ensureDirectories(): Promise<void> {
    for (const dir of Object.values(this.paths)) {
      await fs.mkdir(dir, { recursive: true });
    }
  }

  /**
   * Generate a unique ID
   */
  private generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  /**
   * Save a queue item
   */
  async saveQueueItem(item: QueueItem): Promise<void> {
    if (!item.content.id) {
      item.content.id = this.generateId();
    }

    const filePath = path.join(this.paths.queue, `${item.content.id}.json`);
    const data = JSON.stringify(item, null, 2);
    await fs.writeFile(filePath, data, "utf-8");
  }

  /**
   * Get a specific queue item
   */
  async getQueueItem(contentId: string): Promise<QueueItem | null> {
    try {
      const filePath = path.join(this.paths.queue, `${contentId}.json`);
      const data = await fs.readFile(filePath, "utf-8");
      const parsed = JSON.parse(data);

      // Convert date strings back to Date objects
      if (parsed.content.createdAt) {
        parsed.content.createdAt = new Date(parsed.content.createdAt);
      }
      if (parsed.content.publishedAt) {
        parsed.content.publishedAt = new Date(parsed.content.publishedAt);
      }
      if (parsed.signal?.timestamp) {
        parsed.signal.timestamp = new Date(parsed.signal.timestamp);
      }

      return QueueItemSchema.parse(parsed);
    } catch (_error) {
      return null;
    }
  }

  /**
   * Get all queue items
   */
  async getQueueItems(): Promise<QueueItem[]> {
    try {
      const files = await fs.readdir(this.paths.queue);
      const items: QueueItem[] = [];

      for (const file of files) {
        if (!file.endsWith(".json")) continue;

        const filePath = path.join(this.paths.queue, file);
        const data = await fs.readFile(filePath, "utf-8");
        const parsed = JSON.parse(data);

        // Convert date strings back to Date objects
        if (parsed.content.createdAt) {
          parsed.content.createdAt = new Date(parsed.content.createdAt);
        }
        if (parsed.content.publishedAt) {
          parsed.content.publishedAt = new Date(parsed.content.publishedAt);
        }
        if (parsed.signal?.timestamp) {
          parsed.signal.timestamp = new Date(parsed.signal.timestamp);
        }

        try {
          const item = QueueItemSchema.parse(parsed);
          items.push(item);
        } catch (_error) {
          console.warn(chalk.yellow(`Skipping invalid queue item: ${file}`));
        }
      }

      return items;
    } catch (_error) {
      return [];
    }
  }

  /**
   * Save content to a specific folder
   */
  async saveContent(content: Content, folder: keyof typeof this.paths): Promise<void> {
    if (!content.id) {
      content.id = this.generateId();
    }

    const filePath = path.join(this.paths[folder], `${content.id}.json`);
    const data = JSON.stringify(content, null, 2);
    await fs.writeFile(filePath, data, "utf-8");
  }

  /**
   * Get content from a specific folder
   */
  async getContent(folder: keyof typeof this.paths): Promise<Content[]> {
    try {
      const files = await fs.readdir(this.paths[folder]);
      const items: Content[] = [];

      for (const file of files) {
        if (!file.endsWith(".json")) continue;

        const filePath = path.join(this.paths[folder], file);
        const data = await fs.readFile(filePath, "utf-8");
        const parsed = JSON.parse(data);

        // Convert date strings back to Date objects
        if (parsed.createdAt) {
          parsed.createdAt = new Date(parsed.createdAt);
        }
        if (parsed.publishedAt) {
          parsed.publishedAt = new Date(parsed.publishedAt);
        }

        try {
          const content = ContentSchema.parse(parsed);
          items.push(content);
        } catch (_error) {
          console.warn(chalk.yellow(`Skipping invalid content: ${file}`));
        }
      }

      return items;
    } catch (_error) {
      return [];
    }
  }

  /**
   * Move content between folders
   */
  async moveContent(contentId: string, from: keyof typeof this.paths, to: keyof typeof this.paths): Promise<void> {
    const fromPath = path.join(this.paths[from], `${contentId}.json`);
    const toPath = path.join(this.paths[to], `${contentId}.json`);

    try {
      await fs.rename(fromPath, toPath);
    } catch (error) {
      console.error(chalk.red(`Error moving content ${contentId}:`), error);
      throw error;
    }
  }

  /**
   * Helper methods for specific content types
   */
  async getApprovedContent(): Promise<Content[]> {
    return this.getContent("approved");
  }

  async getPublishedContent(): Promise<Content[]> {
    return this.getContent("published");
  }

  async getRejectedContent(): Promise<Content[]> {
    return this.getContent("rejected");
  }

  async getAllContent(): Promise<Content[]> {
    const all: Content[] = [];
    for (const folder of Object.keys(this.paths) as Array<keyof typeof this.paths>) {
      const items = await this.getContent(folder);
      all.push(...items);
    }
    return all;
  }

  /**
   * Move helpers
   */
  async moveToApproved(contentId: string): Promise<void> {
    // Get the queue item
    const item = await this.getQueueItem(contentId);
    if (!item) {
      throw new Error(`Queue item ${contentId} not found`);
    }

    // Update status to approved
    item.content.status = "approved";

    // Save just the content (not the full queue item) to approved
    await this.saveContent(item.content, "approved");

    // Delete from queue
    const queuePath = path.join(this.paths.queue, `${contentId}.json`);
    await fs.unlink(queuePath);
  }

  async moveToPublished(contentId: string): Promise<void> {
    // Get the approved content to update status
    const filePath = path.join(this.paths.approved, `${contentId}.json`);
    try {
      const data = await fs.readFile(filePath, "utf-8");
      const content = JSON.parse(data);
      content.status = "published";
      content.publishedAt = new Date().toISOString();
      // Update the file before moving
      await fs.writeFile(filePath, JSON.stringify(content, null, 2), "utf-8");
    } catch (_error) {
      // If we can't update, still move it
    }
    await this.moveContent(contentId, "approved", "published");
  }

  async moveToRejected(contentId: string, reason?: string): Promise<void> {
    // Get the queue item
    const item = await this.getQueueItem(contentId);
    if (!item) {
      throw new Error(`Queue item ${contentId} not found`);
    }

    // Update status to rejected
    item.content.status = "rejected";

    // Add rejection reason to metadata if provided
    if (reason) {
      item.content.metadata = { ...item.content.metadata, rejectionReason: reason };
    }

    // Save just the content (not the full queue item) to rejected
    await this.saveContent(item.content, "rejected");

    // Delete from queue
    const queuePath = path.join(this.paths.queue, `${contentId}.json`);
    await fs.unlink(queuePath);
  }

  /**
   * Clean up old rejected content
   */
  async cleanupRejected(olderThanDays = 30): Promise<number> {
    const rejected = await this.getRejectedContent();
    const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
    let deleted = 0;

    for (const content of rejected) {
      if (content.createdAt < cutoff) {
        const filePath = path.join(this.paths.rejected, `${content.id}.json`);
        await fs.unlink(filePath);
        deleted++;
      }
    }

    return deleted;
  }
}
