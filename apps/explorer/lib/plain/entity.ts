/**
 * Entity detail pages that list the entity's tagging records (PLAIN-HTML.md
 * §7): path id rules (§4: a malformed id is 404, a mixed-case address 308s
 * to lowercase), one subgraph request selecting the entity, its records page
 * (§8.5 cursor nested in `and` with the scope) and `_meta`, then 404 when the
 * entity is absent. The records table is the M1 `records` table with M10
 * cursor links; detail pages emit no JSON-LD (M12) and offer no views.
 */

import { ACTIVITY, type ActivityRow } from "./activity";
import {
  type IdFormat,
  type PageRequest,
  cursorQuery,
  isEntityId,
  listVariables,
  parsePageRequest,
  resolvePage,
} from "./cursor";
import { errorResponse, upstreamErrorResponse } from "./errors";
import {
  CACHE_CONTROL,
  emptyResponse,
  htmlResponse,
  isNotModified,
  isSubgraphBehind,
  okHeaders,
  permanentRedirect,
  robotsHeaders,
  scanUrl,
  temporaryRedirect,
  validatorsFor,
} from "./http";
import { type PageLinks, pageHeadLinks, pageLinks, pageNav, table } from "./list";
import { type IndexedMeta, fetchDeclared } from "./meta";
import { NETWORK } from "./network";
import { renderPage } from "./shell";
import type { NavItem } from "./shell";

/** Rows of a capped related list: `first: CAPPED_FIRST` reads one row past the cap to know whether more exist. */
export const CAPPED_SHOWN = 50;
export const CAPPED_FIRST = CAPPED_SHOWN + 1;

export interface EntityPageData<Entity> {
  /** The entity id from the path, canonical. */
  id: string;
  entity: Entity;
  /** The subgraph response's `data`, for the page's other related lists. */
  data: Record<string, unknown>;
  meta: IndexedMeta;
  /** The M1 records table and its M10 links, ready to place. */
  recordsTable: string;
}

export interface EntityPageDefinition<Entity> {
  /** The list path the detail page sits under: `/channels`. */
  path: string;
  nav: NavItem;
  idFormat: IdFormat;
  /** Lowercase noun for the 404 message: "channel". */
  noun: string;
  /** One document taking `$id` and the §8.6 records variables, selecting `_meta`. */
  query: string;
  /** Top-level field holding the entity: `channel`. */
  entityField: string;
  /** The records scope filter, for example `{ channel: id }`. */
  recordScope(id: string): Record<string, unknown>;
  /** Caption of the records table on a page with rows. */
  recordsCaption: string;
  /** `description` is the page's meta description (PLAIN-HTML.md §5.5), as plain text. */
  render(data: EntityPageData<Entity>): { title: string; description?: string; main: string };
}

const INVALID_CURSOR = { message: "The cursor is malformed, or the request gives more than one of before and after." };

/** The canonical form of a path id, or null when it is malformed. Addresses compare case-insensitively. */
function canonicalId(raw: string, idFormat: IdFormat): string | null {
  const id = idFormat === "address" ? raw.toLowerCase() : raw;
  return isEntityId(id, idFormat) ? id : null;
}

export async function entityPageView<Entity>(
  def: EntityPageDefinition<Entity>,
  request: Request,
  rawId: string,
): Promise<Response> {
  const id = canonicalId(rawId, def.idFormat);
  if (!id) return errorResponse("not_found", { message: `No ${def.noun} ${rawId} on ${NETWORK.name}.` });
  const url = new URL(request.url);
  const path = `${def.path}/${id}`;
  if (id !== rawId) return permanentRedirect(`${path}${url.search}`);

  const page = parsePageRequest(url.searchParams, "decimal");
  if (!page) return errorResponse("invalid_cursor", INVALID_CURSOR);

  const variables = { id, ...listVariables(page, "timestamp", def.recordScope(id)) };
  const result = await fetchDeclared(def.query, variables);
  if (result.kind !== "ok") return upstreamErrorResponse(result);
  const { body, meta } = result;
  if (isSubgraphBehind(meta, Date.now())) {
    return errorResponse("subgraph_behind", { message: "The subgraph's indexed block trails the chain.", meta });
  }
  const entity = body.data[def.entityField] as Entity | null | undefined;
  const records = body.data.taggingRecords;
  if (entity === undefined || !Array.isArray(records)) return upstreamErrorResponse({ kind: "unavailable" });
  if (entity === null) return errorResponse("not_found", { message: `No ${def.noun} ${id} on ${NETWORK.name}.`, meta });

  const resolved = resolvePage(page, records as ActivityRow[], "timestamp");
  if (resolved.kind === "redirect") return temporaryRedirect(path);
  const links = pageLinks(path, resolved.cursors);
  const validators = validatorsFor(meta);
  const headers = { ...okHeaders(validators, CACHE_CONTROL.entity), ...pageRobots(page) };
  if (isNotModified(request.headers, validators)) return emptyResponse(304, headers);

  const recordsTable = recordsSection(def, resolved.rows, links);
  const { title, description, main } = def.render({ id, entity, data: body.data, meta, recordsTable });
  const query = cursorQuery(page);
  const html = renderPage({
    title: `${title} - Tagscan`,
    description,
    canonical: page.kind === "after" ? undefined : `${scanUrl(path)}${query}`,
    head: pageHeadLinks(links),
    current: { item: def.nav, aria: "true" },
    meta,
    main,
  });
  return htmlResponse(200, html, headers);
}

/** §4 matrix, as for lists: `after` pages are `noindex, follow`. */
function pageRobots(page: PageRequest): Record<string, string> {
  return page.kind === "after" ? robotsHeaders("noindex, follow") : {};
}

function recordsSection(def: EntityPageDefinition<unknown>, rows: readonly ActivityRow[], links: PageLinks): string {
  const caption = rows.length ? def.recordsCaption : "No records";
  return [table({ columnSet: "records", caption, rows: ACTIVITY.renderRows(rows) }), pageNav(links)]
    .filter(Boolean)
    .join("\n");
}

/**
 * The statement above a capped related list: complete when the read came
 * back within the cap, else the cap and that more exist. `noun` gives the
 * singular and plural forms, so the noun agrees with the count.
 */
export function cappedStatement(count: number, noun: { one: string; other: string }, order: string): string {
  if (count === 0) return "None.";
  if (count === 1) return `1 ${noun.one}.`;
  if (count <= CAPPED_SHOWN) return `All ${count} ${noun.other}, ${order}.`;
  return `${CAPPED_SHOWN} ${noun.other}, ${order}. Capped at ${CAPPED_SHOWN}; the subgraph holds more.`;
}
