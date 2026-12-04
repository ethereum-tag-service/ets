/** GET /channels/graphql — the channels list's declared query (PLAIN-HTML.md §8.3). */

import { CHANNELS } from "@/lib/plain/channels";
import { methodNotAllowed } from "@/lib/plain/errors";
import { graphqlView } from "@/lib/plain/graphql-page";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return graphqlView(CHANNELS, request);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
