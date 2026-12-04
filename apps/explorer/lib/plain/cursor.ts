/**
 * Cursor pagination shared by every view of a list (PLAIN-HTML.md §8.5).
 * Lists order by one creation field descending with `id` descending as the
 * unique tie-break. `before` reads older rows descending; `after` reads newer
 * rows ascending with one lookahead row. Comparison follows the subgraph's
 * ordering of `ID` (string order), which is also how it breaks `orderBy`
 * ties, so a cursor never skips or repeats a row across a sort-value tie.
 */

import { PAGE_SIZE, rowCursor } from "./list";

/**
 * Decimal for records, targets and tags; lowercase `0x` address for channels
 * and users; lowercase `0x` observation id (tx hash plus 4-byte log index)
 * for a target's observations (§5.2).
 */
export type IdFormat = "decimal" | "address" | "observation";

export interface Cursor {
  sortValue: string;
  id: string;
}

export type PageRequest = { kind: "first" } | { kind: "before"; cursor: Cursor } | { kind: "after"; cursor: Cursor };

/** Canonical decimal integer (no sign, no leading zero), bounded to uint256 length. */
export const DECIMAL = /^(0|[1-9]\d{0,77})$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const OBSERVATION_ID = /^0x[0-9a-f]{72}$/;
const ID_PATTERN: Record<IdFormat, RegExp> = { decimal: DECIMAL, address: ADDRESS, observation: OBSERVATION_ID };

/** Whether a path segment is an entity id in its canonical format (§4, §5.2). */
export function isEntityId(value: string, idFormat: IdFormat): boolean {
  return ID_PATTERN[idFormat].test(value);
}

function parseCursor(value: string, idFormat: IdFormat): Cursor | null {
  const colon = value.indexOf(":");
  if (colon < 0) return null;
  const sortValue = value.slice(0, colon);
  const id = value.slice(colon + 1);
  if (!DECIMAL.test(sortValue) || !ID_PATTERN[idFormat].test(id)) return null;
  return { sortValue, id };
}

/**
 * The page a request asks for, or null for §8.5 `invalid_cursor`: a
 * malformed cursor, both `before` and `after`, or either given twice. Every
 * other query parameter is ignored (§4).
 */
export function parsePageRequest(params: URLSearchParams, idFormat: IdFormat): PageRequest | null {
  const before = params.getAll("before");
  const after = params.getAll("after");
  if (before.length + after.length === 0) return { kind: "first" };
  if (before.length + after.length > 1) return null;
  const kind = before.length ? "before" : "after";
  const cursor = parseCursor(before[0] ?? after[0], idFormat);
  return cursor ? { kind, cursor } : null;
}

/** The query string every view link on this page carries (M11): `""`, `?before=…` or `?after=…`. */
export function cursorQuery(page: PageRequest): string {
  if (page.kind === "first") return "";
  return `?${page.kind}=${rowCursor(page.cursor.sortValue, page.cursor.id)}`;
}

export type ListVariables = {
  first: number;
  orderDirection: "asc" | "desc";
  where: Record<string, unknown>;
};

/**
 * §8.6 variables for a page. `scope` is an entity-scoped list's filter (for
 * example `{ tags_: { id: "1" } }`); the cursor `or` nests inside `and` with it.
 */
export function listVariables(page: PageRequest, sortField: string, scope?: Record<string, unknown>): ListVariables {
  if (page.kind === "first") return { first: PAGE_SIZE, orderDirection: "desc", where: scope ?? {} };
  const op = page.kind === "before" ? "lt" : "gt";
  const { sortValue, id } = page.cursor;
  const cursor = { or: [{ [`${sortField}_${op}`]: sortValue }, { [sortField]: sortValue, [`id_${op}`]: id }] };
  return {
    first: page.kind === "before" ? PAGE_SIZE : PAGE_SIZE + 1,
    orderDirection: page.kind === "before" ? "desc" : "asc",
    where: scope ? { and: [scope, cursor] } : cursor,
  };
}

/** Cursors of the rows a page shows, and whether a later page exists. */
export interface PageCursors {
  onCursorPage: boolean;
  firstCursor: string | null;
  lastCursor: string | null;
  isLastPage: boolean;
}

export type ResolvedPage<Row> = { kind: "redirect" } | { kind: "page"; rows: Row[]; cursors: PageCursors };

/**
 * The rows a page shows, in list order. An `after` result of 50 rows or
 * fewer is the first page, so the view redirects (307) to its bare URL;
 * otherwise the first 50 ascending rows are reversed and the lookahead row
 * dropped. A first or `before` page shorter than 50 rows is the last.
 */
export function resolvePage<Row extends { id: string }>(
  page: PageRequest,
  subgraphRows: readonly Row[],
  sortField: string,
): ResolvedPage<Row> {
  let rows: Row[];
  if (page.kind === "after") {
    if (subgraphRows.length <= PAGE_SIZE) return { kind: "redirect" };
    rows = subgraphRows.slice(0, PAGE_SIZE).reverse();
  } else {
    rows = subgraphRows.slice(0, PAGE_SIZE);
  }
  const cursorOf = (row: Row) => rowCursor(String((row as Record<string, unknown>)[sortField]), row.id);
  return {
    kind: "page",
    rows,
    cursors: {
      onCursorPage: page.kind !== "first",
      firstCursor: rows.length ? cursorOf(rows[0]) : null,
      lastCursor: rows.length ? cursorOf(rows[rows.length - 1]) : null,
      isLastPage: page.kind !== "after" && subgraphRows.length < PAGE_SIZE,
    },
  };
}
