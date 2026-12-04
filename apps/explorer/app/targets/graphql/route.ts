/** GET /targets/graphql — the targets list's declared query (PLAIN-HTML.md §8.3). */

import { methodNotAllowed } from "@/lib/plain/errors";
import { graphqlView } from "@/lib/plain/graphql-page";
import { TARGETS } from "@/lib/plain/targets";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return graphqlView(TARGETS, request);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
