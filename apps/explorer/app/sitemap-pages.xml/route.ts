/**
 * GET /sitemap-pages.xml — `/`, the list first pages, the concepts and
 * `/about` (`lib/plain/sitemap.ts`).
 */

import { methodNotAllowedJson } from "@/lib/plain/errors";
import { sitemapShardView } from "@/lib/plain/sitemap";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return sitemapShardView(request, "pages");
}

export const POST = methodNotAllowedJson;
export const PUT = methodNotAllowedJson;
export const PATCH = methodNotAllowedJson;
export const DELETE = methodNotAllowedJson;
export const OPTIONS = methodNotAllowedJson;
