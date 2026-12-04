import { fetchChannels, findTargetsByUri, query, searchTargetsFulltext } from "./subgraph";

export type SearchResolution = { href: string } | { error: string };

/**
 * Sanitize free text into The Graph's fulltext (tsquery-style) syntax:
 * tokenize on runs of non-alphanumeric characters ("launch-day" → "launch &
 * day") so untrusted input can't inject query syntax or break the request.
 * Returns null when nothing searchable remains.
 */
export function fulltextExpression(raw: string): string | null {
  const words = raw
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 8);
  if (words.length === 0) return null;
  return words.join(" & ");
}

/** Scheme-shaped input ("https://…", "ipfs:…", CAIP ids): definitely a URI. */
export function hasUriScheme(q: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(q) || /^[a-z][a-z0-9+.-]*:[^\s]/i.test(q);
}

/** Bare host or host/path input ("example.com", "example.com/a/b"): try targetURI lookup first. */
export function looksLikeBareHost(q: string): boolean {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(q);
}

/** A sequential decimal id: tag, tagging record or target. */
export function isDecimalId(q: string): boolean {
  return /^\d+$/.test(q);
}

export function isAddress(q: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(q);
}

/** One entity a query matched, with what its link needs. */
export type SearchMatch =
  | { kind: "tag"; id: string; displayVersion: string; status: string | null; coinAddress: string | null }
  | { kind: "record"; id: string }
  | { kind: "target"; id: string; targetURI: string }
  | { kind: "channel"; id: string; name: string | null }
  | { kind: "user"; id: string };

/** The rule that produced the matches (the search page documents each one). */
export type MatchBasis = "id" | "address" | "uri-exact" | "uri-substring" | "name" | "fulltext";

export interface MatchResult {
  basis: MatchBasis | null;
  /** Distinct matches, at most `limit` per kind; non-empty when `basis` is set. */
  matches: SearchMatch[];
  /** A source returned more hits than were read, or `moreThanShown`: further matches may exist. */
  truncated: boolean;
  /** More distinct matches were found than `matches` holds. */
  moreThanShown: boolean;
}

export interface FindOptions {
  /** Matches kept per kind. */
  limit: number;
  /**
   * true (the plain `/search` route): every source of the deciding rule is
   * read, `limit + 1` hits each, so truncation is detected. false (the nav):
   * each rule stops at its first hit, one hit per source, with the request
   * sequence the nav has always made.
   */
  exhaustive: boolean;
}

/** Hits from one subgraph source; `full` when it returned more than `limit`, so more may exist. */
interface Source {
  matches: SearchMatch[];
  full: boolean;
}

/** Site-relative path of a match's entity page (`/tags/1`, `/channels/0x…`). */
export function matchPath(match: SearchMatch): string {
  const segment = { tag: "tags", record: "records", target: "targets", channel: "channels", user: "users" }[match.kind];
  return `/${segment}/${match.id}`;
}

const NONE: MatchResult = { basis: null, matches: [], truncated: false, moreThanShown: false };

/** Dedupes by kind and id, keeps `limit` per kind, and states what was left out. */
function collect(basis: MatchBasis, sources: Source[], limit: number): MatchResult {
  const seen = new Set<string>();
  const perKind = new Map<string, number>();
  const matches: SearchMatch[] = [];
  let moreThanShown = false;
  for (const match of sources.flatMap((s) => s.matches)) {
    const key = `${match.kind}:${match.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const n = perKind.get(match.kind) ?? 0;
    perKind.set(match.kind, n + 1);
    if (n < limit) matches.push(match);
    else moreThanShown = true;
  }
  if (!matches.length) return NONE;
  return { basis, matches, truncated: moreThanShown || sources.some((s) => s.full), moreThanShown };
}

function source(matches: SearchMatch[], limit: number): Source {
  return { matches, full: matches.length > limit };
}

const TAG_FIELDS = "id displayVersion status coinAddress";

type TagHit = { id: string; displayVersion: string; status: string | null; coinAddress: string | null };

function tagMatch(tag: TagHit): SearchMatch {
  return { kind: "tag", ...tag };
}

/** Every tag, tagging record and target whose id is `id`. */
async function idMatches(id: string): Promise<SearchMatch[]> {
  const res = await query<{
    tag: TagHit | null;
    taggingRecord: { id: string } | null;
    target: { id: string; targetURI: string } | null;
  }>(
    `query ResolveId($id: ID!) { tag(id: $id) { ${TAG_FIELDS} } taggingRecord(id: $id) { id } target(id: $id) { id targetURI } }`,
    { id },
  );
  const matches: SearchMatch[] = [];
  if (res.tag) matches.push(tagMatch(res.tag));
  if (res.taggingRecord) matches.push({ kind: "record", id: res.taggingRecord.id });
  if (res.target) matches.push({ kind: "target", ...res.target });
  return matches;
}

/** The channel, then the user, at a lowercase address. */
async function addressMatches(a: string): Promise<SearchMatch[]> {
  const res = await query<{ channel: { id: string; name: string | null } | null; user: { id: string } | null }>(
    "query Resolve($a: ID!) { channel(id: $a) { id name } user(id: $a) { id } }",
    { a },
  );
  const matches: SearchMatch[] = [];
  if (res.channel) matches.push({ kind: "channel", ...res.channel });
  if (res.user) matches.push({ kind: "user", id: res.user.id });
  return matches;
}

/** Targets whose URI equals `q`, else whose URI contains it ignoring case. One request. */
async function uriMatches(q: string, limit: number, fetchSize: number): Promise<MatchResult> {
  const { exact, partial } = await findTargetsByUri(q, fetchSize);
  const toMatch = (t: { id: string; targetURI: string }): SearchMatch => ({ kind: "target", ...t });
  if (exact.length) return collect("uri-exact", [source(exact.map(toMatch), limit)], limit);
  if (partial.length) return collect("uri-substring", [source(partial.map(toMatch), limit)], limit);
  return NONE;
}

/** Channels whose name equals `name` (lowercased, `#` stripped), case-insensitively. */
async function channelsByName(name: string): Promise<SearchMatch[]> {
  // TODO: This only scans the default first 100 channels (fetchChannels()'s
  // page size), so a channel ranked outside the top 100 by tagging activity
  // won't resolve by name. The subgraph auto-generates `name` (case-sensitive
  // exact) and `name_contains_nocase` (substring) filters but no
  // case-insensitive *exact-equality* filter, so a direct name-keyed query
  // can't preserve the current case-insensitive exact-match semantics without
  // risking substring false-positives. Revisit once channel names are stored
  // normalized (lowercased) in the subgraph, then query by `name` directly.
  const channels = await fetchChannels();
  return channels
    .filter((c) => c.name.toLowerCase() === name)
    .map((c): SearchMatch => ({ kind: "channel", id: c.id, name: c.name }));
}

async function tagsByMachineName(name: string, fetchSize: number): Promise<SearchMatch[]> {
  const res = await query<{ tags: TagHit[] }>(
    `query ResolveTag($n: String!, $first: Int!) { tags(where: { machineName: $n }, first: $first) { ${TAG_FIELDS} } }`,
    { n: name, first: fetchSize },
  );
  return res.tags.map(tagMatch);
}

/**
 * Fulltext over observation display text (title/description) and target
 * URIs: distinct targets, observation hits first. Observation hits carry
 * provenance context on the target page; search never promotes a hit to
 * canonical truth, it just routes there.
 */
async function textMatches(q: string, limit: number, fetchSize: number): Promise<MatchResult> {
  const text = fulltextExpression(q);
  if (!text) return NONE;
  const { observations, targets } = await searchTargetsFulltext(text, fetchSize);
  const toMatch = (t: { id: string; targetURI: string }): SearchMatch => ({
    kind: "target",
    id: t.id,
    targetURI: t.targetURI,
  });
  const byObservation = source(
    observations.map((o) => toMatch(o.target)),
    limit,
  );
  return collect("fulltext", [byObservation, source(targets.map(toMatch), limit)], limit);
}

/**
 * Matches for a trimmed, non-empty query under the first rule that yields
 * one. Rules in order:
 * - decimal id      → every tag, tagging record and target with that id
 * - 0x…40 hex       → the channel and the user at that address
 * - URI-shaped text → targets by targetURI (exact, else substring); bare
 *                     hosts ("example.com") fall through to the name rule
 * - free text       → channels by name and tags by machineName, else
 *                     fulltext over target-data observation titles and
 *                     descriptions and target URIs (the launch search
 *                     contract: indexed metadata only, no bespoke service).
 * Throws when a subgraph request fails.
 */
export async function findMatches(q: string, { limit, exhaustive }: FindOptions): Promise<MatchResult> {
  const fetchSize = exhaustive ? limit + 1 : 1;
  if (isDecimalId(q)) return collect("id", [source(await idMatches(q), limit)], limit);
  if (isAddress(q)) return collect("address", [source(await addressMatches(q.toLowerCase()), limit)], limit);
  if (hasUriScheme(q)) return uriMatches(q, limit, fetchSize);
  if (looksLikeBareHost(q)) {
    // A dotted name like "vitalik.eth" may still be a channel, tag, or
    // observation-text match.
    const byUri = await uriMatches(q, limit, fetchSize);
    if (byUri.basis) return byUri;
  }

  const name = q.replace(/^#/, "").toLowerCase();
  const channels = await channelsByName(name);
  // The nav stops at a channel; the plain route also reads tags, since a
  // channel and a tag sharing a name are two matches.
  if (channels.length && !exhaustive) return collect("name", [source(channels, limit)], limit);
  const tags = await tagsByMachineName(name, fetchSize);
  // `full: false`: the channel source is the whole top-100 list, read in one
  // request, so nothing within it is left unread. Channels outside the top
  // 100 are not searched (above), so "complete" in Matches means complete
  // within that stated limit (MATCH_RULES, PLAIN-HTML.md P6).
  const byName = collect("name", [{ matches: channels, full: false }, source(tags, limit)], limit);
  if (byName.basis) return byName;

  return textMatches(q, limit, fetchSize);
}

const SEARCH_FAILED = "Search failed — check the subgraph connection.";

/**
 * Client-side search resolver for the Tagscan nav: routes a raw query to the
 * first match `findMatches` finds. A numeric query goes to the tag page
 * without touching the subgraph.
 */
export async function resolveSearch(raw: string): Promise<SearchResolution> {
  const q = raw.trim();
  if (!q) return { error: "Enter a tag ID, address, channel name, target URI, or target-data text." };

  // Tag ID (sequential numeric)
  if (isDecimalId(q)) return { href: `/tags/${q}` };

  let result: MatchResult;
  try {
    result = await findMatches(q, { limit: 1, exhaustive: false });
  } catch {
    return { error: SEARCH_FAILED };
  }
  const first = result.matches[0];
  if (first) return { href: matchPath(first) };
  if (isAddress(q)) return { error: `No channel or user found for ${q.slice(0, 10)}…` };
  if (hasUriScheme(q)) return { error: "No target indexed for that URI." };
  return { error: `No match for "${q}".` };
}
