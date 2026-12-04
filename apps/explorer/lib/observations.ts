/**
 * Consumer-side selection over immutable target-data observations.
 *
 * THE DEFAULT SELECTION POLICY (AUTONOMOUS-TARGET-DATA-SPEC §11.3)
 * ----------------------------------------------------------------
 * A target has no canonical metadata: producers publish conflicting
 * observations and all of them are retained. Among the VALID observations
 * fetched for a target, Tagscan displays the first under this deterministic
 * ordering:
 *
 *   1. attributionRank descending — SELF ≡ IMPLICIT_SELF (2) > DELEGATED (1)
 *      > ASSERTED (0): stronger evidence of the producer's identity wins;
 *   2. block number descending — newest block wins;
 *   3. log index descending — ties cannot survive this step.
 *
 * Step 2 compares block numbers, not block timestamps: Base makes several
 * blocks a second, so a timestamp tie would otherwise fall through to log
 * index across different blocks. Block order refines timestamp order (a
 * later block never has an earlier timestamp), so this agrees with the
 * spec's timestamp ordering wherever timestamps differ.
 *
 * The policy is entirely consumer-side: the subgraph stores no winner, and
 * the selected observation is never canonical truth — only "shown by
 * default", labeled with its provenance (producer, channel, attribution
 * mode, time) wherever its values appear. MALFORMED and UNKNOWN
 * observations are never rendered as metadata but are surfaced by count and
 * inspectable raw.
 *
 * Window caveat: the subgraph orders a fetch window by a single field, so a
 * newest-by-block window alone is spam-evictable. lib/subgraph.ts defends
 * the selection by also fetching the newest VALID observations at each
 * attribution rank, by block number, and merging them
 * (mergeObservationWindows) before selection, so the policy winner is
 * present unless more than OBSERVATION_RANK_WINDOW VALID observations of the
 * winning rank share its block (within one block a window's order is by
 * observation id, not log index). Ordering and counts
 * shown on a surface still reflect only the fetched window, not every
 * lifetime observation.
 */

import type { ObservationDisplayData } from "./subgraph";
import { safeImageUrl } from "./url";

/**
 * Version of the default policy above. Any change to which observation
 * `selectObservation` picks (the VALID filter, `compareObservations`, or the
 * windows it runs on) is a new version: bump this and record the change in
 * docs/design/PLAIN-HTML.md §6. Version 1 is the ordering stated above.
 */
export const SELECTION_POLICY_VERSION = 1;

/** Human-readable statement of the default policy, for visible UI copy. */
export const SELECTION_POLICY_COPY =
  "Shown by default: strongest attribution, then newest block, then highest log index. No observation is canonical truth.";

/** Descending BigInt-ish compare for decimal-string subgraph fields. */
function cmpDesc(a: string, b: string): number {
  try {
    const x = BigInt(a);
    const y = BigInt(b);
    return x === y ? 0 : x > y ? -1 : 1;
  } catch {
    // Malformed numeric string (shouldn't happen) — fall back to length-aware
    // lexicographic compare so ordering stays deterministic.
    if (a.length !== b.length) return b.length - a.length;
    return b.localeCompare(a);
  }
}

/**
 * The default ordering: attributionRank desc, blockNumber desc, logIndex
 * desc. Deterministic — ties cannot survive the log-index step.
 */
export function compareObservations(a: ObservationDisplayData, b: ObservationDisplayData): number {
  if (a.attributionRank !== b.attributionRank) return b.attributionRank - a.attributionRank;
  const byBlock = cmpDesc(a.blockNumber, b.blockNumber);
  if (byBlock !== 0) return byBlock;
  return cmpDesc(a.logIndex, b.logIndex);
}

/** All observations in default-policy order (selected first). Pure; input untouched. */
export function orderObservations<T extends ObservationDisplayData>(observations: readonly T[]): T[] {
  return [...observations].sort(compareObservations);
}

/**
 * The observation the default policy displays: first VALID observation under
 * `compareObservations`. Null when the window holds no VALID observation.
 */
export function selectObservation<T extends ObservationDisplayData>(observations: readonly T[]): T | null {
  let best: T | null = null;
  for (const o of observations) {
    if (o.classification !== "VALID") continue;
    if (best === null || compareObservations(o, best) < 0) best = o;
  }
  return best;
}

function cleanText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** Per-classification counts over a fetched observation window. */
export interface ObservationCounts {
  valid: number;
  malformed: number;
  unknown: number;
}

export function countByClassification(observations: readonly ObservationDisplayData[]): ObservationCounts {
  const counts: ObservationCounts = { valid: 0, malformed: 0, unknown: 0 };
  for (const o of observations) {
    if (o.classification === "VALID") counts.valid += 1;
    else if (o.classification === "MALFORMED") counts.malformed += 1;
    else counts.unknown += 1;
  }
  return counts;
}

/**
 * View model every display surface consumes: the default-selected
 * observation's useful fields (cleaned, image already https-gated), plus the
 * counts a surface needs to say "1 of N observations shown".
 */
export interface TargetDisplay {
  targetURI: string;
  /** The default-policy pick, or null with zero VALID observations in the window. */
  selected: ObservationDisplayData | null;
  title: string | null;
  description: string | null;
  /** Selected observation's image, https-only (safeImageUrl); null otherwise. */
  image: string | null;
  /** Lifetime observation count from the subgraph (includes malformed/unknown). */
  lifetimeCount: number;
  /** How many observations the fetch window actually returned. */
  windowCount: number;
  counts: ObservationCounts;
}

export interface ObservedTargetLike {
  targetURI: string;
  targetDataObservationCount?: string | null;
  targetDataObservations?: readonly ObservationDisplayData[] | null;
}

/** Derive the display view-model for a target carrying an observation window. */
export function targetDisplay(target: ObservedTargetLike): TargetDisplay {
  const observations = target.targetDataObservations ?? [];
  const selected = selectObservation(observations);
  const lifetime = Number.parseInt(target.targetDataObservationCount ?? "0", 10);
  return {
    targetURI: target.targetURI,
    selected,
    title: cleanText(selected?.title),
    description: cleanText(selected?.description),
    image: safeImageUrl(selected?.image),
    lifetimeCount: Number.isNaN(lifetime) ? observations.length : lifetime,
    windowCount: observations.length,
    counts: countByClassification(observations),
  };
}

/**
 * Replace characters that can distort or spoof what a decoded payload appears
 * to say in an audit view with U+FFFD, keeping only \n and \t. Covers C0 and
 * C1 controls, zero-width characters, line/paragraph separators, and every
 * bidi control (LRE/RLE/LRO/RLO/PDF at U+202A–202E, LRM/RLM at U+200E–200F,
 * LRI/RLI/FSI/PDI at U+2066–2069) — an RLO could otherwise reverse the
 * displayed byte text. Implemented with numeric code-point checks so this
 * source file holds no literal invisible characters.
 */
function neutralizeDisplayHostile(s: string): string {
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    const hostile =
      cp <= 0x08 ||
      (cp >= 0x0b && cp <= 0x1f) || // C0 controls except \t and \n
      (cp >= 0x7f && cp <= 0x9f) || // DEL + C1 controls
      (cp >= 0x200b && cp <= 0x200f) || // zero-width + LRM/RLM
      (cp >= 0x2028 && cp <= 0x202e) || // line/para separators + bidi embeds/overrides
      (cp >= 0x2066 && cp <= 0x2069); // bidi isolates
    out += hostile ? "�" : ch;
  }
  return out;
}

/**
 * Plain-text UTF-8 preview of a hex-encoded payload for raw-byte inspection.
 * Decode only — the result is rendered as escaped text, never parsed,
 * link-ified, or executed (spec §11.4). Returns null when the hex is
 * unparseable; undecodable sequences surface as U+FFFD, and display-hostile
 * characters (controls, zero-width, bidi) are neutralized.
 */
export function decodeUtf8Preview(hex: string | null | undefined, maxBytes = 4096): string | null {
  if (!hex) return null;
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length === 0 || clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) return null;
  const byteLength = Math.min(clean.length / 2, maxBytes);
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i++) {
    bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  try {
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    return neutralizeDisplayHostile(decoded);
  } catch {
    return null;
  }
}

/** Byte length of a hex-encoded payload ("0x…"), or null when unparseable. */
export function hexByteLength(hex: string | null | undefined): number | null {
  if (!hex) return null;
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) return null;
  return clean.length / 2;
}
