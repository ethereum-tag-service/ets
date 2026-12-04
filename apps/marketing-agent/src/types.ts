/**
 * Core Types for Marketing Agent
 */

import { z } from "zod";

// Base signal that all harvesters produce
export const SignalSchema = z.object({
  id: z.string().optional(), // Generated if not provided
  type: z.enum(["github", "blockchain", "development", "manual"]),
  subtype: z.string(),
  timestamp: z.date(),
  data: z.record(z.any()),
  significance: z.number().min(0).max(10),
  processed: z.boolean().default(false),
});

export type Signal = z.infer<typeof SignalSchema>;

// Content generated from signals
export const ContentSchema = z.object({
  id: z.string(),
  signalId: z.string().optional(),
  voice: z.enum(["etsxyz", "mikepaler"]),
  platform: z.enum(["twitter", "farcaster", "paragraph", "all"]),
  content: z.string(),
  status: z.enum(["draft", "queued", "approved", "published", "rejected"]),
  createdAt: z.date(),
  publishedAt: z.date().optional(),
  metadata: z.record(z.any()).optional(),
});

export type Content = z.infer<typeof ContentSchema>;

// Voice configuration
export const VoiceConfigSchema = z.object({
  name: z.string(),
  handle: z.string(),
  description: z.string(),
  frequency: z.object({
    min: z.number(),
    max: z.number(),
    unit: z.enum(["day", "week"]),
  }),
  tone: z.array(z.string()),
  topics: z.array(z.string()),
  avoidTopics: z.array(z.string()),
  templates: z.array(z.string()).optional(),
});

export type VoiceConfig = z.infer<typeof VoiceConfigSchema>;

// Queue item for approval workflow
export const QueueItemSchema = z.object({
  content: ContentSchema,
  signal: SignalSchema.optional(),
  priority: z.number().default(5),
  scheduledFor: z.date().optional(),
});

export type QueueItem = z.infer<typeof QueueItemSchema>;

// Publishing result
export const PublishResultSchema = z.object({
  success: z.boolean(),
  platform: z.string(),
  url: z.string().optional(),
  error: z.string().optional(),
  timestamp: z.date(),
});

export type PublishResult = z.infer<typeof PublishResultSchema>;
