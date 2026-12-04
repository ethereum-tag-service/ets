/** GET /targets.atom — the targets list's Atom feed (PLAIN-HTML.md §8.4). */

import { TARGETS } from "@/lib/plain/targets";
import { atomView, machineMethodNotAllowed } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return atomView(TARGETS, request);
}

const notAllowed = machineMethodNotAllowed(TARGETS);

export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = notAllowed;
