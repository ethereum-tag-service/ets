/**
 * Tags (PLAIN-HTML.md §7, §8): the `/tags` list declaration, newest first
 * by creation time, and the tag page `/tags/<id>` with the tag's fields and
 * its tagging records (an M1 records table with cursor links).
 *
 * `/tags?filter=` is not served: like every parameter outside §4 it is
 * ignored and dropped from the canonical URL (PLAIN-HTML.md "Conflicts with
 * current routes"). The Status column and `<mark>` state tokenization.
 */

import { getTradingUrl } from "@/lib/formatters";
import type { TagStatus } from "@/lib/subgraph";
import { ACTIVITY, type ActivityRow } from "./activity";
import type { AtomEntry } from "./atom";
import { DECIMAL, type PageRequest, cursorQuery, listVariables, parsePageRequest, resolvePage } from "./cursor";
import { errorResponse, upstreamErrorResponse } from "./errors";
import { bdi, enumLabel, enumValue, escapeHtml, metaText, timeElement } from "./html";
import {
  CACHE_CONTROL,
  emptyResponse,
  htmlResponse,
  isNotModified,
  isSubgraphBehind,
  okHeaders,
  robotsHeaders,
  scanUrl,
  temporaryRedirect,
  validatorsFor,
} from "./http";
import { type TagRef, channelLink, contractLink, rowHeader, tagLink, txLink, userLink } from "./links";
import { pageHeadLinks, pageLinks, pageNav, table } from "./list";
import { type IndexedMeta, fetchDeclared } from "./meta";
import { NETWORK, ON_ETS } from "./network";
import { DECLARED_LISTS, TAG_QUERY } from "./queries";
import { renderPage } from "./shell";
import type { ListDefinition } from "./views";

/** A tag as `TAGS_QUERY` selects it (the fields this module reads). */
export interface TagRow extends TagRef {
  status: TagStatus;
  coinAddress: string | null;
  timestamp: string;
  mintedAt: string;
  creatorUser: { id: string };
  channel: { id: string; name: string };
  tagAppliedInTaggingRecord: string;
}

/** A tag as `TAG_QUERY` selects it. */
export interface TagDetail extends TagRow {
  machineName: string;
  minter: { id: string } | null;
  mintChannel: { id: string; name: string } | null;
  mintTxHash: string | null;
  tagRemovedFromTaggingRecord: string;
}

const isTokenized = (tag: { status: string }) => tag.status === "TOKENIZED";

/** P4 definitions of the `tags` columns. */
const TAG_COLUMNS = `<details>
<summary>What the columns mean</summary>
<dl>
<dt>Tag</dt><dd>The tag id. It opens the tag page.</dd>
<dt>Display version</dt><dd>The tag formatted for display.</dd>
<dt>Status</dt><dd>Registered: no TAG coin. Tokenized: a TAG coin is minted on Clanker.</dd>
<dt>Times applied</dt><dd>Times the tag was applied in a tagging record (tagAppliedInTaggingRecord). Removals are not subtracted.</dd>
<dt>Creator</dt><dd>The address credited with creating the tag.</dd>
<dt>Channel</dt><dd>The channel the tag was created through.</dd>
</dl>
</details>`;

function tagRows(rows: readonly TagRow[]): string[][] {
  return rows.map((t) => [
    rowHeader("/tags", t.id),
    `<td>${tagLink(t)}</td>`,
    `<td>${enumValue(t.status)}</td>`,
    `<td>${escapeHtml(t.tagAppliedInTaggingRecord)}</td>`,
    `<td>${userLink(t.creatorUser.id)}</td>`,
    `<td>${channelLink(t.channel)}</td>`,
    `<td>${timeElement(Number(t.timestamp), false)}</td>`,
  ]);
}

/**
 * The time a tag's tokenization was indexed, when its status is TOKENIZED
 * and `mintedAt` is set (the schema stores 0 until a mint).
 */
function tokenizedAt(tag: Pick<TagRow, "status" | "mintedAt">): number | null {
  const minted = Number(tag.mintedAt);
  return isTokenized(tag) && minted > 0 ? minted : null;
}

/** §8.4 tags entry: `updated` is `mintedAt` for a tokenized tag; `summary` states the status. */
export function tagEntry(t: TagRow): AtomEntry {
  const creator = t.creatorUser.id.toLowerCase();
  const coin = isTokenized(t) && t.coinAddress ? ` Coin ${t.coinAddress.toLowerCase()}.` : "";
  return {
    url: scanUrl(`/tags/${t.id}`),
    title: t.displayVersion,
    published: Number(t.timestamp),
    updated: tokenizedAt(t) ?? Number(t.timestamp),
    author: { name: creator, uri: scanUrl(`/users/${creator}`) },
    summary: `Status: ${enumLabel(t.status)}.${coin}`,
  };
}

export const TAGS: ListDefinition<TagRow> = {
  path: "/tags",
  nav: "tags",
  declared: DECLARED_LISTS.tags,
  noun: "Tags",
  heading: "Tags",
  intro: `<p>Newest first by creation time. Times are UTC.</p>\n<p>Highlighted tags are tokenized.</p>\n${TAG_COLUMNS}`,
  columnSet: "tags",
  caption: "Tags, newest first",
  emptyCaption: "No tags",
  dataset: {
    name: `ETS tags, ${NETWORK.name}`,
    description: `Tags registered with the Ethereum Tag Service on ${NETWORK.name} (chain ${NETWORK.chainId}), as indexed by the ETS subgraph: each tag's text, status, creator and channel.`,
  },
  feedTitle: `Tagscan tags, ${NETWORK.name}`,
  renderRows: tagRows,
  atomEntry: tagEntry,
};

/** §7 field list of the tag page; M5 Status and Coin, M4 Created and Tokenized. */
export function tagFields(tag: TagDetail): string {
  const fields: [string, string][] = [
    ["Id", escapeHtml(tag.id)],
    ["Display version", bdi(tag.displayVersion, ' translate="no"')],
    ["Machine name", bdi(tag.machineName, ' translate="no"')],
    ["Status", enumValue(tag.status)],
  ];
  if (isTokenized(tag) && tag.coinAddress) {
    fields.push(["Coin", contractLink(tag.coinAddress)]);
    const clanker = getTradingUrl(tag.coinAddress.toLowerCase());
    fields.push(["Clanker", `<a href="${escapeHtml(clanker)}" rel="external">Coin on Clanker</a>`]);
  }
  fields.push(
    ["Created", timeElement(Number(tag.timestamp))],
    ["Creator", userLink(tag.creatorUser.id)],
    ["Channel", channelLink(tag.channel)],
  );
  const minted = tokenizedAt(tag);
  if (minted !== null) fields.push(["Tokenized", timeElement(minted)]);
  if (tag.minter) fields.push(["Minter", userLink(tag.minter.id)]);
  if (tag.mintChannel) fields.push(["Mint channel", channelLink(tag.mintChannel)]);
  if (tag.mintTxHash) fields.push(["Mint tx", txLink(tag.mintTxHash)]);
  fields.push(
    ["Times applied", escapeHtml(tag.tagAppliedInTaggingRecord)],
    ["Times removed", escapeHtml(tag.tagRemovedFromTaggingRecord)],
  );
  return `<dl>\n${fields.map(([dt, dd]) => `<dt>${dt}</dt><dd>${dd}</dd>`).join("\n")}\n</dl>`;
}

interface TagPage {
  tag: TagDetail;
  records: readonly ActivityRow[];
  page: PageRequest;
  meta: IndexedMeta;
  links: ReturnType<typeof pageLinks>;
}

/** The tag page: h1, the field list, then the tag's tagging records (§7). */
export function renderTagPage({ tag, records, page, meta, links }: TagPage): string {
  const path = `/tags/${tag.id}`;
  const display = metaText(tag.displayVersion);
  return renderPage({
    title: `Tag ${display || tag.id} - Tagscan`,
    // §5.5: status and count first; the display version is user text and comes last.
    description: `Tag ${ON_ETS}. Status: ${enumLabel(tag.status)}. Times applied: ${tag.tagAppliedInTaggingRecord}.${display ? ` Display version: ${display}` : ""}`,
    canonical: page.kind === "after" ? undefined : `${scanUrl(path)}${cursorQuery(page)}`,
    head: pageHeadLinks(links),
    current: { item: "tags", aria: "true" },
    meta,
    main: [
      `<h1>Tag ${bdi(tag.displayVersion, ' translate="no"')}</h1>`,
      tagFields(tag),
      "<h2>Tagging records</h2>",
      "<p>Newest first by creation time. Times are UTC.</p>\n<p>Highlighted tags are tokenized.</p>",
      table({
        columnSet: "records",
        caption: records.length ? "Tagging records with this tag, newest first" : "No records",
        rows: ACTIVITY.renderRows(records),
      }),
      pageNav(links),
    ]
      .filter(Boolean)
      .join("\n"),
  });
}

const NOT_FOUND = `No tag with this id on ${NETWORK.name}.`;

/**
 * GET /tags/<id>: one subgraph request (`TAG_QUERY`). A malformed id is a
 * 404 with no subgraph read; an absent tag is a 404 naming the indexed
 * block. Records page by cursor as a list does (§8.5), scoped to the tag.
 */
export async function tagPageView(request: Request, id: string): Promise<Response> {
  if (!DECIMAL.test(id)) return errorResponse("not_found", { message: NOT_FOUND });
  const page = parsePageRequest(new URL(request.url).searchParams, "decimal");
  if (!page) {
    return errorResponse("invalid_cursor", {
      message: "The cursor is malformed, or the request gives more than one of before and after.",
    });
  }
  const variables = { id, ...listVariables(page, "timestamp", { tags_: { id } }) };
  const result = await fetchDeclared(TAG_QUERY, variables);
  if (result.kind !== "ok") return upstreamErrorResponse(result);
  const { body, meta } = result;
  if (isSubgraphBehind(meta, Date.now())) {
    return errorResponse("subgraph_behind", { message: "The subgraph's indexed block trails the chain.", meta });
  }
  const tag = body.data.tag as TagDetail | null | undefined;
  const rows = body.data.taggingRecords;
  if (tag === null) return errorResponse("not_found", { message: NOT_FOUND, meta });
  if (!tag || !Array.isArray(rows)) return upstreamErrorResponse({ kind: "unavailable" });

  const resolved = resolvePage(page, rows as ActivityRow[], "timestamp");
  if (resolved.kind === "redirect") return temporaryRedirect(`/tags/${id}`);
  const links = pageLinks(`/tags/${id}`, resolved.cursors);
  const validators = validatorsFor(meta);
  const headers = {
    ...okHeaders(validators, CACHE_CONTROL.entity),
    ...(page.kind === "after" ? robotsHeaders("noindex, follow") : {}),
  };
  if (isNotModified(request.headers, validators)) return emptyResponse(304, headers);
  return htmlResponse(200, renderTagPage({ tag, records: resolved.rows, page, meta, links }), headers);
}
