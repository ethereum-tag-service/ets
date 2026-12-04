/**
 * The GraphQL page of a list (PLAIN-HTML.md §8.3): the public data endpoint
 * with its terms and limits, the §3 network table, the exact declared query and this
 * page's variables, a curl command sending exactly those, and the matching
 * `.json` URL. It never runs, accepts or echoes a user-supplied query: the
 * only request input it shows is a cursor that passed `parsePageRequest`.
 */

import { cursorQuery, parsePageRequest } from "./cursor";
import { errorResponse, upstreamErrorResponse } from "./errors";
import { escapeHtml, timeElement } from "./html";
import {
  emptyResponse,
  htmlResponse,
  isNotModified,
  isSubgraphBehind,
  okHeaders,
  robotsHeaders,
  scanUrl,
  validatorsFor,
} from "./http";
import { contractLink } from "./links";
import { table, viewsLine } from "./list";
import { type IndexedMeta, fetchIndexedMeta } from "./meta";
import { DATA_ENDPOINT_RATE, DATA_ENDPOINT_TERMS, NETWORK, type NetworkIdentity } from "./network";
import { renderPage } from "./shell";
import { type ListSource, graphqlUrl, sourceVariables } from "./views";

const ROBOTS = robotsHeaders("noindex, follow");

/** §3 network table: fact, value, source of truth. */
export function networkTable(meta: IndexedMeta, network: NetworkIdentity = NETWORK): string {
  const code = (value: string) => `<code translate="no">${escapeHtml(value)}</code>`;
  const contracts = network.contracts.map(([name, address]) => `${code(name)} ${contractLink(address)}`).join("<br>\n");
  const endpoint: [string, string, string][] = network.dataEndpoint
    ? [["GraphQL endpoint", code(network.dataEndpoint), code("apps/data-endpoint/SPEC.md")]]
    : [];
  const rows: [string, string, string][] = [
    [
      "Network name",
      escapeHtml(network.name),
      `${code("packages/config")} environment ${code("staging")}, field ${code("network.chain.name")}`,
    ],
    ["Chain id", String(network.chainId), `${code("packages/contracts/src/deployments.ts")} (${code("staging")})`],
    [
      "Contract addresses",
      contracts,
      `${code("packages/contracts/src/deployments.ts")}, the ${code("staging")} entry's contracts in source order`,
    ],
    ...endpoint,
    [
      "Indexed block",
      `${meta.block.number}, hash ${code(meta.block.hash)}, at ${timeElement(meta.block.timestamp)}`,
      `${code("_meta.block")} in the subgraph response`,
    ],
  ];
  return table({
    columnSet: "network",
    caption: "Network identity",
    rows: rows.map(([fact, value, source]) => [
      `<th scope="row">${fact}</th>`,
      `<td>${value}</td>`,
      `<td>${source}</td>`,
    ]),
  });
}

/** POSIX shell single-quoting. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The curl command sending `query` and `variables` to the data endpoint, which takes no key. */
export function curlCommand(query: string, variables: unknown, endpoint: string): string {
  const payload = JSON.stringify({ query, variables });
  return `curl -s -X POST -H 'Content-Type: application/json' --data ${shellQuote(payload)} ${shellQuote(endpoint)}`;
}

export async function graphqlView(def: ListSource, request: Request) {
  const page = parsePageRequest(new URL(request.url).searchParams, def.declared.idFormat);
  if (!page) {
    return errorResponse("invalid_cursor", {
      message: "The cursor is malformed, or the request gives more than one of before and after.",
    });
  }
  const result = await fetchIndexedMeta();
  if (result.kind !== "ok") return upstreamErrorResponse(result);
  const { meta } = result;
  if (isSubgraphBehind(meta, Date.now())) {
    return errorResponse("subgraph_behind", { message: "The subgraph's indexed block trails the chain.", meta });
  }
  const validators = validatorsFor(meta);
  const headers = { ...okHeaders(validators, def.cacheControl), ...ROBOTS };
  if (isNotModified(request.headers, validators)) return emptyResponse(304, headers);

  const query = cursorQuery(page);
  const html = renderPage({
    title: `${def.heading} GraphQL query - Tagscan`,
    canonical: graphqlUrl(def, query),
    current: { item: def.nav, aria: "true" },
    meta,
    main: graphqlMain(meta, {
      heading: escapeHtml(def.heading),
      views: viewsLine(def.path, "graphql", query, def.atom ?? true),
      query: def.declared.query,
      variables: sourceVariables(def, page),
      jsonUrl: `${scanUrl(`${def.path}.json`)}${query}`,
    }),
  });
  return htmlResponse(200, html, headers);
}

export interface GraphqlMainParts {
  /** The h1's subject as HTML, before ": GraphQL query". */
  heading: string;
  /** The views line (M11) of the page's HTML views. */
  views: string;
  query: string;
  variables: unknown;
  /** The matching `.json` URL, which returns the same response. */
  jsonUrl: string;
}

/**
 * §8.3 content of a GraphQL page, for a list or for a detail page that
 * offers views. The endpoint and curl sections name the public data
 * endpoint; a network with none leaves both out.
 */
export function graphqlMain(
  meta: IndexedMeta,
  { heading, views, query, variables, jsonUrl }: GraphqlMainParts,
  network: NetworkIdentity = NETWORK,
): string {
  const pre = (text: string) => `<pre translate="no"><code>${escapeHtml(text)}</code></pre>`;
  const endpoint = network.dataEndpoint;
  const endpointSection = endpoint
    ? `
<h2>Endpoint</h2>
<p><code translate="no">${escapeHtml(endpoint)}</code></p>
<p>${DATA_ENDPOINT_TERMS[0]}</p>
<p>Limits: ${DATA_ENDPOINT_RATE}; <code translate="no">first</code> at most 1000; <code translate="no">skip</code> at most 5000.</p>`
    : "";
  const curlSection = endpoint
    ? `
<h2>curl</h2>
${pre(curlCommand(query, variables, endpoint))}`
    : "";
  return `<h1>${heading}: GraphQL query</h1>
${views}${endpointSection}
<h2>Network</h2>
${networkTable(meta, network)}
<h2>Query</h2>
${pre(query)}
<h2>Variables</h2>
${pre(JSON.stringify(variables, null, 2))}${curlSection}
<h2>Response</h2>
<p><a href="${escapeHtml(jsonUrl)}">${escapeHtml(jsonUrl)}</a> returns the subgraph's response to this query and these variables.</p>`;
}
