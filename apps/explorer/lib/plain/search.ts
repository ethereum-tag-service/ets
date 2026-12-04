/**
 * Server-side search (PLAIN-HTML.md P6, §4, §10): `/search?q=…` with no
 * JavaScript. Matching is `findMatches` in `lib/search.ts`, the same rules
 * the live nav search uses; this module parses `q`, decides the response
 * and renders the results page.
 */

import { type MatchBasis, type MatchResult, type SearchMatch, matchPath } from "@/lib/search";
import { bdi, escapeHtml, shortValue } from "./html";
import { scanUrl } from "./http";
import { channelLink, tagLink, userLink } from "./links";
import type { IndexedMeta } from "./meta";
import { renderPage } from "./shell";
import { targetUriLabel } from "./target";

/** Longest accepted `q`, in characters after trimming. */
export const SEARCH_MAX_LENGTH = 512;

/** Matches fetched per kind (tags, channels, targets…) for the results list. */
export const SEARCH_LIMIT = 10;

/** §4 robots for `/search?q=…`. */
export const SEARCH_ROBOTS = "noindex, follow";

export type ParsedQuery = { kind: "ok"; q: string } | { kind: "invalid"; message: string };

/**
 * Reads `q` from the raw query string so that bad percent-encoding is
 * caught rather than silently replaced. Every other parameter is ignored
 * (§4). `+` is a space, as an HTML form GET encodes it.
 */
export function parseSearchQuery(url: URL): ParsedQuery {
  const values: string[] = [];
  for (const pair of url.search.replace(/^\?/, "").split("&")) {
    const eq = pair.indexOf("=");
    const name = eq === -1 ? pair : pair.slice(0, eq);
    if (name !== "q") continue;
    try {
      values.push(decodeURIComponent(eq === -1 ? "" : pair.slice(eq + 1).replace(/\+/g, " ")));
    } catch {
      return { kind: "invalid", message: "q is not valid percent-encoded UTF-8." };
    }
  }
  if (values.length === 0) return { kind: "invalid", message: "No q parameter." };
  if (values.length > 1) return { kind: "invalid", message: "q is given more than once." };
  const q = values[0].trim();
  if (!q) return { kind: "invalid", message: "q is empty." };
  // C0, DEL and C1, checked after trimming.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point.
  if (/[\u0000-\u001f\u007f-\u009f]/.test(q)) return { kind: "invalid", message: "q contains a control character." };
  if ([...q].length > SEARCH_MAX_LENGTH) {
    return { kind: "invalid", message: `q is longer than ${SEARCH_MAX_LENGTH} characters.` };
  }
  return { kind: "ok", q };
}

/**
 * A redirect only when the hits prove one distinct entity: exactly one
 * match and no source that may hold more.
 */
export function redirectTarget(result: MatchResult): string | null {
  if (result.matches.length !== 1 || result.truncated) return null;
  return scanUrl(matchPath(result.matches[0]));
}

/**
 * The Matches value. Complete: the count. Otherwise a `<data value="M+">`
 * (M or more) with the number shown: "more than N" when more distinct
 * matches were found than are listed, "at least N" when a source held
 * further hits that were not read.
 */
export function matchesValue(result: MatchResult): string {
  const n = result.matches.length;
  if (!result.truncated) return String(n);
  if (result.moreThanShown) return `<data value="${n + 1}+">more than ${n}</data> (first ${n} shown)`;
  return `<data value="${n}+">at least ${n}</data> (${n} shown)`;
}

const BASIS_TEXT: Record<MatchBasis, string> = {
  id: "Id",
  address: "Address",
  "uri-exact": "Target URI, exact",
  "uri-substring": "Target URI, substring",
  name: "Channel or tag name",
  fulltext: "Fulltext",
};

function matchItem(match: SearchMatch): string {
  const href = escapeHtml(scanUrl(matchPath(match)));
  switch (match.kind) {
    case "tag":
      return `Tag ${tagLink(match)}`;
    case "record":
      return `Record <a href="${href}" translate="no">${shortValue(match.id)}</a>`;
    case "target":
      return `Target <a href="${href}">${targetUriLabel(match)}</a>`;
    case "channel":
      return `Channel ${channelLink(match)}`;
    case "user":
      return `User ${userLink(match.id)}`;
  }
}

/** The match rules, stated on every results page (P4). */
export const MATCH_RULES = `<details>
<summary>How search matches</summary>
<dl>
<dt>Query</dt><dd>The q parameter, trimmed, then 1 to ${SEARCH_MAX_LENGTH} characters with no control character (U+0000 to U+001F, U+007F to U+009F). Other parameters are ignored. A missing, empty, repeated, too long or badly encoded q, or one with a control character, answers 400 invalid_input.</dd>
<dt>Id</dt><dd>Digits only: every tag, tagging record and target with that id. The nav search on the scanner's other pages sends digits to the tag page without this check.</dd>
<dt>Address</dt><dd>0x and 40 hex digits, any case: the channel and the user at that address.</dd>
<dt>Target URI, exact</dt><dd>Text with a URI scheme, or a host with an optional path: targets whose URI equals q.</dd>
<dt>Target URI, substring</dt><dd>When no URI equals q: targets whose URI contains q, ignoring case. A host with no URI match goes on to the name rule.</dd>
<dt>Channel or tag name</dt><dd>Channels whose name equals q, ignoring case, among the 100 channels with the most tagging records; tags whose machine name equals q in lowercase. A leading # is ignored.</dd>
<dt>Fulltext</dt><dd>When no name matches: the subgraph's full-text indexes targetDataObservationSearch (target-data titles and descriptions) and targetSearch (target URIs), both Postgres English text search. Tagscan sends the runs of letters and numbers in q, at most 8, joined by &amp;, so a target matches only when every run is a whole token of the index. The index decides how a URI splits into tokens: a host such as warpcast.com is one token, so warpcast alone matches no URI.</dd>
<dt>Result</dt><dd>The first rule with a match decides. ${SEARCH_LIMIT + 1} hits are read per source. One match answers 303 with its page in Location, unless a source returned ${SEARCH_LIMIT + 1} hits. Otherwise the matches are listed here, ${SEARCH_LIMIT} at most per kind, and Matches states when more exist. No match answers 200 with "No match."</dd>
</dl>
</details>`;

/** The 200 results page: what was searched, which rule matched, and the matches as links. */
export function renderSearchResults(q: string, result: MatchResult, meta: IndexedMeta): string {
  const facts = [
    `<dt>Query</dt><dd><code translate="no">${bdi(q)}</code></dd>`,
    result.basis ? `<dt>Matched by</dt><dd>${BASIS_TEXT[result.basis]}</dd>` : "",
    `<dt>Matches</dt><dd>${matchesValue(result)}</dd>`,
  ]
    .filter(Boolean)
    .join("\n");
  const list = result.matches.length
    ? `<ul>\n${result.matches.map((m) => `<li>${matchItem(m)}</li>`).join("\n")}\n</ul>`
    : "<p>No match.</p>";
  return renderPage({
    title: "Search - Tagscan",
    meta,
    main: `<h1>Search</h1>
<dl>
${facts}
</dl>
${list}
${MATCH_RULES}`,
  });
}
