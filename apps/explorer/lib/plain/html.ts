/**
 * String rendering for plain-HTML routes (ADR-003). Pages are HTML strings
 * built from these helpers; nothing here runs in the browser and no page
 * ships a script other than `application/ld+json` and the shell's GA4
 * snippet (`analyticsHead` in `shell.ts`).
 *
 * This module holds the primitives (escaping, M3, M4, P1, P2) and the
 * document wrapper. The catalog patterns built on them live beside it.
 */

import { truncMid } from "@/lib/formatters";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapes text for element content and double-quoted attribute values. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** RFC 3339 UTC with `Z`, seconds precision (PLAIN-HTML.md §5.2). */
export function rfc3339(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** M4 time text: `YYYY-MM-DD HH:MM UTC`, or without the zone in a `(UTC)` column. */
export function timeText(unixSeconds: number, withZone = true): string {
  const iso = rfc3339(unixSeconds);
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}${withZone ? " UTC" : ""}`;
}

/** M4: `<time datetime>` with text `YYYY-MM-DD HH:MM UTC`; drop the zone in a `(UTC)` column. */
export function timeElement(unixSeconds: number, withZone = true): string {
  return `<time datetime="${rfc3339(unixSeconds)}">${timeText(unixSeconds, withZone)}</time>`;
}

/**
 * M3: a shortened value (first 6 and last 4 characters around `…`) with its
 * canonical form in `<data value>`. A value short enough to show in full is
 * shown as escaped text with no `<data>`.
 */
export function shortValue(value: string): string {
  const short = truncMid(value, 6, 4);
  if (short === value) return escapeHtml(value);
  return `<data value="${escapeHtml(value)}">${escapeHtml(short)}</data>`;
}

/** An enum's visible label as text: the schema value in sentence case (`IMPLICIT_SELF` reads `Implicit self`). */
export function enumLabel(value: string): string {
  const words = value.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** M3 enum label: `<data value="REMOVE">Remove</data>`, the schema value in sentence case. */
export function enumValue(value: string): string {
  return `<data value="${escapeHtml(value)}">${escapeHtml(enumLabel(value))}</data>`;
}

/** M3 enum labels separated by `, `; an empty set states `none`. */
export function enumList(values: readonly string[]): string {
  return values.length ? values.map(enumValue).join(", ") : "none";
}

/** M3 boolean: `<data value="true">Yes</data>`; a null field is not indexed. */
export function booleanValue(value: boolean | null | undefined): string {
  if (value == null) return "Not indexed";
  return `<data value="${value}">${value ? "Yes" : "No"}</data>`;
}

/** P1: user- or channel-supplied text, escaped and isolated. */
export function bdi(text: string, attributes = ""): string {
  return `<bdi dir="auto"${attributes}>${escapeHtml(text)}</bdi>`;
}

const WBR_AFTER = new Set(["/", "?", "&", "="]);

/** P2: displayed URI text with `<wbr>` after each `/`, `?`, `&`, `=`. Never for an href or a value. */
export function uriText(uri: string): string {
  let out = "";
  for (const ch of uri) out += WBR_AFTER.has(ch) ? `${escapeHtml(ch)}<wbr>` : escapeHtml(ch);
  return out;
}

/** The longest run `endpointText` and `wrappingText` leave unbroken; a longer one overflows 390px with the stylesheet blocked (§9). */
const ENDPOINT_RUN = 25;

/** Characters as a reader counts them, so a `<wbr>` never splits a surrogate pair or parts a base from its combining marks. */
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** One run of text, escaped; a run longer than `ENDPOINT_RUN` gets a `<wbr>` every 16 characters. */
function breakRun(run: string): string {
  if (run.length <= ENDPOINT_RUN) return escapeHtml(run);
  const characters = Array.from(GRAPHEMES.segment(run), (part) => part.segment);
  if (characters.length <= ENDPOINT_RUN) return escapeHtml(run);
  const parts: string[] = [];
  for (let i = 0; i < characters.length; i += 16) parts.push(escapeHtml(characters.slice(i, i + 16).join("")));
  return parts.join("<wbr>");
}

/**
 * A URL that may hold a long run, as displayed text: P2 `<wbr>`s, plus one
 * every 16 characters inside a longer run. The gateway URL ends in the
 * 46-character deployment id, which P2 alone leaves unbroken; a channel
 * owner's URL can be one unbroken run.
 */
export function endpointText(uri: string): string {
  return uri
    .split(/(?<=[/?&=])/)
    .map(breakRun)
    .join("<wbr>");
}

/**
 * User text that may hold a long run with no space (a channel's
 * description), escaped, with a `<wbr>` every 16 characters inside a run
 * longer than `ENDPOINT_RUN`. `<wbr>` adds no characters. The caller wraps
 * it in `<bdi dir="auto">` (P1).
 */
export function wrappingText(text: string): string {
  return text
    .split(/(\s+)/)
    .map((run) => (/^\s/.test(run) ? run : breakRun(run)))
    .join("");
}

/** A long id or hash in full, with `<wbr>` every 16 characters so it wraps (§9); `<wbr>` adds no characters. */
export function fullId(id: string): string {
  const parts = id.match(/.{1,16}/g) ?? [id];
  return `<code translate="no">${parts.map(escapeHtml).join("<wbr>")}</code>`;
}

/** The most code points of one user-supplied value in a `<title>` or description (PLAIN-HTML.md §5.5). */
export const META_TEXT_MAX = 200;

/** C0, DEL and C1 controls, and the bidi controls U+200E, U+200F, U+202A to U+202E and U+2066 to U+2069. */
const META_TEXT_REMOVED = /[\p{Cc}‎‏‪-‮⁦-⁩]/gu;

/**
 * User-supplied text for a `<title>` or a description (§5.5), where `<bdi>`
 * cannot isolate it: whitespace runs become one space, control and bidi
 * control characters are removed, the ends are trimmed, and a value longer
 * than `META_TEXT_MAX` code points is cut there with `…` appended. Not
 * escaped: `htmlDocument` escapes the whole value. The page body does not
 * use this; it keeps P1.
 */
export function metaText(value: string | null | undefined): string {
  const clean = (value ?? "").replace(/\s+/gu, " ").replace(META_TEXT_REMOVED, "").replace(/ {2,}/g, " ").trim();
  const points = Array.from(clean);
  return points.length > META_TEXT_MAX ? `${points.slice(0, META_TEXT_MAX).join("")}…` : clean;
}

/** `og:site_name` of every page that carries a description. */
export const SITE_NAME = "Tagscan";

/**
 * The description block (PLAIN-HTML.md §5.5): the meta description, then the
 * Open Graph and Twitter card properties link previews read. Text only, no
 * image. `og:url` is the canonical URL and is left out when the page has
 * none.
 */
export function descriptionMeta(title: string, description: string, canonical?: string): string {
  const meta = (attribute: "name" | "property", key: string, content: string) =>
    `<meta ${attribute}="${key}" content="${escapeHtml(content)}">\n`;
  return [
    meta("name", "description", description),
    meta("property", "og:type", "website"),
    meta("property", "og:site_name", SITE_NAME),
    meta("property", "og:title", title),
    meta("property", "og:description", description),
    canonical ? meta("property", "og:url", canonical) : "",
    meta("name", "twitter:card", "summary"),
  ].join("");
}

export interface DocumentParts {
  title: string;
  /**
   * The page's meta description, as plain text. It repeats facts the page
   * shows and never adds one (PLAIN-HTML.md §1.4). A page that gives one also
   * carries the Open Graph block; a page without one carries neither.
   */
  description?: string;
  /** Absolute canonical URL, when the page has one (PLAIN-HTML.md §4 matrix). */
  canonical?: string;
  /** `<link rel="alternate">` elements (M11). */
  alternates?: readonly string[];
  /** Root-relative URL of the shared stylesheet; `renderPage` sets it on every page (ADR-003). */
  stylesheet?: string;
  /** Further `<head>` markup: pagination links (M10), JSON-LD (M12). */
  head?: string;
  body: string;
}

/** A complete HTML document. The shared stylesheet is the look; with it blocked, browser defaults are. */
export function htmlDocument({
  title,
  description,
  canonical,
  alternates = [],
  stylesheet,
  head = "",
  body,
}: DocumentParts): string {
  const described = description ? descriptionMeta(title, description, canonical) : "";
  const links = [
    canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : "",
    ...alternates,
    stylesheet ? `<link rel="stylesheet" href="${escapeHtml(stylesheet)}">` : "",
  ]
    .filter(Boolean)
    .map((line) => `${line}\n`)
    .join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)}</title>
${described}${links}${head}</head>
<body>
${body}
</body>
</html>
`;
}
