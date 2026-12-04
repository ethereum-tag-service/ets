/** GET /users.json — the users list's declared subgraph pass-through (PLAIN-HTML.md §8.2). */

import { USERS } from "@/lib/plain/users";
import { jsonMethodNotAllowed, jsonOptions, jsonView } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return jsonView(USERS, request);
}

const notAllowed = jsonMethodNotAllowed(USERS);

export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = jsonOptions(USERS);
