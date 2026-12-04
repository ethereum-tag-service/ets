/** GET /activity.atom — the activity list's Atom feed (PLAIN-HTML.md §8.4). */

import { ACTIVITY } from "@/lib/plain/activity";
import { atomView, machineMethodNotAllowed } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return atomView(ACTIVITY, request);
}

const notAllowed = machineMethodNotAllowed(ACTIVITY);

export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = notAllowed;
