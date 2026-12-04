/**
 * GET /records/<id> — the tagging record page (PLAIN-HTML.md §7), and
 * GET /records/<id>.json — its declared query's response passed
 * through (§8.2). A malformed or absent id answers 404 `not_found`.
 */

import { recordMethodNotAllowed, recordOptions, recordView } from "@/lib/plain/record-page";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

export function GET(request: Request, { params }: Context): Promise<Response> {
  return recordView(request, params.id);
}

const notAllowed = (_request: Request, { params }: Context) => recordMethodNotAllowed(params.id);

export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = (request: Request, { params }: Context) => recordOptions(request, params.id);
