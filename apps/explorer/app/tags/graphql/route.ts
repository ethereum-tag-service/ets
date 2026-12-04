/** GET /tags/graphql — the tags list's declared query (PLAIN-HTML.md §8.3). */

import { methodNotAllowed } from "@/lib/plain/errors";
import { graphqlView } from "@/lib/plain/graphql-page";
import { TAGS } from "@/lib/plain/tags";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return graphqlView(TAGS, request);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
