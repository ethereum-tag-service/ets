/**
 * @mikepaler Voice Generator
 *
 * The human behind the protocol. Honest builder working in public.
 * Mad Max: "Authenticity is the ultimate distribution hack."
 */

import { type GraphData, llmService } from "../services/llm-service.js";
import type { Content, Signal, VoiceConfig } from "../types.js";

export class MikePalerVoice {
  private config: VoiceConfig = {
    name: "Mike Paler",
    handle: "@mikepaler",
    description: "Solo builder working in public",
    frequency: {
      min: 1,
      max: 2,
      unit: "week",
    },
    tone: ["honest", "reflective", "curious", "accessible", "philosophical"],
    topics: ["building", "decisions", "challenges", "breakthroughs", "infrastructure"],
    avoidTopics: ["hype", "overselling", "corporate-speak", "false-humility"],
    templates: [
      // Build Logs
      "Day 3 of refactoring the Temporal Processor. Finally seeing the architecture clearly.",
      "Got the subgraph syncing in under 10 seconds. Previous version took 3 minutes.",
      "Working on deterministic tag addresses. Every hashtag should resolve to the same address across all chains.",
      "Subgraph reindexing. 2.4M blocks processed. The graph remembers everything.",
      "Fixed the beacon proxy implementation. Sometimes Web3 is just regular programming with more steps.",

      // Technical Decisions
      "Chose Temporal over traditional queues because durability > speed for this use case.",
      "Decided to make TAG coins inflationary. Every interaction should create value.",
      "Moving from CTAG NFTs to TAG coins. Sometimes simpler is revolutionary.",

      // Philosophical Reflections
      "I've been building ETS for 4 years. Some ideas take time to become obvious.",
      "Infrastructure should be invisible until you need it. Like hashtags themselves.",
      "Every tag creates a permanent record. We're building memory for the internet.",
      "I keep coming back to this: Hashtags were always money. We just couldn't see it.",
      "The protocol doesn't care if anyone uses it. That's why it will last.",

      // Struggles & Breakthroughs
      "Hardhat 3 migration broke everything. Starting over with fresh eyes.",
      "Deleted 1,000 lines of code today. Felt like progress.",
      "Some days you write code. Other days you delete it. Both are progress.",
      "4 years. No token. No fundraise. Just building. Sometimes I wonder if I'm crazy.",

      // Technical Poetry
      "The hardest part of building protocols isn't the code. It's imagining how others will use them.",
      "Infrastructure is a love letter to future builders.",
      "Building in public means everyone sees your mistakes. That's the point.",
    ],
  };

  /**
   * Generate content from a signal
   */
  async generateFromSignal(signal: Signal, graphData?: GraphData): Promise<Content | null> {
    // More receptive than oracle voice - lower threshold
    if (signal.significance < 4) {
      return null; // Not significant enough for builder voice
    }

    // Try intelligent generation first
    let message: string | null = null;

    if (llmService.isAvailable()) {
      console.info("🤖 Using LLM for @mikepaler content generation");
      message = await llmService.generateContent({
        signal,
        graphData,
        voice: "mikepaler",
        platform: "farcaster",
      });
    }

    // Fall back to template-based generation if LLM fails or is unavailable
    if (!message) {
      console.info("📝 Falling back to template generation for @mikepaler");
      message = this.createMessage(signal);
    }

    if (!message) return null;

    const content: Content = {
      id: `mp-${Date.now()}`,
      signalId: signal.id,
      voice: "mikepaler",
      platform: "farcaster",
      content: message,
      status: "draft",
      createdAt: new Date(),
      metadata: {
        generator: "voice-mikepaler",
        signalType: signal.type,
        significance: signal.significance,
        llmGenerated: llmService.isAvailable() && message !== this.createMessage(signal),
      },
    };

    return content;
  }

  /**
   * Create an honest, reflective message from a signal
   */
  private createMessage(signal: Signal): string | null {
    // Different approaches based on signal type
    switch (signal.type) {
      case "github":
        return this.createGitHubMessage(signal);
      case "blockchain":
        return this.createBlockchainMessage(signal);
      case "development":
        return this.createDevelopmentMessage(signal);
      default:
        return this.createGenericMessage(signal);
    }
  }

  /**
   * GitHub activity messages - honest build logs
   */
  private createGitHubMessage(signal: Signal): string {
    const templates = [
      "Git commit #2,847. Slowly, then suddenly.",
      "Another refactor. The code is teaching me what it wants to become.",
      "Merged a PR I started 6 months ago. Some problems need time.",
      "Today's rabbit hole: How do you make hashtags composable?",
      "10pm. Still debugging. The contract knows something I don't.",
    ];

    // For very significant commits (8+) - be more specific
    if (signal.significance >= 8) {
      const breakthrough = [
        "That moment when 10,000 lines of code suddenly make sense.",
        "Breakthrough: Tags are just decentralized variables. It was obvious all along.",
        "Just shipped something I've been thinking about for months. Feels right.",
        "The refactor is complete. Everything is clearer now.",
      ];
      return this.selectRandom(breakthrough);
    }

    // For significant commits (6-7) - share the work
    if (signal.significance >= 6) {
      const significant = [
        "Spent the day rethinking how tags compose. Making progress.",
        "The architecture is revealing itself. Layer by layer.",
        "Fixed a bug that's been hiding for weeks. Persistence pays off.",
        "Today I learned something important about immutability.",
      ];
      return this.selectRandom(significant);
    }

    return this.selectRandom(templates);
  }

  /**
   * Blockchain activity messages - connect to bigger picture
   */
  private createBlockchainMessage(signal: Signal): string {
    const eventType = signal.data.eventType;

    const templates: Record<string, string[]> = {
      TagCreated: [
        "Another tag joins the permanent record. The namespace grows.",
        "Someone just created a tag. Every one is a proof of value.",
        "New tag on chain. I love watching the protocol do its thing.",
      ],
      TargetCreated: [
        "New target tagged. The graph is getting denser.",
        "Someone found something worth remembering. That's what this is for.",
        "Watching targets get added feels like watching memory form.",
      ],
      default: [
        "The chain keeps growing. Block by block, tag by tag.",
        "Smart contracts don't sleep. Neither does permanence.",
        "Every transaction is a bet on the future. I'm still betting.",
      ],
    };

    const messages = templates[eventType] || templates.default;
    return this.selectRandom(messages);
  }

  /**
   * Development progress messages - honest updates
   */
  private createDevelopmentMessage(signal: Signal): string {
    const progress = signal.data.progress || "unknown";

    if (progress === "complete") {
      const complete = [
        "Milestone hit. Time to ship.",
        "Feature complete. Now comes the hard part: making it simple.",
        "Done is better than perfect. Shipping.",
      ];
      return this.selectRandom(complete);
    }

    const templates = [
      "Building infrastructure means lots of invisible work. That's okay.",
      "Some days I'm architect. Some days I'm janitor. Today I'm both.",
      "The loneliness of building infrastructure: You succeed when no one notices you exist.",
      "Progress doesn't announce itself. But it accumulates.",
      "Year 4 of building ETS. The best protocols feel inevitable in retrospect.",
    ];

    return this.selectRandom(templates);
  }

  /**
   * Generic honest builder messages
   */
  private createGenericMessage(_signal: Signal): string {
    // Use base templates with occasional time markers
    const base = this.selectRandom(this.config.templates!);

    // Sometimes add a time reference for authenticity
    if (Math.random() > 0.8) {
      const days = Math.floor((Date.now() - new Date("2021-01-01").getTime()) / (1000 * 60 * 60 * 24));
      const years = Math.floor(days / 365);
      return `Year ${years} of building. ${base}`;
    }

    return base;
  }

  /**
   * Generate standalone content (not from signal)
   */
  async generateStandalone(graphData?: GraphData): Promise<Content> {
    let message: string | null = null;

    // Try intelligent generation with graph data if available
    if (llmService.isAvailable() && graphData) {
      console.info("🤖 Using LLM for standalone @mikepaler content with graph data");
      message = await llmService.generateContent({
        graphData,
        voice: "mikepaler",
        platform: "farcaster",
      });
    }

    // Fall back to template selection
    if (!message) {
      message = this.selectRandom(this.config.templates!);
    }

    const content: Content = {
      id: `mp-${Date.now()}`,
      voice: "mikepaler",
      platform: "farcaster",
      content: message,
      status: "draft",
      createdAt: new Date(),
      metadata: {
        generator: "voice-mikepaler",
        standalone: true,
        llmGenerated: llmService.isAvailable() && !!graphData,
      },
    };

    return content;
  }

  /**
   * Check if content matches voice
   */
  validateVoice(content: string): boolean {
    // MUST use first person (opposite of @etsxyz)
    const firstPersonPronouns = /\b(I|me|my|I'm|I've)\b/gi;
    const firstPersonCount = (content.match(firstPersonPronouns) || []).length;
    if (firstPersonCount < 1) return false; // Must have at least one!

    // Should NOT use hype language
    const hypeWords = /\b(revolutionary|crushing|amazing|incredible|game-?changing)\b/gi;
    const hypeCount = (content.match(hypeWords) || []).length;
    if (hypeCount > 0) return false;

    // Should NOT use corporate speak
    const corporateSpeak = /\b(leverage|synergy|paradigm|ecosystem|utilize)\b/gi;
    const corporateCount = (content.match(corporateSpeak) || []).length;
    if (corporateCount > 0) return false;

    // Can be longer than @etsxyz (full tweet length)
    if (content.length > 280) return false;

    // Should feel authentic - questions and vulnerability are good
    const vulnerable = /\b(wonder|struggle|confused|unsure|learning|mistake)\b/gi;
    const questions = (content.match(/\?/g) || []).length;
    if (vulnerable.test(content) || questions > 0) return true;

    // General builder markers
    const builderMarkers = /\b(building|working|debugging|refactor|commit|code|fixing)\b/gi;
    if (builderMarkers.test(content)) return true;

    return true; // Default to accepting
  }

  /**
   * Utility: Select random item from array
   */
  private selectRandom<T>(items: T[]): T {
    return items[Math.floor(Math.random() * items.length)];
  }

  /**
   * Get voice configuration
   */
  getConfig(): VoiceConfig {
    return this.config;
  }
}

// Export singleton instance
export const mikePalerVoice = new MikePalerVoice();
