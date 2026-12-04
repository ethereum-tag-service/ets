/**
 * Target label and selection line (PLAIN-HTML.md M6, §6), the target details
 * popover (P5) and target-data descriptions with visible provenance (M7).
 *
 * Selection is `lib/observations.ts` `targetDisplay` over the merged
 * observation window (`mergeObservationWindows` in `lib/subgraph.ts`); this
 * module only renders it.
 */

import { BASESCAN_TX, targetExternalLink } from "@/lib/explorerUrl";
import { SELECTION_POLICY_COPY, type TargetDisplay, targetDisplay } from "@/lib/observations";
import type { ObservationDisplayData } from "@/lib/subgraph";
import { bdi, enumValue, escapeHtml, shortValue, timeElement, uriText } from "./html";
import { scanUrl } from "./http";
import { txLink, userLink } from "./links";

/** A target with its merged observation window, as `lib/subgraph.ts` returns it. */
export interface PlainTarget {
  id: string;
  targetURI: string;
  targetDataObservationCount?: string | null;
  targetDataObservations?: readonly ObservationDisplayData[] | null;
}

/** The full target URI as P1 text with P2 breaks, marked as a literal protocol string (P3). */
export function uriLabel(uri: string): string {
  return `<bdi dir="auto" translate="no">${uriText(uri)}</bdi>`;
}

/** M6 `<small>` line: the selected title is Tagscan's selection, with its §11.3 provenance. */
export function selectionLine(selected: ObservationDisplayData): string {
  return `<small>Tagscan's selection, submitted by ${userLink(selected.tagger)}, ${enumValue(selected.attributionMode)}, observed ${timeElement(Number(selected.timestamp))}</small>`;
}

/** Popover id for a target (P5). */
export function popoverId(targetId: string): string {
  return `t-${targetId}`;
}

/** P5: the details popover. Convenience only; everything in it is on the target page. */
export function targetPopover(target: PlainTarget): string {
  const id = escapeHtml(popoverId(target.id));
  const external = targetExternalLink(target);
  const uri = external
    ? `<a href="${escapeHtml(external)}" rel="external nofollow" translate="no"><bdi dir="auto">${uriText(target.targetURI)}</bdi></a>`
    : uriLabel(target.targetURI);
  const count = targetDisplay({ ...target, targetDataObservations: target.targetDataObservations ?? [] }).lifetimeCount;
  return `<div popover id="${id}">
<dl>
<dt>URI</dt><dd>${uri}</dd>
<dt>Target data observations</dt><dd>${count}</dd>
</dl>
<p><a href="${escapeHtml(scanUrl(`/targets/${target.id}`))}">Open target page</a></p>
<button type="button" popovertarget="${id}" popovertargetaction="hide">Close</button>
</div>`;
}

/**
 * A target page link's text when no title is shown: the full URI (P1, P2,
 * P3); a blank URI shows the target id (M3), so the link never has empty text.
 */
export function targetUriLabel(target: { id: string; targetURI: string }): string {
  if (!target.targetURI?.trim()) return `<bdi dir="auto" translate="no">${shortValue(target.id)}</bdi>`;
  return uriLabel(target.targetURI);
}

/** §6 label link to the target page: the selected title as `<cite>`, else the full URI. */
export function targetLabelLink(target: PlainTarget, display: Pick<TargetDisplay, "title" | "selected">): string {
  const href = escapeHtml(scanUrl(`/targets/${target.id}`));
  const titled = display.title !== null && display.selected !== null;
  const label = titled ? `<cite>${bdi(display.title as string)}</cite>` : targetUriLabel(target);
  return `<a href="${href}">${label}</a>`;
}

/**
 * §6 target label: the link to the target page (selected title as `<cite>`,
 * else the full URI), then, when a title is shown, `<br>` and the M6
 * selection line.
 */
export function targetLabel(target: PlainTarget): string {
  const display = targetDisplay({ ...target, targetDataObservations: target.targetDataObservations ?? [] });
  const link = targetLabelLink(target, display);
  if (display.title === null || display.selected === null) return link;
  return `${link}<br>\n${selectionLine(display.selected)}`;
}

/**
 * M6 target cell: the label link (selected title as `<cite>`, else the full
 * URI), the selection line when a title is shown, then the P5 button on every
 * row. `popovers` holds the targets whose popover this page has already
 * emitted: a repeated target's button reuses the first popover.
 */
export function targetCell(target: PlainTarget, popovers: Set<string>): string {
  const lines = [`<td>${targetLabel(target)}<br>`];
  const button = `<button type="button" popovertarget="${escapeHtml(popoverId(target.id))}">details</button>`;
  if (popovers.has(target.id)) {
    lines.push(`${button}</td>`);
  } else {
    popovers.add(target.id);
    lines.push(button, `${targetPopover(target)}</td>`);
  }
  return lines.join("\n");
}

/**
 * M7: one observation's description as a `blockquote` citing its
 * transaction, followed by the visible link to the same transaction.
 */
export function provenanceQuote(description: string, transactionHash: string): string {
  const tx = transactionHash.toLowerCase();
  return `<blockquote cite="${escapeHtml(BASESCAN_TX + tx)}">
<p>${bdi(description)}</p>
</blockquote>
<p>${sourceTxLine(tx)}</p>`;
}

/** The visible provenance text: `Submitted in tx <link>`. */
export function sourceTxLine(transactionHash: string): string {
  return `Submitted in tx ${txLink(transactionHash)}`;
}

/**
 * §6 selection block for a target's selected observation, with its §11.3
 * provenance. Title and Description are left out when blank. `observationHref`
 * is the observation row's URL: `#o-<id>` on the target page, the target
 * page's URL with that fragment elsewhere.
 */
export function selectionBlock(
  display: Pick<TargetDisplay, "title" | "description"> & { selected: ObservationDisplayData },
  observationHref: string,
): string {
  const o = display.selected;
  const rows = [
    display.title ? `<dt>Title</dt><dd><cite>${bdi(display.title)}</cite></dd>` : "",
    display.description
      ? `<dt>Description</dt><dd>\n${provenanceQuote(display.description, o.transactionHash)}\n</dd>`
      : "",
    `<dt>Submitted by</dt><dd>${userLink(o.tagger)}</dd>`,
    `<dt>Attribution mode</dt><dd>${enumValue(o.attributionMode)}</dd>`,
    `<dt>Observed</dt><dd>${timeElement(Number(o.timestamp))}</dd>`,
    `<dt>Observation</dt><dd><a href="${escapeHtml(observationHref)}">${shortValue(o.id.toLowerCase())}</a></dd>`,
  ].filter(Boolean);
  return `<section>
<h2>Tagscan's selection</h2>
<p>${escapeHtml(SELECTION_POLICY_COPY)}</p>
<dl>
${rows.join("\n")}
</dl>
</section>`;
}
