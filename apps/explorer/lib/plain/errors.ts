/**
 * Error responses for plain-HTML routes and machine views (PLAIN-HTML.md
 * §10). One helper serves the HTML page and the JSON envelope with the same
 * status, code, retryable flag and caching headers. No error is ever served
 * with status 200.
 */

import { escapeHtml, timeElement } from "./html";
import { CACHE_CONTROL, RETRY_AFTER_SECONDS, describedByLink, htmlResponse, jsonResponse } from "./http";
import type { IndexedMeta, MetaResult } from "./meta";
import { networkHeaders } from "./network";
import { renderPage } from "./shell";

export type ErrorCode =
  | "invalid_input"
  | "invalid_cursor"
  | "not_found"
  | "method_not_allowed"
  | "rate_limited"
  | "subgraph_unavailable"
  | "subgraph_behind";

export const ERROR_STATUS: Record<ErrorCode, number> = {
  invalid_input: 400,
  invalid_cursor: 400,
  not_found: 404,
  method_not_allowed: 405,
  rate_limited: 429,
  subgraph_unavailable: 503,
  subgraph_behind: 503,
};

const RETRYABLE: Record<ErrorCode, boolean> = {
  invalid_input: false,
  invalid_cursor: false,
  not_found: false,
  method_not_allowed: false,
  rate_limited: true,
  subgraph_unavailable: true,
  subgraph_behind: true,
};

const TITLE: Record<number, string> = {
  400: "Bad request",
  404: "Not found",
  405: "Method not allowed",
  429: "Too many requests",
  503: "Service unavailable",
};

/** HTML for pages and the GraphQL page; JSON for `.json` views, and for `.atom` views (§10). */
export type ErrorFormat = "html" | "json";

export interface ErrorOptions {
  message: string;
  meta?: IndexedMeta | null;
  retryAfterSeconds?: number | null;
  /** JSON and Atom views: the list's GraphQL page, sent as `Link: <…>; rel="describedby"` (§3). */
  describedBy?: string;
}

/** HTML error body: status and short message, then Code, Retryable and Indexed to; the normal header and footer. */
export function errorPage(code: ErrorCode, { message, meta = null }: ErrorOptions): string {
  const status = ERROR_STATUS[code];
  const indexed = meta
    ? `\n<dt>Indexed to</dt><dd>block ${meta.block.number} at ${timeElement(meta.block.timestamp)}</dd>`
    : "";
  return renderPage({
    title: `${status} ${TITLE[status]} - Tagscan`,
    meta,
    main: `<h1>${status} ${TITLE[status]}</h1>
<p>${escapeHtml(message)}</p>
<dl>
<dt>Code</dt><dd><code translate="no">${code}</code></dd>
<dt>Retryable</dt><dd>${RETRYABLE[code] ? "yes" : "no"}</dd>${indexed}
</dl>`,
  });
}

/** §10 JSON envelope, Tagscan's own and the only non-pass-through JSON. */
export function errorBody(code: ErrorCode, { message, meta }: ErrorOptions) {
  return {
    error: {
      status: ERROR_STATUS[code],
      code,
      message,
      retryable: RETRYABLE[code],
      indexedBlock: meta ? meta.block.number : null,
    },
  };
}

export function errorResponse(code: ErrorCode, options: ErrorOptions, format: ErrorFormat = "html"): Response {
  const headers: Record<string, string> = {
    "Cache-Control": code === "not_found" ? CACHE_CONTROL.notFound : CACHE_CONTROL.noStore,
  };
  if (RETRYABLE[code]) headers["Retry-After"] = String(options.retryAfterSeconds ?? RETRY_AFTER_SECONDS);
  if (code === "method_not_allowed") headers.Allow = "GET, HEAD";
  const status = ERROR_STATUS[code];
  if (format === "json") {
    if (options.describedBy) headers.Link = describedByLink(options.describedBy);
    return jsonResponse(status, errorBody(code, options), { ...networkHeaders(options.meta), ...headers });
  }
  return htmlResponse(status, errorPage(code, options), headers);
}

/**
 * Maps a failed subgraph read to its §10 response. `meta` is the indexed
 * state when `_meta` was read before a later data read failed.
 */
export function upstreamErrorResponse(
  result: Exclude<MetaResult, { kind: "ok" }>,
  format: ErrorFormat = "html",
  options: Pick<ErrorOptions, "describedBy" | "meta"> = {},
): Response {
  if (result.kind === "rate_limited") {
    return errorResponse(
      "rate_limited",
      { message: "The subgraph is rate limiting Tagscan.", retryAfterSeconds: result.retryAfterSeconds, ...options },
      format,
    );
  }
  return errorResponse("subgraph_unavailable", { message: "The subgraph could not be read.", ...options }, format);
}

const METHOD_NOT_ALLOWED = { message: "Only GET and HEAD are served." };

/** HTML route modules export this for every method other than GET and HEAD. */
export function methodNotAllowed(): Response {
  return errorResponse("method_not_allowed", METHOD_NOT_ALLOWED);
}

/** `.json` and `.atom` route modules export this for every method other than GET and HEAD. */
export function methodNotAllowedJson(): Response {
  return errorResponse("method_not_allowed", METHOD_NOT_ALLOWED, "json");
}

/**
 * A list's `.json` and `.atom` 405 handler, naming the list's GraphQL page
 * in `Link: rel="describedby"` like every JSON and Atom response (§3).
 */
export function methodNotAllowedJsonFor(describedBy: string): () => Response {
  return () => errorResponse("method_not_allowed", { ...METHOD_NOT_ALLOWED, describedBy }, "json");
}
