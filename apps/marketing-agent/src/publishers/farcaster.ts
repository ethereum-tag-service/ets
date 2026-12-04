/**
 * Farcaster Publisher
 * Publishes content to Farcaster using Neynar SDK
 */

import { Configuration, NeynarAPIClient } from "@neynar/nodejs-sdk";
import type { Content, PublishResult } from "../types.js";

export interface FarcasterPublisherConfig {
  apiKey: string;
  signerUuid: string;
  defaultChannel?: string;
}

export class FarcasterPublisher {
  private client: NeynarAPIClient;
  private signerUuid: string;
  private defaultChannel: string;

  constructor(config: FarcasterPublisherConfig) {
    const configuration = new Configuration({ apiKey: config.apiKey });
    this.client = new NeynarAPIClient(configuration);
    this.signerUuid = config.signerUuid;
    this.defaultChannel = config.defaultChannel || "ets";
  }

  /**
   * Publish content to Farcaster
   */
  async publish(content: Content): Promise<PublishResult> {
    try {
      // Extract channel from metadata or use default
      const channel = (content.metadata?.channel as string) || this.defaultChannel;

      // Publish cast using Neynar SDK
      const response = await this.client.publishCast({
        signerUuid: this.signerUuid,
        text: content.content,
        channelId: channel,
      });

      // Construct Warpcast URL using hash
      const url = `https://warpcast.com/~/conversations/${response.cast.hash}`;

      return {
        success: true,
        platform: "farcaster",
        url,
        timestamp: new Date(),
      };
    } catch (error) {
      return {
        success: false,
        platform: "farcaster",
        error: error instanceof Error ? error.message : "Unknown error occurred",
        timestamp: new Date(),
      };
    }
  }

  /**
   * Publish cast with embeds (images, links, etc.)
   */
  async publishWithEmbeds(content: Content, embeds?: { url: string }[]): Promise<PublishResult> {
    try {
      const channel = (content.metadata?.channel as string) || this.defaultChannel;

      const response = await this.client.publishCast({
        signerUuid: this.signerUuid,
        text: content.content,
        channelId: channel,
        embeds: embeds || [],
      });

      const url = `https://warpcast.com/~/conversations/${response.cast.hash}`;

      return {
        success: true,
        platform: "farcaster",
        url,
        timestamp: new Date(),
      };
    } catch (error) {
      return {
        success: false,
        platform: "farcaster",
        error: error instanceof Error ? error.message : "Unknown error occurred",
        timestamp: new Date(),
      };
    }
  }

  /**
   * Publish cast as a reply to another cast
   */
  async publishReply(content: Content, parentHash: string): Promise<PublishResult> {
    try {
      const response = await this.client.publishCast({
        signerUuid: this.signerUuid,
        text: content.content,
        parent: parentHash,
      });

      const url = `https://warpcast.com/~/conversations/${response.cast.hash}`;

      return {
        success: true,
        platform: "farcaster",
        url,
        timestamp: new Date(),
      };
    } catch (error) {
      return {
        success: false,
        platform: "farcaster",
        error: error instanceof Error ? error.message : "Unknown error occurred",
        timestamp: new Date(),
      };
    }
  }

  /**
   * Validate publisher configuration
   */
  async validateConfig(): Promise<boolean> {
    try {
      // Try to fetch signer to validate configuration
      await this.client.lookupSigner({ signerUuid: this.signerUuid });
      return true;
    } catch {
      return false;
    }
  }
}
