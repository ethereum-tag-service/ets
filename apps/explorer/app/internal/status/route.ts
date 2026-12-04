/**
 * GET /internal/status — operator health, server-rendered
 * (`lib/plain/status.ts`). Always `noindex, nofollow` and never stored; it
 * answers 200 whatever the subgraph's state, since reporting that state is
 * the page's content. Robots is not its protection.
 */

import { methodNotAllowed } from "@/lib/plain/errors";
import { htmlResponse } from "@/lib/plain/http";
import { fetchIndexedMeta } from "@/lib/plain/meta";
import { STATUS_HEADERS, renderStatus } from "@/lib/plain/status";
import { fetchChainHead, fetchWalletBalances } from "@/lib/status";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const [meta, chainHead, wallets] = await Promise.allSettled([
    fetchIndexedMeta(),
    fetchChainHead(),
    fetchWalletBalances(),
  ]);
  const html = renderStatus({
    meta: meta.status === "fulfilled" ? meta.value : { kind: "unavailable" },
    chainHead: chainHead.status === "fulfilled" ? chainHead.value : null,
    wallets: wallets.status === "fulfilled" ? wallets.value.wallets : null,
    nowMs: Date.now(),
  });
  return htmlResponse(200, html, STATUS_HEADERS);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
