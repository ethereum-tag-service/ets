/**
 * GET / — the plain-HTML home page (`ets-o1lk.10`, ADR-003): protocol
 * totals and the latest tagging records, rendered on the server per request
 * with zero client JavaScript; freshness validators come from the subgraph's
 * `_meta.block`.
 */

import { methodNotAllowed } from "@/lib/plain/errors";
import { homeView } from "@/lib/plain/home";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return homeView(request);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
