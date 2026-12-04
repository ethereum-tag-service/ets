/**
 * The activity list's declaration (PLAIN-HTML.md §8): tagging records,
 * newest first by creation time, on the generic views of `ets-o1lk.4`, with
 * the Activity page's intro and column definitions (`ets-o1lk.5`).
 */

import { targetExternalLink } from "@/lib/explorerUrl";
import { SELECTION_POLICY_COPY } from "@/lib/observations";
import { type ObservationDisplayData, type ObservationRankWindows, mergeObservationWindows } from "@/lib/subgraph";
import type { AtomEntry } from "./atom";
import { timeElement } from "./html";
import { scanUrl } from "./http";
import { type TagRef, channelLink, rowHeader, tagList, userLink } from "./links";
import { columnDefinitions } from "./list";
import { NETWORK } from "./network";
import { DECLARED_LISTS } from "./queries";
import {
  OPERATION_ORDER_NOT_INDEXED,
  type PlainOperation,
  latestOperation,
  recordCost,
  recordLine,
  typeCell,
} from "./record";
import { targetCell } from "./target";
import type { ListDefinition } from "./views";

/** A tagging record as `ACTIVITY_QUERY` selects it, observation windows unmerged. */
export interface ActivityRow {
  id: string;
  txnHash: string;
  recordType: string;
  timestamp: string;
  gasCostWei: string | null;
  totalFeeWei: string | null;
  lastOperationId: string | null;
  tags: TagRef[];
  target: {
    id: string;
    targetURI: string;
    targetDataObservationCount: string;
    targetDataObservations: ObservationDisplayData[];
  } & ObservationRankWindows;
  taggerUser: { id: string };
  channel: { id: string; name: string };
  operations: (PlainOperation & { timestamp: string })[];
}

function activityRows(rows: readonly ActivityRow[]): string[][] {
  const popovers = new Set<string>();
  return rows.map((r) => {
    const target = { ...r.target, targetDataObservations: mergeObservationWindows(r.target) };
    return [
      rowHeader("/records", r.id),
      typeCell(r),
      targetCell(target, popovers),
      `<td>${tagList(r.tags)}</td>`,
      `<td>${userLink(r.taggerUser.id)}</td>`,
      `<td>${channelLink(r.channel)}</td>`,
      `<td>${timeElement(Number(r.timestamp), false)}</td>`,
      `<td>${recordCost(r)}</td>`,
    ];
  });
}

/**
 * §8.4 activity entry. `updated` is the latest operation's time (M8); when
 * operations share the newest block their order is unknown but their time
 * is not, so it is that block's time.
 */
export function activityEntry(r: ActivityRow): AtomEntry {
  const latest = latestOperation(r);
  const tagger = r.taggerUser.id.toLowerCase();
  let updated = Number(r.timestamp);
  let summary: string | undefined;
  if (latest.kind === "found") {
    const op = r.operations.find((o) => o.id === latest.operation.id);
    if (op) updated = Number(op.timestamp);
    summary = `Latest operation: ${latest.operation.action} in tx ${latest.operation.transactionHash.toLowerCase()}.`;
  } else if (latest.kind === "ambiguous") {
    updated = Math.max(...r.operations.map((o) => Number(o.timestamp)));
    summary = OPERATION_ORDER_NOT_INDEXED;
  }
  return {
    url: scanUrl(`/records/${r.id}`),
    title: recordLine(r),
    published: Number(r.timestamp),
    updated,
    author: { name: tagger, uri: scanUrl(`/users/${tagger}`) },
    related: targetExternalLink(r.target),
    categories: r.tags.map((t) => t.displayVersion),
    summary,
  };
}

/** §8.1 intro: what a row is, the order statement, and the M5 `<mark>` statement. One paragraph. */
export const ACTIVITY_INTRO =
  "<p>Each row is one tagging record: who tagged which target, with which tags, through which channel. Newest first by creation time. Times are UTC. Highlighted tags are tokenized.</p>";

/**
 * P4 definitions of the `records` columns. Record, Target and Cost are the
 * catalog's text; Target names the §6 policy from `SELECTION_POLICY_COPY`.
 */
export const ACTIVITY_COLUMNS = columnDefinitions("records", {
  Record: "One tagging record. The id opens its full history.",
  Type: "The record type set by the tagger or channel, such as bookmark. When the record's latest operation is a Remove, the cell adds it with its transaction; the record persists.",
  Target: `What was tagged: the target-data title Tagscan selected, else the URI. Selection: ${SELECTION_POLICY_COPY.replace(/^Shown by default: /, "")}`,
  Tags: "The tags the record holds after its latest operation, none when a Remove left no tag. Highlighted tags are tokenized.",
  Tagger: "The address that tagged.",
  Channel: "The channel that facilitated the record: its name, else its address.",
  "Created (UTC)": "Block time of the transaction that created the record.",
  Cost: "Gas plus ETS protocol fees: gasCostWei + totalFeeWei, summed in wei and shown in ETH.",
});

export const ACTIVITY: ListDefinition<ActivityRow> = {
  path: "/activity",
  nav: "activity",
  declared: DECLARED_LISTS.activity,
  noun: "Tagging records",
  heading: "Activity",
  intro: ACTIVITY_INTRO,
  columnSet: "records",
  columnDefinitions: ACTIVITY_COLUMNS,
  caption: "Tagging records, newest first",
  emptyCaption: "No records",
  dataset: {
    name: `ETS tagging records, ${NETWORK.name}`,
    description: `Tagging records from the Ethereum Tag Service on ${NETWORK.name} (chain ${NETWORK.chainId}), as indexed by the ETS subgraph: who tagged which target, with which tags, through which channel.`,
  },
  feedTitle: `Tagscan tagging records, ${NETWORK.name}`,
  renderRows: activityRows,
  atomEntry: activityEntry,
};
