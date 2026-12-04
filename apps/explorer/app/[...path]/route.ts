/**
 * Any unmatched path answers a real 404 in plain HTML (PLAIN-HTML.md §10).
 * Named routes take precedence.
 */

import { errorResponse, methodNotAllowed } from "@/lib/plain/errors";

export const dynamic = "force-dynamic";

export function GET(): Response {
  return errorResponse("not_found", { message: "No page at this address." });
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
