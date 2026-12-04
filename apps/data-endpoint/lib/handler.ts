/**
 * The /graphql and / handlers. Order for /graphql: read the request, apply
 * the query limits, look in the cache, join an identical query already in
 * flight, and only then check the rate limits and forward. A cache hit or a
 * joined query spends no rate-limit units.
 */

import { CACHE_TTL_SECONDS, type ResponseCache, cacheKey } from "./cache.js";
import { type EndpointConfig, aboutUrl } from "./config.js";
import {
  CORS_HEADERS,
  EndpointError,
  GRAPHQL_METHODS,
  HOME_METHODS,
  errorResponse,
  methodNotAllowed,
  preflightResponse,
} from "./http.js";
import { checkQuery } from "./limits.js";
import { type LimitScope, RATE_LIMITS, type RateLimiter } from "./ratelimit.js";
import { readGraphqlPayload } from "./request.js";
import { type UpstreamResult, budgetLimited, forward, unavailable } from "./upstream.js";

interface HandlerDeps {
  config: EndpointConfig;
  fetch: typeof fetch;
  limiter: RateLimiter;
  cache: ResponseCache;
}

/** How a flight ended, as the requests waiting on it see it. */
type Outcome = { kind: "result"; result: UpstreamResult } | { kind: "error"; error: unknown } | { kind: "not_sent" };

/** One upstream call for a cache key, shared by every request that joins it. */
interface Flight {
  outcome: Promise<Outcome>;
  /** False while the request that opened it is still being rate limited; true once the call is sent. */
  sending: boolean;
}

/**
 * How long a request waits for another request's rate-limit check before running its own.
 * @internal
 */
export const JOIN_WAIT_MS = 300;

/** The error for a rate-limit refusal: 429 for a per-client scope, 503 for the global one. */
function limitError(config: EndpointConfig, scope: LimitScope, retryAfterSeconds: number): EndpointError {
  if (scope === "global") return budgetLimited(config, retryAfterSeconds);
  return new EndpointError(
    "rate_limited",
    `Rate limit: ${RATE_LIMITS.ip1m.requests} queries per minute and ${RATE_LIMITS.ip10m.requests} per 10 minutes per IP. For more, query the subgraph with your own The Graph API key: ${aboutUrl(config)}`,
    retryAfterSeconds,
  );
}

/** GET results without `errors` may be cached by browsers and the Vercel CDN for the TTL. */
const PUBLIC_CACHE = `public, max-age=${CACHE_TTL_SECONDS}, s-maxage=${CACHE_TTL_SECONDS}`;
const HOME_CACHE = "public, max-age=300, s-maxage=300";

function resultResponse(body: Uint8Array, cacheable: boolean, cacheStatus: "hit" | "miss"): Response {
  return new Response(body, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheable ? PUBLIC_CACHE : "no-store",
      "X-ETS-Cache": cacheStatus,
    },
  });
}

export function createGraphqlHandler(deps: HandlerDeps): (request: Request) => Promise<Response> {
  const { config, limiter, cache } = deps;
  /**
   * The flight each cache key is waiting on. A request that finds none opens
   * one before its own rate-limit check, so requests arriving meanwhile can
   * join it and spend no rate-limit units. A joining request waits at most
   * JOIN_WAIT_MS for that check; past it, or if the opener was rate limited
   * and sent nothing, it runs its own check, concurrently with the other
   * waiters. After its own check a request never waits on anyone else's
   * check: it joins a flight already sending or sends the call itself, and an
   * opener whose check passes later joins that call instead of sending again.
   */
  const inFlight = new Map<string, Flight>();

  function track(key: string, flight: Flight): Flight {
    inFlight.set(key, flight);
    void flight.outcome.then(() => {
      if (inFlight.get(key) === flight) inFlight.delete(key);
    });
    return flight;
  }

  async function send(key: string, query: string, variables: Record<string, unknown> | null): Promise<Outcome> {
    try {
      const result = await forward({ query, variables }, config, deps.fetch);
      if (!result.hasErrors) cache.set(key, result.body);
      return { kind: "result", result };
    } catch (error) {
      return { kind: "error", error };
    }
  }

  /** A flight that is sending from the start: for a request that has passed its own check. */
  function sendNow(key: string, query: string, variables: Record<string, unknown> | null): Flight {
    return track(key, { sending: true, outcome: send(key, query, variables) });
  }

  function resultOf(outcome: Outcome): UpstreamResult {
    if (outcome.kind === "result") return outcome.result;
    if (outcome.kind === "error") throw outcome.error;
    throw new Error("flight sent nothing");
  }

  /** Waits for `flight` to end, or JOIN_WAIT_MS while it is still checking limits; null on the deadline. */
  async function waitBriefly(flight: Flight): Promise<Outcome | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), JOIN_WAIT_MS);
    });
    try {
      const outcome = await Promise.race([flight.outcome, deadline]);
      if (outcome === null && flight.sending) return flight.outcome;
      return outcome;
    } finally {
      clearTimeout(timer);
    }
  }

  async function obtain(
    request: Request,
    key: string,
    query: string,
    variables: Record<string, unknown> | null,
  ): Promise<{ result: UpstreamResult; hit: boolean }> {
    const existing = inFlight.get(key);
    if (!existing) {
      // Open the flight, then check this request's limits.
      let refusal: EndpointError | null = null;
      const flight: Flight = { sending: false, outcome: Promise.resolve({ kind: "not_sent" }) };
      flight.outcome = (async (): Promise<Outcome> => {
        try {
          const decision = await limiter.check(request);
          if (decision.limited) {
            refusal = limitError(config, decision.scope, decision.retryAfterSeconds);
            return { kind: "not_sent" };
          }
        } catch (error) {
          return { kind: "error", error };
        }
        // A waiter that ran its own check meanwhile may already have sent this query, or be sending it.
        const filled = cache.get(key);
        if (filled !== null) return { kind: "result", result: { body: filled, hasErrors: false } };
        const other = inFlight.get(key);
        if (other && other !== flight && other.sending) return other.outcome;
        flight.sending = true;
        return send(key, query, variables);
      })();
      track(key, flight);
      const outcome = await flight.outcome;
      if (refusal) throw refusal;
      return { result: resultOf(outcome), hit: false };
    }

    // Join: free if the flight ends (or starts sending) within the deadline.
    const joined = await waitBriefly(existing);
    if (joined && joined.kind !== "not_sent") return { result: resultOf(joined), hit: false };

    // The opener sent nothing, or is slow: this request's own check, concurrent with other waiters.
    const decision = await limiter.check(request);
    if (decision.limited) throw limitError(config, decision.scope, decision.retryAfterSeconds);
    const cached = cache.get(key);
    if (cached !== null) return { result: { body: cached, hasErrors: false }, hit: true };
    const current = inFlight.get(key);
    const flight = current?.sending ? current : sendNow(key, query, variables);
    return { result: resultOf(await flight.outcome), hit: false };
  }

  return async (request) => {
    if (request.method === "OPTIONS") return preflightResponse(request, GRAPHQL_METHODS);
    if (request.method !== "GET" && request.method !== "POST") return methodNotAllowed(GRAPHQL_METHODS);
    const isGet = request.method === "GET";
    try {
      const payload = await readGraphqlPayload(request);
      const { forwardQuery } = checkQuery(payload.query, payload.operationName);
      const key = cacheKey(forwardQuery, payload.variables);

      const cached = cache.get(key);
      if (cached !== null) return resultResponse(cached, isGet, "hit");
      const { result, hit } = await obtain(request, key, forwardQuery, payload.variables);
      return resultResponse(result.body, isGet && !result.hasErrors, hit ? "hit" : "miss");
    } catch (error) {
      if (error instanceof EndpointError) return errorResponse(error);
      console.error("data-endpoint: unexpected failure", error instanceof Error ? error.name : typeof error);
      return errorResponse(unavailable(config));
    }
  };
}

/** The / page's testnet line, shown while `ETS_TESTNET` is on. Owner-approved wording (ets-zpdc.27). */
const TESTNET_NOTICE = "Testnet. Data may be reset at any time and has no financial value.";

/**
 * The text of the / page. Facts only; the owner approves changes to it.
 * @internal
 */
export function homeText(config: EndpointConfig, origin: string): string {
  return [
    `ETS data endpoint, ${config.networkName}`,
    ...(config.testnet ? [TESTNET_NOTICE] : []),
    "",
    `GraphQL: ${origin}/graphql`,
    "POST, or GET with ?query=. No API key. Queries only.",
    `Limit: ${RATE_LIMITS.ip1m.requests} queries per minute per IP. Responses are cached for ${CACHE_TTL_SECONDS} seconds.`,
    `Schema: ${origin}/schema.graphql`,
    `Other ways to read the same data: ${aboutUrl(config)}`,
    "",
  ].join("\n");
}

export function createHomeHandler(config: EndpointConfig): (request: Request) => Response {
  return (request) => {
    if (request.method === "OPTIONS") return preflightResponse(request, HOME_METHODS);
    if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed(HOME_METHODS);
    const body = request.method === "HEAD" ? null : homeText(config, new URL(request.url).origin);
    return new Response(body, {
      status: 200,
      headers: { ...CORS_HEADERS, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": HOME_CACHE },
    });
  };
}
