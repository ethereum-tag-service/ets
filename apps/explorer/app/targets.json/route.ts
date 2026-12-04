/** GET /targets.json — the targets list's declared subgraph pass-through (PLAIN-HTML.md §8.2). */

import { TARGETS } from "@/lib/plain/targets";
import { jsonMethodNotAllowed, jsonOptions, jsonView } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return jsonView(TARGETS, request);
}

const notAllowed = jsonMethodNotAllowed(TARGETS);

export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = jsonOptions(TARGETS);
