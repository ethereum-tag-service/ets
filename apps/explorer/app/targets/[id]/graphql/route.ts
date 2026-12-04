/** GET /targets/<id>/graphql — the target page's declared query (PLAIN-HTML.md §8.3). */

import { errorResponse, methodNotAllowed } from "@/lib/plain/errors";
import { graphqlView } from "@/lib/plain/graphql-page";
import { isTargetId, targetSource } from "@/lib/plain/target-page";

export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: { id: string } }): Promise<Response> | Response {
  if (!isTargetId(params.id)) return errorResponse("not_found", { message: "No target at this address." });
  return graphqlView(targetSource(params.id), request);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
