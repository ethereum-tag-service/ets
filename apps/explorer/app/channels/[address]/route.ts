/**
 * GET /channels/<address> — one channel (PLAIN-HTML.md §7). A
 * mixed-case address 308s to lowercase; a malformed or absent one is 404.
 */

import { CHANNEL_PAGE } from "@/lib/plain/channels";
import { entityPageView } from "@/lib/plain/entity";
import { methodNotAllowed } from "@/lib/plain/errors";

export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: { address: string } }): Promise<Response> {
  return entityPageView(CHANNEL_PAGE, request, params.address);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
