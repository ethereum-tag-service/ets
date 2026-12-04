/**
 * Target classification for the activity feed's "what" facet.
 *
 * ETS targets are URIs — there is no on-chain target *type*. We infer a coarse
 * visual kind from the URI shape plus whether the displayed target-data
 * observation carries an image, and that kind drives the shape grammar in the
 * feed (round person / squircle venue / sharp target):
 *
 *   - "account" → a diamond frame. The target *is* an address/ENS — a different
 *      kind of thing than content, so it gets the angular, non-content shape.
 *   - "media"   → a solid square frame holding the preview image (NFT art / og:image).
 *   - "link"    → a dashed square frame with a globe glyph (a bare link, no preview).
 *
 * The "link" default is safe: anything we can't classify degrades to a framed
 * link and still reads correctly. Type detection only ever adds detail.
 */

export type TargetKind = "account" | "media" | "link";

const BARE_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
// CAIP-10 account, e.g. eip155:8453:0x…
const CAIP10_ACCOUNT = /^eip155:\d+:0x[0-9a-fA-F]{40}$/i;
const ENS_NAME = /^[a-z0-9-]+\.eth$/i;
// CAIP-19 asset id, e.g. eip155:8453/erc721:0x…/42
const NFT_ASSET = /\/erc(721|1155):/i;

export function targetKind(target: { targetURI?: string | null; image?: string | null }): TargetKind {
  const uri = (target.targetURI ?? "").trim();
  if (BARE_ADDRESS.test(uri) || CAIP10_ACCOUNT.test(uri) || ENS_NAME.test(uri)) return "account";
  if (NFT_ASSET.test(uri) || target.image) return "media";
  return "link";
}

// The subgraph's URI classifier writes "UNKNOWN" (targetType default and
// keyword fallback) when it has nothing to say. That is an absence, not a fact.
function isUnknown(value: string): boolean {
  return value.trim().toLowerCase() === "unknown";
}

/**
 * Lowercased subgraph target type for display, or "" when the classifier
 * produced nothing (empty or "UNKNOWN", any case).
 */
export function targetTypeLabel(targetType?: string | null): string {
  const t = (targetType ?? "").trim();
  return t && !isUnknown(t) ? t.toLowerCase() : "";
}

/**
 * Subgraph target-type keywords worth showing: blanks and "UNKNOWN" entries
 * dropped. An empty result means the Keywords row is omitted.
 */
export function targetTypeKeywords(keywords?: string[] | null): string[] {
  return (keywords ?? []).filter((k) => k.trim() !== "" && !isUnknown(k));
}

/**
 * Hostname for a URL target — the citation's "publisher" line (e.g. "opensea.io").
 * Returns "" for non-URL targets (accounts) or anything unparseable.
 */
export function targetHost(uri?: string | null): string {
  if (!uri) return "";
  try {
    return new URL(uri).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * Short glyph for an account-target diamond: the first two address chars, or the
 * first letter of an ENS name. Purely a visual stub — accounts-as-targets are rare.
 */
export function accountMonogram(uri?: string | null): string {
  const s = (uri ?? "").trim();
  const caip = s.match(/0x([0-9a-fA-F]{2})/);
  if (caip) return caip[1].toUpperCase();
  const ens = s.match(/^([a-z0-9])/i);
  return ens ? ens[1].toUpperCase() : "0x";
}
