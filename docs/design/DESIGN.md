# ETS design language

> **Superseded for Tagscan** (`apps/explorer`) on 2026-11-30, `ets-o1lk.15`.
> Tagscan is now plain semantic HTML with one shared stylesheet (the look
> the owner chose on 2026-12-01, `ets-zpdc.3`: serif type, ink on white,
> one underlined blue, hairline tables), specified in
> [PLAIN-HTML.md](PLAIN-HTML.md) and
> [ADR-003](../architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md). The
> Tagscan sections below (ink steps, surfaces, header band, daisyUI themes)
> describe the retired React scanner and are kept as history. This file
> still describes ets.xyz (`apps/site`), its source of truth. Since
> `ets-zpdc.5` the hub takes Tagscan's look: see
> [ets.xyz and Tagscan share one look](#etsxyz-and-tagscan-share-one-look-ets-zpdc5).
> t4.ag keeps its own look.

This file writes down the look of ets.xyz (`apps/site`). Until the
`ets-o1lk.15` cutover Tagscan followed it too. t4.ag (github.com/ethereum-tag-service/t4ag) does not
follow it: it stands in for a third-party app built on ETS and keeps its
own look.

Source of truth: `apps/site/app/page.tsx` (the ets.xyz hub). If the hub
changes, update this file in the same PR.

## ets.xyz and Tagscan share one look (`ets-zpdc.5`)

Since `ets-zpdc.5` the ets.xyz hub uses the look the owner chose for both
surfaces on 2026-12-01 (`docs/design/studies/ets-zpdc.3`, "B with A's
serif"). The values are Tagscan's, from
`apps/explorer/lib/plain/restack.ts`; `apps/site/app/globals.css` repeats
them as custom properties and `apps/site/tailwind.config.ts` names them.
Change both files together.

| Token | Light | Dark | Use |
|---|---|---|---|
| `ink` | `#0A0A0A` | `#F2F4F8` | Text, headings, primary button |
| `muted` | `#4A4D52` | `#B4B8C0` | Intro line, host lines, footer, placeholder, input border |
| `ground` | `#FFFFFF` | `#121418` | Page, inputs, text on the primary button |
| `shade` | `#F2F4F8` | `#1C1E23` | Table header row (Tagscan) |
| `rule` | `#B9BEC7` | `#454A53` | Hairline borders and the footer rule |
| `link` | `#0B4AB8` | `#8AB4F8` | Links |
| `visited` | `#5B2A91` | `#C8A6F5` | Visited links |

- Light or dark follows the reader's setting (`color-scheme: light dark`).
  A browser without `light-dark()` keeps its system colours.
- Type: `Palatino, "Palatino Linotype", Georgia, serif` at 1rem / 1.5. No
  web font. Code and hostnames: `ui-monospace, Menlo, Consolas, monospace`
  at 0.875em. Headings bold, no tracking, line-height 1.2.
- Links: link colour, underlined at rest (offset 0.15em), visited colour
  once visited.
- Surfaces: square 1px `rule` boxes on the page ground. No gradient, dot
  texture, radius, shadow or blur. `rule` (1.9 / 2.1 to 1) is for
  decoration only; a form control's border is `muted`, to meet the 3:1
  WCAG 1.4.11 asks for.
- Testnet notice (owner, 2026-12-02; `ets-zpdc.27`): every surface on a
  testnet deployment (ets.xyz, Tagscan, t4.ag) states, verbatim,
  "Testnet. Data may be reset at any time and has no financial value.",
  with `Testnet.` in bold and no new colour. On the hub it is the line
  under "Live on Base Sepolia."; Tagscan and t4.ag place it in
  their own headers (PLAIN-HTML.md §3, `SPEC.md` in the t4ag repo).

Contrast (WCAG 2.1):

| Pair | Light | Dark |
|---|---|---|
| Ink on ground | 19.8 | 16.7 |
| Muted on ground | 8.5 | 9.3 |
| Link on ground | 7.8 | 8.7 |
| Visited on ground | 9.6 | 9.0 |
| Ground on the ink button | 19.8 | 16.7 |
| Input border (muted) on ground | 8.5 | 9.3 |

The sections below, from "Type" to "Surfaces and shape", describe the
look before `ets-zpdc.5` and are kept as history.

## Type

- One family: `"Helvetica Neue", Helvetica, Arial, sans-serif`. No web font.
- Hashes, addresses and hostnames: `ui-monospace, Menlo, monospace`.
- Numbers in tables and stats: `font-variant-numeric: tabular-nums`.
- Headings bold with slight negative tracking (`-0.02em`). Body regular.
- Small caps-style labels: 12px, uppercase, `0.06em` tracking.

## Colour

Black on grey. No accent colour for now.

| Role | Light | Dark (inverse) |
|---|---|---|
| Ink (text, icons, primary button) | `#0A0A0A` | `#F2F4F8` |
| Secondary text | ink at 72% | ink at 74% |
| Tertiary text (labels, timestamps) | ink at 65% (62% is the floor) | ink at 65% |
| Page background | gradient `#F2F4F8` → `#D4D8E0` → `#BFC4CC` (top to bottom) | gradient `#0B0C0E` → `#16181C` → `#22252B` |
| Background texture | 40px dot grid, 1.2px dots, ink at 22% | same, ink at 22% |
| Card | white at 60% with backdrop blur; dense data cards `#F6F7FA` at 92% | white at 6%; dense data cards `#1C1E23` at 92% |
| Hairline border | ink at 10% | ink at 12% |
| Chip / tag background | ink at 6% | ink at 9% |
| Status: info / success / warning / error | `#1E3F78` / `#0C462B` / `#5C3600` / `#7A1515` | `#8AB4F8` / `#6FCF97` / `#F2C14E` / `#F87171` |

Rules:

- Hierarchy comes from ink opacity, never from hue.
- Secondary and tertiary text must still pass 4.5:1 on the darkest point
  of the background gradient. Don't go below the opacities above. In
  Tagscan code that means `text-base-content/65` or higher for any text a
  reader needs; lower opacities are for decoration only (aria-hidden
  icons, separators).
- Allowed ink steps for text in Tagscan code (`text-`, `placeholder:`):
  - `text-base-content`: primary text, values, links, headings.
  - `/85`, `/80`, `/75`: secondary text (descriptions, observation values,
    table header labels).
  - `/70`: secondary text (intros, timestamps, empty states).
  - `/65`: tertiary text (row labels, meta, helper words). The floor for
    anything a reader needs.
  - `/60` and lower (`/55`, `/50`, `/45`, `/40`, `/35`, `/30`): only on
    `aria-hidden` decoration (sort arrows, ↗ glyphs, separators, icon
    strokes, placeholder avatars). Never on words.
- Status chips (`bg-<status>/15 text-<status>`) must pass 4.5:1 on cards,
  `base-100` and the gradient bottom; the light status colours above are
  dark enough to do so.
- No chartreuse, no "highlighter". Status that needs colour (error,
  success) uses it sparingly and also differs in lightness or carries a
  word.

## Links

- Links are ink-coloured, no underline at rest, underline on hover
  (`text-underline-offset: 3px`).
- Navigation: the current item is bold ink (`font-semibold
  text-base-content`) with a 3px ink underline bar under it (desktop),
  or bold ink on a `base-300` fill (mobile menu). Other items are
  tertiary text (`/65`, `/70` in the mobile menu) and turn ink on hover.
- Revisit an accent colour only if links are hard to spot in dense
  tables.

## Surfaces and shape

- Cards: 16px radius (`rounded-2xl`), 1px hairline border, a 1px bottom
  shadow at 4% black. Buttons and inputs inside them: 12px radius. In
  Tagscan every card (homepage panels, listing-table cards, detail
  sections, stat tiles) uses the `CARD` class from
  `apps/explorer/lib/surface.ts`; don't restate the string.
- Pills (network badge, tag chips, status chips): fully rounded
  (`rounded-full`). Tag chips are `TagChip`; status and neutral chips are
  `stateBadge(tone)` from `lib/stateColor.ts`. Don't use daisyUI
  `badge-ghost`: its fill is the card colour, so it has no edge.
- Primary button: solid ink with inverse text. The hub's search/submit
  button is a bold `#`.
- Page width: content max 1200px (Tagscan) with 24px side padding.
- Spacing on a 4px base; card padding 20px, row padding 14px × 20px.

## Header band (Tagscan)

Tagscan's home has an Etherscan-style hero band behind the search, with a
decorative background that suggests tagging and associations.

Chosen graphic (owner, 2026-11-28, option A): **connected dot grid.** The
hub's 40px dot grid, with two small clusters near the left and right
edges where some grid dots are joined by 1px lines (ink at 20%) and
marked as nodes (ink at 50%, a larger hub node per cluster). It reads as
tags linked to targets and carries the hub's texture into Tagscan. Nodes
sit on grid points so the lines align with the dots.

Decor SVG is `aria-hidden`, uses only ink at low opacity, and keeps the
centre (title + search) clear.

## Motion

- The hub has no motion.
- Hover: colour and underline only.

## Mapping onto Tagscan's daisyUI themes

Tagscan styles through daisyUI tokens, so the retheme (ets-hxf2.3) is
mostly the two theme definitions in `apps/explorer/tailwind.config.js`:

| daisyUI token | Light | Dark |
|---|---|---|
| `base-content` | `#0A0A0A` | `#F2F4F8` |
| `base-100` (page) | `#E4E7EC` (gradient sits on top) | `#121418` |
| `base-200` (cards) | `#F6F7FA` | `#1C1E23` |
| `base-300` (borders, fills) | `#D4D8E0` | `#2A2D33` |
| `primary` / `primary-content` | `#0A0A0A` / `#FFFFFF` | `#F2F4F8` / `#0A0A0A` |
| `neutral` | `#D4D8E0` | `#2A2D33` |

`highlighter` and `highlighter-ink` are removed. Hanken Grotesk is
replaced by the Helvetica Neue stack (drop the Google Fonts import).
