/**
 * The home page `/` (`ets-o1lk.10`): the protocol totals from the subgraph's
 * `Platform` entity as a `<dl>`, each linking to its list, then the latest
 * tagging records as the `/activity` records table. One subgraph request
 * (`HOME_QUERY`). Under the h1, one paragraph says what ETS is and what
 * Tagscan shows (`ets-zpdc.6`). Home and Activity stay separate pages (`ets-o1lk.16`).
 */

import { ACTIVITY, ACTIVITY_INTRO, type ActivityRow } from "./activity";
import { errorResponse, upstreamErrorResponse } from "./errors";
import { escapeHtml } from "./html";
import { htmlResponse, isNotModified, isSubgraphBehind, notModified, okHeaders, scanUrl, validatorsFor } from "./http";
import { table } from "./list";
import { type IndexedMeta, fetchDeclared } from "./meta";
import { NETWORK } from "./network";
import { DECLARED_HOME } from "./queries";
import { renderPage } from "./shell";

/** `Platform` as `HOME_QUERY` selects it: BigInt counters, as decimal strings. */
export interface PlatformTotals {
  taggingRecordCount: string;
  tagCount: string;
  taggerCount: string;
  channelCountActive: string;
}

/**
 * Each total: its label, the list it links to, its `Platform` field and
 * what that field counts, in schema terms (`apps/data-api/schema.graphql`
 * and the mappings that write it).
 */
const TOTALS: [string, string, keyof PlatformTotals, string][] = [
  ["Tagging records", "/activity", "taggingRecordCount", "Tagging records created on ETS."],
  ["Tags", "/tags", "tagCount", "Tags created on ETS."],
  [
    "Taggers",
    "/users",
    "taggerCount",
    "Tagger addresses, each counted once. The Users list holds every address the subgraph indexes as a user; taggers are those with the Tagger role.",
  ],
  // The events behind this counter are named in PLAIN-HTML.md §8.6 "Home"; the page states it in plain words.
  [
    "Active channels",
    "/channels",
    "channelCountActive",
    "A counter, not a count of the Channels list: plus 1 when a channel is added, minus 1 when the protocol locks a channel, plus 1 when the protocol unlocks it. A channel added twice counts twice. A channel paused by its owner still counts. The Channels list includes locked channels.",
  ],
];

/** What ETS is and what Tagscan shows, as text: the home page's orientation and its meta description. */
export const HOME_ORIENTATION = `The Ethereum Tag Service (ETS) is an onchain registry of tags and tagging records: who tagged which target, with which tags, through which channel. Tagscan shows what the ETS subgraph has indexed on ${NETWORK.name}.`;

/** The orientation paragraph under the h1: `HOME_ORIENTATION`, then where the terms and the protocol are described. */
export function orientation(): string {
  return `<p>${escapeHtml(HOME_ORIENTATION)} <a href="${escapeHtml(scanUrl("/docs/concepts"))}">Concepts</a> defines the terms. <a href="https://ets.xyz" rel="external">ets.xyz</a> describes the protocol.</p>`;
}

/** The totals `<dl>`, each label linking its list, then P4 definitions naming each `Platform` field. */
export function totalsList(platform: PlatformTotals | null): string {
  if (!platform) return "<p>No protocol totals indexed.</p>";
  const items = TOTALS.map(
    ([label, path, field]) =>
      `<dt><a href="${escapeHtml(scanUrl(path))}">${label}</a></dt><dd>${escapeHtml(platform[field])}</dd>`,
  );
  const definitions = TOTALS.map(
    ([label, , field, text]) => `<dt>${label}</dt><dd><code translate="no">Platform.${field}</code>. ${text}</dd>`,
  );
  return `<dl>
${items.join("\n")}
</dl>
<details>
<summary>What the totals mean</summary>
<dl>
${definitions.join("\n")}
</dl>
</details>`;
}

export function renderHome(
  meta: IndexedMeta,
  platform: PlatformTotals | null,
  records: readonly ActivityRow[],
): string {
  return renderPage({
    title: `Tagscan: the explorer for Ethereum Tag Service, ${NETWORK.name}`,
    description: HOME_ORIENTATION,
    canonical: scanUrl("/"),
    current: { item: "home", aria: "page" },
    meta,
    main: [
      "<h1>Tagscan</h1>",
      orientation(),
      "<h2>Protocol totals</h2>",
      totalsList(platform),
      "<h2>Latest tagging records</h2>",
      ACTIVITY_INTRO,
      ACTIVITY.columnDefinitions,
      table({
        columnSet: "records",
        caption: records.length ? ACTIVITY.caption : ACTIVITY.emptyCaption,
        rows: ACTIVITY.renderRows(records),
      }),
      `<p><a href="${escapeHtml(scanUrl("/activity"))}">View all activity</a></p>`,
    ]
      .filter(Boolean)
      .join("\n"),
  });
}

/** GET `/`: one subgraph request; errors per §10, validators from `_meta`. */
export async function homeView(request: Request): Promise<Response> {
  const result = await fetchDeclared(DECLARED_HOME.query, DECLARED_HOME.variables);
  if (result.kind !== "ok") return upstreamErrorResponse(result);
  const { body, meta } = result;
  if (isSubgraphBehind(meta, Date.now())) {
    return errorResponse("subgraph_behind", { message: "The subgraph's indexed block trails the chain.", meta });
  }
  const platform = body.data.platform as PlatformTotals | null | undefined;
  const records = body.data.taggingRecords;
  if (platform === undefined || !Array.isArray(records)) return upstreamErrorResponse({ kind: "unavailable" });
  const validators = validatorsFor(meta);
  if (isNotModified(request.headers, validators)) return notModified(validators);
  return htmlResponse(200, renderHome(meta, platform, records as ActivityRow[]), okHeaders(validators));
}
