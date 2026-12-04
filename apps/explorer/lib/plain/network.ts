/**
 * Network identity for plain-HTML pages and machine views (PLAIN-HTML.md §3).
 * One deployment serves one network. Every value is read from its source of
 * truth, never typed into a template:
 *
 * - network name: `packages/config` environment `staging`, `network.chain.name`;
 * - chain id and contract addresses: `packages/contracts/src/deployments.ts`
 *   `staging`, contracts in source order;
 * - subgraph endpoint: the URL Tagscan queries at runtime, without the API
 *   key (`SUBGRAPH_ENDPOINT.publicUrl` in `lib/subgraph.ts`). Only `/about`
 *   shows it;
 * - data endpoint: the public keyless GraphQL endpoint for the chain
 *   (`DATA_ENDPOINTS`, from `apps/data-endpoint/SPEC.md`), the endpoint
 *   every other page names.
 */

import { SUBGRAPH_ENDPOINT } from "@/lib/subgraph";
import { environments } from "@ethereum-tag-service/config/src/environments";
import { deployments } from "@ethereum-tag-service/contracts/src/deployments";
import type { IndexedMeta } from "./meta";

/** The deployment environment this Tagscan serves (`sepolia.scan.ets.xyz` is Base Sepolia). */
const ENVIRONMENT = "staging";

export interface NetworkIdentity {
  name: string;
  chainId: number;
  /** `[contract name, lowercase address]` in the deployment's source order. */
  contracts: ReadonlyArray<readonly [string, string]>;
  /**
   * The subgraph endpoint Tagscan reads, without the API key. Where it is
   * shown: SPEC.md, "Data endpoint and the layer below".
   */
  subgraphUrl: string;
  /** True when Tagscan authenticates to the subgraph endpoint (The Graph gateway), so a reader's own query there needs a key too. */
  subgraphNeedsKey: boolean;
  /** The public keyless GraphQL endpoint for this chain, or null when the chain has none. */
  dataEndpoint: string | null;
  /** True on a test network: the chain's own `testnet` flag (viem; Base Sepolia, chain 84532, sets it). */
  testnet: boolean;
}

/**
 * The public data endpoint per chain id (`apps/data-endpoint/SPEC.md`). A
 * chain with no entry has no endpoint, and pages name none.
 */
export const DATA_ENDPOINTS: Readonly<Record<number, string>> = {
  84532: "https://sepolia.data.ets.xyz/graphql",
};

/** The data endpoint's per-client rate (`RATE_LIMITS.ip1m` in `apps/data-endpoint/lib/ratelimit.ts`). */
export const DATA_ENDPOINT_RATE = "10 queries per minute per IP";

/**
 * The data endpoint's terms, worded as on its own `/` page
 * (`apps/data-endpoint/lib/handler.ts`, `homeText`; the rate is
 * `RATE_LIMITS.ip1m` there). Stated wherever the endpoint is shown.
 */
export const DATA_ENDPOINT_TERMS = ["No API key. Queries only.", `Limit: ${DATA_ENDPOINT_RATE}.`] as const;

const TESTNET_LEAD = "Testnet.";
const TESTNET_REST = "Data may be reset at any time and has no financial value.";

/** The testnet notice (owner, 2026-12-02; `ets-zpdc.27`), stated on every page and feed when `testnet`. */
export const TESTNET_NOTICE = `${TESTNET_LEAD} ${TESTNET_REST}`;

/** The notice as HTML: one paragraph, its lead in `<strong>`. */
export const TESTNET_NOTICE_HTML = `<p><strong>${TESTNET_LEAD}</strong> ${TESTNET_REST}</p>`;

function readNetwork(): NetworkIdentity {
  const deployment = deployments[ENVIRONMENT];
  const environment = environments[ENVIRONMENT];
  if (!deployment || !environment) {
    throw new Error(`No ${ENVIRONMENT} deployment in packages/contracts or packages/config`);
  }
  if (deployment.chainId !== environment.network.chainId) {
    throw new Error(`Chain id mismatch: contracts ${deployment.chainId}, config ${environment.network.chainId}`);
  }
  return {
    name: environment.network.chain.name,
    chainId: deployment.chainId,
    contracts: Object.entries(deployment.contracts)
      .filter((entry): entry is [string, string] => typeof entry[1] === "string")
      .map(([name, address]) => [name, address.toLowerCase()] as const),
    subgraphUrl: SUBGRAPH_ENDPOINT.publicUrl,
    subgraphNeedsKey: SUBGRAPH_ENDPOINT.needsKey,
    dataEndpoint: DATA_ENDPOINTS[deployment.chainId] ?? null,
    testnet: environment.network.chain.testnet === true,
  };
}

export const NETWORK: NetworkIdentity = readNetwork();

/** Where an entity is, in an entity page's meta description (PLAIN-HTML.md §5.5): protocol, then network. */
export const ON_ETS = `on the Ethereum Tag Service, ${NETWORK.name}`;

/** §3 identity headers on every JSON and Atom response, including the error envelope. */
export function networkHeaders(meta: IndexedMeta | null | undefined): Record<string, string> {
  const [chainId, network, deployment, indexedBlock] = NETWORK_HEADER_NAMES;
  const headers: Record<string, string> = {
    [chainId]: String(NETWORK.chainId),
    [network]: NETWORK.name,
  };
  if (meta) {
    headers[deployment] = meta.deployment;
    headers[indexedBlock] = String(meta.block.number);
  }
  return headers;
}

/** The §3 identity header names `networkHeaders` sets, the last two only when `_meta` was read. */
export const NETWORK_HEADER_NAMES = [
  "ETS-Chain-Id",
  "ETS-Network",
  "ETS-Subgraph-Deployment",
  "ETS-Indexed-Block",
] as const;
