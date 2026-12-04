/** GET /records/<id>/graphql — the record page's declared query (PLAIN-HTML.md §8.3). */

import { methodNotAllowed } from "@/lib/plain/errors";
import { recordGraphqlView } from "@/lib/plain/record-page";

export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: { id: string } }): Promise<Response> {
  return recordGraphqlView(request, params.id);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
