/**
 * GET /tags/<id> — one tag and its tagging records (PLAIN-HTML.md §7).
 * The param is the decimal `Tag.id`; a malformed or absent id answers 404.
 */

import { methodNotAllowed } from "@/lib/plain/errors";
import { tagPageView } from "@/lib/plain/tags";

export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: { id: string } }): Promise<Response> {
  return tagPageView(request, params.id);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
