/**
 * GET /sitemap-tags.xml[?after=<cursor>] — up to 50,000 tag pages
 * (`lib/plain/sitemap.ts`).
 */

import { methodNotAllowedJson } from "@/lib/plain/errors";
import { sitemapShardView } from "@/lib/plain/sitemap";

export const dynamic = "force-dynamic";

export function GET(request: Request): Promise<Response> {
  return sitemapShardView(request, "tags");
}

export const POST = methodNotAllowedJson;
export const PUT = methodNotAllowedJson;
export const PATCH = methodNotAllowedJson;
export const DELETE = methodNotAllowedJson;
export const OPTIONS = methodNotAllowedJson;
