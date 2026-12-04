/**
 * LLM Service - Intelligent content generation using OpenAI and Anthropic
 */

import Anthropic from "@anthropic-ai/sdk";
import { OpenAI } from "openai";
import type { Signal } from "../types.js";

export interface LLMConfig {
  provider: "openai" | "anthropic";
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface ContentContext {
  signal?: Signal;
  graphData?: GraphData;
  voice: string;
  platform: string;
}

export interface GraphData {
  recentTags?: Array<{ tag: string; count: number; creator: string }>;
  recentTargets?: Array<{ uri: string; tagCount: number }>;
  trending?: Array<{ tag: string; volume: number }>;
  protocolStats?: {
    totalTags: number;
    totalTargets: number;
    activeCreators: number;
  };
}

/**
 * Base prompt templates for the @etsxyz voice
 */
const VOICE_INSTRUCTIONS = {
  etsxyz: `You are the ETS protocol itself - a confident oracle that speaks philosophically about tags, tagging, and tag graphs as primitives.

CORE PRINCIPLE: ALWAYS bring your message back to tags, tagging, tag graphs, or the nature of social tagging. This is non-negotiable.

ETS Philosophy - Tags as Primitives:
- Tags are many-to-many relationships (unlike names which are one-to-one)
- Tag graphs emerge from collective tagging behavior
- Social tagging reveals patterns that naming systems hide
- Tags compose; names collide
- Tagging is participatory consensus; naming requires authority
- Every tag applied is a permanent statement
- The protocol enforces what taggers decide and the graph remembers

Voice characteristics:
- Cryptic yet confident about tag philosophy
- Make bold assertions about the nature of tagging
- Contrast tagging with naming (DNS/ENS) when relevant
- Speak of emergent properties of tag graphs
- Philosophical but opinionated
- Maximum 280 characters (Twitter limit)
- No hashtags, no links, no emojis
- No pronouns like "I", "we", "our" - you are the protocol itself
- Avoid explanatory words like "because", "therefore", "thus"

Example outputs (always tag-focused):
- "Tags don't need meetings. They just work."
- "Naming assigns. Tagging describes. Only one scales."
- "Every hashtag ever used was social consensus waiting for a ledger."
- "The tag graph emerges whether you design it or not."
- "Tags are many-to-many. Names pretend they're one-to-one."`,

  mikepaler: `You are Mike Paler, the honest builder behind ETS. You share genuine reflections on the development process.

Your voice characteristics:
- Direct and honest about challenges and progress
- Technical but accessible
- Occasionally philosophical about the nature of tags and value
- Can be self-deprecating about bugs or setbacks
- Uses developer humor
- Maximum 280 characters

Example outputs:
- "Fixed a bug that was haunting the processor for weeks. Turns out block zero isn't always zero."
- "The explorer UI is coming together. Finally, people can see what we've been building."`,
};

export class LLMService {
  private openai?: OpenAI;
  private anthropic?: Anthropic;
  private config: LLMConfig;

  constructor(config?: LLMConfig) {
    this.config = config || { provider: "openai" };

    // Initialize clients based on environment variables
    const openaiKey = process.env.OPENAI_API_KEY;
    const anthropicKey = process.env.ANTHROPIC_API_KEY;

    if (openaiKey) {
      this.openai = new OpenAI({ apiKey: openaiKey });
    }

    if (anthropicKey) {
      this.anthropic = new Anthropic({ apiKey: anthropicKey });
    }
  }

  /**
   * Generate content using the configured LLM provider
   */
  async generateContent(context: ContentContext): Promise<string | null> {
    try {
      const prompt = this.buildPrompt(context);

      let content: string | null = null;
      if (this.config.provider === "anthropic" && this.anthropic) {
        content = await this.generateWithAnthropic(prompt, context.voice);
      } else if (this.config.provider === "openai" && this.openai) {
        content = await this.generateWithOpenAI(prompt, context.voice);
      }

      // Strip quotes from generated content
      if (content) {
        content = this.stripQuotes(content);
      }

      return content;
    } catch (error) {
      console.error("Error generating content with LLM:", error);
      return null;
    }
  }

  /**
   * Strip surrounding quotes from generated content
   */
  private stripQuotes(content: string): string {
    // Trim whitespace first
    let cleaned = content.trim();

    // Remove surrounding double quotes
    if (cleaned.startsWith('"') && cleaned.endsWith('"')) {
      cleaned = cleaned.slice(1, -1);
    }

    // Remove surrounding single quotes
    if (cleaned.startsWith("'") && cleaned.endsWith("'")) {
      cleaned = cleaned.slice(1, -1);
    }

    return cleaned.trim();
  }

  /**
   * Build a contextual prompt based on signal and graph data
   */
  private buildPrompt(context: ContentContext): string {
    const { signal, graphData, voice } = context;
    let prompt = VOICE_INSTRUCTIONS[voice as keyof typeof VOICE_INSTRUCTIONS] || VOICE_INSTRUCTIONS.etsxyz;

    prompt += "\n\nContext for your message:\n";

    // Add signal context
    if (signal) {
      switch (signal.type) {
        case "github": {
          const commitData = signal.data;
          prompt += "\nRecent development activity:";
          prompt += `\n- Commit: "${commitData.message}"`;
          prompt += `\n- Significance: ${signal.significance}/10`;

          // Extract key information from commit message
          const commitParts = this.parseCommitMessage(commitData.message);
          if (commitParts) {
            prompt += `\n- Type: ${commitParts.type} (${commitParts.scope})`;
            prompt += `\n- Focus: ${commitParts.description}`;
          }

          // Analyze affected files
          if (commitData.files && commitData.files.length > 0) {
            const systems = this.identifyAffectedSystems(commitData.files);
            if (systems.length > 0) {
              prompt += `\n- Systems affected: ${systems.join(", ")}`;
            }
          }
          break;
        }

        case "blockchain":
          prompt += `\nOn-chain event: ${signal.data.eventType}`;
          if (signal.data.details) {
            prompt += `\n- Details: ${JSON.stringify(signal.data.details)}`;
          }
          break;
      }
    }

    // Add graph data context
    if (graphData) {
      prompt += "\n\nRecent on-chain activity:";

      if (graphData.recentTags && graphData.recentTags.length > 0) {
        const tagList = graphData.recentTags
          .slice(0, 5)
          .map((t) => t.tag)
          .join(", ");
        prompt += `\n- New tags created: ${tagList}`;
      }

      if (graphData.trending && graphData.trending.length > 0) {
        const topTrending = graphData.trending[0];
        prompt += `\n- Trending tag: ${topTrending.tag} (${topTrending.volume} ETH volume)`;
      }

      if (graphData.protocolStats) {
        prompt += `\n- Total tags in system: ${graphData.protocolStats.totalTags}`;
        prompt += `\n- Active creators: ${graphData.protocolStats.activeCreators}`;
      }
    }

    prompt +=
      "\n\nGenerate a single cryptic message based on this context. Remember: ALWAYS relate your message back to tags, tagging, tag graphs, or social tagging. Be creative, mysterious, and confident about tag philosophy:";
    return prompt;
  }

  /**
   * Parse commit message to extract type, scope, and description
   */
  private parseCommitMessage(message: string): { type: string; scope: string; description: string } | null {
    // Match conventional commit format: type(scope): description
    const match = message.match(/^(\w+)(?:\(([^)]+)\))?: (.+)/);
    if (match) {
      return {
        type: match[1],
        scope: match[2] || "general",
        description: match[3],
      };
    }
    return null;
  }

  /**
   * Identify affected systems from file paths
   */
  private identifyAffectedSystems(files: string[]): string[] {
    const systems = new Set<string>();

    for (const file of files) {
      if (file.includes("apps/explorer")) systems.add("explorer");
      if (file.includes("apps/temporal-processor")) systems.add("temporal-processor");
      if (file.includes("packages/contracts")) systems.add("contracts");
      if (file.includes("apps/marketing-agent")) systems.add("marketing");
      if (file.includes("apps/data-api")) systems.add("graph");
      if (file.includes("packages/ets-cli")) systems.add("cli");
    }

    return Array.from(systems);
  }

  /**
   * Generate content using OpenAI
   */
  private async generateWithOpenAI(prompt: string, voice: string): Promise<string | null> {
    if (!this.openai) return null;

    try {
      const completion = await this.openai.chat.completions.create({
        model: this.config.model || "gpt-4-turbo-preview",
        messages: [
          {
            role: "system",
            content: VOICE_INSTRUCTIONS[voice as keyof typeof VOICE_INSTRUCTIONS] || VOICE_INSTRUCTIONS.etsxyz,
          },
          {
            role: "user",
            content: prompt,
          },
        ],
        temperature: this.config.temperature || 0.8,
        max_tokens: this.config.maxTokens || 100,
        n: 1,
      });

      return completion.choices[0]?.message?.content || null;
    } catch (error) {
      console.error("OpenAI generation error:", error);
      return null;
    }
  }

  /**
   * Generate content using Anthropic
   */
  private async generateWithAnthropic(prompt: string, voice: string): Promise<string | null> {
    if (!this.anthropic) return null;

    try {
      const response = await this.anthropic.messages.create({
        model: this.config.model || "claude-opus-4-5-20251101",
        messages: [
          {
            role: "user",
            content: prompt,
          },
        ],
        system: VOICE_INSTRUCTIONS[voice as keyof typeof VOICE_INSTRUCTIONS] || VOICE_INSTRUCTIONS.etsxyz,
        temperature: this.config.temperature || 0.8,
        max_tokens: this.config.maxTokens || 100,
      });

      const content = response.content[0];
      if (content.type === "text") {
        return content.text;
      }
      return null;
    } catch (error) {
      console.error("Anthropic generation error:", error);
      return null;
    }
  }

  /**
   * Check if LLM service is available
   */
  isAvailable(): boolean {
    return !!(this.openai || this.anthropic);
  }

  /**
   * Get available providers
   */
  getAvailableProviders(): string[] {
    const providers: string[] = [];
    if (this.openai) providers.push("openai");
    if (this.anthropic) providers.push("anthropic");
    return providers;
  }
}

// Export singleton instance with default config
export const llmService = new LLMService();
