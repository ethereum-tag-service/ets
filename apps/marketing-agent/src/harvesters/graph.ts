/**
 * Graph Harvester - Collect on-chain data from ETS subgraph
 */

import { GraphQLClient, gql } from "graphql-request";
import type { GraphData } from "../services/llm-service.js";
import type { Signal } from "../types.js";

export interface GraphConfig {
  endpoint?: string;
  pollingInterval?: number; // milliseconds
}

/**
 * Default Graph endpoints for different environments
 */
const GRAPH_ENDPOINTS = {
  localhost: "http://localhost:8000/subgraphs/name/ets-local",
  "base-sepolia": "http://localhost:8000/subgraphs/name/ets-base-sepolia",
  mainnet: "https://api.thegraph.com/subgraphs/name/ethereum-tag-service/ets",
};

export class GraphHarvester {
  private client: GraphQLClient;
  private config: GraphConfig;

  constructor(config?: GraphConfig) {
    this.config = {
      endpoint: config?.endpoint || process.env.GRAPH_ENDPOINT || GRAPH_ENDPOINTS.localhost,
      pollingInterval: config?.pollingInterval || 60000, // 1 minute default
    };

    this.client = new GraphQLClient(this.config.endpoint!);
    console.info(`📊 Graph Harvester initialized with endpoint: ${this.config.endpoint}`);
  }

  /**
   * Fetch recent tags created
   */
  async fetchRecentTags(limit = 10): Promise<any[]> {
    const query = gql`
      query RecentTags($limit: Int!) {
        tags(
          first: $limit
          orderBy: timestamp
          orderDirection: desc
          where: { status: TOKENIZED }
        ) {
          id
          displayVersion
          machineName
          creatorUser {
            id
          }
          timestamp
          mintedAt
          tagAppliedInTaggingRecord
        }
      }
    `;

    try {
      const result = await this.client.request(query, { limit });
      return result.tags || [];
    } catch (error) {
      console.error("Error fetching recent tags:", error);
      return [];
    }
  }

  /**
   * Fetch trending tags by usage
   */
  async fetchTrendingTags(limit = 5): Promise<any[]> {
    const query = gql`
      query TrendingTags($limit: Int!) {
        tags(
          first: $limit
          orderBy: tagAppliedInTaggingRecord
          orderDirection: desc
          where: { status: TOKENIZED }
        ) {
          id
          displayVersion
          machineName
          tagAppliedInTaggingRecord
          platformRevenue
        }
      }
    `;

    try {
      const result = await this.client.request(query, { limit });
      return result.tags || [];
    } catch (error) {
      console.error("Error fetching trending tags:", error);
      return [];
    }
  }

  /**
   * Fetch platform statistics
   */
  async fetchPlatformStats(): Promise<any> {
    const query = gql`
      query PlatformStats {
        platform(id: "ETSPlatform") {
          tagCount
          targetCount
          taggingRecordCount
          taggerCount
          creatorCount
          taggingFeesRevenueEth
        }
      }
    `;

    try {
      const result = await this.client.request(query);
      return result.platform;
    } catch (error) {
      console.error("Error fetching platform stats:", error);
      return null;
    }
  }

  /**
   * Fetch recent tagging activity
   */
  async fetchRecentTaggingRecords(limit = 10): Promise<any[]> {
    const query = gql`
      query RecentTagging($limit: Int!) {
        taggingRecords(first: $limit, orderBy: timestamp, orderDirection: desc) {
          id
          timestamp
          tags {
            displayVersion
          }
          target {
            targetURI
          }
          taggerUser {
            id
          }
        }
      }
    `;

    try {
      const result = await this.client.request(query, { limit });
      return result.taggingRecords || [];
    } catch (error) {
      console.error("Error fetching recent tagging:", error);
      return [];
    }
  }

  /**
   * Collect all graph data
   */
  async collectGraphData(): Promise<GraphData> {
    console.info("📊 Collecting data from The Graph...");

    const [recentTags, trendingTags, platformStats, recentTagging] = await Promise.all([
      this.fetchRecentTags(10),
      this.fetchTrendingTags(5),
      this.fetchPlatformStats(),
      this.fetchRecentTaggingRecords(10),
    ]);

    // Transform data for LLM consumption
    const graphData: GraphData = {
      recentTags: recentTags.map((tag) => ({
        tag: tag.displayVersion,
        count: Number(tag.tagAppliedInTaggingRecord || 0),
        creator: tag.creatorUser?.id || "unknown",
      })),
      trending: trendingTags.map((tag) => ({
        tag: tag.displayVersion,
        volume: Number(tag.platformRevenue || 0) / 1e18, // Convert from wei to ETH
      })),
      protocolStats: platformStats
        ? {
            totalTags: Number(platformStats.tagCount || 0),
            totalTargets: Number(platformStats.targetCount || 0),
            activeCreators: Number(platformStats.creatorCount || 0),
          }
        : undefined,
    };

    // Add recent targets if we have tagging records
    if (recentTagging.length > 0) {
      graphData.recentTargets = recentTagging
        .filter((record: any) => record.target?.targetURI)
        .slice(0, 5)
        .map((record: any) => ({
          uri: record.target.targetURI,
          tagCount: record.tags?.length || 0,
        }));
    }

    return graphData;
  }

  /**
   * Generate signals from graph events
   */
  async generateSignals(): Promise<Signal[]> {
    const signals: Signal[] = [];

    // Fetch recent tags and generate signals for significant ones
    const recentTags = await this.fetchRecentTags(5);
    for (const tag of recentTags) {
      // Only generate signal for tags that are being used
      if (Number(tag.tagAppliedInTaggingRecord) > 0) {
        const signal: Signal = {
          id: `graph-tag-${tag.id}`,
          type: "blockchain",
          subtype: "tag-created",
          timestamp: new Date(Number(tag.timestamp) * 1000),
          data: {
            eventType: "TagCreated",
            details: {
              tag: tag.displayVersion,
              tagId: tag.id,
              creator: tag.creatorUser?.id,
              usage: Number(tag.tagAppliedInTaggingRecord),
            },
          },
          significance: this.calculateTagSignificance(tag),
          processed: false,
        };
        signals.push(signal);
      }
    }

    // Generate signal for platform milestones
    const stats = await this.fetchPlatformStats();
    if (stats) {
      const totalTags = Number(stats.tagCount);
      // Check for round number milestones
      if (totalTags % 100 === 0 && totalTags > 0) {
        const signal: Signal = {
          id: `graph-milestone-${totalTags}`,
          type: "blockchain",
          subtype: "milestone",
          timestamp: new Date(),
          data: {
            eventType: "Milestone",
            details: {
              totalTags,
              totalTargets: Number(stats.targetCount),
              activeCreators: Number(stats.creatorCount),
            },
          },
          significance: 8, // Milestones are significant
          processed: false,
        };
        signals.push(signal);
      }
    }

    return signals;
  }

  /**
   * Calculate significance of a tag for content generation
   */
  private calculateTagSignificance(tag: any): number {
    const usage = Number(tag.tagAppliedInTaggingRecord || 0);
    const age = Date.now() - Number(tag.timestamp) * 1000; // Age in ms
    const isRecent = age < 3600000; // Less than 1 hour old

    let significance = 5; // Base significance

    // Boost for usage
    if (usage > 10) significance += 2;
    else if (usage > 5) significance += 1;

    // Boost for recency
    if (isRecent) significance += 1;

    // Cap at 10
    return Math.min(significance, 10);
  }

  /**
   * Start monitoring the graph for new events
   */
  async startMonitoring(callback: (signals: Signal[]) => Promise<void>): Promise<void> {
    console.info("📊 Starting Graph monitoring...");

    // Initial harvest
    const signals = await this.generateSignals();
    if (signals.length > 0) {
      await callback(signals);
    }

    // Set up polling
    setInterval(async () => {
      try {
        const newSignals = await this.generateSignals();
        if (newSignals.length > 0) {
          await callback(newSignals);
        }
      } catch (error) {
        console.error("Error during Graph monitoring:", error);
      }
    }, this.config.pollingInterval!);
  }

  /**
   * Test connection to the Graph
   */
  async testConnection(): Promise<boolean> {
    try {
      const stats = await this.fetchPlatformStats();
      if (stats) {
        console.info("✅ Graph connection successful");
        console.info(`📊 Platform stats: ${JSON.stringify(stats)}`);
        return true;
      }
      console.warn("⚠️ Graph connection returned no data");
      return false;
    } catch (error) {
      console.error("❌ Graph connection failed:", error);
      return false;
    }
  }
}

// Export singleton instance
export const graphHarvester = new GraphHarvester();
