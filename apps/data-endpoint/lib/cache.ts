/**
 * In-function response cache. Each function instance keeps its own; with
 * Fluid compute an instance serves many requests, so repeated POST queries
 * within the TTL reach the upstream once per instance. GET responses are
 * also cached by the Vercel CDN (see handler.ts).
 */

export const CACHE_TTL_SECONDS = 5;
const MAX_ENTRIES = 200;
/** Larger responses are served but not kept. */
const MAX_ENTRY_BYTES = 128 * 1024;

/**
 * JSON with object keys sorted at every level, so key order does not change
 * the cache key. Recursive: callers pass only variables that passed
 * `checkVariables` (request.ts), which bounds nesting at 32 levels.
 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * The cache key: the forwarded query text (the printed operation and its
 * fragments, so whitespace, comments and unused definitions do not matter)
 * and the variables in canonical form.
 */
export function cacheKey(forwardQuery: string, variables: Record<string, unknown> | null): string {
  return canonicalJson([forwardQuery, variables ?? {}]);
}

interface Entry {
  body: Uint8Array;
  expiresAt: number;
}

export class ResponseCache {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = CACHE_TTL_SECONDS * 1000,
  ) {}

  get(key: string): Uint8Array | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return null;
    }
    return entry.body;
  }

  set(key: string, body: Uint8Array): void {
    if (body.byteLength > MAX_ENTRY_BYTES) return;
    this.entries.delete(key);
    this.entries.set(key, { body, expiresAt: this.now() + this.ttlMs });
    // Map iteration is insertion order: the first key is the oldest.
    while (this.entries.size > MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}
