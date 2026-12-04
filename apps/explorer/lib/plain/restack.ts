/**
 * The one shared stylesheet (PLAIN-HTML.md §9 and §13 decision 2, ADR-003),
 * linked from every HTML page: the base look, then the phone restack inside
 * `@media (max-width: 40em)`. The base look is direction B with A's serif
 * (owner, 2026-12-01; `docs/design/studies/ets-zpdc.3`). It selects elements,
 * `aria-current` and the M1 table classes only, and ships no web font, image
 * or script. Restack column labels come from `COLUMN_SETS`, the same
 * definitions that produce each `<th scope="col">`.
 */

import { COLUMN_SETS, type ColumnSet } from "./list";

export const RESTACK_BREAKPOINT = "(max-width: 40em)";

/** The `@supports` test that gates the palette: `light-dark()` resolves against the page's `color-scheme`. */
export const PALETTE_SUPPORTS = "(color: light-dark(#000, #fff))";

/**
 * Colours. A browser without `light-dark()` keeps the system colours, which
 * follow its own light or dark scheme, so text, links and grid lines stay
 * readable there.
 */
const SYSTEM_COLOURS =
  ":root { --ink: CanvasText; --muted: CanvasText; --ground: Canvas; --shade: Canvas; --rule: GrayText; --link: LinkText; --visited: VisitedText; }";

/**
 * The palette, light then dark. `--mark` is the M5 `<mark>` ground: link,
 * visited link and text on it are 6.9, 8.5 and 17.5 to 1 in light and 5.9,
 * 6.0 and 11.3 to 1 in dark. The `mark` rule sits inside the same
 * `@supports`, so a browser without `light-dark()` keeps its own `<mark>`.
 */
const PALETTE_RULES = [
  ":root { --ink: light-dark(#0a0a0a, #f2f4f8); --muted: light-dark(#4a4d52, #b4b8c0); --ground: light-dark(#ffffff, #121418); --shade: light-dark(#f2f4f8, #1c1e23); --rule: light-dark(#b9bec7, #454a53); --link: light-dark(#0b4ab8, #8ab4f8); --visited: light-dark(#5b2a91, #c8a6f5); --mark: light-dark(#fff2a8, #3d3400); }",
  "mark { background: var(--mark); color: inherit; }",
];

/**
 * The base look, at every width.
 *
 * - Long values wrap in `h1`, `p`, `dd` and `pre`, and `pre` (the GraphQL
 *   pages' query and curl blocks) wraps its lines. Table cells are left out:
 *   `overflow-wrap: anywhere` would let auto table layout squeeze a column
 *   to one character. The §3 network table is the exception: its Value and
 *   Source of truth cells hold full addresses, hashes and paths, and its
 *   row header keeps the first column's width. A `p` or `dd` inside a cell
 *   (an observation's Target data) takes `break-word`, which wraps the same
 *   way without shrinking the column.
 * - Every table is a block with `overflow-x: auto`, so a table wider than
 *   the page scrolls inside its own box and the page does not scroll
 *   sideways. Chromium keeps the table's accessibility nodes under
 *   `display: block` (§9). M1 gives each table `tabindex="0"`, so a
 *   keyboard can focus the box and scroll it; the focused table takes an
 *   outline in the link colour.
 * - Shortened ids, addresses and amounts (`<data>` in a cell) stay on one
 *   line.
 * - Operations and Observations are set at 14px, caption and rows, at every
 *   width: the rule names the caption and rows so it outranks the phone
 *   `tr` size.
 */
const BASE_RULES = [
  'body { font: 1rem / 1.5 Palatino, "Palatino Linotype", Georgia, serif; color: var(--ink); background: var(--ground); max-width: 80rem; margin: 0 auto; padding: 1rem 1.5rem 3rem; }',
  "code, pre { font: 0.875em / 1.5 ui-monospace, Menlo, Consolas, monospace; }",
  "input, button { font: inherit; }",
  "h1, p, dd, pre { overflow-wrap: anywhere; }",
  "pre { white-space: pre-wrap; }",
  "search { display: block; margin-top: 0.5rem; }",
  "a { color: var(--link); text-underline-offset: 0.15em; }",
  "a:visited { color: var(--visited); }",
  "h1, h2 { line-height: 1.2; }",
  "h1 { font-size: 1.75rem; margin: 2rem 0 0.75rem; }",
  "h2 { font-size: 1.25rem; margin: 2.5rem 0 0.5rem; }",
  "main > p, details { max-width: 72ch; }",
  "header { border-bottom: 1px solid var(--rule); padding-bottom: 1rem; }",
  "a[aria-current] { color: var(--ink); font-weight: bold; text-decoration: none; }",
  "footer { border-top: 1px solid var(--rule); margin-top: 4rem; color: var(--muted); font-size: 0.875rem; }",
  "dl { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1.5rem; }",
  "dt { grid-column: 1; color: var(--muted); }",
  "dd { grid-column: 2; margin: 0; }",
  "table { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; margin: 1rem 0; font-variant-numeric: tabular-nums; }",
  "table:focus-visible { outline: 2px solid var(--link); outline-offset: 2px; }",
  "caption { font-weight: bold; text-align: start; padding-bottom: 0.5rem; }",
  "th, td { border: 1px solid var(--rule); padding: 0.5rem 0.75rem; text-align: start; vertical-align: top; }",
  "thead th { background: var(--shade); }",
  "tbody th { font-weight: normal; }",
  ":is(th, td) data { white-space: nowrap; }",
  "table.operations :is(caption, tr), table.observations :is(caption, tr) { font-size: 0.875rem; }",
  "table.network td { overflow-wrap: anywhere; }",
  "td :is(p, dd) { overflow-wrap: break-word; }",
];

function cssString(text: string): string {
  return `"${text.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}

/** Generated-content label rules for one column set, keyed by the table class and column position. */
function labelRules(set: ColumnSet): string[] {
  return COLUMN_SETS[set].map((label, i) => {
    const content = cssString(`${label}: `);
    return `table.${set} > tbody > tr > :nth-child(${i + 1})::before { content: ${content}; content: ${content} / ""; }`;
  });
}

/**
 * The phone restack. Long unbroken values (URIs, 0x ids, hashes, wei) appear
 * in cells, `dl`s, headings and the footer, so here wrapping applies to the
 * whole page: 390 px has no sideways scroll. Each table part is a block, so
 * a row reads as one bordered box, and the caption spans the restacked
 * table instead of shrinking to an anonymous table's width. Definition
 * lists return to stacked blocks.
 *
 * The row is a wrapping flex line (`ets-zpdc.7`): each labelled cell is an
 * item as wide as its content, so short cells (a type, a short address, a
 * time, a cost) share a line when they fit, in markup order, and a long
 * one (a URI, a tag list, an observation's Target data) takes the full
 * width and wraps. `min-width: 0` lets a cell shrink below its min-content
 * width, so a value with no break opportunity (a payload's hex chunks) wraps
 * inside the row instead of widening it. The row header (the record, tag or
 * target) starts each box. The labels are muted, which sets each value
 * apart from its label when several share a line.
 */
const PHONE_RULES = [
  "body { overflow-wrap: anywhere; padding: 0.75rem 1rem 2rem; }",
  "dl { display: block; }",
  "dd { margin-bottom: 0.4rem; }",
  "table, caption, thead, tbody, th, td { display: block; }",
  "thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }",
  "tr { display: flex; flex-wrap: wrap; gap: 0.15rem 1rem; font-size: 0.9375rem; line-height: 1.35; margin-block-end: 0.75rem; border: 1px solid var(--rule); padding: 0.4rem 0.5rem; }",
  "th, td { border: 0; padding: 0; min-width: 0; }",
  ":is(th, td)::before { color: var(--muted); }",
];

/** The rules written by hand: everything except the generated restack labels (§13 decision 2 keeps them under 40). */
export const HAND_WRITTEN_RULES: readonly string[] = [SYSTEM_COLOURS, ...PALETTE_RULES, ...BASE_RULES, ...PHONE_RULES];

function block(prelude: string, rules: readonly string[]): string {
  return `${prelude} {\n${rules.map((r) => `  ${r}`).join("\n")}\n}`;
}

function buildStylesheet(): string {
  const labels = (Object.keys(COLUMN_SETS) as ColumnSet[]).flatMap(labelRules);
  return `${[
    SYSTEM_COLOURS,
    block(`@supports ${PALETTE_SUPPORTS}`, PALETTE_RULES),
    ...BASE_RULES,
    block(`@media ${RESTACK_BREAKPOINT}`, [...PHONE_RULES, ...labels]),
  ].join("\n")}\n`;
}

export const RESTACK_CSS = buildStylesheet();
