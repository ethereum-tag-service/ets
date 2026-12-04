export type OutputFormat = "text" | "json" | "quiet";

/**
 * Structured result from any command — renderable in any output format.
 */
export interface CommandResult {
  /** Whether the command succeeded */
  ok: boolean;
  /** Machine-readable command identifier (e.g., "channel.add", "tags.create") */
  command: string;
  /** Structured data payload for JSON mode */
  data?: Record<string, unknown> | unknown[];
  /** Human-readable summary message */
  message?: string;
  /** Error details when ok=false */
  error?: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}
