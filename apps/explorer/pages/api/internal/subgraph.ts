/**
 * API Route: /api/internal/subgraph
 *
 * Returns subgraph health status including sync state. The read is the one
 * every page makes (`fetchIndexedMeta`, through `subgraphFetch`), so it
 * carries the same endpoint and auth. A failed read answers the PLAIN-HTML.md
 * §10 status with a fixed message: 429 with `Retry-After` when the subgraph
 * rate limits, 503 otherwise. No upstream text and no API key reaches the
 * response or the log.
 */

import { RETRY_AFTER_SECONDS } from "@/lib/plain/http";
import { fetchIndexedMeta } from "@/lib/plain/meta";
import { type SubgraphHealthResponse, fetchChainHead } from "@/lib/status";
import { SUBGRAPH_ENDPOINT } from "@/lib/subgraph";
import type { NextApiRequest, NextApiResponse } from "next";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<SubgraphHealthResponse | { error: string }>,
) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Subgraph meta and chain head in parallel (chain head is best-effort).
  const [metaSettled, chainHeadSettled] = await Promise.allSettled([fetchIndexedMeta(), fetchChainHead()]);
  const result = metaSettled.status === "fulfilled" ? metaSettled.value : ({ kind: "unavailable" } as const);
  const chainHead = chainHeadSettled.status === "fulfilled" ? chainHeadSettled.value : null;

  if (result.kind === "rate_limited") {
    res.setHeader("Retry-After", String(result.retryAfterSeconds ?? RETRY_AFTER_SECONDS));
    return res.status(429).json({ error: "The subgraph is rate limiting Tagscan." });
  }
  if (result.kind !== "ok") {
    res.setHeader("Retry-After", String(RETRY_AFTER_SECONDS));
    return res.status(503).json({ error: "The subgraph could not be read." });
  }

  const { meta } = result;
  const currentBlock = meta.block.number;
  const blocksBehind = chainHead !== null ? chainHead - currentBlock : null;

  // Consider healthy if < 100 blocks behind and no errors.
  // Base Sepolia makes about 5 blocks/s (ADR-003), so 100 blocks is about 20 s;
  // /internal/status states the same line in seconds (lib/plain/status.ts).
  // If chain head unavailable, only check indexing errors
  const isHealthy = (blocksBehind === null || blocksBehind < 100) && !meta.hasIndexingErrors;

  return res.status(200).json({
    isHealthy,
    currentBlock,
    chainHeadBlock: chainHead,
    blocksBehind,
    hasIndexingErrors: meta.hasIndexingErrors,
    subgraphUrl: SUBGRAPH_ENDPOINT.publicUrl,
    apiKeyRequired: SUBGRAPH_ENDPOINT.needsKey,
    deployment: meta.deployment,
    timestamp: new Date().toISOString(),
  });
}
