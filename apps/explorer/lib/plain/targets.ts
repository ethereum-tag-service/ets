/**
 * The targets list's declaration (PLAIN-HTML.md §8, `ets-o1lk.8`): targets,
 * newest first by creation time, each labeled by the §6 rule.
 */

import { targetExternalLink } from "@/lib/explorerUrl";
import { SELECTION_POLICY_COPY, SELECTION_POLICY_VERSION } from "@/lib/observations";
import { type ObservationDisplayData, type ObservationRankWindows, mergeObservationWindows } from "@/lib/subgraph";
import type { AtomEntry } from "./atom";
import { escapeHtml, timeElement } from "./html";
import { scanUrl } from "./http";
import { rowHeader } from "./links";
import { NETWORK } from "./network";
import { DECLARED_LISTS } from "./queries";
import { targetLabel } from "./target";
import type { ListDefinition } from "./views";

/** A target as `TARGETS_QUERY` selects it, observation windows unmerged. */
export interface TargetsRow extends ObservationRankWindows {
  id: string;
  targetURI: string;
  targetType: string;
  created: string;
  taggingRecordCount: string;
  targetDataObservationCount: string;
  targetDataObservations: ObservationDisplayData[];
  /** The newest tagging record citing the target (0 or 1 entries). */
  latestRecord: { id: string; timestamp: string }[];
}

/** The §6 rule 4 policy statement, named and versioned, for column definitions and the target page. */
export const SELECTION_POLICY_LINE = `Tagscan's selection, policy version ${SELECTION_POLICY_VERSION}. ${SELECTION_POLICY_COPY}`;

/** P4 column definitions. The Title or URI entry names the selection policy (§6 rule 4). */
export const TARGETS_COLUMNS = `<details>
<summary>What the columns mean</summary>
<dl>
<dt>Target</dt><dd>One target: the URI tagging records cite. The id opens its page.</dd>
<dt>Title or URI</dt><dd>The target-data title Tagscan selected, else the URI. ${escapeHtml(SELECTION_POLICY_LINE)}</dd>
<dt>Records</dt><dd>Tagging records that cite the target, counted over its lifetime.</dd>
<dt>Observations</dt><dd>Target-data observations indexed for the target, of every classification.</dd>
<dt>Created</dt><dd>When the target was created onchain.</dd>
<dt>Latest record</dt><dd>When the newest tagging record citing the target was created.</dd>
</dl>
</details>`;

/** The latest-record cell: the record's creation time, linking the record; `none` without one. */
function latestRecordCell(row: TargetsRow): string {
  const latest = row.latestRecord[0];
  if (!latest) return "<td>none</td>";
  const href = escapeHtml(scanUrl(`/records/${latest.id}`));
  return `<td><a href="${href}">${timeElement(Number(latest.timestamp), false)}</a></td>`;
}

function targetsRows(rows: readonly TargetsRow[]): string[][] {
  return rows.map((r) => {
    const target = { ...r, targetDataObservations: mergeObservationWindows(r) };
    return [
      rowHeader("/targets", r.id),
      `<td>${targetLabel(target)}</td>`,
      `<td>${escapeHtml(r.taggingRecordCount)}</td>`,
      `<td>${escapeHtml(r.targetDataObservationCount)}</td>`,
      `<td>${timeElement(Number(r.created), false)}</td>`,
      latestRecordCell(r),
    ];
  });
}

/** §8.4 targets entry: the URI as title, `Target.created` as both times (no change field). */
export function targetsEntry(r: TargetsRow): AtomEntry {
  return {
    url: scanUrl(`/targets/${r.id}`),
    title: r.targetURI,
    published: Number(r.created),
    updated: Number(r.created),
    related: targetExternalLink(r),
  };
}

export const TARGETS: ListDefinition<TargetsRow> = {
  path: "/targets",
  nav: "targets",
  declared: DECLARED_LISTS.targets,
  noun: "Targets",
  heading: "Targets",
  intro: `<p>Newest first by creation time. Times are UTC.</p>\n${TARGETS_COLUMNS}`,
  columnSet: "targets",
  caption: "Targets, newest first",
  emptyCaption: "No targets",
  dataset: {
    name: `ETS targets, ${NETWORK.name}`,
    description: `Targets tagged through the Ethereum Tag Service on ${NETWORK.name} (chain ${NETWORK.chainId}), as indexed by the ETS subgraph: each target's URI, its tagging-record count and its target-data observations.`,
  },
  feedTitle: `Tagscan targets, ${NETWORK.name}`,
  renderRows: targetsRows,
  atomEntry: targetsEntry,
};
