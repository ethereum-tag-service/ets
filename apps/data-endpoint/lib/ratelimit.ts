/**
 * Rate limits, checked in order for every query that is neither a cache hit
 * nor joining an identical query in flight. Each step returns early, so a
 * request one limit refuses spends nothing on the limits after it.
 *
 * - `ip1m`: 10 per minute per client.
 * - `ip10m`: 50 per 10 minutes per client.
 * - `global`: 250 per 10 minutes for the whole endpoint: 1,500 an hour,
 *   1.08M in a 30-day month, inside the $25 spending cap (100k free, then $2
 *   per 100k: about 1.35M) however many clients send the queries.
 *
 * A client is an IPv4 address or an IPv6 /56 (one subscriber is often given
 * a whole /56). With 50 per client per window against 250 for everyone, it
 * takes at least five clients to use up a global window. The numbers scale
 * with the cap; apps that need more use their own The Graph key.
 *
 * In production on Vercel the Vercel Firewall counts each scope through the
 * rule whose `rate_limit_api_id` is the scope's `id`. When the firewall
 * cannot answer for a scope (rule missing, failure, timeout) an in-memory
 * per-instance counter with the same numbers decides that scope: best effort,
 * but never no limit. Elsewhere only the in-memory counters run.
 */

export type LimitScope = "ip1m" | "ip10m" | "global";

export const RATE_LIMITS: Readonly<Record<LimitScope, { id: string; requests: number; windowSeconds: number }>> = {
  ip1m: { id: "graphql", requests: 10, windowSeconds: 60 },
  ip10m: { id: "graphql-ip-10m", requests: 50, windowSeconds: 600 },
  global: { id: "graphql-global", requests: 250, windowSeconds: 600 },
};

/**
 * The order scopes are checked in.
 * @internal
 */
export const SCOPES: readonly LimitScope[] = ["ip1m", "ip10m", "global"];
/** The constant key every request shares for the global limit. */
const GLOBAL_KEY = "global";
/** How long one firewall check may take before the in-memory counter decides. */
const FIREWALL_TIMEOUT_MS = 500;
/** Distinct keys an in-memory counter tracks; past this the oldest windows are dropped. */
const MAX_TRACKED_KEYS = 10_000;

/** @internal */
export type RateLimitDecision = { limited: false } | { limited: true; scope: LimitScope; retryAfterSeconds: number };

export interface RateLimiter {
  check(request: Request): Promise<RateLimitDecision>;
}

/**
 * The client IP as Vercel reports it, else the first `X-Forwarded-For` hop.
 * @internal
 */
export function clientIp(request: Request): string {
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/;
const HEXTET = /^[0-9a-f]{1,4}$/;

/**
 * The /56 prefix of an IPv6 address as `a:b:c:dd00::/56`, an IPv4-mapped address as IPv4, else null.
 * @internal
 */
export function ipv6Prefix56(address: string): string | null {
  const ip = address
    .replace(/^\[|\]$/g, "")
    .split("%")[0]
    .toLowerCase();
  const mapped = IPV4_MAPPED.exec(ip);
  if (mapped) return mapped[1];
  if (ip.includes(".")) return null;
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  if (!groups.every((group) => HEXTET.test(group))) return null;
  const words = groups.slice(0, 4).map((group) => Number.parseInt(group, 16));
  // 56 bits: three whole groups and the high byte of the fourth.
  words[3] &= 0xff00;
  return `${words.map((word) => word.toString(16)).join(":")}::/56`;
}

/**
 * The per-client rate-limit key: the IPv4 address, or the IPv6 /56.
 * @internal
 */
export function clientKey(request: Request): string {
  const ip = clientIp(request);
  return ip.includes(":") ? (ipv6Prefix56(ip) ?? ip) : ip;
}

function keyFor(scope: LimitScope, request: Request): string {
  return scope === "global" ? GLOBAL_KEY : clientKey(request);
}

/** Fixed-window counters per scope and key, local to this function instance. */
export class MemoryCounters {
  private readonly windows: Record<LimitScope, Map<string, { count: number; resetAt: number }>> = {
    ip1m: new Map(),
    ip10m: new Map(),
    global: new Map(),
  };

  constructor(private readonly now: () => number = Date.now) {}

  /** Counts one request against `scope` for `key`. */
  hit(scope: LimitScope, key: string): RateLimitDecision {
    const { requests, windowSeconds } = RATE_LIMITS[scope];
    const windows = this.windows[scope];
    const now = this.now();
    let window = windows.get(key);
    if (!window || window.resetAt <= now) {
      windows.delete(key);
      if (windows.size >= MAX_TRACKED_KEYS) evictOldest(windows, now);
      window = { count: 0, resetAt: now + windowSeconds * 1000 };
      windows.set(key, window);
    }
    window.count += 1;
    if (window.count <= requests) return { limited: false };
    return { limited: true, scope, retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - now) / 1000)) };
  }
}

/** Drops expired windows, then the oldest ones, until there is room for one more. */
function evictOldest(windows: Map<string, { resetAt: number }>, now: number): void {
  for (const [key, window] of windows) if (window.resetAt <= now) windows.delete(key);
  // Map iteration is insertion order, and a window is re-inserted when it restarts: the first key is the oldest.
  for (const key of windows.keys()) {
    if (windows.size < MAX_TRACKED_KEYS) break;
    windows.delete(key);
  }
}

/** @internal */
export class MemoryRateLimiter implements RateLimiter {
  constructor(private readonly counters: MemoryCounters = new MemoryCounters()) {}

  async check(request: Request): Promise<RateLimitDecision> {
    for (const scope of SCOPES) {
      const decision = this.counters.hit(scope, keyFor(scope, request));
      if (decision.limited) return decision;
    }
    return { limited: false };
  }
}

/**
 * The signature of `checkRateLimit` from @vercel/firewall, as used here.
 * @internal
 */
export type FirewallCheck = (
  rateLimitId: string,
  options: { request: Request; rateLimitKey: string; timeout: number },
) => Promise<{ rateLimited: boolean; error?: "not-found" | "blocked" }>;

/** @internal */
export class FirewallRateLimiter implements RateLimiter {
  /** Rule IDs already reported missing: a configuration fact, logged once per instance. */
  private readonly missingReported = new Set<string>();

  constructor(
    private readonly firewallCheck: FirewallCheck,
    private readonly fallback: MemoryCounters,
  ) {}

  async check(request: Request): Promise<RateLimitDecision> {
    for (const scope of SCOPES) {
      const decision = await this.checkScope(scope, request);
      if (decision.limited) return decision;
    }
    return { limited: false };
  }

  private async checkScope(scope: LimitScope, request: Request): Promise<RateLimitDecision> {
    const { id, windowSeconds } = RATE_LIMITS[scope];
    const rateLimitKey = keyFor(scope, request);
    let result: Awaited<ReturnType<FirewallCheck>>;
    try {
      result = await this.firewallCheck(id, { request, rateLimitKey, timeout: FIREWALL_TIMEOUT_MS });
    } catch {
      console.warn(`data-endpoint: firewall check "${id}" failed; the in-memory counter decides`);
      return this.fallback.hit(scope, rateLimitKey);
    }
    if (result.error === "not-found") {
      if (!this.missingReported.has(id)) {
        this.missingReported.add(id);
        console.warn(`data-endpoint: firewall rule "${id}" not found; the in-memory counter decides that scope`);
      }
      return this.fallback.hit(scope, rateLimitKey);
    }
    return result.rateLimited ? { limited: true, scope, retryAfterSeconds: windowSeconds } : { limited: false };
  }
}

/**
 * The firewall check is trusted only in production on Vercel: elsewhere
 * `checkRateLimit` answers "not limited" with no error, which would bypass
 * the fallback. Every other environment uses the in-memory counters. The
 * choice and its reason are logged once, when the instance starts.
 */
export function chooseRateLimiter(
  env: Record<string, string | undefined>,
  firewallCheck: FirewallCheck,
  counters: MemoryCounters = new MemoryCounters(),
): RateLimiter {
  if (env.VERCEL && env.NODE_ENV === "production") {
    console.info("data-endpoint: rate limiter: Vercel Firewall (VERCEL set, NODE_ENV=production)");
    return new FirewallRateLimiter(firewallCheck, counters);
  }
  const reason = env.VERCEL ? `NODE_ENV=${env.NODE_ENV ?? "unset"}, not production` : "not on Vercel";
  console.info(`data-endpoint: rate limiter: in-memory (${reason})`);
  return new MemoryRateLimiter(counters);
}
