/**
 * Forwards one checked query to the subgraph and classifies the answer.
 *
 * A 200 GraphQL result is passed through byte for byte, including the
 * subgraph's own query errors, because that body is what the caller asked
 * for; it is decoded only to inspect it. Every other outcome becomes a fixed
 * error: the body of a non-2xx answer is never read, and a body that
 * contains the API key is never passed on.
 *
 * The gateway answers its own errors as HTTP 200 with errors and no data
 * (github.com/edgeandnode/gateway, src/errors.rs and
 * src/middleware/require_auth.rs, read 2026-12-02). A 200 with errors and no
 * data (absent, null or `{}`) is classified as:
 * - upstream_refused: a message starting "auth error" in any case. Every
 *   key check wraps its message so, including the spent cap ("auth error:
 *   spend limit exceeded for this API key", MonthlyCapReached) and a shut-off
 *   account ("auth error: payment required for subsequent requests for this
 *   API key", ServiceShutoff); observed 2026-12-01: "auth error: API key not
 *   found". Those two cap messages also match without the prefix.
 * - upstream_unavailable: a message with a prefix in GATEWAY_UNAVAILABLE.
 * - anything else passes through verbatim: graph-node's own errors, located
 *   or not (timeouts, result too large, block not yet indexed, store
 *   errors), with one warning line that holds no body text.
 */

import { type EndpointConfig, aboutUrl } from "./config.js";
import { EndpointError } from "./http.js";

const UPSTREAM_TIMEOUT_MS = 10_000;
/** Vercel caps a function response at 4.5 MB. */
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

const REFUSED_RETRY_SECONDS = 3600;
const UNAVAILABLE_RETRY_SECONDS = 30;

const GATEWAY_AUTH =
  /^auth error\b|^spend limit exceeded for this api key\b|^payment required for subsequent requests for this api key\b/i;
const GATEWAY_UNAVAILABLE = /^(bad indexers|no indexers|internal error|subgraph not found|deployment not found)\b/i;

/** What is sent upstream: the checked, printed query and the checked variables. */
interface UpstreamRequest {
  query: string;
  variables: Record<string, unknown> | null;
}

export interface UpstreamResult {
  /** The upstream bytes, unchanged. */
  body: Uint8Array;
  /** True when the body carries GraphQL `errors`; such a body is never cached. */
  hasErrors: boolean;
}

const BYOK = "Query the subgraph with your own The Graph API key, or run graph-node with the open-source subgraph";

function refused(config: EndpointConfig): EndpointError {
  return new EndpointError(
    "upstream_refused",
    `This endpoint's query budget is spent or its key was refused. ${BYOK}: ${aboutUrl(config)}`,
    REFUSED_RETRY_SECONDS,
  );
}

export function budgetLimited(config: EndpointConfig, retryAfterSeconds: number): EndpointError {
  return new EndpointError(
    "budget_limited",
    `This endpoint's shared query budget for this period is used. ${BYOK}: ${aboutUrl(config)}`,
    retryAfterSeconds,
  );
}

export function unavailable(config: EndpointConfig, retryAfterSeconds = UNAVAILABLE_RETRY_SECONDS): EndpointError {
  return new EndpointError(
    "upstream_unavailable",
    `The subgraph could not be read. Other ways to read the same data: ${aboutUrl(config)}`,
    retryAfterSeconds,
  );
}

/** An upstream `Retry-After` in delta-seconds, bounded to 1..3600, else the default. */
function retryAfter(value: string | null): number {
  if (value === null || !/^\d+$/.test(value.trim())) return UNAVAILABLE_RETRY_SECONDS;
  return Math.min(REFUSED_RETRY_SECONDS, Math.max(1, Number(value.trim())));
}

/** The body's bytes, or null when it is over `max` bytes. */
async function readCapped(response: Response, max: number): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

interface ErrorShape {
  message: string;
  located: boolean;
}

function errorShapes(errors: unknown): ErrorShape[] {
  if (!Array.isArray(errors)) return [];
  return errors.map((error) => {
    const record = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
    return {
      message: typeof record.message === "string" ? record.message.trim() : "",
      located: record.locations !== undefined || record.path !== undefined,
    };
  });
}

function hasData(data: unknown): boolean {
  if (data === undefined || data === null) return false;
  return !(typeof data === "object" && !Array.isArray(data) && Object.keys(data).length === 0);
}

export async function forward(
  request: UpstreamRequest,
  config: EndpointConfig,
  fetchImpl: typeof fetch,
): Promise<UpstreamResult> {
  if (!config.upstreamUrl) {
    console.error("data-endpoint: SUBGRAPH_URL is not set or was refused");
    throw unavailable(config);
  }
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  const body: Record<string, unknown> = { query: request.query };
  if (request.variables) body.variables = request.variables;

  let response: Response;
  try {
    response = await fetchImpl(config.upstreamUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    console.warn("data-endpoint: upstream request failed (network, timeout or redirect)");
    throw unavailable(config);
  }

  if (response.status === 401 || response.status === 402 || response.status === 403) {
    await response.body?.cancel();
    console.warn(`data-endpoint: upstream refused the key (${response.status})`);
    throw refused(config);
  }
  if (response.status === 429) {
    await response.body?.cancel();
    console.warn("data-endpoint: upstream rate limited the key (429)");
    throw unavailable(config, retryAfter(response.headers.get("retry-after")));
  }
  if (!response.ok) {
    await response.body?.cancel();
    console.warn(`data-endpoint: upstream answered ${response.status}`);
    throw unavailable(config);
  }

  const bytes = await readCapped(response, MAX_RESPONSE_BYTES);
  if (bytes === null) {
    throw new EndpointError(
      "response_too_large",
      `The response is over ${MAX_RESPONSE_BYTES / (1024 * 1024)} MB. Request fewer entities or fields.`,
    );
  }
  const text = new TextDecoder().decode(bytes);
  if (config.apiKey && text.includes(config.apiKey)) {
    console.warn("data-endpoint: upstream body contained the API key; not passed on");
    throw unavailable(config);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    console.warn("data-endpoint: upstream body is not JSON");
    throw unavailable(config);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw unavailable(config);
  const result = parsed as { data?: unknown; errors?: unknown };
  const errors = errorShapes(result.errors);
  if (errors.length > 0 && !hasData(result.data)) {
    if (errors.some((error) => GATEWAY_AUTH.test(error.message))) {
      console.warn("data-endpoint: gateway auth error");
      throw refused(config);
    }
    if (errors.some((error) => GATEWAY_UNAVAILABLE.test(error.message))) {
      console.warn("data-endpoint: gateway could not serve the query");
      throw unavailable(config);
    }
    if (errors.every((error) => !error.located)) {
      console.warn("data-endpoint: passing through a result with no data and unlocated errors");
    }
  }
  return { body: bytes, hasErrors: errors.length > 0 };
}
