/**
 * GET /robots.txt — names the sitemap and disallows nothing
 * (PLAIN-HTML.md §4, `lib/plain/sitemap.ts`). Crawlers read only
 * `/robots.txt`, so this file takes effect at the `ets-o1lk.15` cutover.
 */

import { methodNotAllowedJson } from "@/lib/plain/errors";
import { robotsView } from "@/lib/plain/sitemap";

export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
  return robotsView(request);
}

export const POST = methodNotAllowedJson;
export const PUT = methodNotAllowedJson;
export const PATCH = methodNotAllowedJson;
export const DELETE = methodNotAllowedJson;
export const OPTIONS = methodNotAllowedJson;
