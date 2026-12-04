/**
 * Server-side read of the subgraph's `_meta`, for plain-HTML routes
 * (ADR-003). Every declared query selects the same `_meta` fields
 * (PLAIN-HTML.md §3), so freshness validators and the indexed-block facts
 * come from the route's one subgraph request.
 */

import { subgraphFetch } from "@/lib/subgraph";

export const META_SELECTION = "_meta { deployment hasIndexingErrors block { number hash timestamp } }";

export interface IndexedMeta {
  deployment: string;
  hasIndexingErrors: boolean;
  block: { number: number; hash: string; timestamp: number };
}

export type MetaResult =
  | { kind: "ok"; meta: IndexedMeta }
  | { kind: "rate_limited"; retryAfterSeconds: number | null }
  | { kind: "unavailable" };

const UPSTREAM_TIMEOUT_MS = 8000;

export async function fetchIndexedMeta(): Promise<MetaResult> {
  const result = await fetchDeclared(`{ ${META_SELECTION} }`);
  return result.kind === "ok" ? { kind: "ok", meta: result.meta } : result;
}

/** A subgraph response body with no `errors`: the top-level object, key order as returned. */
export interface SubgraphBody {
  data: Record<string, unknown>;
  [key: string]: unknown;
}

export type DeclaredResult =
  | { kind: "ok"; body: SubgraphBody; meta: IndexedMeta }
  | Exclude<MetaResult, { kind: "ok" }>;

/**
 * Sends a declared query (PLAIN-HTML.md §8.6) as the route's one subgraph
 * request. Every declared query selects `_meta`, which is validated here. A
 * body with `errors` (even beside `data`) is never passed through: it reads
 * as unavailable, the §10 503 `subgraph_unavailable`. That covers the
 * gateway's auth errors, which arrive as 200 with `errors` (observed
 * 2026-12-01); their text is dropped here.
 */
export async function fetchDeclared(query: string, variables?: Record<string, unknown>): Promise<DeclaredResult> {
  let response: Response;
  try {
    response = await subgraphFetch(variables ? { query, variables } : { query }, {
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return { kind: "unavailable" };
  }
  if (response.status === 429) {
    return { kind: "rate_limited", retryAfterSeconds: parseRetryAfter(response.headers.get("retry-after")) };
  }
  // 401, 402 and 403 (a bad key, a reached spending cap) and 5xx. The body is not read.
  if (!response.ok) return { kind: "unavailable" };

  let body: { data?: unknown; errors?: unknown };
  try {
    body = await response.json();
  } catch {
    return { kind: "unavailable" };
  }
  if (!body || typeof body !== "object" || "errors" in body) return { kind: "unavailable" };
  if (!body.data || typeof body.data !== "object") return { kind: "unavailable" };
  const meta = parseMeta((body.data as Record<string, unknown>)._meta);
  return meta ? { kind: "ok", body: body as SubgraphBody, meta } : { kind: "unavailable" };
}

/** An upstream `Retry-After` in delta-seconds: a non-negative integer, else null. */
export function parseRetryAfter(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value.trim())) return null;
  const seconds = Number(value.trim());
  return Number.isSafeInteger(seconds) ? seconds : null;
}

/** A non-negative safe integer given as a number or a decimal-integer string, else null. */
function nonNegativeInteger(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

/** A subgraph deployment id (an IPFS CID): ASCII letters and digits only. */
const DEPLOYMENT = /^[A-Za-z0-9]{1,128}$/;
/** A block hash after lowercasing: `0x` and hex digits. */
const BLOCK_HASH = /^0x[0-9a-f]+$/;

/**
 * Validates the `_meta` object. Block number and timestamp must be numbers
 * or decimal-integer strings; null, "", booleans and the like make the read
 * unavailable rather than coercing to 0. The deployment and block hash go
 * into the ETag and the ETS headers, so anything outside their character
 * sets (a quote, a space, non-ASCII) makes the read unavailable too.
 */
export function parseMeta(raw: unknown): IndexedMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const block = m.block as Record<string, unknown> | null | undefined;
  if (typeof m.deployment !== "string" || typeof m.hasIndexingErrors !== "boolean" || !block) return null;
  if (!DEPLOYMENT.test(m.deployment)) return null;
  const number = nonNegativeInteger(block.number);
  const timestamp = nonNegativeInteger(block.timestamp);
  if (number === null || timestamp === null || typeof block.hash !== "string") return null;
  const hash = block.hash.toLowerCase();
  if (!BLOCK_HASH.test(hash)) return null;
  return {
    deployment: m.deployment,
    hasIndexingErrors: m.hasIndexingErrors,
    block: { number, hash, timestamp },
  };
}
