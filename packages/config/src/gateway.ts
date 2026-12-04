// apps/data-endpoint imports this file by relative path, so it must not import anything: that keeps viem and zod out of the function.
// After changing this file, redeploy the data endpoint: Vercel's affected-projects setting may not redeploy it.

/**
 * The Graph gateway-key rule, shared by apps/explorer (lib/subgraph.ts) and
 * apps/data-endpoint (lib/config.ts): the API key is sent only to an
 * `https:` URL whose host is exactly `gateway.thegraph.com`. Any other
 * upstream, such as Studio or a local graph-node, is read with no auth.
 */

/** The only host the API key is ever sent to, and only over `https:`. */
const GATEWAY_HOST = "gateway.thegraph.com";

/** True for an `https:` URL whose host is exactly the gateway, on the default port. */
export function isGatewayUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.host === GATEWAY_HOST;
  } catch {
    return false;
  }
}
