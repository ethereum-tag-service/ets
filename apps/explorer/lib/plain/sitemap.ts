/**
 * `/sitemap.xml`, its shards and `/robots.txt` (PLAIN-HTML.md §4 matrix,
 * ADR-003 "Sitemap"). The sitemap lists exactly the matrix rows marked
 * "Sitemap: yes": `/`, the first page of each list, `/docs/concepts`, every
 * concept, `/about`, and every entity detail page reachable from the five
 * lists. Cursor pages, machine views, GraphQL pages, search and status are
 * never listed.
 *
 * - `/sitemap.xml` is a sitemap index. It names `/sitemap-pages.xml` and,
 *   per entity kind, one shard per 50,000 entities. Every file sits at the
 *   root, since a sitemap may list only URLs at or below its own directory.
 * - `/sitemap-<kind>.xml` holds the kind's oldest 50,000 entities, in
 *   ascending creation order (the reverse of list order); `?after=<cursor>`
 *   holds the 50,000 after that row's §8.5 cursor. Only rows with a
 *   canonical id are listed or counted.
 *
 * Reads: every request is one GraphQL document of aliased windows,
 * `first: 1000` with `skip` 0 to 5000 (The Graph's caps), so it reads up to
 * 6,000 rows of each kind, selecting only `id` and the sort field. The index
 * walks every kind to find the shard boundaries; a shard reads at most nine
 * documents. This is the sitemap's exception to §8.2's one request per route
 * (ADR-003).
 */

import { createHash } from "node:crypto";
import { listTerms } from "@/lib/copy";
import { xmlText } from "./atom";
import { conceptPath } from "./concepts";
import { type Cursor, DECIMAL, type IdFormat, isEntityId, listVariables, parsePageRequest } from "./cursor";
import { errorResponse, upstreamErrorResponse } from "./errors";
import {
  CACHE_CONTROL,
  emptyResponse,
  isNotModified,
  isSubgraphBehind,
  okHeaders,
  scanUrl,
  textResponse,
  validatorsFor,
} from "./http";
import { rowCursor } from "./list";
import { type IndexedMeta, META_SELECTION, fetchDeclared } from "./meta";
import { NETWORK } from "./network";
import { DECLARED_LISTS } from "./queries";

/** The sitemaps.org cap on URLs per sitemap file. */
export const SITEMAP_SHARD_SIZE = 50_000;
/** The Graph's caps: `first` at most 1000, `skip` at most 5000. */
export const SITEMAP_WINDOW = 1000;
export const SITEMAP_WINDOWS = 6;
const ROWS_PER_READ = SITEMAP_WINDOW * SITEMAP_WINDOWS;

const XML_TYPE = "application/xml; charset=utf-8";
const SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9";

interface SitemapKindDefinition {
  /** Detail page path prefix: `/records`. */
  path: string;
  field: string;
  /** GraphQL filter input type of `field`. */
  filter: string;
  sortField: string;
  idFormat: IdFormat;
}

/** The entity kinds, each with its list's declared field, sort field and id format (§8.6). */
export const SITEMAP_KINDS = {
  records: { path: "/records", filter: "TaggingRecord_filter", ...DECLARED_LISTS.activity },
  targets: { path: "/targets", filter: "Target_filter", ...DECLARED_LISTS.targets },
  tags: { path: "/tags", filter: "Tag_filter", ...DECLARED_LISTS.tags },
  channels: { path: "/channels", filter: "Channel_filter", ...DECLARED_LISTS.channels },
  users: { path: "/users", filter: "User_filter", ...DECLARED_LISTS.users },
} satisfies Record<string, SitemapKindDefinition>;

export type SitemapKind = keyof typeof SITEMAP_KINDS;
/** A sitemap file: the pages shard or one entity kind's shards. */
export type SitemapShard = SitemapKind | "pages";
const KIND_NAMES = Object.keys(SITEMAP_KINDS) as SitemapKind[];

/** The pages shard: `/`, each list's first page, the concepts and `/about` (§4 matrix). */
export function staticSitemapPaths(): string[] {
  return [
    "/",
    "/activity",
    "/targets",
    "/tags",
    "/channels",
    "/users",
    "/docs/concepts",
    ...listTerms().map((term) => conceptPath(term.slug)),
    "/about",
  ];
}

/** One document reading up to 6,000 rows of each kind, ascending, after each kind's `$<kind>` filter. */
export function sitemapQuery(kinds: readonly SitemapKind[]): string {
  const variables = kinds.map((kind) => `$${kind}: ${SITEMAP_KINDS[kind].filter}`).join(", ");
  const windows = kinds.flatMap((kind) => {
    const { field, sortField } = SITEMAP_KINDS[kind];
    return Array.from(
      { length: SITEMAP_WINDOWS },
      (_, w) =>
        `${kind}_${w}: ${field}(first: ${SITEMAP_WINDOW}, skip: ${w * SITEMAP_WINDOW}, orderBy: ${sortField}, orderDirection: asc, where: $${kind}) { id ${sortField} }`,
    );
  });
  return `query Sitemap(${variables}) {\n  ${windows.join("\n  ")}\n  ${META_SELECTION}\n}`;
}

/** The `where` after a cursor in ascending creation order: the §8.6 `after` filter. */
function afterWhere(kind: SitemapKind, cursor: Cursor | null): Record<string, unknown> {
  if (!cursor) return {};
  return listVariables({ kind: "after", cursor }, SITEMAP_KINDS[kind].sortField).where;
}

type Row = { id: string; [field: string]: unknown };

type ReadResult =
  | { kind: "ok"; meta: IndexedMeta; rows: Map<SitemapKind, Row[]> }
  | { kind: "error"; response: Response };

/** One sitemap document for `cursors`' kinds. The first read of a route also applies `subgraph_behind`. */
async function readWindows(cursors: ReadonlyMap<SitemapKind, Cursor | null>, first: boolean): Promise<ReadResult> {
  const kinds = [...cursors.keys()];
  const variables = Object.fromEntries(kinds.map((kind) => [kind, afterWhere(kind, cursors.get(kind) ?? null)]));
  const result = await fetchDeclared(sitemapQuery(kinds), variables);
  if (result.kind !== "ok") return { kind: "error", response: upstreamErrorResponse(result, "json") };
  const { body, meta } = result;
  if (first && isSubgraphBehind(meta, Date.now())) {
    const message = "The subgraph's indexed block trails the chain.";
    return { kind: "error", response: errorResponse("subgraph_behind", { message, meta }, "json") };
  }
  const rows = new Map<SitemapKind, Row[]>();
  for (const kind of kinds) {
    const windows = Array.from({ length: SITEMAP_WINDOWS }, (_, w) => body.data[`${kind}_${w}`]);
    if (!windows.every(Array.isArray)) {
      return { kind: "error", response: upstreamErrorResponse({ kind: "unavailable" }, "json") };
    }
    rows.set(kind, (windows as Row[][]).flat());
  }
  return { kind: "ok", meta, rows };
}

function cursorOf(kind: SitemapKind, row: Row): Cursor {
  return { sortValue: String(row[SITEMAP_KINDS[kind].sortField]), id: row.id };
}

/**
 * A row the sitemap may list: its id is canonical for its kind (§4, §5.2),
 * so its URL answers 200 rather than 308 or 404, and its sort value is a
 * decimal, so its cursor parses. Other rows are never listed, never counted
 * toward a shard and never a shard boundary.
 */
function listable(kind: SitemapKind, row: Row): boolean {
  const { idFormat, sortField } = SITEMAP_KINDS[kind];
  return isEntityId(row.id, idFormat) && DECIMAL.test(String(row[sortField]));
}

/** Path of a sitemap file. Each sits at the root, beside the pages it lists (sitemaps.org "Sitemap file location"). */
export function sitemapPath(shard: SitemapShard): string {
  return `/sitemap-${shard}.xml`;
}

function shardUrl(shard: SitemapShard, start: Cursor | null): string {
  const base = scanUrl(sitemapPath(shard));
  return start ? `${base}?after=${rowCursor(start.sortValue, start.id)}` : base;
}

function xmlDocument(root: "sitemapindex" | "urlset", child: "sitemap" | "url", locs: readonly string[]): string {
  const entries = locs.map((loc) => `<${child}><loc>${xmlText(loc)}</loc></${child}>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="${SITEMAP_NS}">\n${entries}\n</${root}>\n`;
}

/** 200 or 304 for a body rendered from indexed state `meta`. */
function indexedXml(request: Request, meta: IndexedMeta, render: () => string): Response {
  const validators = validatorsFor(meta);
  const headers = { ...okHeaders(validators), "Cache-Control": CACHE_CONTROL.sitemap };
  if (isNotModified(request.headers, validators)) return emptyResponse(304, headers);
  return textResponse(200, render(), XML_TYPE, headers);
}

/** 200 or 304 for a body fixed per deployment, tagged by its content hash. */
function fixedResponse(request: Request, body: string, contentType: string): Response {
  const headers = {
    "Cache-Control": CACHE_CONTROL.fixed,
    ETag: `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"`,
  };
  if (isNotModified(request.headers, { etag: headers.ETag })) return emptyResponse(304, headers);
  return textResponse(200, body, contentType, headers);
}

/** GET `/sitemap.xml`: the pages shard, then each kind's shards, starting after every 50,000th row. */
export async function sitemapIndexView(request: Request): Promise<Response> {
  const cursors = new Map<SitemapKind, Cursor | null>(KIND_NAMES.map((kind) => [kind, null]));
  const counts = new Map<SitemapKind, number>(KIND_NAMES.map((kind) => [kind, 0]));
  const starts = new Map<SitemapKind, Cursor[]>(KIND_NAMES.map((kind) => [kind, []]));
  let meta: IndexedMeta | null = null;
  while (cursors.size > 0) {
    const read = await readWindows(cursors, meta === null);
    if (read.kind === "error") return read.response;
    meta ??= read.meta;
    for (const [kind, rows] of read.rows) {
      const before = counts.get(kind) as number;
      const listed = rows.filter((row) => listable(kind, row));
      listed.forEach((row, i) => {
        // A row closing a full shard: the next shard starts after it, if any row follows.
        if ((before + i + 1) % SITEMAP_SHARD_SIZE === 0) starts.get(kind)?.push(cursorOf(kind, row));
      });
      counts.set(kind, before + listed.length);
      // Paging continues after the last row read, listable or not.
      if (rows.length < ROWS_PER_READ) cursors.delete(kind);
      else cursors.set(kind, cursorOf(kind, rows[rows.length - 1]));
    }
  }
  const locs = [shardUrl("pages", null)];
  for (const kind of KIND_NAMES) {
    const count = counts.get(kind) as number;
    if (count === 0) continue;
    const kindStarts = starts.get(kind) as Cursor[];
    // A last boundary with no row after it starts no shard.
    if (count % SITEMAP_SHARD_SIZE === 0) kindStarts.pop();
    locs.push(shardUrl(kind, null), ...kindStarts.map((start) => shardUrl(kind, start)));
  }
  return indexedXml(request, meta as IndexedMeta, () => xmlDocument("sitemapindex", "sitemap", locs));
}

const NO_SHARD = { message: "No sitemap at this address." };
const INVALID_CURSOR = { message: "The cursor is malformed, or the request gives before, or after more than once." };

/** GET `/sitemap-pages.xml`, or `/sitemap-<kind>.xml` with an optional `after` cursor. */
export async function sitemapShardView(request: Request, shard: SitemapShard): Promise<Response> {
  if (shard === "pages") {
    return fixedResponse(request, xmlDocument("urlset", "url", staticSitemapPaths().map(scanUrl)), XML_TYPE);
  }
  const kind = shard;
  const page = parsePageRequest(new URL(request.url).searchParams, SITEMAP_KINDS[kind].idFormat);
  if (!page || page.kind === "before") return errorResponse("invalid_cursor", INVALID_CURSOR, "json");

  let cursor: Cursor | null = page.kind === "after" ? page.cursor : null;
  const ids: string[] = [];
  let meta: IndexedMeta | null = null;
  while (ids.length < SITEMAP_SHARD_SIZE) {
    const read = await readWindows(new Map([[kind, cursor]]), meta === null);
    if (read.kind === "error") return read.response;
    meta ??= read.meta;
    const rows = read.rows.get(kind) as Row[];
    ids.push(...rows.filter((row) => listable(kind, row)).map((row) => row.id));
    if (rows.length < ROWS_PER_READ) break;
    cursor = cursorOf(kind, rows[rows.length - 1]);
  }
  if (ids.length === 0) return errorResponse("not_found", { ...NO_SHARD, meta }, "json");
  const { path } = SITEMAP_KINDS[kind];
  const locs = ids.slice(0, SITEMAP_SHARD_SIZE).map((id) => scanUrl(`${path}/${id}`));
  return indexedXml(request, meta as IndexedMeta, () => xmlDocument("urlset", "url", locs));
}

/**
 * GET `/robots.txt`: names the sitemap and disallows nothing. A `noindex`
 * page must stay crawlable, or a crawler never reads its `X-Robots-Tag`
 * (§4 matrix). It is not access control.
 */
export function robotsTxt(): string {
  return `# Tagscan, ${NETWORK.name}. Indexing rules are each response's X-Robots-Tag. This file is not access control.
User-agent: *
Disallow:

Sitemap: ${scanUrl("/sitemap.xml")}
`;
}

export function robotsView(request: Request): Response {
  return fixedResponse(request, robotsTxt(), "text/plain; charset=utf-8");
}
