/** GET /channels — the channels list's Table view (PLAIN-HTML.md §8.1). */

import { CHANNELS } from "@/lib/plain/channels";
import { methodNotAllowed } from "@/lib/plain/errors";
import { tableView } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return tableView(CHANNELS, request);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
