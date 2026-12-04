/**
 * GET /search?q=… — server-side search with zero client JavaScript
 * (PLAIN-HTML.md P6). One match, with no source holding more hits, answers
 * 303 to its page; anything else answers 200 with the results page; an
 * upstream 429 answers 429; a bad `q` answers 400
 * `invalid_input` before the subgraph is read. The match rules are in
 * `lib/search.ts` `findMatches` and stated on the page (`MATCH_RULES`).
 */

import { errorResponse, methodNotAllowed, upstreamErrorResponse } from "@/lib/plain/errors";
import {
  CACHE_CONTROL,
  emptyResponse,
  htmlResponse,
  isNotModified,
  isSubgraphBehind,
  okHeaders,
  robotsHeaders,
  validatorsFor,
} from "@/lib/plain/http";
import { fetchIndexedMeta, parseRetryAfter } from "@/lib/plain/meta";
import { SEARCH_LIMIT, SEARCH_ROBOTS, parseSearchQuery, redirectTarget, renderSearchResults } from "@/lib/plain/search";
import { type MatchResult, findMatches } from "@/lib/search";
import { SubgraphRateLimitError } from "@/lib/subgraph";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const parsed = parseSearchQuery(new URL(request.url));
  if (parsed.kind === "invalid") return errorResponse("invalid_input", { message: parsed.message });

  const metaResult = await fetchIndexedMeta();
  if (metaResult.kind !== "ok") return upstreamErrorResponse(metaResult);
  const { meta } = metaResult;
  if (isSubgraphBehind(meta, Date.now())) {
    return errorResponse("subgraph_behind", { message: "The subgraph's indexed block trails the chain.", meta });
  }

  let result: MatchResult;
  try {
    result = await findMatches(parsed.q, { limit: SEARCH_LIMIT, exhaustive: true });
  } catch (error) {
    if (error instanceof SubgraphRateLimitError) {
      const retryAfterSeconds = parseRetryAfter(error.retryAfter);
      return upstreamErrorResponse({ kind: "rate_limited", retryAfterSeconds }, "html", { meta });
    }
    return errorResponse("subgraph_unavailable", { message: "The subgraph could not be read.", meta });
  }

  const location = redirectTarget(result);
  if (location) return emptyResponse(303, { Location: location, "Cache-Control": CACHE_CONTROL.ok });

  const validators = validatorsFor(meta);
  const headers = { ...okHeaders(validators), ...robotsHeaders(SEARCH_ROBOTS) };
  if (isNotModified(request.headers, validators)) return emptyResponse(304, headers);
  return htmlResponse(200, renderSearchResults(parsed.q, result, meta), headers);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
