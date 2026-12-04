/**
 * @etsxyz Voice Generator
 *
 * The protocol itself speaking. Cryptic oracle style.
 * Mad Max: "Let the infrastructure whisper. Those who need to hear will listen."
 */

import { type GraphData, llmService } from "../services/llm-service.js";
import type { Content, Signal, VoiceConfig } from "../types.js";

export class ETSXYZVoice {
  private config: VoiceConfig = {
    name: "ETS Protocol",
    handle: "@etsxyz",
    description: "The protocol speaking about tags as primitives",
    frequency: {
      min: 1,
      max: 3,
      unit: "week",
    },
    tone: ["cryptic", "oracle-like", "confident", "opinionated", "philosophical"],
    topics: [
      "tags",
      "tagging",
      "tag-graphs",
      "social-tagging",
      "folksonomies",
      "many-to-many",
      "emergence",
      "permanence",
    ],
    avoidTopics: ["personal", "team", "roadmap", "technical details", "general blockchain hype"],
    templates: [
      // Core Tag Philosophy
      "Tags don't need meetings. They just work.",
      "Hashtags were consensus before blockchains existed.",
      "Every tag is a vote. Some votes compound.",
      "Tags are verbs pretending to be nouns.",
      "The namespace doesn't negotiate.",
      "A tag applied is a statement recorded forever.",

      // Tagging vs Naming
      "Naming assigns. Tagging describes. Only one scales.",
      "Tags compose. Names collide.",
      "DNS points to one thing. Tags point to everything.",
      "Tags are many-to-many. Names pretend they're one-to-one.",
      "Names need authority. Tags need participation.",

      // Tag Graphs & Emergence
      "A tag graph emerges whether you design it or not.",
      "Social tagging reveals what naming hides.",
      "The graph remembers.",
      "Graphs don't care about your roadmap.",

      // Social Tagging & Consensus
      "Every hashtag ever used was social consensus waiting for a ledger.",
      "Tagging is the original folksonomy. We just made it permanent.",
      "The tagger decides. The graph remembers. The protocol enforces.",

      // Value & Permanence
      "Tags were always money.",
      "Every hashtag, a proof.",
      "What if tags had mass?",
    ],
  };

  /**
   * Generate content from a signal
   */
  async generateFromSignal(signal: Signal, graphData?: GraphData): Promise<Content | null> {
    // During quiet construction, be very selective
    if (signal.significance < 6) {
      return null; // Not significant enough for oracle voice
    }

    // Try intelligent generation first
    let message: string | null = null;

    if (llmService.isAvailable()) {
      console.info("🤖 Using LLM for intelligent content generation");
      message = await llmService.generateContent({
        signal,
        graphData,
        voice: "etsxyz",
        platform: "farcaster",
      });
    }

    // Fall back to template-based generation if LLM fails or is unavailable
    if (!message) {
      console.info("📝 Falling back to template generation");
      message = this.createMessage(signal);
    }

    if (!message) return null;

    const content: Content = {
      id: `ets-${Date.now()}`,
      signalId: signal.id,
      voice: "etsxyz",
      platform: "farcaster", // Primary platform during quiet phase
      content: message,
      status: "draft",
      createdAt: new Date(),
      metadata: {
        generator: "voice-etsxyz",
        signalType: signal.type,
        significance: signal.significance,
        llmGenerated: llmService.isAvailable() && message !== this.createMessage(signal),
      },
    };

    return content;
  }

  /**
   * Create a cryptic message from a signal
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
   * GitHub activity messages
   */
  private createGitHubMessage(signal: Signal): string {
    const templates = [
      "The code evolves. Quietly.",
      "Infrastructure takes shape in the shadows.",
      "Commit by commit, the graph awakens.",
      "What's built in silence echoes loudest.",
      "The repository dreams of permanence.",
    ];

    // For very significant commits
    if (signal.significance >= 8) {
      const specific = [
        "Something fundamental just changed.",
        "The architecture remembers this moment.",
        "A new pattern emerges from the void.",
      ];
      return this.selectRandom(specific);
    }

    return this.selectRandom(templates);
  }

  /**
   * Blockchain activity messages
   */
  private createBlockchainMessage(signal: Signal): string {
    const eventType = signal.data.eventType;

    const templates: Record<string, string[]> = {
      TagCreated: [
        "Another tag joins the eternal record.",
        "The namespace expands.",
        "A new word enters the permanent lexicon.",
      ],
      TargetCreated: [
        "Something new deserves remembering.",
        "The graph discovers another node.",
        "Connections form in the silence.",
      ],
      default: [
        "The chain grows. Block by block.",
        "Immutability has a sound. Listen.",
        "Every transaction, a commitment to permanence.",
      ],
    };

    const messages = templates[eventType] || templates.default;
    return this.selectRandom(messages);
  }

  /**
   * Development progress messages
   */
  private createDevelopmentMessage(signal: Signal): string {
    const progress = signal.data.progress || "unknown";

    if (progress === "complete") {
      return "Another piece falls into place.";
    }

    const templates = [
      "The build continues. Day and night.",
      "Progress doesn't announce itself.",
      "We're closer than yesterday. Further than tomorrow.",
      "The quiet construction phase persists.",
    ];

    return this.selectRandom(templates);
  }

  /**
   * Generic cryptic messages
   */
  private createGenericMessage(_signal: Signal): string {
    // Use base templates with slight modifications
    const base = this.selectRandom(this.config.templates!);

    // Sometimes add a timestamp reference for authenticity
    if (Math.random() > 0.7) {
      const days = Math.floor((Date.now() - new Date("2021-01-01").getTime()) / (1000 * 60 * 60 * 24));
      return `Day ${days}. ${base}`;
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
      console.info("🤖 Using LLM for standalone content with graph data");
      message = await llmService.generateContent({
        graphData,
        voice: "etsxyz",
        platform: "farcaster",
      });
    }

    // Fall back to template selection
    if (!message) {
      message = this.selectRandom(this.config.templates!);
    }

    const content: Content = {
      id: `ets-${Date.now()}`,
      voice: "etsxyz",
      platform: "farcaster",
      content: message,
      status: "draft",
      createdAt: new Date(),
      metadata: {
        generator: "voice-etsxyz",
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
    // Check for personal pronouns (should be minimal)
    const personalPronouns = /\b(I|me|my|we|our|us)\b/gi;
    const pronounCount = (content.match(personalPronouns) || []).length;
    if (pronounCount > 1) return false;

    // Check for too much explanation
    const explainers = /\b(because|therefore|thus|hence|so that|in order to)\b/gi;
    const explainerCount = (content.match(explainers) || []).length;
    if (explainerCount > 0) return false;

    // Should be relatively short
    if (content.length > 280) return false;

    // Should feel cryptic
    const questions = (content.match(/\?/g) || []).length;
    const periods = (content.match(/\./g) || []).length;
    if (questions > 1) return true; // Questions are good
    if (periods > 3) return false; // Too many sentences

    return true;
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
export const etsxyzVoice = new ETSXYZVoice();
