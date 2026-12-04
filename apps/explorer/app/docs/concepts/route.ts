/**
 * GET /docs/concepts — the glossary index (`lib/copy.ts`) in plain
 * HTML. Its content is not indexed data, so it serves even when `_meta`
 * cannot be read (`unindexedPageResponse`).
 */

import { renderConceptsIndex } from "@/lib/plain/concepts";
import { methodNotAllowed } from "@/lib/plain/errors";
import { unindexedPageResponse } from "@/lib/plain/http";
import { fetchIndexedMeta } from "@/lib/plain/meta";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const result = await fetchIndexedMeta();
  const meta = result.kind === "ok" ? result.meta : null;
  return unindexedPageResponse(request, meta, () => renderConceptsIndex(meta));
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
