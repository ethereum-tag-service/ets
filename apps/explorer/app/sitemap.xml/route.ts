/**
 * GET /sitemap.xml — the sitemap index (PLAIN-HTML.md §4,
 * `lib/plain/sitemap.ts`). Errors are the §10 JSON envelope, as for Atom.
 */

import { methodNotAllowedJson } from "@/lib/plain/errors";
import { sitemapIndexView } from "@/lib/plain/sitemap";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return sitemapIndexView(request);
}

export const POST = methodNotAllowedJson;
export const PUT = methodNotAllowedJson;
export const PATCH = methodNotAllowedJson;
export const DELETE = methodNotAllowedJson;
export const OPTIONS = methodNotAllowedJson;
