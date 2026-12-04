/** GET /tags — the tags list's Table view (PLAIN-HTML.md §8.1). */

import { methodNotAllowed } from "@/lib/plain/errors";
import { TAGS } from "@/lib/plain/tags";
import { tableView } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return tableView(TAGS, request);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
