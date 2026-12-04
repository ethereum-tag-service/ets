/**
 * Endpoint configuration, from server-only environment variables.
 *
 * The gateway-key rule is packages/config/src/gateway.ts, shared with
 * apps/explorer: the key is sent only to an `https:` URL whose host is
 * exactly `gateway.thegraph.com`. Any other upstream, such as a local
 * graph-node, is read with no auth and `GRAPH_API_KEY` is ignored.
 */

// Relative, not the package name: data-endpoint does not depend on @ethereum-tag-service/config; Vercel compiles this .ts into the function.
import { isGatewayUrl } from "../../../packages/config/src/gateway.js";

const DEFAULT_SCAN_URL = "https://sepolia.scan.ets.xyz";
const DEFAULT_NETWORK_NAME = "Base Sepolia";

export interface EndpointConfig {
  /** The subgraph GraphQL URL every query is forwarded to; null when unset. */
  upstreamUrl: string | null;
  /** Sent as `Authorization: Bearer <key>`; null sends no auth. Never logged or returned. */
  apiKey: string | null;
  /** The network the subgraph indexes, as the / page names it. */
  networkName: string;
  /** Tagscan's origin, no trailing slash. Its /about page lists every way to read the data. */
  scanUrl: string;
  /** True unless `ETS_TESTNET` is "false": the / page then carries the testnet line. */
  testnet: boolean;
}

/** An `http:` or `https:` origin with no trailing slash, else null. */
function httpOrigin(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** The gateway's key-in-URL form, `/api/<key>/…`. The key belongs in GRAPH_API_KEY, never in the URL. */
const KEY_IN_PATH = /\/api\/[0-9a-f]{32}(\/|$)/i;

/** SUBGRAPH_URL, or null when unset or when its path carries an API key (logged, never echoed). */
function upstreamUrlFrom(value: string | undefined): string | null {
  const url = value?.trim() || null;
  if (url === null) return null;
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url;
  }
  if (KEY_IN_PATH.test(path)) {
    console.error("data-endpoint: SUBGRAPH_URL carries an API key in its path; refusing it. Use GRAPH_API_KEY.");
    return null;
  }
  return url;
}

export function readConfig(env: Record<string, string | undefined>): EndpointConfig {
  const upstreamUrl = upstreamUrlFrom(env.SUBGRAPH_URL);
  const apiKey = (upstreamUrl && isGatewayUrl(upstreamUrl) && env.GRAPH_API_KEY?.trim()) || null;
  return {
    upstreamUrl,
    apiKey,
    networkName: env.ETS_NETWORK_NAME?.trim() || DEFAULT_NETWORK_NAME,
    scanUrl: httpOrigin(env.ETS_SCAN_URL) ?? DEFAULT_SCAN_URL,
    testnet: env.ETS_TESTNET?.trim().toLowerCase() !== "false",
  };
}

/** Tagscan's About page: the three ways to read ETS data. */
export function aboutUrl(config: EndpointConfig): string {
  return `${config.scanUrl}/about`;
}
