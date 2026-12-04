/** GET /tags.json — the tags list's declared subgraph pass-through (PLAIN-HTML.md §8.2). */

import { TAGS } from "@/lib/plain/tags";
import { jsonMethodNotAllowed, jsonOptions, jsonView } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return jsonView(TAGS, request);
}

const notAllowed = jsonMethodNotAllowed(TAGS);

export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = jsonOptions(TAGS);
