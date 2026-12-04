/**
 * GET /restack.css — the one shared stylesheet: the base look and the
 * phone restack (ADR-003, PLAIN-HTML.md §9 and §13 decision 2). The path
 * keeps the name it had when it held the restack alone. Linked from every
 * HTML page, at
 * `?v=<content hash>` (`RESTACK_STYLESHEET_HREF`). That URL is cached as
 * immutable; any other query, or none, gets the current body with a short
 * lifetime, so a page cached from an earlier deployment never pins a body
 * under the wrong hash. The ETag is the same content hash.
 */

import { methodNotAllowed } from "@/lib/plain/errors";
import { CACHE_CONTROL, emptyResponse, isNotModified, textResponse } from "@/lib/plain/http";
import { RESTACK_CSS } from "@/lib/plain/restack";
import { RESTACK_VERSION } from "@/lib/plain/shell";

export const dynamic = "force-dynamic";

const ETAG = `"${RESTACK_VERSION}"`;

export function GET(request: Request): Response {
  const versioned = new URL(request.url).searchParams.get("v") === RESTACK_VERSION;
  const headers = {
    "Cache-Control": versioned ? CACHE_CONTROL.stylesheet : CACHE_CONTROL.stylesheetUnversioned,
    ETag: ETAG,
  };
  if (isNotModified(request.headers, { etag: ETAG })) return emptyResponse(304, headers);
  return textResponse(200, RESTACK_CSS, "text/css; charset=utf-8", headers);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
