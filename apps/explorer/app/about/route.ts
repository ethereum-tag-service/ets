/**
 * GET /about — the site descriptor for agents (`lib/plain/about.ts`).
 * It serves even when `_meta` cannot be read; the deployment then states
 * `unknown`.
 */

import { renderAbout } from "@/lib/plain/about";
import { methodNotAllowed } from "@/lib/plain/errors";
import { unindexedPageResponse } from "@/lib/plain/http";
import { fetchIndexedMeta } from "@/lib/plain/meta";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const result = await fetchIndexedMeta();
  const meta = result.kind === "ok" ? result.meta : null;
  return unindexedPageResponse(request, meta, () => renderAbout(meta));
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
