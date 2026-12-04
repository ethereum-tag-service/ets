/**
 * The target page, `/targets/<id>` (PLAIN-HTML.md §6, §7, `ets-o1lk.8`): the
 * target's fields, Tagscan's selection with its provenance, every indexed
 * observation with the provenance the subgraph holds, then the target's
 * tagging records.
 *
 * The page's related list is the target's observations: `?before`/`?after`
 * page them (§8.5), and `/targets/<id>.json` and `/targets/<id>/graphql` are
 * its views. The page has no Atom view.
 */

import { targetExternalLink } from "@/lib/explorerUrl";
import { SELECTION_POLICY_COPY, SELECTION_POLICY_VERSION, hexByteLength, targetDisplay } from "@/lib/observations";
import { type ObservationDisplayData, type ObservationRankWindows, mergeObservationWindows } from "@/lib/subgraph";
import { ACTIVITY, type ActivityRow } from "./activity";
import { bdi, enumValue, escapeHtml, metaText, shortValue, timeElement, uriText } from "./html";
import { CACHE_CONTROL, htmlResponse, scanUrl } from "./http";
import { channelLink, txLink, userLink } from "./links";
import { alternateLinks, pageHeadLinks, pageNav, table, viewsLine } from "./list";
import { NETWORK, ON_ETS } from "./network";
import { DECLARED_TARGET } from "./queries";
import { costValue } from "./record";
import { renderPage } from "./shell";
import { provenanceQuote } from "./target";
import { type ListSource, type Loaded, loadList, pageRobots } from "./views";

/** A canonical decimal target id (§4), bounded to uint256 length. */
const TARGET_ID = /^(0|[1-9]\d{0,77})$/;

export function isTargetId(value: string): boolean {
  return TARGET_ID.test(value);
}

/** One observation as `TARGET_QUERY` selects it at the top level. */
export interface PlainObservation extends ObservationDisplayData {
  targetDataVersion: number;
  targetDataHash: string;
  targetData: string;
  targetDataFeeWei: string;
  feeSponsorUser: { id: string } | null;
  taggingRecordOperation: { id: string; action: string; taggingRecord: { id: string } } | null;
}

/** `TARGET_QUERY`'s `target`, observation windows unmerged. */
export interface TargetPageTarget extends ObservationRankWindows {
  id: string;
  targetURI: string;
  targetType: string;
  created: string;
  taggingRecordCount: string;
  targetDataObservationCount: string;
  targetDataObservations: ObservationDisplayData[];
  taggingRecords: Omit<ActivityRow, "target">[];
}

/** The target page's records shown: `taggingRecords(first: 50)` in `TARGET_QUERY`. */
const RECORDS_SHOWN = 50;

/** The page's list source: the target's observations, scoped to the target. */
export function targetSource(id: string): ListSource {
  return {
    path: `/targets/${id}`,
    nav: "targets",
    declared: DECLARED_TARGET,
    heading: `Target ${id}`,
    atom: false,
    cacheControl: CACHE_CONTROL.entity,
    scope: {
      variables: { id },
      where: { target: id },
      present: (data) => data.target !== null && typeof data.target === "object",
      absent: `No target ${id} on ${NETWORK.name}.`,
    },
  };
}

/** P8 row id of an observation, which the selection block links to. */
export function observationRowId(observationId: string): string {
  return `o-${observationId.toLowerCase()}`;
}

/** The full URI: through `targetExternalLink` with `rel="external nofollow"` (§6 rule 3), else text. */
function uriValue(target: { targetURI: string }): string {
  const text = uriText(target.targetURI);
  const external = targetExternalLink(target);
  if (!external) return `<bdi dir="auto" translate="no">${text}</bdi>`;
  return `<a href="${escapeHtml(external)}" rel="external nofollow" translate="no"><bdi dir="auto">${text}</bdi></a>`;
}

/** §7 target fields: every `target` field the query selects, in schema terms. */
export function targetFields(target: TargetPageTarget): string {
  return `<dl>
<dt>Id</dt><dd><code translate="no">${escapeHtml(target.id)}</code></dd>
<dt>URI</dt><dd>${uriValue(target)}</dd>
<dt>Target type</dt><dd>${enumValue(target.targetType)}</dd>
<dt>Created</dt><dd>${timeElement(Number(target.created))}</dd>
<dt>Tagging records</dt><dd>${escapeHtml(target.taggingRecordCount)}</dd>
<dt>Target data observations</dt><dd>${escapeHtml(target.targetDataObservationCount)}</dd>
</dl>`;
}

/**
 * §6 selection block: the selected observation's title and description with
 * the §11.3 provenance (producer, attribution mode, observed time), the
 * policy and its version, and the observation id, linking its row when the
 * row is on this page.
 */
export function selectionBlock(target: TargetPageTarget, rowIdsOnPage: ReadonlySet<string>): string {
  const display = targetDisplay({ ...target, targetDataObservations: mergeObservationWindows(target) });
  const head = `<section>
<h2>Tagscan's selection</h2>
<p>${escapeHtml(SELECTION_POLICY_COPY)}</p>
<dl>
<dt>Policy version</dt><dd>${SELECTION_POLICY_VERSION}</dd>`;
  const selected = display.selected;
  if (!selected) {
    const none = display.lifetimeCount === 0 ? "None submitted." : "None selected. No observation is VALID.";
    return `${head}\n</dl>\n<p>${none}</p>\n</section>`;
  }
  const id = selected.id.toLowerCase();
  const rowId = observationRowId(id);
  const observation = rowIdsOnPage.has(rowId)
    ? `<a href="#${escapeHtml(rowId)}" translate="no">${shortValue(id)}</a>`
    : `<code translate="no">${shortValue(id)}</code>`;
  const lines = [head];
  if (display.title) lines.push(`<dt>Title</dt><dd><cite>${bdi(display.title)}</cite></dd>`);
  if (display.description) {
    lines.push(`<dt>Description</dt><dd>\n${provenanceQuote(display.description, selected.transactionHash)}\n</dd>`);
  }
  lines.push(
    `<dt>Submitted by</dt><dd>${userLink(selected.tagger)}</dd>`,
    `<dt>Attribution mode</dt><dd>${enumValue(selected.attributionMode)}</dd>`,
    `<dt>Observed</dt><dd>${timeElement(Number(selected.timestamp))}</dd>`,
    `<dt>Observation</dt><dd>${observation}</dd>`,
    "</dl>",
    "</section>",
  );
  return lines.join("\n");
}

/** Hex shown in full, breakable every 32 bytes (`<wbr>` adds no characters). */
function hexText(hex: string): string {
  const h = hex.toLowerCase();
  const chunks: string[] = [];
  for (let i = 0; i < h.length; i += 64) chunks.push(escapeHtml(h.slice(i, i + 64)));
  return chunks.join("<wbr>");
}

/** The exact submitted bytes: their length, then the hex. */
function payloadBytes(targetData: string | null): string {
  const length = hexByteLength(targetData);
  if (length === null || !targetData) return "—";
  return `${length} bytes: <code translate="no">${hexText(targetData)}</code>`;
}

/** Parsed v0 fields other than title and description, as unverified producer text (spec §11.4). */
const PARSED_TEXT_FIELDS = [
  ["image", "Image"],
  ["contentType", "Content type"],
  ["semanticType", "Semantic type"],
  ["publishedAt", "Published at"],
  ["language", "Language"],
  ["contentDigest", "Content digest"],
] as const;

/**
 * The Target data cell: for a VALID observation, its parsed v0 fields (title
 * as `<cite>`, description as M7, the rest as text; a URI is never linked or
 * fetched), then the raw bytes. MALFORMED and UNKNOWN observations have no
 * parsed fields; their bytes are shown.
 */
export function targetDataCell(o: PlainObservation): string {
  const present = (value: string | null) => value !== null && value.trim() !== "";
  const lines: string[] = [];
  if (o.classification === "VALID") {
    if (present(o.title)) lines.push(`<dt>Title</dt><dd><cite>${bdi(o.title as string)}</cite></dd>`);
    if (present(o.description)) {
      lines.push(`<dt>Description</dt><dd>\n${provenanceQuote(o.description as string, o.transactionHash)}\n</dd>`);
    }
    for (const [field, label] of PARSED_TEXT_FIELDS) {
      const value = o[field];
      if (present(value)) {
        lines.push(`<dt>${label}</dt><dd><bdi dir="auto" translate="no">${uriText(value as string)}</bdi></dd>`);
      }
    }
  }
  lines.push(`<dt>Bytes</dt><dd>${payloadBytes(o.targetData)}</dd>`);
  const parsed = o.classification === "VALID" ? "" : "<p>Not parsed.</p>\n";
  return `<td>${parsed}<dl>\n${lines.join("\n")}\n</dl></td>`;
}

/** One observations-table row (M1, column set `observations`), with its P8 id. */
export function observationRow(o: PlainObservation, selectedId: string | null) {
  const id = o.id.toLowerCase();
  const rowId = observationRowId(id);
  const selected = selectedId === id ? "<br><small>Tagscan's selection</small>" : "";
  const op = o.taggingRecordOperation;
  const record = op
    ? `<a href="${escapeHtml(scanUrl(`/records/${op.taggingRecord.id}`))}" translate="no">${shortValue(op.taggingRecord.id)}</a><br>${enumValue(op.action)}`
    : "none";
  const sponsor = o.feeSponsorUser ? `<br>paid by ${userLink(o.feeSponsorUser.id)}` : "";
  return {
    id: rowId,
    cells: [
      `<th scope="row"><a href="#${escapeHtml(rowId)}" translate="no">${shortValue(id)}</a></th>`,
      `<td>${enumValue(o.classification)}${selected}</td>`,
      `<td>${txLink(o.transactionHash)}<br>Log index ${escapeHtml(o.logIndex)}</td>`,
      `<td>${record}</td>`,
      `<td>${userLink(o.tagger)}</td>`,
      `<td>${channelLink({ id: o.channel })}</td>`,
      `<td>${enumValue(o.attributionMode)}<br>Rank ${o.attributionRank}</td>`,
      `<td>${o.targetDataVersion}</td>`,
      `<td>${shortValue(o.targetDataHash.toLowerCase())}</td>`,
      `<td>${escapeHtml(o.blockNumber)}</td>`,
      `<td>${timeElement(Number(o.timestamp), false)}</td>`,
      `<td>${costValue(o.targetDataFeeWei)}${sponsor}</td>`,
      targetDataCell(o),
    ],
  };
}

/** The target's newest tagging records as M1 `records` rows; each row's target is this target. */
function recordsSection(target: TargetPageTarget): string {
  const { taggingRecords, ...embedded } = target;
  const rows: ActivityRow[] = taggingRecords.map((r) => ({ ...r, target: embedded }));
  const total = BigInt(target.taggingRecordCount);
  const shown = total > BigInt(rows.length) ? `\n<p>Newest ${RECORDS_SHOWN} of ${total} shown.</p>` : "";
  return `<h2>Tagging records</h2>
<p>Newest first by creation time. Highlighted tags are tokenized.</p>${shown}
${table({
  columnSet: "records",
  caption: rows.length ? "Tagging records citing this target, newest first" : "No records",
  rows: ACTIVITY.renderRows(rows),
})}`;
}

export function renderTargetPage(source: ListSource, loaded: Loaded<PlainObservation>): string {
  const { page, query, body, meta, rows, links } = loaded;
  const target = body.data.target as TargetPageTarget;
  const selected = targetDisplay({ ...target, targetDataObservations: mergeObservationWindows(target) }).selected;
  const tableRows = rows.map((o) => observationRow(o, selected ? selected.id.toLowerCase() : null));
  const rowIds = new Set(tableRows.map((r) => r.id));
  const uri = metaText(target.targetURI);
  return renderPage({
    title: `Target ${uri || target.id} - Tagscan`,
    // §5.5: counts first; the URI is user text and comes last, with no period after it.
    description: `Target ${ON_ETS}. Tagging records: ${target.taggingRecordCount}. Target data observations: ${target.targetDataObservationCount}.${uri ? ` URI: ${uri}` : ""}`,
    canonical: page.kind === "after" ? undefined : `${scanUrl(source.path)}${query}`,
    alternates: alternateLinks(source.path, "Target-data observations", query, false),
    head: pageHeadLinks(links),
    current: { item: "targets", aria: "true" },
    meta,
    main: [
      `<h1>Target <bdi dir="auto" translate="no">${uriText(target.targetURI)}</bdi></h1>`,
      targetFields(target),
      selectionBlock(target, rowIds),
      "<h2>Observations</h2>",
      "<p>Every indexed target-data observation for this target, of every classification. Newest block first. Within one block, by observation id, which is not log order. Times are UTC.</p>",
      viewsLine(source.path, "table", query, false),
      table({
        columnSet: "observations",
        caption: rows.length ? "Target-data observations, newest first" : "No observations",
        rows: tableRows,
      }),
      pageNav(links),
      recordsSection(target),
    ]
      .filter(Boolean)
      .join("\n"),
  });
}

/** `/targets/<id>`: the page, with the list views' 400, 404, 307, 304 and error responses. */
export async function targetPageView(id: string, request: Request): Promise<Response> {
  const source = targetSource(id);
  const loaded = await loadList<PlainObservation>(source, request, "", "html", (page) => pageRobots(page));
  if (loaded instanceof Response) return loaded;
  return htmlResponse(200, renderTargetPage(source, loaded), loaded.headers);
}
