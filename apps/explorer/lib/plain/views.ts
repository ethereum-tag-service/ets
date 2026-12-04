/**
 * The four views of a list (PLAIN-HTML.md §8): Table, JSON pass-through,
 * GraphQL page and Atom, with one scope (same declared query, same rows,
 * same cursor). A list gets all of them by declaring a `ListDefinition`;
 * each route module is one line calling the matching view.
 */

import { type AtomEntry, atomFeed } from "./atom";
import { type PageRequest, cursorQuery, listVariables, parsePageRequest, resolvePage } from "./cursor";
import { type ErrorFormat, errorResponse, methodNotAllowedJsonFor, upstreamErrorResponse } from "./errors";
import { escapeHtml, rfc3339 } from "./html";
import {
  corsOptions,
  describedByLink,
  emptyResponse,
  htmlResponse,
  isNotModified,
  isSubgraphBehind,
  jsonResponse,
  linkHeader,
  okHeaders,
  robotsHeaders,
  scanUrl,
  temporaryRedirect,
  textResponse,
  validatorsFor,
  withCors,
} from "./http";
import {
  type ColumnSet,
  type PageLinks,
  alternateLinks,
  pageHeadLinks,
  pageLinks,
  pageNav,
  table,
  viewsLine,
} from "./list";
import { type IndexedMeta, type SubgraphBody, fetchDeclared } from "./meta";
import { NETWORK, TESTNET_NOTICE, networkHeaders } from "./network";
import type { DeclaredQuery } from "./queries";
import { renderPage } from "./shell";
import type { NavItem } from "./shell";

/**
 * An entity-scoped list, such as a target's observations on its page: the
 * entity's own query variables, the scope filter the cursor `or` nests
 * inside (§8.5), and how a response shows the entity absent (404).
 */
export interface ListScope {
  /** Variables sent beside the cursor variables, for example `{ id }`. */
  variables: Record<string, unknown>;
  where: Record<string, unknown>;
  /** False when the response's `data` shows the entity absent: the views answer 404 `not_found`. */
  present(data: Record<string, unknown>): boolean;
  /** The 404 message. */
  absent: string;
}

/** What the JSON view, the GraphQL page and `loadList` read from a list. */
export interface ListSource {
  /** List path without the preview prefix, for example `/activity` or `/targets/<id>`. */
  path: string;
  nav: NavItem;
  declared: DeclaredQuery;
  heading: string;
  /** False for a list with no Atom view; its views line and alternate links leave Atom out. */
  atom?: boolean;
  scope?: ListScope;
  /** `Cache-Control` of the 200 and 304 of every view; `CACHE_CONTROL.ok` when absent. */
  cacheControl?: string;
}

export interface ListDefinition<Row extends { id: string }> extends ListSource {
  /** Rows' noun for alternate-link titles: "Tagging records". */
  noun: string;
  /** Intro paragraphs (HTML) above the views line; the first states the order (§8.1). */
  intro: string;
  columnSet: ColumnSet;
  /** P4 "What the columns mean" disclosure (`columnDefinitions`), between the views line and the table. */
  columnDefinitions?: string;
  caption: string;
  /** Caption of an empty page past the end (§8.5): "No records". */
  emptyCaption: string;
  /** The M12 Dataset's name and description; also the Table view's `<title>` and meta description (§5.5). */
  dataset: { name: string; description: string };
  feedTitle: string;
  /** Each row's cells in column order; one call per page, so popovers dedupe across the page. */
  renderRows(rows: readonly Row[]): string[][];
  atomEntry(row: Row): AtomEntry;
}

export type Loaded<Row> = {
  page: PageRequest;
  query: string;
  body: SubgraphBody;
  meta: IndexedMeta;
  rows: Row[];
  links: PageLinks;
  /** Every header of the 200, which a 304 for the same request repeats. */
  headers: Record<string, string>;
};

const INVALID_CURSOR = { message: "The cursor is malformed, or the request gives more than one of before and after." };
const BEHIND = { message: "The subgraph's indexed block trails the chain." };

export function graphqlUrl(def: Pick<ListSource, "path">, query = ""): string {
  return `${scanUrl(`${def.path}/graphql`)}${query}`;
}

/** The 405 handler a list's `.json` and `.atom` routes export, with its `describedby` link. */
export function machineMethodNotAllowed(def: Pick<ListSource, "path">): () => Response {
  return methodNotAllowedJsonFor(graphqlUrl(def));
}

/** The 405 handler a `.json` route exports: `machineMethodNotAllowed` with the `.json` views' CORS headers. */
export function jsonMethodNotAllowed(def: Pick<ListSource, "path">): () => Response {
  const notAllowed = machineMethodNotAllowed(def);
  return () => withCors(notAllowed());
}

/** The `OPTIONS` handler a `.json` route exports: 204 to a CORS preflight, else the 405 (§10). */
export function jsonOptions(def: Pick<ListSource, "path">): (request: Request) => Response {
  const notAllowed = machineMethodNotAllowed(def);
  return (request) => corsOptions(request, notAllowed);
}

/** The declared query's variables for a page: an entity scope's own variables, then the §8.6 cursor variables. */
export function sourceVariables(def: ListSource, page: PageRequest): Record<string, unknown> {
  return { ...def.scope?.variables, ...listVariables(page, def.declared.sortField, def.scope?.where) };
}

/**
 * Runs the declared query for the request's page. Returns a Response for
 * every outcome other than a page to render: 400 `invalid_cursor`, upstream
 * errors, `subgraph_behind`, 404 for an absent scope entity, the §8.5 307,
 * and 304.
 */
export async function loadList<Row extends { id: string } = { id: string }>(
  def: ListSource,
  request: Request,
  suffix: "" | ".json" | ".atom",
  format: ErrorFormat,
  /** The view's headers beyond the validators; the 304 repeats exactly what the 200 sends (ADR-003). */
  viewHeaders: (page: PageRequest, meta: IndexedMeta, links: PageLinks) => Record<string, string>,
): Promise<Response | Loaded<Row>> {
  const page = parsePageRequest(new URL(request.url).searchParams, def.declared.idFormat);
  const describedBy = format === "json" ? { describedBy: graphqlUrl(def, page ? cursorQuery(page) : "") } : {};
  if (!page) return errorResponse("invalid_cursor", { ...INVALID_CURSOR, ...describedBy }, format);

  const result = await fetchDeclared(def.declared.query, sourceVariables(def, page));
  if (result.kind !== "ok") return upstreamErrorResponse(result, format, describedBy);
  const { body, meta } = result;
  if (isSubgraphBehind(meta, Date.now())) {
    return errorResponse("subgraph_behind", { ...BEHIND, meta, ...describedBy }, format);
  }
  if (def.scope && !def.scope.present(body.data)) {
    return errorResponse("not_found", { message: def.scope.absent, meta, ...describedBy }, format);
  }
  const subgraphRows = body.data[def.declared.field];
  if (!Array.isArray(subgraphRows)) return upstreamErrorResponse({ kind: "unavailable" }, format, describedBy);

  const resolved = resolvePage(page, subgraphRows as Row[], def.declared.sortField);
  if (resolved.kind === "redirect") return temporaryRedirect(`${def.path}${suffix}`);
  const links = pageLinks(`${def.path}${suffix}`, resolved.cursors);
  const validators = validatorsFor(meta);
  const headers = { ...okHeaders(validators, def.cacheControl), ...viewHeaders(page, meta, links) };
  if (isNotModified(request.headers, validators)) return emptyResponse(304, headers);
  return { page, query: cursorQuery(page), body, meta, rows: resolved.rows, links, headers };
}

/** §4 matrix: `after` pages are `noindex, follow`. */
export function pageRobots(page: PageRequest): Record<string, string> {
  return page.kind === "after" ? robotsHeaders("noindex, follow") : {};
}

/** §3 identity headers plus `describedby` on every Atom response (continuation is in the feed). */
function atomHeaders(def: ListDefinition<{ id: string }>, page: PageRequest, meta: IndexedMeta) {
  return { ...networkHeaders(meta), Link: describedByLink(graphqlUrl(def, cursorQuery(page))) };
}

/** §8.2 JSON headers: identity, then `Link` with next, prev, first and describedby. */
function jsonHeaders(def: ListSource, page: PageRequest, meta: IndexedMeta, links: PageLinks) {
  const continuation: [string, string][] = [];
  if (links.next) continuation.push([links.next, "next"]);
  if (links.prev) continuation.push([links.prev, "prev"]);
  if (links.first) continuation.push([links.first, "first"]);
  continuation.push([graphqlUrl(def, cursorQuery(page)), "describedby"]);
  return { ...networkHeaders(meta), Link: linkHeader(continuation) };
}

/** M12: the list's Dataset, on its first page only. `<` is escaped so the JSON cannot close the script. */
export function datasetJsonLd(def: ListDefinition<{ id: string }>, meta: IndexedMeta): string {
  const base = scanUrl(def.path);
  const dataset = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: def.dataset.name,
    description: def.dataset.description,
    url: base,
    isAccessibleForFree: true,
    creator: { "@type": "Organization", name: "Ethereum Tag Service", url: "https://ets.xyz" },
    dateModified: rfc3339(meta.block.timestamp),
    distribution: [
      { "@type": "DataDownload", encodingFormat: "application/json", contentUrl: `${base}.json` },
      { "@type": "DataDownload", encodingFormat: "application/atom+xml", contentUrl: `${base}.atom` },
    ],
  };
  const json = JSON.stringify(dataset, null, 2).replace(/</g, "\\u003c");
  return `<script type="application/ld+json">\n${json}\n</script>\n`;
}

/** §8.1 Table: M11 views line, P4 column definitions, M1 table, M10 cursor links, M12 JSON-LD on the first page. */
export async function tableView<Row extends { id: string }>(def: ListDefinition<Row>, request: Request) {
  const loaded = await loadList<Row>(def, request, "", "html", (page) => pageRobots(page));
  if (loaded instanceof Response) return loaded;
  const { page, query, meta, rows, links, headers } = loaded;
  const caption = rows.length ? def.caption : def.emptyCaption;
  const html = renderPage({
    title: `${def.dataset.name} - Tagscan`,
    description: def.dataset.description,
    canonical: page.kind === "after" ? undefined : `${scanUrl(def.path)}${query}`,
    alternates: alternateLinks(def.path, def.noun, query),
    head: pageHeadLinks(links) + (page.kind === "first" ? datasetJsonLd(def, meta) : ""),
    current: { item: def.nav, aria: "page" },
    meta,
    main: [
      `<h1>${escapeHtml(def.heading)}</h1>`,
      def.intro,
      viewsLine(def.path, "table", query),
      def.columnDefinitions,
      table({ columnSet: def.columnSet, caption, rows: def.renderRows(rows) }),
      pageNav(links),
    ]
      .filter(Boolean)
      .join("\n"),
  });
  return htmlResponse(200, html, headers);
}

/**
 * §8.2 JSON: the subgraph's response to the declared query, re-serialized
 * with key order kept. Every response carries the CORS headers.
 */
export async function jsonView(def: ListSource, request: Request) {
  const loaded = await loadList(def, request, ".json", "json", (page, meta, links) =>
    jsonHeaders(def, page, meta, links),
  );
  return withCors(loaded instanceof Response ? loaded : jsonResponse(200, loaded.body, loaded.headers));
}

/** §8.4 Atom: the HTML page's rows, in its order, with RFC 5005 paging links. */
export async function atomView<Row extends { id: string }>(def: ListDefinition<Row>, request: Request) {
  const loaded = await loadList<Row>(def, request, ".atom", "json", (page, meta) => atomHeaders(def, page, meta));
  if (loaded instanceof Response) return loaded;
  const { query, meta, rows, links, headers } = loaded;
  const xml = atomFeed({
    id: scanUrl(def.path),
    title: def.feedTitle,
    subtitle: `${NETWORK.name}, chain ${NETWORK.chainId}. Indexed to block ${meta.block.number}.${NETWORK.testnet ? ` ${TESTNET_NOTICE}` : ""}`,
    self: `${scanUrl(`${def.path}.atom`)}${query}`,
    alternate: `${scanUrl(def.path)}${query}`,
    first: scanUrl(`${def.path}.atom`),
    next: links.next,
    previous: links.prev,
    emptyUpdated: meta.block.timestamp,
    entries: rows.map((row) => def.atomEntry(row)),
  });
  return textResponse(200, xml, "application/atom+xml", headers);
}
