/**
 * GET /targets/<id> — the target page (PLAIN-HTML.md §7), and
 * /targets/<id>.json — its observations' declared subgraph
 * pass-through (§8.2). One dynamic segment serves both: Next.js hands the
 * whole segment, `.json` included, to `params.id`. A malformed id, or any
 * other suffix, answers 404 `not_found` (§10).
 */

import { errorResponse, methodNotAllowed } from "@/lib/plain/errors";
import { corsOptions, withCors } from "@/lib/plain/http";
import { isTargetId, targetPageView, targetSource } from "@/lib/plain/target-page";
import { jsonView, machineMethodNotAllowed } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

type Params = { params: { id: string } };

/** The target id and view a path segment names, or null for a malformed id. */
function parseSegment(segment: string): { id: string; view: "html" | "json" } | null {
  const json = segment.endsWith(".json");
  const id = json ? segment.slice(0, -".json".length) : segment;
  return isTargetId(id) ? { id, view: json ? "json" : "html" } : null;
}

const NOT_FOUND = { message: "No target at this address." };

const isJsonUrl = (segment: string) => segment.endsWith(".json");

/** §8.2: every response at a `.json` URL carries the CORS headers, the 404 for a malformed id included. */
const cors = (segment: string, response: Response) => (isJsonUrl(segment) ? withCors(response) : response);

export function GET(request: Request, { params }: Params): Promise<Response> | Response {
  const parsed = parseSegment(params.id);
  if (!parsed) return cors(params.id, errorResponse("not_found", NOT_FOUND, isJsonUrl(params.id) ? "json" : "html"));
  if (parsed.view === "json") return jsonView(targetSource(parsed.id), request);
  return targetPageView(parsed.id, request);
}

function notAllowed(_request: Request, { params }: Params): Response {
  const parsed = parseSegment(params.id);
  if (parsed?.view === "json") return machineMethodNotAllowed(targetSource(parsed.id))();
  return methodNotAllowed();
}

const corsNotAllowed = (request: Request, context: Params) => cors(context.params.id, notAllowed(request, context));

/** A CORS preflight of a `.json` URL answers 204; any other `OPTIONS` is the 405 (§10). */
function options(request: Request, context: Params): Response {
  if (!isJsonUrl(context.params.id)) return notAllowed(request, context);
  return corsOptions(request, () => notAllowed(request, context));
}

export const POST = corsNotAllowed;
export const PUT = corsNotAllowed;
export const PATCH = corsNotAllowed;
export const DELETE = corsNotAllowed;
export const OPTIONS = options;
