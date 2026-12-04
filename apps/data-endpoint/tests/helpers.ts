// A mock upstream: an injected fetch that records every call. No test sends
// network traffic.
import { ResponseCache } from "../lib/cache.js";
import { type EndpointConfig, readConfig } from "../lib/config.js";
import { createGraphqlHandler } from "../lib/handler.js";
import type { LimitScope, RateLimitDecision, RateLimiter } from "../lib/ratelimit.js";

/** Shaped like a Graph API key (32 hex characters); not a real one. */
export const KEY = "0123456789abcdef0123456789abcdef";
export const GATEWAY_URL = "https://gateway.thegraph.com/api/deployments/id/QmTestDeployment";
export const ORIGIN = "https://sepolia.data.ets.xyz";

interface UpstreamCall {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

export function mockUpstream(respond: () => Response | Promise<Response> = () => Response.json({ data: { ok: 1 } })) {
  const calls: UpstreamCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
    calls.push({ url: String(input), init, body });
    return respond();
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

export function gatewayConfig(overrides: Record<string, string> = {}): EndpointConfig {
  return readConfig({ SUBGRAPH_URL: GATEWAY_URL, GRAPH_API_KEY: KEY, ...overrides });
}

/** Answers every check the same way: not limited, or limited in `scope`. */
export class StubLimiter implements RateLimiter {
  checks = 0;
  constructor(
    private readonly limitedScope: LimitScope | null = null,
    private readonly retryAfterSeconds = 60,
  ) {}
  async check(): Promise<RateLimitDecision> {
    this.checks += 1;
    return this.limitedScope
      ? { limited: true, scope: this.limitedScope, retryAfterSeconds: this.retryAfterSeconds }
      : { limited: false };
  }
}

export function setup(
  options: {
    respond?: () => Response | Promise<Response>;
    config?: EndpointConfig;
    limiter?: RateLimiter;
    now?: () => number;
  } = {},
) {
  const upstream = mockUpstream(options.respond);
  const limiter = options.limiter ?? new StubLimiter();
  const handler = createGraphqlHandler({
    config: options.config ?? gatewayConfig(),
    fetch: upstream.fetch,
    limiter,
    cache: new ResponseCache(options.now),
  });
  return { handler, calls: upstream.calls, limiter };
}

export function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}/graphql`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": "203.0.113.7", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

export function get(params: Record<string, string>, headers: Record<string, string> = {}): Request {
  const search = new URLSearchParams(params).toString();
  return new Request(`${ORIGIN}/graphql?${search}`, { headers: { "x-real-ip": "203.0.113.7", ...headers } });
}

interface ErrorBody {
  errors: Array<{ message: string; extensions: Record<string, unknown> & { code: string } }>;
}

export async function errorBody(response: Response): Promise<ErrorBody> {
  return (await response.json()) as ErrorBody;
}

export async function errorCode(response: Response): Promise<string> {
  return (await errorBody(response)).errors[0].extensions.code;
}
