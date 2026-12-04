/**
 * Concepts (`/docs/concepts`, `/docs/concepts/<term>`) as headings,
 * paragraphs and `dl`. The text is the glossary in `lib/copy.ts`, the same
 * source the live concept pages and `GlossaryTerm` read; nothing is copied.
 *
 * Protocol terms, market terms and Tagscan's own terms and policies are kept
 * apart (PLAIN-HTML.md §1.6): each term has one scope (`TERM_SCOPES`), and
 * Tagscan's consumer policies are stated in their own section, from the
 * constant the scanner applies.
 */

import { type TermEntry, type TermSlug, getTerm, listTerms } from "@/lib/copy";
import { SELECTION_POLICY_COPY, SELECTION_POLICY_VERSION } from "@/lib/observations";
import { escapeHtml } from "./html";
import { scanUrl } from "./http";
import type { IndexedMeta } from "./meta";
import { renderPage } from "./shell";

/**
 * - `protocol`: something the ETS contracts record or the subgraph indexes as a protocol fact;
 * - `market`: about the TAG coin market, not recorded by ETS;
 * - `etscan`: computed or chosen by Tagscan.
 */
export type TermScope = "protocol" | "market" | "etscan";

/**
 * Each term's scope, decided from its own `lib/copy.ts` text (quoted):
 *
 * | Term | Scope | Copy text |
 * |---|---|---|
 * | tagging-record | protocol | "the onchain citation that says who tagged which target" |
 * | tag | protocol | "the canonical onchain registry entry for a hashtag string" |
 * | target | protocol | "The protocol stores the target URI" |
 * | channel | protocol | "The protocol records the channel" |
 * | tagger | protocol | "Tagscan shows the tagger as a protocol fact" |
 * | attribution-mode | protocol | "The protocol records the mode" |
 * | tokenized | protocol | "a registered tag has an attached ERC-20 TAG coin address" |
 * | registered | protocol | "the tag string exists in the ETS tag registry" |
 * | tag-coin | protocol | "deployed through the protocol's Clanker integration" |
 * | sponsor-roles | protocol | "who paid each part of a tagging request" |
 * | operation | protocol | "a recorded create, append, replace, or remove action" |
 * | provenance | protocol | "the audit trail for who tagged what, how, where, when, and who paid" |
 * | onchain | protocol | "recorded by the ETS contracts on Base, not only inferred by Tagscan" |
 * | settlement-payer | protocol | "ETS keeps that role separate from gas sponsor and fee sponsor" |
 * | tagging-revenue | protocol | "Cumulative ETS protocol fees collected from tagging records" |
 * | record-type | protocol | "A required string each tagging record carries" |
 * | target-data-observation | protocol | "An immutable onchain assertion a producer published about a target" |
 * | volume | market | "Volume belongs to the TAG coin market, not to tag usage count" |
 * | pool | market | "market infrastructure around the coin, not the tag registry entry itself" |
 * | trading-revenue | market | "Cumulative LP fees from TAG coin swaps"; "Trade prices and volumes themselves are not indexed by ETS" |
 * | channel-earnings | market | "its CHANNEL-role slice (currently 20%) of LP fees on coins of tags published through it" |
 * | record-cost | etscan | "Cost sums amounts measured at different points"; "this is not a single-operation total" |
 * | target-kind | etscan | "An explorer-derived classification"; "Not a protocol field" |
 * | tag-trading-revenue | etscan | "Tagscan sums those fees per tag from ClankerLpLocker's ClaimedRewards events" |
 */
export const TERM_SCOPES: Record<TermSlug, TermScope> = {
  "tagging-record": "protocol",
  tag: "protocol",
  target: "protocol",
  channel: "protocol",
  tagger: "protocol",
  "attribution-mode": "protocol",
  tokenized: "protocol",
  registered: "protocol",
  "tag-coin": "protocol",
  "sponsor-roles": "protocol",
  operation: "protocol",
  provenance: "protocol",
  onchain: "protocol",
  "settlement-payer": "protocol",
  "tagging-revenue": "protocol",
  "record-type": "protocol",
  "target-data-observation": "protocol",
  volume: "market",
  pool: "market",
  "trading-revenue": "market",
  "channel-earnings": "market",
  "record-cost": "etscan",
  "target-kind": "etscan",
  "tag-trading-revenue": "etscan",
};

/** Section heading on the index, and the Scope value on a term page. */
export const SCOPE_LABELS: Record<TermScope, { section: string; scope: string }> = {
  protocol: { section: "Protocol terms", scope: "Protocol term" },
  market: { section: "Market terms", scope: "Market term. Not recorded by ETS." },
  etscan: { section: "Tagscan terms", scope: "Tagscan term. Computed or chosen by Tagscan, not a protocol field." },
};

const SCOPE_ORDER: readonly TermScope[] = ["protocol", "market", "etscan"];

export interface ConsumerPolicy {
  id: string;
  name: string;
  statement: string;
  /** The policy's version, when it has one (`SELECTION_POLICY_VERSION`). */
  version?: number;
  /** Where the policy is implemented and specified: document title and repo path. */
  sources: ReadonlyArray<readonly [title: string, path: string]>;
  /** Terms whose values the policy decides how Tagscan shows. */
  terms: readonly TermSlug[];
}

/** Tagscan's consumer policies. The statement is the copy the scanner shows beside a selection. */
export const CONSUMER_POLICIES: readonly ConsumerPolicy[] = [
  {
    id: "observation-selection",
    name: "Observation selection",
    statement: SELECTION_POLICY_COPY,
    version: SELECTION_POLICY_VERSION,
    sources: [
      ["Tagscan observation selection", "apps/explorer/lib/observations.ts"],
      ["Autonomous target data spec, §11.3", "docs/architecture/AUTONOMOUS-TARGET-DATA-SPEC.md"],
    ],
    terms: ["target", "target-data-observation"],
  },
];

export function conceptPath(slug: TermSlug): string {
  return `/docs/concepts/${slug}`;
}

/** The glossary entry for a path segment, or null for an unknown term. */
export function conceptTerm(slug: string): TermEntry | null {
  return getTerm(slug);
}

function termLink(term: TermEntry): string {
  return `<a href="${escapeHtml(scanUrl(conceptPath(term.slug)))}">${escapeHtml(term.label)}</a>`;
}

function termList(terms: readonly TermEntry[]): string {
  return `<dl>\n${terms.map((t) => `<dt>${termLink(t)}</dt><dd>${escapeHtml(t.short)}</dd>`).join("\n")}\n</dl>`;
}

/** Sources are named as text (title and repo path); see `SOURCE_REPO` in `http.ts`. */
function policyList(policies: readonly ConsumerPolicy[]): string {
  const items = policies.map((policy) => {
    const sources = policy.sources
      .map(([title, path]) => `${escapeHtml(title)}: <code translate="no">${escapeHtml(path)}</code>`)
      .join("; ");
    const version = policy.version === undefined ? "" : `\n<dd>Policy version ${policy.version}</dd>`;
    return `<dt id="${escapeHtml(policy.id)}">${escapeHtml(policy.name)}</dt><dd>${escapeHtml(policy.statement)}</dd>${version}\n<dd>Source: ${sources}</dd>`;
  });
  return `<dl>\n${items.join("\n")}\n</dl>`;
}

/** The index's opening paragraph and its meta description. Authored text with no HTML metacharacter but `'`. */
const CONCEPTS_INTRO =
  "Terms Tagscan uses. Protocol terms describe what ETS records. Market terms describe the TAG coin market, which ETS does not record. Tagscan terms and policies are Tagscan's own and are not protocol facts.";

export function renderConceptsIndex(meta: IndexedMeta | null): string {
  const terms = listTerms();
  const sections = SCOPE_ORDER.map(
    (scope) =>
      `<h2>${SCOPE_LABELS[scope].section}</h2>\n${termList(terms.filter((t) => TERM_SCOPES[t.slug] === scope))}`,
  );
  return renderPage({
    title: "Concepts - Tagscan",
    description: CONCEPTS_INTRO,
    canonical: scanUrl("/docs/concepts"),
    current: { item: "concepts", aria: "page" },
    meta,
    main: `<h1>Concepts</h1>
<p>${CONCEPTS_INTRO}</p>
${sections.join("\n")}
<h2>Tagscan policies</h2>
${policyList(CONSUMER_POLICIES)}`,
  });
}

export function renderConceptPage(term: TermEntry, meta: IndexedMeta | null): string {
  const related = (term.related ?? []).map(getTerm).filter((t): t is TermEntry => t !== null);
  const policies = CONSUMER_POLICIES.filter((p) => p.terms.includes(term.slug));
  const relatedLines = related.length
    ? `\n<dt>Related terms</dt>\n${related.map((t) => `<dd>${termLink(t)}</dd>`).join("\n")}`
    : "";
  const policySection = policies.length ? `\n<h2>Tagscan policy</h2>\n${policyList(policies)}` : "";
  return renderPage({
    title: `${term.label} - Concepts - Tagscan`,
    description: term.short,
    canonical: scanUrl(conceptPath(term.slug)),
    current: { item: "concepts", aria: "true" },
    meta,
    main: `<h1>${escapeHtml(term.label)}</h1>
<p>${escapeHtml(term.short)}</p>
<h2>Definition</h2>
<p>${escapeHtml(term.long)}</p>
<dl>
<dt>Scope</dt><dd>${SCOPE_LABELS[TERM_SCOPES[term.slug]].scope}</dd>${relatedLines}
</dl>${policySection}
<p><a href="${escapeHtml(scanUrl("/docs/concepts"))}">All concepts</a></p>`,
  });
}
