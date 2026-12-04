# Design study: one look for ets.xyz and ETScan (`ets-zpdc.3`)

Three directions for the owner to choose from. Nothing here changes
`apps/explorer` or `apps/site`. `ets-zpdc.4` (ETScan) and `ets-zpdc.5`
(ets.xyz) implement the direction chosen.

## Decision

Owner, 2026-12-01: "B with A's serif".

- Chosen: direction B (ink on white, one underlined blue, hairline grid,
  header row `#F2F4F8`) set in A's serif stack,
  `Palatino, "Palatino Linotype", Georgia, serif`. The stylesheet is
  `chosen-b-serif/style.css`.
- Both surfaces take the serif. ets.xyz changes typeface; B alone would
  have kept its Helvetica stack.
- The PLAIN-HTML.md §13 decision 2 amendment
  ([text below](#the-amendment-the-owner-would-approve)) is approved. It
  lands with `ets-zpdc.4`. PLAIN-HTML.md is not edited in this branch.
- A, B and C stay in this folder as the record of the options.

### What changed from B

`chosen-b-serif/style.css` is `b-middle/style.css` with three changes.

1. The `font` line on `body` uses A's serif stack. This is the change the
   owner asked for.
2. `letter-spacing: -0.02em` on `h1` and `h2` is removed. It is tracking
   for a grotesque; on the bold serif it closes the letters up.
3. The Operations and Observations tables are 14px (`0.875rem`), up from
   13px. The serif has a lower x-height and 13px reads too small. The
   tables scroll inside their own box either way.

Checked and left as in B: heading sizes, heading `line-height: 1.2`, body
`line-height: 1.5`, the bold table header and caption, the monospace at
`0.875em` beside serif text, the 72-character measure, cell padding and
the phone rules.

Cost: 32 rules, 68 declarations, 2,341 bytes (967 gzipped).

### Contrast of the chosen sheet

The colours are B's, unchanged, so the figures are B's. All pass AA and
AAA.

| Pair | Light | Dark |
|---|---|---|
| Text on page | 19.8 | 16.7 |
| Text on header row | 18.0 | 15.1 |
| Secondary text on page | 8.5 | 9.3 |
| Link on page | 7.8 | 8.8 |
| Link on header row | 7.1 | n/a |
| Visited link on page | 9.6 | 9.0 |

### Captures of the chosen sheet

This machine has no Palatino and no Georgia. The captures show Liberation
Serif, which has Times metrics. On macOS and iOS the sheet renders in
Palatino, on Windows in Palatino Linotype, and on Android and Linux in
Georgia or the system serif. Palatino is wider than Times, so lines wrap
earlier there than in these captures.

| Label | Desktop (1280px, full page) | Phone (390px at 2x) |
|---|---|---|
| `zpdc3-chosen-activity` | `screenshots/zpdc3-chosen-activity--study--1280w.png` | `screenshots/zpdc3-chosen-activity--study--390w.png` |
| `zpdc3-chosen-record` | `screenshots/zpdc3-chosen-record--study--1280w.png` | `screenshots/zpdc3-chosen-record--study--390w.png` |
| `zpdc3-chosen-tag` | `screenshots/zpdc3-chosen-tag--study--1280w.png` | `screenshots/zpdc3-chosen-tag--study--390w.png` |
| `zpdc3-chosen-site` | `screenshots/zpdc3-chosen-site--study--1280w.png` | `screenshots/zpdc3-chosen-site--study--390w.png` |
| `zpdc3-chosen-activity-dark` | `screenshots/zpdc3-chosen-activity-dark--study--1280w.png` | |

The dark capture is `chosen-b-serif/activity-dark.html`: the Activity
mockup with `color-scheme` set to `dark`.

No page scrolls sideways at 1280px or at 390px.

### Hand-off to `ets-zpdc.4`

- Start from `chosen-b-serif/style.css`. Merge it with the generated
  restack rules into the one stylesheet the amendment describes, linked
  from every HTML page.
- Open: the accessibility tree for the Operations and Observations tables
  at desktop width. They are `display: block` there so they can scroll in
  their own box. §9 checked Chromium at 390px only. Repeat the check at
  1280px; if table semantics are lost, drop the rule or add the roles §9
  names.
- Untested: `pre { white-space: pre-wrap }` at desktop width on a GraphQL
  page. No GraphQL page was mocked.
- Unmocked: the target page. A scratch copy was checked at 1280px with B's
  sheet, not with this one.
- Unseen: `<mark>` on tokenized tags, in light and in dark. Production had
  none on the capture day. The sheet sets no rule for `mark`.
- Not fixed: between 40em and about 1250px the 8-column records table is
  wider than the page, as it is today.
- `ets-zpdc.5` takes the same colour values and the serif stack into
  `apps/site/tailwind.config.ts`, and updates DESIGN.md "Type" as well as
  the sections listed under
  [How the tokens reach ets.xyz](#how-the-tokens-reach-etsxyz-ets-zpdc5).

## What is in this folder

| Path | What |
|---|---|
| `chosen-b-serif/` | The direction the owner chose: the stylesheet, the same four pages and a dark Activity page. |
| `a-ledger/`, `b-middle/`, `c-sheet/` | One direction each: `style.css`, three scanner pages and `site.html` (the ets.xyz hub restyled). |
| `restack.css` | The production phone stylesheet as served on 2026-12-01, cut to the two column sets these pages use (`records`, `operations`) and reformatted by Biome. The rules are unchanged. |
| `screenshots/` | Every mockup at 1280px and 390px, a dark capture per direction, and production as it is today. |

The scanner pages are production HTML fetched from `sepolia.scan.ets.xyz`
on 2026-12-01: `/activity`, `/records/105783…4824` and `/tags/36`. Three
things were changed: the GA4 and JSON-LD scripts and the `rel="next"` link
are removed from `<head>`, the stylesheet link points at the local files,
and the list tables are cut to 4 rows (Activity) and 2 rows (tag). `<body>`
markup is otherwise byte-for-byte production. The three directions use
identical HTML; only `style.css` differs.

`site.html` is hand-written from the copy in `apps/site/app/page.tsx`. It
links the same `style.css` as the scanner pages plus a short inline block
for the hub layout.

Production ets.xyz does not serve that hub. On 2026-12-01 it serves an
older page: the headline "Hashtags were always money." and a signup field,
with no doors (`screenshots/zpdc3-current-site--prod--1280w.png`). The hub
in the repo is the page captured on staging on 2026-11-28
(`shot resolve ets-xyz-hub --project ets`). The `site.html` mockups restyle
the repo hub, not the page production serves.

To open a mockup, serve this folder (`python3 -m http.server`) and open
`b-middle/activity.html`.

## What all three directions share

- No markup change. Every rule selects elements, `aria-current`, or the
  existing M1 table classes.
- No JavaScript, no web font, no image.
- Size: the files are in the repo's Biome format, one declaration per
  line, so they run to 115, 144 and 160 lines. Written one rule per line
  they are 33, 42 and 45 lines. Costs below count rules, declarations and
  bytes. Production's phone stylesheet is 8,035 bytes today.
- Tables: 1px border on every cell, shaded header row, cell padding, text
  aligned to the start edge and the top. Row headers are regular weight.
- Shortened ids, addresses and amounts (`<data>` in a cell) do not break
  across lines.
- Definition lists are a two-column grid: term, then value. Below 40em
  they return to stacked blocks.
- The current nav item and the current view are bold.
- Header and footer are separated from the page by a 1px rule.
- Phone: the production restack is unchanged. Each restacked row gets a
  1px border and padding, so a record reads as one box.
- The 15-column Operations table and the 13-column Observations table
  scroll sideways inside their own box at desktop widths
  (`display: block; overflow-x: auto`), at 13px. The page itself does not
  scroll sideways at 1280px on any mockup.
- `pre` wraps at every width, and `h1`, `p`, `dd` and `pre` break long
  values at every width.

## Direction A: Ledger

Closest to the reference image. Serif type (`Palatino, "Palatino Linotype",
Georgia, serif`), the browser's own link colours, a mid-grey grid and a
light grey header row on the browser's own background. Colours are system
colours (`Canvas`, `CanvasText`) mixed with `color-mix`, so dark mode
follows the browser with no second palette.

ets.xyz moves the furthest: serif type, white page, the three doors as a
bordered table, a default button labelled Subscribe, blue underlined
links. The gradient, dot texture, cards and the `#` button go.

Cost: 28 rules, 50 declarations, 1,799 bytes (766 gzipped).

## Direction B: Middle

The ets.xyz typeface on both surfaces (`"Helvetica Neue", Helvetica, Arial,
sans-serif`), ets.xyz ink `#0A0A0A` on white, one link blue `#0B4AB8`
(visited `#5B2A91`), underlined. Grid lines are a cool hairline `#B9BEC7`
and the header row is `#F2F4F8`, the top colour of today's ets.xyz
gradient. Headings take the ets.xyz tracking (`-0.02em`). Prose is capped
at 72 characters; tables use the full width. Definition terms and the
footer are secondary grey `#4A4D52`. Numbers in tables are tabular.

ets.xyz keeps its typeface, centred layout, three doors and `#` button. It
takes the scanner's blue underlined links, and its cards become square
hairline boxes on white. The gradient, dot texture, blur and 16px radius
go.

Cost: 32 rules, 69 declarations, 2,370 bytes (992 gzipped). Sets its own colours,
so it carries a dark palette (`light-dark()`).

## Direction C: Sheet

B's type and link colours on the ets.xyz ground. The page is flat
`#F2F4F8`; tables and the record's definition lists are white sheets with a
hairline border. Column headers are 12px uppercase labels with `0.06em`
tracking, as DESIGN.md specifies for labels, on `#E4E7EC`.

The scanner moves the furthest. ets.xyz keeps its grey ground and white
cards (now square, no blur) and takes the blue underlined links. The
gradient and dot texture go.

Cost: 34 rules, 80 declarations, 2,724 bytes (1,073 gzipped). Carries a dark
palette. Column headers are uppercased by CSS; the source text is
unchanged.

## Contrast (WCAG 2.1)

All text and link pairs pass AA (4.5:1) and AAA (7:1).

| Pair | A light | A dark | B light | B dark | C light | C dark |
|---|---|---|---|---|---|---|
| Text on page | 21.0 | 18.7 | 19.8 | 16.7 | 18.0 | 17.8 |
| Text on header row | 18.4 | 16.3 | 18.0 | 15.1 | 16.0 | 14.0 |
| Secondary text, lowest | n/a | n/a | 8.5 | 9.3 | 7.7 | 8.9 |
| Link, lowest | 8.3 | 7.8 | 7.1 | 8.8 | 7.1 | 8.4 |
| Visited link, lowest | 11.0 | 9.7 | 9.6 | 9.0 | 8.7 | 8.7 |

A's figures use Chromium's system colours (`#0000EE` and `#551A8B` on
white; `#9E9EFF` and `#D0ADF0` on `#121212`). Other browsers choose their
own. Links are underlined in every direction, so colour is never the only
cue. Grid lines are decoration: 3.4:1 (A), 1.9:1 (B), 1.7:1 (C).

## Departures from PLAIN-HTML.md and ADR-003

The same in all three directions unless noted.

1. §1 principle 2, the sentence under the enhancement register, and §13
   decision 2: a stylesheet beyond the phone media query ships.
2. ADR-003 "Phones": the stylesheet is linked from every HTML page, not
   only pages with a table, and the test that asserts no rule sits outside
   the media query has to change.
3. §9: wrapping of long values and `pre` moves from phone-only to every
   width. The `<wbr>` rules (P2) stay.
4. §9 accessibility check: Operations and Observations become
   `display: block` at desktop widths. §9 verified that Chromium keeps
   table semantics under `display: block` at 390px. That check has not
   been repeated at 1280px for these two tables. `ets-zpdc.4` must repeat
   it before shipping the rule, and drop the rule or add the roles §9
   names if it fails.
5. B and C only: the page sets its own text, background and link colours,
   for light and dark.

Machine contract (§2 layer a): unchanged. No element, attribute, class, id
or text node is added, removed or reordered.

## Not covered

- Fonts in the screenshots. This machine has no Palatino, Georgia or
  Helvetica Neue. A is captured in Liberation Serif (Times metrics); B and
  C in Liberation Sans (Arial metrics). On macOS and iOS, A renders in
  Palatino and B and C in Helvetica Neue.
- Tokenized tags (`<mark>`) and titled targets (the M6 line). Production
  had none on the capture day.
- The target page and the GraphQL pages have no committed mockup. A draft
  of the target page was checked at 1280px with each stylesheet: no
  sideways page scroll.
- Between 40em and about 1250px the 8-column records table is wider than
  the page, as it is today. None of the directions changes that.
- Dark captures come from a scratch copy of the full Activity page with
  `color-scheme` forced to `dark`. That copy is not in this folder.
- Older browsers. Without `color-mix()` (A) the grid lines and header
  shade are dropped. Without `light-dark()` (B, C) the colours fall back
  to the browser's. The page stays readable in both cases.

## Recommendation

B.

- Each surface gives one thing and keeps the rest. The scanner keeps its
  markup, its blue underlined links and its white page, and takes the
  ets.xyz typeface. ets.xyz keeps its typeface and layout, and takes the
  scanner's links and square boxes.
- A puts ets.xyz in a serif it has never used. C puts the scanner on a
  tinted ground with panels, which is further from plain HTML than the
  owner asked.
- If the owner wants the serif of the reference image, B's `font` line can
  be replaced with A's. Nothing else in B depends on the typeface.

## How the tokens reach ets.xyz (`ets-zpdc.5`)

`apps/site` is Tailwind, so it does not link the scanner's file. It takes
the same values: `--ink`, `--muted`, `--ground`, `--shade`, `--rule`,
`--link` and `--visited` as theme colours in
`apps/site/tailwind.config.ts`, the font stack it already has (B, C), and
underlined links in the link colour. `docs/design/DESIGN.md` changes with
it: "Links" (ink, no underline at rest) becomes blue and underlined,
"Colour" loses the gradient and dot texture, and "Surfaces and shape"
loses the 16px radius and blur.

## The amendment the owner would approve

PLAIN-HTML.md §13, decision 2, replaced with:

> 2. **Stylesheet scope.** Decided 2026-11-28: no stylesheet beyond the
>    phone media query. Amended 2026-12-01 (owner, `ets-zpdc.3`): one
>    shared stylesheet ships on every HTML page. It holds the base look
>    (type, link colour, spacing, table borders and header shade,
>    definition-list layout) and the phone restack media query
>    (§9). It is hand-written and stays under 40
>    rules before the generated restack label rules. It ships no web font,
>    no image and no script. It selects elements, `aria-current` and the
>    M1 table classes only; no markup is added for it. Every page states
>    the same facts with the stylesheet blocked. A rule outside this scope
>    needs a new owner decision and a register row.

Edits that follow from it, for `ets-zpdc.4` to make in the same PR:

- §1 principle 2: "Browser defaults are the look" becomes "The shared
  stylesheet is the look; with it blocked, browser defaults are."
- §1 enhancement register: a row for the shared stylesheet (where: every
  HTML page; reason: readability for people, one look with ets.xyz;
  without it: browser defaults). The sentence "No stylesheet ships beyond
  the phone media query…" is removed.
- §9: the stylesheet is linked from every page; the wrapping rules apply
  at every width; the desktop rule for Operations and Observations and its
  accessibility check are recorded.
- ADR-003: "Phones: one markup plus a media query" and "Stylesheet
  cache-busting" describe one file with base rules and the media query;
  the no-rule-outside-the-media-query test is replaced.
- DESIGN.md: the "Superseded for ETScan" note points at the shared tokens,
  and the ets.xyz sections change as listed above.

## Screenshots

All taken with `shot`, project `ets`. Mockups are `--env study`; the
production baselines are `--env prod`. Desktop is 1280px wide, full page.
Phone is 390px wide at 2x; scanner pages show the first 2000px, the hub
is full page.

| Label | Desktop | Phone |
|---|---|---|
| `zpdc3-a-activity` | `screenshots/zpdc3-a-activity--study--1280w.png` | `screenshots/zpdc3-a-activity--study--390w.png` |
| `zpdc3-a-record` | `screenshots/zpdc3-a-record--study--1280w.png` | `screenshots/zpdc3-a-record--study--390w.png` |
| `zpdc3-a-tag` | `screenshots/zpdc3-a-tag--study--1280w.png` | `screenshots/zpdc3-a-tag--study--390w.png` |
| `zpdc3-a-site` | `screenshots/zpdc3-a-site--study--1280w.png` | `screenshots/zpdc3-a-site--study--390w.png` |
| `zpdc3-a-activity-dark` | `screenshots/zpdc3-a-activity-dark--study--1280w.png` | |
| `zpdc3-b-activity` | `screenshots/zpdc3-b-activity--study--1280w.png` | `screenshots/zpdc3-b-activity--study--390w.png` |
| `zpdc3-b-record` | `screenshots/zpdc3-b-record--study--1280w.png` | `screenshots/zpdc3-b-record--study--390w.png` |
| `zpdc3-b-tag` | `screenshots/zpdc3-b-tag--study--1280w.png` | `screenshots/zpdc3-b-tag--study--390w.png` |
| `zpdc3-b-site` | `screenshots/zpdc3-b-site--study--1280w.png` | `screenshots/zpdc3-b-site--study--390w.png` |
| `zpdc3-b-activity-dark` | `screenshots/zpdc3-b-activity-dark--study--1280w.png` | |
| `zpdc3-c-activity` | `screenshots/zpdc3-c-activity--study--1280w.png` | `screenshots/zpdc3-c-activity--study--390w.png` |
| `zpdc3-c-record` | `screenshots/zpdc3-c-record--study--1280w.png` | `screenshots/zpdc3-c-record--study--390w.png` |
| `zpdc3-c-tag` | `screenshots/zpdc3-c-tag--study--1280w.png` | `screenshots/zpdc3-c-tag--study--390w.png` |
| `zpdc3-c-site` | `screenshots/zpdc3-c-site--study--1280w.png` | `screenshots/zpdc3-c-site--study--390w.png` |
| `zpdc3-c-activity-dark` | `screenshots/zpdc3-c-activity-dark--study--1280w.png` | |
| `zpdc3-current-activity` (prod) | `screenshots/zpdc3-current-activity--prod--1280w.png` | `screenshots/zpdc3-current-activity--prod--390w.png` |
| `zpdc3-current-site` (prod) | `screenshots/zpdc3-current-site--prod--1280w.png` | `screenshots/zpdc3-current-site--prod--390w.png` |
