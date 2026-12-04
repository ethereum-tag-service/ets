/** GET /channels.atom — the channels list's Atom feed (PLAIN-HTML.md §8.4). */

import { CHANNELS } from "@/lib/plain/channels";
import { atomView, machineMethodNotAllowed } from "@/lib/plain/views";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return atomView(CHANNELS, request);
}

const notAllowed = machineMethodNotAllowed(CHANNELS);

export const POST = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = notAllowed;
