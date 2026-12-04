/** GET /activity.json — the activity list's declared subgraph pass-through (PLAIN-HTML.md §8.2). */

import { ACTIVITY } from "@/lib/plain/activity";
import { jsonMethodNotAllowed, jsonOptions, jsonView } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return jsonView(ACTIVITY, request);
}

const notAllowed = jsonMethodNotAllowed(ACTIVITY);

export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = jsonOptions(ACTIVITY);
