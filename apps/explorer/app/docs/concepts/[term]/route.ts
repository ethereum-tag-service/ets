/**
 * GET /docs/concepts/<term> — one glossary entry (`lib/copy.ts`) in
 * plain HTML. An unknown term answers 404 `not_found`.
 */

import { conceptTerm, renderConceptPage } from "@/lib/plain/concepts";
import { errorResponse, methodNotAllowed } from "@/lib/plain/errors";
import { unindexedPageResponse } from "@/lib/plain/http";
import { fetchIndexedMeta } from "@/lib/plain/meta";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: { term: string } }): Promise<Response> {
  const result = await fetchIndexedMeta();
  const meta = result.kind === "ok" ? result.meta : null;
  const term = conceptTerm(params.term);
  if (!term) return errorResponse("not_found", { message: "No concept with this name.", meta });
  return unindexedPageResponse(request, meta, () => renderConceptPage(term, meta));
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
