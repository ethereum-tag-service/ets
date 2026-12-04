/**
 * List markup: the table (PLAIN-HTML.md M1), cursor links (M10) and the
 * views line with its alternate links (M11).
 */

import { escapeHtml } from "./html";
import { scanUrl } from "./http";

/**
 * Column definitions per column set. Each set names a table's `class` (M1)
 * and is the single source of both its `<th scope="col">` texts and its
 * phone restack labels (§9, `restack.ts`). The bead that ships a list adds
 * its set here.
 */
export const COLUMN_SETS = {
  records: ["Record", "Type", "Target", "Tags", "Tagger", "Channel", "Created (UTC)", "Cost"],
  tags: ["Tag", "Display version", "Status", "Times applied", "Creator", "Channel", "Created (UTC)"],
  channels: [
    "Channel",
    "Name",
    "URL",
    "Description",
    "Owner",
    "Creator",
    "First seen (UTC)",
    "Records",
    "Tags published",
    "Tags applied",
  ],
  users: [
    "User",
    "First seen (UTC)",
    "Last active (UTC)",
    "Roles",
    "Records",
    "Tags created",
    "Tags applied",
    "Channels owned",
  ],
  /** The §3 network table on every GraphQL page (§8.3). */
  network: ["Fact", "Value", "Source of truth"],
  /** A record's operation history on `/records/<id>` (`ets-o1lk.6`). */
  operations: [
    "Operation",
    "Action",
    "Block",
    "Operation time (UTC)",
    "Transaction",
    "Tagger",
    "Attribution",
    "Tags added",
    "Tags removed",
    "Gas sponsor",
    "Fee sponsor",
    "Settlement payer",
    "Tagging fee",
    "Target-data fee",
    "Protocol fee",
  ],
  targets: ["Target", "Title or URI", "Records", "Observations", "Created (UTC)", "Latest record (UTC)"],
  /** A target's target-data observations, on its page (`ets-o1lk.8`). */
  observations: [
    "Observation",
    "Classification",
    "Transaction",
    "Record",
    "Tagger",
    "Channel",
    "Attribution",
    "Envelope version",
    "Payload hash",
    "Block",
    "Observed (UTC)",
    "Fee",
    "Target data",
  ],
} as const satisfies Record<string, readonly string[]>;

export type ColumnSet = keyof typeof COLUMN_SETS;

export interface TableParts {
  columnSet: ColumnSet;
  caption: string;
  /**
   * Each row's cells, in column order: an M1 `rowHeader` first, then `<td>`
   * cells. A detail page's row that supports a deep link (P8) carries its
   * `<kind>-<canonical id>` as `id`.
   */
  rows: ReadonlyArray<readonly string[] | { id: string; cells: readonly string[] }>;
}

/**
 * M1: a list table with its class hook, caption and `scope="col"` headers.
 * `tabindex="0"` lets a keyboard focus the table and scroll it when it is
 * wider than its box (§9; owner, 2026-12-01); the caption names it.
 */
export function table({ columnSet, caption, rows }: TableParts): string {
  const header = COLUMN_SETS[columnSet].map((label) => `<th scope="col">${escapeHtml(label)}</th>`).join("");
  const body = rows
    .map((row) => {
      if (!("cells" in row)) return `<tr>\n${row.join("\n")}\n</tr>\n`;
      return `<tr id="${escapeHtml(row.id)}">\n${row.cells.join("\n")}\n</tr>\n`;
    })
    .join("");
  return `<table class="${columnSet}" tabindex="0">
<caption>${escapeHtml(caption)}</caption>
<thead>
<tr>${header}</tr>
</thead>
<tbody>
${body}</tbody>
</table>`;
}

/** M10 adjacent-page URLs, absolute. `first` is present on every page reached with a cursor. */
export interface PageLinks {
  first: string | null;
  prev: string | null;
  next: string | null;
}

/** Rows per list page (PLAIN-HTML.md §8.1). */
export const PAGE_SIZE = 50;

/** A row's cursor (§8.5): `<sortValue>:<id>`, both the subgraph's own strings. */
export function rowCursor(sortValue: string, id: string): string {
  return `${sortValue}:${id}`;
}

/**
 * M10 links for a list page at `path` (for example `/activity`). Next is
 * `?before=<last row's cursor>` unless this is the last page; Previous is
 * `?after=<first row's cursor>` on every page reached with a cursor.
 */
export function pageLinks(
  path: string,
  page: { onCursorPage: boolean; firstCursor: string | null; lastCursor: string | null; isLastPage: boolean },
): PageLinks {
  const base = scanUrl(path);
  return {
    first: page.onCursorPage ? base : null,
    prev: page.onCursorPage && page.firstCursor ? `${base}?after=${page.firstCursor}` : null,
    next: !page.isLastPage && page.lastCursor ? `${base}?before=${page.lastCursor}` : null,
  };
}

/** M10 `<head>` links: `rel="prev"` and `rel="next"` when the matching link exists. */
export function pageHeadLinks(links: PageLinks): string {
  return [
    links.prev ? `<link rel="prev" href="${escapeHtml(links.prev)}">\n` : "",
    links.next ? `<link rel="next" href="${escapeHtml(links.next)}">\n` : "",
  ].join("");
}

/** M10 visible links below the table; empty when the list has a single page. */
export function pageNav(links: PageLinks, pageSize = PAGE_SIZE): string {
  const items = [
    links.first ? `<a href="${escapeHtml(links.first)}">First</a>` : "",
    links.prev ? `<a href="${escapeHtml(links.prev)}" rel="prev">Previous ${pageSize}</a>` : "",
    links.next ? `<a href="${escapeHtml(links.next)}" rel="next">Next ${pageSize}</a>` : "",
  ].filter(Boolean);
  return items.length ? `<nav aria-label="Pages">\n${items.join(" |\n")}\n</nav>` : "";
}

export type ListView = "table" | "graphql";

/**
 * M11 views line for the list at `path`, shown on its Table and GraphQL
 * pages. `query` is the cursor query string (`?before=…`) every view link
 * carries on a cursor page. `atom` is false for a list with no Atom view.
 */
export function viewsLine(path: string, current: ListView, query = "", atom = true): string {
  const base = scanUrl(path);
  const views: [string, string, ListView | null][] = [
    ["Table", `${base}${query}`, "table"],
    ["JSON", `${base}.json${query}`, null],
    ["GraphQL", `${base}/graphql${query}`, "graphql"],
  ];
  if (atom) views.push(["Atom", `${base}.atom${query}`, null]);
  const links = views.map(
    ([label, href, view]) =>
      `<a href="${escapeHtml(href)}"${view === current ? ' aria-current="page"' : ""}>${label}</a>`,
  );
  return `<p>View: ${links.join(" | ")}</p>`;
}

/** M11 `<head>` alternate links for the list at `path`; `noun` names its rows ("Tagging records"). */
export function alternateLinks(path: string, noun: string, query = "", atom = true): string[] {
  const base = scanUrl(path);
  const links = [
    `<link rel="alternate" type="application/json" href="${escapeHtml(`${base}.json${query}`)}" title="${escapeHtml(`${noun} as JSON`)}">`,
  ];
  if (atom) {
    links.push(
      `<link rel="alternate" type="application/atom+xml" href="${escapeHtml(`${base}.atom${query}`)}" title="${escapeHtml(`${noun} as Atom`)}">`,
    );
  }
  return links;
}

/**
 * P4 column definitions for a column set: one `dt` per column, in column
 * order and with the column's `<th scope="col">` text, so the definitions
 * cannot drift from the table. Each `dd` is Tagscan's own prose, escaped.
 */
export function columnDefinitions<Set extends ColumnSet>(
  set: Set,
  definitions: Record<(typeof COLUMN_SETS)[Set][number], string>,
): string {
  const labels: readonly (typeof COLUMN_SETS)[Set][number][] = COLUMN_SETS[set];
  const items = labels.map((label) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(definitions[label])}</dd>`);
  return `<details>\n<summary>What the columns mean</summary>\n<dl>\n${items.join("\n")}\n</dl>\n</details>`;
}
