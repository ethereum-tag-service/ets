/** GET /tags.atom — the tags list's Atom feed (PLAIN-HTML.md §8.4). */

import { TAGS } from "@/lib/plain/tags";
import { atomView, machineMethodNotAllowed } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return atomView(TAGS, request);
}

const notAllowed = machineMethodNotAllowed(TAGS);

export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = notAllowed;
