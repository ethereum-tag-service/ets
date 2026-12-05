/**
 * Relationship links (PLAIN-HTML.md M2) and tag links (M5). Every entity
 * reference is an anchor to its canonical Tagscan URL; transactions and
 * contracts link to BaseScan through `lib/explorerUrl.ts`; repository
 * sources link to GitHub through `sourceUrl`.
 */

import { BASESCAN_ADDR, BASESCAN_TX } from "@/lib/explorerUrl";
import { bdi, escapeHtml, shortValue, uriText } from "./html";
import { SOURCE_REPO, scanUrl, sourceUrl } from "./http";

/** M2: one markup for an address shown as a link (tagger, creator, owner, sponsor, submitter). */
export function userLink(address: string): string {
  const id = address.toLowerCase();
  return `<a href="${escapeHtml(scanUrl(`/users/${id}`))}"><code translate="no">${shortValue(id)}</code></a>`;
}

/** M2 channel link: its name, else its shortened address (M1) in the M2 address markup. */
export function channelLink(channel: { id: string; name?: string | null }): string {
  const id = channel.id.toLowerCase();
  const href = escapeHtml(scanUrl(`/channels/${id}`));
  const name = channel.name?.trim();
  if (!name) return `<a href="${href}"><code translate="no">${shortValue(id)}</code></a>`;
  return `<a href="${href}" translate="no">${bdi(channel.name as string)}</a>`;
}

/** M1 first column: the entity id as `<th scope="row">`, linking its canonical URL. */
export function rowHeader(path: string, id: string): string {
  return `<th scope="row"><a href="${escapeHtml(scanUrl(`${path}/${id}`))}" translate="no">${shortValue(id)}</a></th>`;
}

/** M2 transaction link to BaseScan, shortened with its full hash in `<data>`. */
export function txLink(hash: string): string {
  const h = hash.toLowerCase();
  return `<a href="${escapeHtml(BASESCAN_TX + h)}" rel="external">${shortValue(h)}</a>`;
}

/** M2 contract link to BaseScan, the address in full (no `<data>`, M3). */
export function contractLink(address: string): string {
  const a = address.toLowerCase();
  return `<a href="${escapeHtml(BASESCAN_ADDR + a)}" rel="external"><code translate="no">${escapeHtml(a)}</code></a>`;
}

/** The source repository as a link, its URL as the text with P2 `<wbr>`s. */
export function sourceRepoLink(): string {
  return `<a href="${escapeHtml(SOURCE_REPO)}" rel="external"><code translate="no">${uriText(SOURCE_REPO)}</code></a>`;
}

/** A repo path as a link to that file (or folder, `tree`) on GitHub, the path as the text with P2 `<wbr>`s. */
export function sourceLink(path: string, kind: "blob" | "tree" = "blob"): string {
  return `<a href="${escapeHtml(sourceUrl(path, kind))}" rel="external"><code translate="no">${uriText(path)}</code></a>`;
}

export interface TagRef {
  id: string;
  displayVersion: string;
  status?: string | null;
  coinAddress?: string | null;
}

/**
 * M5: tag link; a tokenized tag is wrapped in `<mark>` and `<data value="<coinAddress>">`.
 * A blank `displayVersion` shows the tag id (M3), so the link never has empty text.
 */
export function tagLink(tag: TagRef): string {
  const label = tag.displayVersion?.trim() ? bdi(tag.displayVersion) : shortValue(tag.id);
  const link = `<a href="${escapeHtml(scanUrl(`/tags/${tag.id}`))}" translate="no">${label}</a>`;
  if (tag.status !== "TOKENIZED" || !tag.coinAddress) return link;
  return `<mark><data value="${escapeHtml(tag.coinAddress.toLowerCase())}">${link}</data></mark>`;
}

/** M5 tags cell content: every tag, separated by `, `; an empty set states `none` (M8). */
export function tagList(tags: readonly TagRef[]): string {
  return tags.length ? tags.map(tagLink).join(", ") : "none";
}
