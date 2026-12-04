/**
 * Response helpers. Every response carries open CORS headers. Errors are
 * GraphQL-shaped (`{"errors":[{"message","extensions":{"code"}}]}`) so
 * GraphQL clients show them. Messages are fixed text: they never repeat an
 * upstream body or any part of the caller's input.
 */

export const CORS_HEADERS: Readonly<Record<string, string>> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "Retry-After",
};

export const GRAPHQL_METHODS = "GET, POST, OPTIONS";
export const HOME_METHODS = "GET, HEAD, OPTIONS";

/** Request headers a preflight may ask for are echoed back when they are plain header names. */
const REQUEST_HEADER_LIST = /^[A-Za-z0-9-]+(\s*,\s*[A-Za-z0-9-]+)*$/;
const MAX_REQUEST_HEADER_LIST = 1024;

type ErrorCode =
  | "bad_request"
  | "operation_not_allowed"
  | "query_too_deep"
  | "too_many_fields"
  | "too_many_aliases"
  | "query_too_large"
  | "unsupported_media_type"
  | "method_not_allowed"
  | "rate_limited"
  | "budget_limited"
  | "upstream_refused"
  | "upstream_unavailable"
  | "response_too_large";

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  operation_not_allowed: 400,
  query_too_deep: 400,
  too_many_fields: 400,
  too_many_aliases: 400,
  query_too_large: 413,
  unsupported_media_type: 415,
  method_not_allowed: 405,
  rate_limited: 429,
  budget_limited: 503,
  upstream_refused: 503,
  upstream_unavailable: 503,
  response_too_large: 502,
};

/** A request this endpoint refuses, before or after the upstream call. */
export class EndpointError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly retryAfterSeconds: number | null = null,
    /** Extra `extensions` entries; numbers only, so nothing from the input is echoed. */
    readonly details: Readonly<Record<string, number>> = {},
  ) {
    super(message);
    this.name = "EndpointError";
  }

  get status(): number {
    return STATUS[this.code];
  }
}

/** `allow` is the route's methods, sent as `Allow` on a 405. */
export function errorResponse(error: EndpointError, allow: string = GRAPHQL_METHODS): Response {
  const headers: Record<string, string> = {
    ...CORS_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  };
  if (error.retryAfterSeconds !== null) headers["Retry-After"] = String(error.retryAfterSeconds);
  if (error.code === "method_not_allowed") headers.Allow = allow;
  const body = { errors: [{ message: error.message, extensions: { ...error.details, code: error.code } }] };
  return new Response(JSON.stringify(body), { status: error.status, headers });
}

export function methodNotAllowed(allow: string): Response {
  return errorResponse(new EndpointError("method_not_allowed", `Use ${allow.replace(", OPTIONS", "")}.`), allow);
}

/**
 * CORS preflight. The headers the browser asks for are allowed back when
 * they are a plain list of header names, so clients that add their own
 * headers (Apollo, urql, an Authorization header) pass the preflight.
 */
export function preflightResponse(request: Request, methods: string): Response {
  const asked = request.headers.get("access-control-request-headers")?.trim() ?? "";
  const allowHeaders =
    asked.length > 0 && asked.length <= MAX_REQUEST_HEADER_LIST && REQUEST_HEADER_LIST.test(asked)
      ? asked
      : "Content-Type";
  return new Response(null, {
    status: 204,
    headers: {
      ...CORS_HEADERS,
      "Access-Control-Allow-Methods": methods,
      "Access-Control-Allow-Headers": allowHeaders,
      "Access-Control-Max-Age": "86400",
      Vary: "Access-Control-Request-Headers",
    },
  });
}
