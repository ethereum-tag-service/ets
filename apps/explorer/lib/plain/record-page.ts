/**
 * The tagging record page (`/records/<id>`, PLAIN-HTML.md §7, `ets-o1lk.6`)
 * and its machine views: `/records/<id>.json`, the declared query's
 * response passed through (§8.2), and `/records/<id>/graphql` (§8.3). It
 * offers no Atom view: a record is one entity, not a list.
 *
 * Deep links (P8): each operation row's header carries `id="op-<operation id>"`.
 */

import { targetDisplay } from "@/lib/observations";
import { type ObservationDisplayData, type ObservationRankWindows, mergeObservationWindows } from "@/lib/subgraph";
import { DECIMAL } from "./cursor";
import {
  type ErrorFormat,
  errorResponse,
  methodNotAllowed,
  methodNotAllowedJson,
  methodNotAllowedJsonFor,
  upstreamErrorResponse,
} from "./errors";
import { graphqlMain } from "./graphql-page";
import { bdi, enumValue, escapeHtml, fullId, metaText, shortValue, timeElement, timeText } from "./html";
import {
  CACHE_CONTROL,
  corsOptions,
  describedByLink,
  emptyResponse,
  htmlResponse,
  isNotModified,
  isSubgraphBehind,
  jsonResponse,
  okHeaders,
  robotsHeaders,
  scanUrl,
  validatorsFor,
  withCors,
} from "./http";
import { type TagRef, channelLink, tagList, txLink, userLink } from "./links";
import { table } from "./list";
import { type IndexedMeta, type SubgraphBody, fetchDeclared } from "./meta";
import { NETWORK, ON_ETS, networkHeaders } from "./network";
import { DECLARED_DETAILS, RECORD_OPERATIONS_WINDOW } from "./queries";
import {
  OPERATION_ORDER_NOT_INDEXED,
  type PlainOperation,
  costValue,
  latestOperation,
  operationHistory,
} from "./record";
import { renderPage } from "./shell";
import { selectionBlock, targetUriLabel, uriLabel } from "./target";

type Ref = { id: string };

/** An operation as `RECORD_QUERY` selects it. */
export interface RecordOperation extends PlainOperation {
  timestamp: string;
  taggerUser: Ref;
  gasSponsorUser: Ref;
  feeSponsorUser: Ref | null;
  settlementPayer: Ref | null;
  attributionMode: string;
  attributionSource: string;
  correctsOperationId: string | null;
  newTagCount: string;
  removedTagCount: string;
  taggingFeeWei: string;
  targetDataFeeWei: string;
  totalFeeWei: string;
}

/** A tagging record as `RECORD_QUERY` selects it, observation windows unmerged. */
export interface RecordDetail {
  id: string;
  txnHash: string;
  recordType: string;
  timestamp: string;
  attributionMode: string;
  lastOperationId: string | null;
  tags: TagRef[];
  target: {
    id: string;
    targetURI: string;
    targetType: string;
    targetTypeKeywords: string[] | null;
    targetDataObservationCount: string;
    targetDataObservations: ObservationDisplayData[];
  } & ObservationRankWindows;
  taggerUser: Ref;
  gasPaidBy: Ref | null;
  channel: { id: string; name: string };
  gasCostWei: string | null;
  operations: RecordOperation[];
}

const DECLARED = DECLARED_DETAILS.record;

/** `/records/<id>.json` is the JSON view; any other segment is the HTML page. */
const isJsonSegment = (segment: string) => segment.endsWith(".json");

/**
 * The record id a `/records/<segment>` path names, or null for a malformed
 * id (§10: 404). Ids are decimal exactly as the subgraph stores them (§4):
 * no sign, no leading zero.
 */
export function parseRecordSegment(segment: string): string | null {
  const id = isJsonSegment(segment) ? segment.slice(0, -".json".length) : segment;
  return DECIMAL.test(id) ? id : null;
}

const recordPath = (id: string) => `/records/${id}`;
export const recordGraphqlUrl = (id: string) => scanUrl(`${recordPath(id)}/graphql`);

/** The views line of the record's HTML views: this page, its JSON and its GraphQL page. */
export function recordViewsLine(id: string, current: "html" | "graphql"): string {
  const views: [string, string, boolean][] = [
    ["HTML", scanUrl(recordPath(id)), current === "html"],
    ["JSON", scanUrl(`${recordPath(id)}.json`), false],
    ["GraphQL", recordGraphqlUrl(id), current === "graphql"],
  ];
  const links = views.map(
    ([label, href, here]) => `<a href="${escapeHtml(href)}"${here ? ' aria-current="page"' : ""}>${label}</a>`,
  );
  return `<p>View: ${links.join(" | ")}</p>`;
}

const userOrNone = (ref: Ref | null) => (ref ? userLink(ref.id) : "none");

/** The record's M8 latest operation: its row link, action and tx; or the same-block statement. */
function latestOperationText(record: RecordDetail): string {
  const latest = latestOperation(record);
  if (latest.kind === "none") return "none";
  if (latest.kind === "ambiguous") return OPERATION_ORDER_NOT_INDEXED;
  const op = latest.operation;
  const id = op.id.toLowerCase();
  return `<a href="#op-${escapeHtml(id)}" translate="no">${shortValue(id)}</a>, ${enumValue(op.action)} in tx ${txLink(op.transactionHash)}`;
}

function attributionCell(op: RecordOperation): string {
  const corrects = op.correctsOperationId
    ? `, corrects <a href="#op-${escapeHtml(op.correctsOperationId.toLowerCase())}" translate="no">${shortValue(op.correctsOperationId.toLowerCase())}</a>`
    : "";
  return `<td>${enumValue(op.attributionMode)}<br>${enumValue(op.attributionSource)}${corrects}</td>`;
}

function operationRow(op: RecordOperation): string[] {
  const id = op.id.toLowerCase();
  return [
    `<th scope="row" id="op-${escapeHtml(id)}"><code translate="no">${shortValue(id)}</code></th>`,
    `<td>${enumValue(op.action)}</td>`,
    `<td>${escapeHtml(op.blockNumber)}</td>`,
    `<td>${timeElement(Number(op.timestamp), false)}</td>`,
    `<td>${txLink(op.transactionHash)}</td>`,
    `<td>${userLink(op.taggerUser.id)}</td>`,
    attributionCell(op),
    `<td>${escapeHtml(op.newTagCount)}</td>`,
    `<td>${escapeHtml(op.removedTagCount)}</td>`,
    `<td>${userLink(op.gasSponsorUser.id)}</td>`,
    `<td>${userOrNone(op.feeSponsorUser)}</td>`,
    `<td>${userOrNone(op.settlementPayer)}</td>`,
    `<td>${costValue(op.taggingFeeWei)}</td>`,
    `<td>${costValue(op.targetDataFeeWei)}</td>`,
    `<td>${costValue(op.totalFeeWei)}</td>`,
  ];
}

/** Whether the operations window holds the record's whole history. */
const historyComplete = (record: RecordDetail) =>
  record.operations.length > 0 && record.operations.length < RECORD_OPERATIONS_WINDOW;

function operationsSection(record: RecordDetail): string {
  const history = operationHistory(record);
  const complete = historyComplete(record);
  const caption = complete
    ? "Operations, latest first"
    : record.operations.length
      ? `Operations, latest first (first ${RECORD_OPERATIONS_WINDOW})`
      : "No operations";
  return [
    "<section>",
    "<h2>Operations</h2>",
    table({ columnSet: "operations", caption, rows: history.operations.map(operationRow) }),
    history.orderNotIndexed ? `<p>${OPERATION_ORDER_NOT_INDEXED}</p>` : "",
    "</section>",
  ]
    .filter(Boolean)
    .join("\n");
}

/** SPEC "Fees and cost": creation gas, then each fee summed over every operation. No grand total. */
function costSection(record: RecordDetail): string {
  const complete = historyComplete(record);
  const sum = (field: "taggingFeeWei" | "targetDataFeeWei" | "totalFeeWei") =>
    complete ? costValue(...record.operations.map((op) => op[field])) : "—";
  return `<section>
<h2>Cost</h2>
<dl>
<dt>Gas (creation)</dt><dd>${costValue(record.gasCostWei)}</dd>
<dt>Tagging fees (all operations)</dt><dd>${sum("taggingFeeWei")}</dd>
<dt>Target-data fees (all operations)</dt><dd>${sum("targetDataFeeWei")}</dd>
<dt>Protocol fees (all operations)</dt><dd>${sum("totalFeeWei")}</dd>
</dl>
<details>
<summary>What the cost figures mean</summary>
<dl>
<dt>Gas (creation)</dt><dd>gasCostWei: gas of the creation transaction, the only gas the subgraph records. There is no total of gas and fees.</dd>
<dt>Tagging fees (all operations)</dt><dd>The sum of operations[].taggingFeeWei, in wei, shown in ETH.</dd>
<dt>Target-data fees (all operations)</dt><dd>The sum of operations[].targetDataFeeWei, in wei, shown in ETH.</dd>
<dt>Protocol fees (all operations)</dt><dd>The sum of operations[].totalFeeWei (tagging fee plus target-data fee), in wei, shown in ETH.</dd>
</dl>
</details>
</section>`;
}

function targetSection(record: RecordDetail, display: ReturnType<typeof targetDisplay>): string {
  const t = record.target;
  const keywords = t.targetTypeKeywords?.length
    ? t.targetTypeKeywords.map((k) => `<code translate="no">${escapeHtml(k)}</code>`).join(", ")
    : "none";
  return `<section>
<h2>Target</h2>
<dl>
<dt>Id</dt><dd>${fullId(t.id)}</dd>
<dt>URI</dt><dd>${uriLabel(t.targetURI)}</dd>
<dt>Target type</dt><dd><code translate="no">${escapeHtml(t.targetType)}</code></dd>
<dt>Keywords</dt><dd>${keywords}</dd>
<dt>Target data observations</dt><dd>${display.lifetimeCount}</dd>
</dl>
</section>`;
}

/** The record's tags for a `<title>` or description (§5.5): each `metaText`, joined by `, `; `""` for none. */
function tagsText(record: RecordDetail): string {
  return record.tags.map((t) => metaText(t.displayVersion) || t.id).join(", ");
}

/** The record page's `<title>` (§5.5). A record with no tags names its target only. */
export function recordTitle(record: RecordDetail): string {
  const tags = tagsText(record);
  const target = metaText(record.target.targetURI) || record.target.id;
  return `Tagging record${tags ? `: ${tags}` : ""} on ${target} - Tagscan`;
}

/**
 * The record page's meta description (§5.5): fields of the page's field
 * list, as text. Tagger and Created come first; the channel name, the tags
 * and the target URI are user text and come last, the URI with no period
 * after it.
 */
export function recordDescription(record: RecordDetail): string {
  const channel = metaText(record.channel.name) || record.channel.id.toLowerCase();
  const target = metaText(record.target.targetURI);
  const facts = `Tagging record ${ON_ETS}. Tagger: ${record.taggerUser.id.toLowerCase()}. Created: ${timeText(Number(record.timestamp))}. Channel: ${channel}. Tags: ${tagsText(record) || "none"}.`;
  return target ? `${facts} Target: ${target}` : facts;
}

/** The record page's `<main>` content. */
export function recordMain(record: RecordDetail): string {
  const target = { ...record.target, targetDataObservations: mergeObservationWindows(record.target) };
  const display = targetDisplay(target);
  const tokenized = record.tags.some((t) => t.status === "TOKENIZED" && t.coinAddress);
  const selection = display.selected
    ? selectionBlock(
        { ...display, selected: display.selected },
        `${scanUrl(`/targets/${target.id}`)}#o-${display.selected.id.toLowerCase()}`,
      )
    : "";
  return [
    `<h1>Tagging record ${shortValue(record.id)}</h1>`,
    recordViewsLine(record.id, "html"),
    `<dl>
<dt>Id</dt><dd>${fullId(record.id)}</dd>
<dt>Record type</dt><dd>${bdi(record.recordType)}</dd>
<dt>Target</dt><dd><a href="${escapeHtml(scanUrl(`/targets/${target.id}`))}">${targetUriLabel(target)}</a></dd>
<dt>Tags</dt><dd>${tagList(record.tags)}</dd>
<dt>Tagger</dt><dd>${userLink(record.taggerUser.id)}</dd>
<dt>Channel</dt><dd>${channelLink(record.channel)}</dd>
<dt>Attribution mode</dt><dd>${enumValue(record.attributionMode)}</dd>
<dt>Created</dt><dd>${timeElement(Number(record.timestamp))}</dd>
<dt>Transaction</dt><dd>${txLink(record.txnHash)}</dd>
<dt>Gas paid by</dt><dd>${userOrNone(record.gasPaidBy)}</dd>
<dt>Latest operation</dt><dd>${latestOperationText(record)}</dd>
</dl>`,
    tokenized ? "<p>Highlighted tags are tokenized.</p>" : "",
    targetSection(record, display),
    selection,
    operationsSection(record),
    costSection(record),
  ]
    .filter(Boolean)
    .join("\n");
}

type Loaded = {
  record: RecordDetail;
  body: SubgraphBody;
  meta: IndexedMeta;
  validators: ReturnType<typeof validatorsFor>;
};

/**
 * Sends the declared record query. Returns a Response for every outcome
 * other than a record to render: 404 for a malformed or absent id, upstream
 * errors and `subgraph_behind`.
 */
async function load(id: string | null, format: ErrorFormat): Promise<Response | Loaded> {
  const describedBy = format === "json" && id ? { describedBy: recordGraphqlUrl(id) } : {};
  if (id === null) return errorResponse("not_found", { message: "A tagging record id is a decimal integer." }, format);
  const result = await fetchDeclared(DECLARED.query, { id });
  if (result.kind !== "ok") return upstreamErrorResponse(result, format, describedBy);
  const { body, meta } = result;
  if (isSubgraphBehind(meta, Date.now())) {
    const message = "The subgraph's indexed block trails the chain.";
    return errorResponse("subgraph_behind", { message, meta, ...describedBy }, format);
  }
  const record = body.data[DECLARED.field] as RecordDetail | null | undefined;
  if (record === null) {
    return errorResponse(
      "not_found",
      { message: `No tagging record ${id} on ${NETWORK.name}.`, meta, ...describedBy },
      format,
    );
  }
  if (!record || typeof record !== "object") return upstreamErrorResponse({ kind: "unavailable" }, format, describedBy);
  return { record, body, meta, validators: validatorsFor(meta) };
}

/**
 * GET `/records/<segment>`: the HTML page, or the JSON pass-through for
 * `<id>.json`, whose every response carries the CORS headers (§8.2).
 */
export async function recordView(request: Request, segment: string): Promise<Response> {
  const response = await recordResponse(request, segment);
  return isJsonSegment(segment) ? withCors(response) : response;
}

async function recordResponse(request: Request, segment: string): Promise<Response> {
  const format: ErrorFormat = isJsonSegment(segment) ? "json" : "html";
  const loaded = await load(parseRecordSegment(segment), format);
  if (loaded instanceof Response) return loaded;
  const { record, body, meta, validators } = loaded;
  if (format === "json") {
    const headers = {
      ...okHeaders(validators, CACHE_CONTROL.record),
      ...networkHeaders(meta),
      Link: describedByLink(recordGraphqlUrl(record.id)),
    };
    if (isNotModified(request.headers, validators)) return emptyResponse(304, headers);
    return jsonResponse(200, body, headers);
  }
  const headers = okHeaders(validators, CACHE_CONTROL.record);
  if (isNotModified(request.headers, validators)) return emptyResponse(304, headers);
  const html = renderPage({
    title: recordTitle(record),
    description: recordDescription(record),
    canonical: scanUrl(recordPath(record.id)),
    alternates: [
      `<link rel="alternate" type="application/json" href="${escapeHtml(scanUrl(`${recordPath(record.id)}.json`))}" title="Tagging record as JSON">`,
    ],
    current: { item: "activity", aria: "true" },
    meta,
    main: recordMain(record),
  });
  return htmlResponse(200, html, headers);
}

const GRAPHQL_ROBOTS = robotsHeaders("noindex, follow");

/** GET `/records/<id>/graphql`: the declared record query, its variables and curl (§8.3). */
export async function recordGraphqlView(request: Request, segment: string): Promise<Response> {
  const id = DECIMAL.test(segment) ? segment : null;
  const loaded = await load(id, "html");
  if (loaded instanceof Response) return loaded;
  const { record, meta, validators } = loaded;
  const headers = { ...okHeaders(validators, CACHE_CONTROL.record), ...GRAPHQL_ROBOTS };
  if (isNotModified(request.headers, validators)) return emptyResponse(304, headers);
  const html = renderPage({
    title: `Tagging record ${record.id} GraphQL query - Tagscan`,
    canonical: recordGraphqlUrl(record.id),
    current: { item: "activity", aria: "true" },
    meta,
    main: graphqlMain(meta, {
      heading: `Tagging record ${shortValue(record.id)}`,
      views: recordViewsLine(record.id, "graphql"),
      query: DECLARED.query,
      variables: { id: record.id },
      jsonUrl: scanUrl(`${recordPath(record.id)}.json`),
    }),
  });
  return htmlResponse(200, html, headers);
}

/** 405 for `/records/<segment>`: the JSON envelope, naming the GraphQL page, on `<id>.json`; HTML otherwise. */
export function recordMethodNotAllowed(segment: string): Response {
  const id = parseRecordSegment(segment);
  if (!isJsonSegment(segment)) return methodNotAllowed();
  return withCors(id ? methodNotAllowedJsonFor(recordGraphqlUrl(id))() : methodNotAllowedJson());
}

/** `OPTIONS /records/<segment>`: 204 to a CORS preflight of `<id>.json`; the 405 otherwise (§10). */
export function recordOptions(request: Request, segment: string): Response {
  if (!isJsonSegment(segment)) return methodNotAllowed();
  return corsOptions(request, () => recordMethodNotAllowed(segment));
}
