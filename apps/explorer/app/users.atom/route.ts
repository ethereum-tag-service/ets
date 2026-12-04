/** GET /users.atom — the users list's Atom feed (PLAIN-HTML.md §8.4). */

import { USERS } from "@/lib/plain/users";
import { atomView, machineMethodNotAllowed } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return atomView(USERS, request);
}

const notAllowed = machineMethodNotAllowed(USERS);

export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = notAllowed;
