/**
 * `/about`: the site descriptor for agents (PLAIN-HTML.md §5.4; `/llms.txt`
 * is deferred). Network identity comes from `network.ts`, list paths from the primary
 * navigation, error codes from `errors.ts` and identity headers from
 * `networkHeaders`. Only the entity table below is typed here: the routes
 * of PLAIN-HTML.md §4 and the orders of §8.5.
 */

import { ERROR_STATUS, type ErrorCode } from "./errors";
import { endpointText, escapeHtml, fullId, uriText } from "./html";
import { FEEDBACK_URL, SITE_ORIGIN, scanUrl } from "./http";
import { contractLink, sourceLink, sourceRepoLink } from "./links";
import { PAGE_SIZE } from "./list";
import type { IndexedMeta } from "./meta";
import {
  DATA_ENDPOINT_TERMS,
  NETWORK,
  NETWORK_HEADER_NAMES,
  type NetworkIdentity,
  TESTNET_NOTICE_HTML,
} from "./network";
import { NAV_ITEMS, type NavItem, renderPage } from "./shell";

export interface EntityRoute {
  name: string;
  /** The list's primary-navigation item; its path is the list URL. */
  list: Exclude<NavItem, "home" | "concepts">;
  /** Detail path, with the id placeholder. */
  detail: string;
  /** The subgraph field the id is. */
  idField: string;
  idForm: "decimal" | "lowercase hex";
  /** The creation field the list orders by, descending, with `id` descending as tie-break (§8.5). */
  orderBy: string;
}

export const ENTITY_ROUTES: readonly EntityRoute[] = [
  {
    name: "Tagging record",
    list: "activity",
    detail: "/records/<id>",
    idField: "TaggingRecord.id",
    idForm: "decimal",
    orderBy: "TaggingRecord.timestamp",
  },
  {
    name: "Target",
    list: "targets",
    detail: "/targets/<id>",
    idField: "Target.id",
    idForm: "decimal",
    orderBy: "Target.created",
  },
  { name: "Tag", list: "tags", detail: "/tags/<id>", idField: "Tag.id", idForm: "decimal", orderBy: "Tag.timestamp" },
  {
    name: "Channel",
    list: "channels",
    detail: "/channels/<address>",
    idField: "Channel.id",
    idForm: "lowercase hex",
    orderBy: "Channel.firstSeen",
  },
  {
    name: "User",
    list: "users",
    detail: "/users/<address>",
    idField: "User.id",
    idForm: "lowercase hex",
    orderBy: "User.firstSeen",
  },
];

/** The list path of a navigation item, from `NAV_ITEMS`. */
export function listPath(item: NavItem): string {
  const entry = NAV_ITEMS.find(([key]) => key === item);
  if (!entry) throw new Error(`No navigation item ${item}`);
  return entry[2];
}

/** Displayed code text; URL templates take P2 `<wbr>`s so the page wraps at 390px with the stylesheet blocked (§9). */
function code(text: string): string {
  return `<code translate="no">${uriText(text)}</code>`;
}

/** The subgraph endpoint, without the API key, wrapping as in the §3 footer. */
function endpoint(network: NetworkIdentity): string {
  return `<code translate="no">${endpointText(network.subgraphUrl)}</code>`;
}

function link(href: string, text = href): string {
  return `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
}

function networkSection(network: NetworkIdentity): string {
  const contracts = network.contracts.map(([name, address]) => `<dd>${code(name)} ${contractLink(address)}</dd>`);
  const graphql = network.dataEndpoint
    ? `\n<dt>GraphQL</dt><dd><code translate="no">${endpointText(network.dataEndpoint)}</code></dd>\n${DATA_ENDPOINT_TERMS.map((term) => `<dd>${term}</dd>`).join("\n")}`
    : "";
  return `<dl>
<dt>Network</dt><dd>${escapeHtml(network.name)}</dd>
<dt>Chain id</dt><dd>${network.chainId}</dd>
<dt>Contracts</dt>
${contracts.join("\n")}${graphql}
<dt>Canonical origin</dt><dd>${code(SITE_ORIGIN)}</dd>
</dl>`;
}

/**
 * The layer below the data endpoint (`ets-zpdc.25`): the subgraph endpoint
 * Tagscan reads (The Graph gateway, pinned by deployment id), the deployment,
 * bring-your-own-key, and running graph-node. Only `/about` states these.
 * The own-key line shows when the endpoint is the gateway (`subgraphNeedsKey`).
 */
function otherWaysSection(meta: IndexedMeta | null, network: NetworkIdentity): string {
  const ownKey = network.subgraphNeedsKey
    ? `\n<dd>Query the subgraph with your own The Graph API key, sent as <code translate="no">Authorization: Bearer</code>.</dd>`
    : "";
  return `<dl>
<dt>Subgraph endpoint</dt><dd>${endpoint(network)}</dd>${ownKey}
<dt>Subgraph deployment</dt><dd>${meta ? fullId(meta.deployment) : "unknown"}</dd>
<dt>Your own graph-node</dt><dd>Run graph-node with the open-source subgraph: ${sourceLink("apps/data-api", "tree")} in ${sourceRepoLink()}.</dd>
</dl>`;
}

function entitySection(): string {
  const items = ENTITY_ROUTES.map(
    (e) => `<dt>${escapeHtml(e.name)}</dt>
<dd>List: ${link(scanUrl(listPath(e.list)))}, newest first by ${code(e.orderBy)}</dd>
<dd>Page: ${code(scanUrl(e.detail))}, id ${code(e.idField)}, ${e.idForm}</dd>`,
  );
  const concepts = `<dt>Concept</dt>
<dd>List: ${link(scanUrl(listPath("concepts")))}</dd>
<dd>Page: ${code(scanUrl("/docs/concepts/<term>"))}, term slug</dd>`;
  return `<dl>\n${items.join("\n")}\n${concepts}\n</dl>`;
}

function formatsSection(): string {
  const lists = ENTITY_ROUTES.map((e) => link(scanUrl(listPath(e.list)))).join(", ");
  const body = `<p>Every list has four views, each at its own URL, with one scope: same query, same cursor, and the same rows except on an <code>after</code> page, where JSON also holds the lookahead row (see Pagination). Extensionless URLs serve HTML only; there is no Accept negotiation.</p>
<dl>
<dt>Table</dt><dd>${code(scanUrl("/<list>"))}, <code>text/html</code></dd>
<dt>JSON</dt><dd>${code(scanUrl("/<list>.json"))}, <code>application/json</code>: the subgraph's response to the list's declared query, passed through. Not a Tagscan API.</dd>
<dt>GraphQL</dt><dd>${code(scanUrl("/<list>/graphql"))}, <code>text/html</code>: the declared query, its variables, the endpoint and the network.</dd>
<dt>Atom</dt><dd>${code(scanUrl("/<list>.atom"))}, <code>application/atom+xml</code></dd>
<dt>JSON-LD</dt><dd>A schema.org <code>Dataset</code> in the first page of each list.</dd>
</dl>
<p>Lists: ${lists}.</p>`;
  const headers = NETWORK_HEADER_NAMES.map(code).join(", ");
  const [, , deployment, indexedBlock] = NETWORK_HEADER_NAMES.map(code);
  return `${body}
<p>JSON and Atom responses carry the headers ${headers}. An error response sent before the subgraph's ${code("_meta")} was read omits ${deployment} and ${indexedBlock}.</p>
<p>The ${code(".json")} views send ${code("Access-Control-Allow-Origin: *")}.</p>`;
}

/** PLAIN-HTML.md §8.2, §8.4, §8.5 and M10, stated generically; `ets-o1lk.4` builds the routes. */
function paginationSection(): string {
  const lookahead = PAGE_SIZE + 1;
  return `<p>Lists are paged by cursor, ${PAGE_SIZE} rows a page. List order is newest first by the list's creation field, with ${code("id")} descending as tie-break. A row's cursor is ${code("<sortValue>:<id>")}. The first page has no cursor and is the canonical list URL.</p>
<dl>
<dt>${code("?before=<cursor>")}</dt><dd>The ${PAGE_SIZE} rows after that row in list order (older). Past the end: 200 with no rows.</dd>
<dt>${code("?after=<cursor>")}</dt><dd>The ${PAGE_SIZE} rows before that row in list order (newer). With ${PAGE_SIZE} or fewer newer rows, 307 to the bare URL of the same view.</dd>
<dd>HTML and Atom show the rows in list order. JSON is the subgraph's response unchanged: ascending, ${lookahead} rows (the ${PAGE_SIZE} shown, then one lookahead row).</dd>
<dt>${code("before")} with ${code("after")}, or a malformed cursor</dt><dd>400 ${code("invalid_cursor")}</dd>
</dl>
<p>Adjacent pages:</p>
<dl>
<dt>HTML</dt><dd><code>link rel="next"</code> and <code>rel="prev"</code> in the head, and visible First, Previous and Next links below the table.</dd>
<dt>JSON</dt><dd>The <code>Link</code> header: <code>rel="first"</code>, <code>rel="prev"</code> and <code>rel="next"</code> to the matching <code>.json</code> URLs, and <code>rel="describedby"</code> to the list's GraphQL page.</dd>
<dt>Atom</dt><dd><code>link</code> elements <code>rel="first"</code>, <code>rel="previous"</code> (RFC 5005) and <code>rel="next"</code>.</dd>
</dl>`;
}

function searchSection(): string {
  return `<p>${code(scanUrl("/search?q=<text>"))}, a GET form. An empty or malformed ${code("q")} answers 400 ${code("invalid_input")}.</p>`;
}

function errorSection(): string {
  const items = (Object.entries(ERROR_STATUS) as [ErrorCode, number][]).map(
    ([errorCode, status]) => `<dt>${code(errorCode)}</dt><dd>${status}</dd>`,
  );
  return `<p>No error is served with status 200. HTML errors state the code in a <code>dl</code>; JSON and Atom errors share one JSON envelope.</p>
<dl>\n${items.join("\n")}\n</dl>`;
}

/** Repository documents named on `/about`: title, and the repo path as a link to the file (`sourceLink`). */
const SOURCE_DOCUMENTS: ReadonlyArray<readonly [title: string, path: string]> = [
  ["Tagscan plain-HTML design language", "docs/design/PLAIN-HTML.md"],
  ["Tagscan plain-HTML rendering (ADR-003)", "docs/architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md"],
  ["ETS Protocol Constitution", "docs/architecture/ETS-PROTOCOL-CONSTITUTION.md"],
];

function sourcesSection(): string {
  const documents = SOURCE_DOCUMENTS.map(([title, path]) => `<li>${escapeHtml(title)}: ${sourceLink(path)}</li>`);
  return `<p>Tagscan reads the indexed subgraph and is not a source of protocol truth. The contracts on chain are authoritative; each contract above links to its BaseScan page.</p>
<ul>
<li><a href="https://ets.xyz" rel="external">Ethereum Tag Service</a></li>
<li>Source repository: ${sourceRepoLink()}</li>
<li><a href="${FEEDBACK_URL}" rel="external">Feedback</a></li>
${documents.join("\n")}
</ul>`;
}

export function renderAbout(meta: IndexedMeta | null, network: NetworkIdentity = NETWORK): string {
  const intro = `Tagscan: the explorer for Ethereum Tag Service. This deployment serves ${network.name}. One deployment serves one network.`;
  return renderPage({
    title: "About Tagscan",
    description: intro,
    canonical: scanUrl("/about"),
    meta,
    main: `<h1>About Tagscan</h1>
<p>${escapeHtml(intro)}</p>${network.testnet ? `\n${TESTNET_NOTICE_HTML}` : ""}
<h2>Network</h2>
${networkSection(network)}
<h2>Other ways to read the same data</h2>
${otherWaysSection(meta, network)}
<h2>Entities</h2>
${entitySection()}
<h2>Formats</h2>
${formatsSection()}
<h2>Pagination</h2>
${paginationSection()}
<h2>Search</h2>
${searchSection()}
<h2>Errors</h2>
${errorSection()}
<h2>Sources</h2>
${sourcesSection()}`,
  });
}
