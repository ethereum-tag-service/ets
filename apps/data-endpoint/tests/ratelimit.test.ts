import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type FirewallCheck,
  FirewallRateLimiter,
  type LimitScope,
  MemoryCounters,
  MemoryRateLimiter,
  RATE_LIMITS,
  SCOPES,
  chooseRateLimiter,
  clientIp,
  clientKey,
  ipv6Prefix56,
} from "../lib/ratelimit.js";

function from(ip: string): Request {
  return new Request("https://sepolia.data.ets.xyz/graphql", { headers: { "x-real-ip": ip } });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the numbers", () => {
  it("are 10 per minute and 50 per 10 minutes per client, 250 per 10 minutes for everyone, in that order", () => {
    expect(SCOPES).toEqual(["ip1m", "ip10m", "global"]);
    expect(RATE_LIMITS).toEqual({
      ip1m: { id: "graphql", requests: 10, windowSeconds: 60 },
      ip10m: { id: "graphql-ip-10m", requests: 50, windowSeconds: 600 },
      global: { id: "graphql-global", requests: 250, windowSeconds: 600 },
    });
  });

  it("keep a 30-day month under about 1.35M upstream queries", () => {
    const perMonth = (RATE_LIMITS.global.requests * 30 * 24 * 3600) / RATE_LIMITS.global.windowSeconds;
    expect(perMonth).toBe(1_080_000);
    expect(perMonth).toBeLessThan(1_350_000);
  });

  it("take at least five clients to use up a global window", () => {
    expect(Math.ceil(RATE_LIMITS.global.requests / RATE_LIMITS.ip10m.requests)).toBeGreaterThanOrEqual(5);
    expect(RATE_LIMITS.ip10m.windowSeconds).toBe(RATE_LIMITS.global.windowSeconds);
  });
});

describe("in-memory limits", () => {
  it("per client: 10 a minute, then scope ip1m; the window resets", async () => {
    let now = 0;
    const limiter = new MemoryRateLimiter(new MemoryCounters(() => now));
    for (let i = 0; i < 10; i++) expect((await limiter.check(from("198.51.100.1"))).limited).toBe(false);
    expect(await limiter.check(from("198.51.100.1"))).toEqual({ limited: true, scope: "ip1m", retryAfterSeconds: 60 });
    expect((await limiter.check(from("198.51.100.2"))).limited).toBe(false);
    now += 30_000;
    expect(await limiter.check(from("198.51.100.1"))).toEqual({ limited: true, scope: "ip1m", retryAfterSeconds: 30 });
    now += 30_000;
    expect((await limiter.check(from("198.51.100.1"))).limited).toBe(false);
  });

  it("per client: 50 per 10 minutes, then scope ip10m", async () => {
    let now = 0;
    const limiter = new MemoryRateLimiter(new MemoryCounters(() => now));
    for (let minute = 0; minute < 5; minute++) {
      for (let i = 0; i < 10; i++) expect((await limiter.check(from("198.51.100.1"))).limited).toBe(false);
      now += 60_000;
    }
    expect(await limiter.check(from("198.51.100.1"))).toEqual({
      limited: true,
      scope: "ip10m",
      retryAfterSeconds: 300,
    });
  });

  it("global: 250 per 10 minutes across clients, then scope global", async () => {
    let now = 0;
    const limiter = new MemoryRateLimiter(new MemoryCounters(() => now));
    for (let i = 0; i < 250; i++) {
      expect((await limiter.check(from(`10.0.${i >> 8}.${i & 255}`))).limited).toBe(false);
    }
    expect(await limiter.check(from("192.0.2.200"))).toEqual({
      limited: true,
      scope: "global",
      retryAfterSeconds: 600,
    });
    now += 600_000;
    expect((await limiter.check(from("192.0.2.200"))).limited).toBe(false);
  });

  it("returns early: a request a per-client limit refuses spends nothing on the later scopes", async () => {
    const counters = new MemoryCounters(() => 0);
    const hit = vi.spyOn(counters, "hit");
    const limiter = new MemoryRateLimiter(counters);
    for (let i = 0; i < 25; i++) await limiter.check(from("198.51.100.9"));
    const count = (scope: LimitScope) => hit.mock.calls.filter(([s]) => s === scope).length;
    expect(count("ip1m")).toBe(25);
    expect(count("ip10m")).toBe(10);
    expect(count("global")).toBe(10);
  });

  it("counts every address in one IPv6 /56 together", async () => {
    const limiter = new MemoryRateLimiter(new MemoryCounters(() => 0));
    for (let i = 0; i < 10; i++) {
      expect((await limiter.check(from(`2001:db8:1:2${i.toString(16)}::1`))).limited).toBe(false);
    }
    expect((await limiter.check(from("2001:db8:1:ff::1"))).limited).toBe(true);
    expect((await limiter.check(from("2001:db8:1:100::1"))).limited).toBe(false);
  });

  it("drops the oldest windows past 10,000 keys instead of forgetting every client", () => {
    const counters = new MemoryCounters(() => 0);
    for (let i = 0; i < 10; i++) counters.hit("ip1m", "oldest-busy");
    for (let i = 0; i < 10_000; i++) counters.hit("ip1m", `k${i}`);
    // The 10,000th new key evicts only the oldest window; the other busy keys keep their counts.
    for (let i = 0; i < 10; i++) counters.hit("ip1m", "k9999");
    expect(counters.hit("ip1m", "k9999").limited).toBe(true);
    expect(counters.hit("ip1m", "oldest-busy").limited).toBe(false);
  });
});

describe("client keys", () => {
  it("prefers x-real-ip, then the first x-forwarded-for hop", () => {
    expect(clientIp(from("192.0.2.1"))).toBe("192.0.2.1");
    const forwarded = new Request("https://x/", { headers: { "x-forwarded-for": "192.0.2.9, 10.0.0.1" } });
    expect(clientIp(forwarded)).toBe("192.0.2.9");
    expect(clientIp(new Request("https://x/"))).toBe("unknown");
  });

  it("keeps IPv4 whole and reduces IPv6 to its /56", () => {
    expect(clientKey(from("203.0.113.7"))).toBe("203.0.113.7");
    expect(clientKey(from("2001:DB8:0001:02ab:aaaa::1"))).toBe("2001:db8:1:200::/56");
    expect(ipv6Prefix56("2001:db8:1:2ff::1")).toBe("2001:db8:1:200::/56");
    expect(ipv6Prefix56("2001:db8::1")).toBe("2001:db8:0:0::/56");
    expect(ipv6Prefix56("::1")).toBe("0:0:0:0::/56");
    expect(ipv6Prefix56("fe80::1%eth0")).toBe("fe80:0:0:0::/56");
    expect(ipv6Prefix56("[2001:db8:1:ab12:3:4:5:6]")).toBe("2001:db8:1:ab00::/56");
    expect(ipv6Prefix56("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(ipv6Prefix56("1::2::3")).toBeNull();
    expect(ipv6Prefix56("2001:db8:zz::1")).toBeNull();
  });
});

describe("FirewallRateLimiter", () => {
  function recording(answer: (id: string) => Awaited<ReturnType<FirewallCheck>>) {
    const seen: Parameters<FirewallCheck>[] = [];
    const check: FirewallCheck = async (...args) => {
      seen.push(args);
      return answer(args[0]);
    };
    return { check, seen };
  }

  it("checks graphql and graphql-ip-10m keyed by the client, then graphql-global with a constant key", async () => {
    const { check, seen } = recording(() => ({ rateLimited: false }));
    const request = from("2001:db8:1:2::77");
    expect(await new FirewallRateLimiter(check, new MemoryCounters()).check(request)).toEqual({ limited: false });
    expect(seen.map(([id, options]) => [id, options.rateLimitKey])).toEqual([
      ["graphql", "2001:db8:1:0::/56"],
      ["graphql-ip-10m", "2001:db8:1:0::/56"],
      ["graphql-global", "global"],
    ]);
    expect(seen[0][1].request).toBe(request);
    expect(seen[0][1].timeout).toBeGreaterThan(0);
  });

  it("returns early on the first limited scope", async () => {
    for (const [limitedId, scope, retry, calls] of [
      ["graphql", "ip1m", 60, 1],
      ["graphql-ip-10m", "ip10m", 600, 2],
      ["graphql-global", "global", 600, 3],
    ] as const) {
      const { check, seen } = recording((id) => ({ rateLimited: id === limitedId }));
      const decision = await new FirewallRateLimiter(check, new MemoryCounters()).check(from("192.0.2.1"));
      expect(decision).toEqual({ limited: true, scope, retryAfterSeconds: retry });
      expect(seen).toHaveLength(calls);
    }
  });

  it("treats blocked as limited", async () => {
    const { check } = recording((id) =>
      id === "graphql-global" ? { rateLimited: true, error: "blocked" } : { rateLimited: false },
    );
    expect(await new FirewallRateLimiter(check, new MemoryCounters()).check(from("192.0.2.1"))).toMatchObject({
      limited: true,
      scope: "global",
    });
  });

  it("falls back to the in-memory counter for a rule that is not found, and says so once per instance", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const counters = new MemoryCounters(() => 0);
    for (let i = 0; i < RATE_LIMITS.global.requests; i++) counters.hit("global", "global");
    const { check } = recording((id) =>
      id === "graphql-global" ? { rateLimited: false, error: "not-found" } : { rateLimited: false },
    );
    const limiter = new FirewallRateLimiter(check, counters);
    expect(await limiter.check(from("192.0.2.1"))).toMatchObject({ limited: true, scope: "global" });
    await limiter.check(from("192.0.2.2"));
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("falls back to the in-memory counter when the check throws, warning on each failed call", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const counters = new MemoryCounters(() => 0);
    for (let i = 0; i < RATE_LIMITS.ip1m.requests; i++) counters.hit("ip1m", "192.0.2.1");
    const limiter = new FirewallRateLimiter(async () => {
      throw new DOMException("timed out", "TimeoutError");
    }, counters);
    expect(await limiter.check(from("192.0.2.1"))).toMatchObject({ limited: true, scope: "ip1m" });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("chooseRateLimiter (no fail-open outside production)", () => {
  const neverLimits: FirewallCheck = async () => ({ rateLimited: false });

  it("uses the firewall only with VERCEL set and NODE_ENV production, and logs the choice once", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(chooseRateLimiter({ VERCEL: "1", NODE_ENV: "production" }, neverLimits)).toBeInstanceOf(FirewallRateLimiter);
    expect(info).toHaveBeenLastCalledWith(
      "data-endpoint: rate limiter: Vercel Firewall (VERCEL set, NODE_ENV=production)",
    );
    expect(chooseRateLimiter({ VERCEL: "1", NODE_ENV: "development" }, neverLimits)).toBeInstanceOf(MemoryRateLimiter);
    expect(info).toHaveBeenLastCalledWith(
      "data-endpoint: rate limiter: in-memory (NODE_ENV=development, not production)",
    );
    expect(chooseRateLimiter({ VERCEL: "1" }, neverLimits)).toBeInstanceOf(MemoryRateLimiter);
    expect(chooseRateLimiter({ NODE_ENV: "production" }, neverLimits)).toBeInstanceOf(MemoryRateLimiter);
    expect(info).toHaveBeenLastCalledWith("data-endpoint: rate limiter: in-memory (not on Vercel)");
    expect(info).toHaveBeenCalledTimes(4);
  });

  it("does not log per request", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const limiter = chooseRateLimiter({}, neverLimits, new MemoryCounters(() => 0));
    for (let i = 0; i < 5; i++) await limiter.check(from("192.0.2.1"));
    expect(info).toHaveBeenCalledTimes(1);
  });

  it("still limits on Vercel outside production, where checkRateLimit would answer not limited", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const limiter = chooseRateLimiter({ VERCEL: "1", NODE_ENV: "preview" }, neverLimits, new MemoryCounters(() => 0));
    for (let i = 0; i < RATE_LIMITS.ip1m.requests; i++) await limiter.check(from("192.0.2.1"));
    expect((await limiter.check(from("192.0.2.1"))).limited).toBe(true);
  });
});
