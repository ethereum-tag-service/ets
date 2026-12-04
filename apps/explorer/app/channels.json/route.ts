/** GET /channels.json — the channels list's declared subgraph pass-through (PLAIN-HTML.md §8.2). */

import { CHANNELS } from "@/lib/plain/channels";
import { jsonMethodNotAllowed, jsonOptions, jsonView } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return jsonView(CHANNELS, request);
}

const notAllowed = jsonMethodNotAllowed(CHANNELS);

export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = jsonOptions(CHANNELS);
