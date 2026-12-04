# Tagscan Comprehensibility — Bead Decomposition (v3, spawn-ready)

Companion to `ETSCAN-COMPREHENSIBILITY-PLAN.md`. Translates the four-pillar comprehensibility system into a single beads epic (`ets-3ip4.14`) with **17 children** (`.1`-`.17`), organized into 5 concurrency batches. Two codex pre-spawn audit passes absorbed (v2 + v3 changelogs at the bottom). Epic + children entered into `br` 2026-05-30; codex post-creation audit confirmed bead DB matches plan.

## Epic Shape

**Title:** Tagscan Comprehensibility System
**Surface:** `apps/explorer`
**Plan source:** `docs/plans/ETSCAN-COMPREHENSIBILITY-PLAN.md`
**Branch:** new epic branch off `stage` (e.g. `feature/etscan-comprehensibility-epic`)
**Parent linkage:** child of `ets-3ip4` (the testnet launch epic). `ets-3ip4.5` (the explorer launch sub-epic) was closed 2026-05-23 after PR #733, so the comprehensibility work hangs directly off the launch epic.
**Worker model:** codex fleet via `/ph:spawn`
**Review profile:** `feature` for all 17 children
**Size:** 17 children, mixed S/M/L
**Concurrency batches:** 5 (foundations → disclosure primitive → consuming primitives + content + GA → route → grouped surface sweeps → docs + verify)

## Epic-Level Acceptance (gates final PR merge)

1. `pnpm --filter @ethereum-tag-service/explorer test` passes (Vitest, all suites).
2. `pnpm --filter @ethereum-tag-service/explorer build` succeeds (TypeScript + Next.js production build).
3. `pnpm lint` clean across modified files (Biome).
4. Light-mode + dark-mode screenshots captured for: homepage, `/activity`, `/tags`, `/channels`, `/records/[id]`, and one each of the doc pages. No layout regressions vs the prior baseline screenshots from PR #735.
5. Keyboard + touch disclosure smoke test: keyboard (Tab + Enter + Esc) opens and dismisses every primitive; touch (tap to open, tap-outside to close) works on each primitive.
6. **No committed real GA measurement ID anywhere in the repo** — `.env.example` is blank with a comment pointing at `.ga-measurement-ids.local` at the repo root. Final pre-merge gate: `git grep -nE 'G-[A-Z0-9]{8,12}' apps/ docs/ packages/` returns zero matches.
7. `/ph:doc-audit apps/explorer` passes after the SPEC + README updates land.
8. B17 (`/critique` re-run) shows H10 (Help & Documentation) score ≥ 3/4, no regressions ≥ 1 step in other heuristics.

## Children — Summary Table

| # | Title | Size | Batch | Blocks On |
|---|-------|------|-------|-----------|
| 1 | `lib/copy.ts` — typed copy storage (terms + panels + empty-states + sibling) | M | 1 | — |
| 2 | `lib/analytics.ts` + `@next/third-parties` install + `vehicle` dimension | S | 1 | — |
| 3 | `TermDisclosure` shared popover primitive (hover/tap/pin/Esc/a11y/dedupe) | M | 2 | 1, 2 |
| 4 | Primitive: `PanelIntro` (panelKey, always-visible) | S | 3 | 1 |
| 5 | Primitive: `InfoBubble` (`i`-in-circle, term popover) | M | 3 | 1, 2, 3 |
| 6 | Primitive: `GlossaryTerm` (inline decorator + click-through) | M | 3 | 1, 2, 3 |
| 7 | Primitive: `SiblingExplainer` (copyKey, expandable) | M | 3 | 1, 2 |
| 8 | Primitive: `EmptyStateTeach` (scenarioKey + optional CTA) | S | 3 | 1, 2 |
| 9 | Content: 11 terms + panels + empty-state scenarios + sibling copy | L | 3 | 1 |
| 10 | GA wiring: `_app.tsx` mount + route-change tracking | S | 3 | 2 |
| 11 | Route: `/docs/concepts/[term]` + index | M | 4 | 6, 9 |
| 12 | Sweep A: Homepage (`pages/index.tsx` + `Dashboard.tsx` + `ActivityFeed.tsx`) | M | 4 | 4-8, 9, 10 |
| 13 | Sweep B: Hover cards (`RecordCard` + `TaggingRecordCard` + `TagCard` + `TargetCard`) | M | 4 | 4-8, 9, 10 |
| 14 | Sweep C: Detail pages (`/tags/[address]` + `/channels/[address]` + `/records/[id]` + `/users/[address]`) | M | 4 | 4-8, 9, 10 |
| 15 | Sweep D: Tables + nav + empty states (`Navigation.tsx`, `TagsTable.tsx`, `DataTable.tsx`, all empty states) | M | 4 | 4-8, 9, 10 |
| 16 | SPEC + README update | S | 5 | 11, 12, 13, 14, 15 |
| 17 | `/critique` re-run + H10 verification | S | 5 | 11, 12, 13, 14, 15, 16 |

**Concurrency profile:** Batch 1 (2 workers) → Batch 2 (1 worker, the shared primitive) → Batch 3 (7 workers — primitives + content + GA all touch independent files) → Batch 4 (5 workers — route + 4 sweeps) → Batch 5 (2 workers, sequential).

## Children — Full Bead Bodies

### B1 — `lib/copy.ts` typed copy storage · Size M · Batch 1

**Goal:** Centralized typed storage for ALL comprehensibility copy — not just terms. Foundation for every primitive.

**Scope:**
- Create `apps/explorer/lib/copy.ts`.
- Types:
  - `TermSlug` — string-literal union (NOT raw `string`) derived `as const` from the term registry so consumers get compile-time key safety.
  - `TermEntry = { slug: TermSlug; label: string; short: string; long: string; docPath: string; related?: TermSlug[] }`.
  - `PanelKey` — string-literal union of panel identifiers.
  - `PanelCopy = { key: PanelKey; title: string; intro: string }`.
  - `EmptyStateKey` — string-literal union of empty-state scenario identifiers.
  - `EmptyStateCopy = { key: EmptyStateKey; headline: string; body: string; cta?: { label: string; href: string } }`.
  - `SiblingCopyKey` — string-literal union.
  - `SiblingCopy = { key: SiblingCopyKey; title: string; body: string }`.
- Exports:
  - `terms: Record<TermSlug, TermEntry>` (shape only — content in B9)
  - `panels: Record<PanelKey, PanelCopy>` (shape only)
  - `emptyStates: Record<EmptyStateKey, EmptyStateCopy>` (shape only)
  - `siblingExplainers: Record<SiblingCopyKey, SiblingCopy>` (shape only)
  - Strict lookup helpers: `getTerm(slug)`, `getPanel(key)`, `getEmptyState(key)`, `getSibling(key)`. Each returns the entry or `null` — NO fallback string.
  - `listTerms()` for the index route.
- No JSX in copy values — strings only. i18n-ready without committing to a library.

**Acceptance:**
- tsc clean. No `any` in public API. Key unions are string-literal unions (not `string`).
- Vitest: each `get*` returns null for unknown key, returns entry for known key. `listTerms()` returns all entries.
- Compile-time check: importing a non-existent term slug fails type-check.

**Deps:** none.

---

### B2 — `lib/analytics.ts` + `@next/third-parties` install · Size S · Batch 1

**Goal:** Centralized GA4 wrapper. Installs the package the analytics layer depends on (no separate install bead).

**Scope:**
- `cd apps/explorer && pnpm add @next/third-parties` — install in this bead so downstream beads can import.
- Create `apps/explorer/lib/analytics.ts`.
- Typed trackers:
  - `trackTermView(slug: TermSlug, vehicle: TermViewVehicle): void` where `TermViewVehicle = "info_bubble" | "glossary_term" | "doc_page"`. (Removed `panel_intro` + `sibling_explainer` — those are structural, not term-scoped.)
  - `trackExplainerExpand(copyKey: SiblingCopyKey): void` — structural-copy expand event, deduped per `copyKey × session` inside the tracker.
  - `trackExternalLink(url: string, kind: "internal" | "external"): void`.
  - `trackRecordView(recordId: string): void`.
  - `trackPageView(path: string): void`.
- Internal `track(eventName, params)`:
  - SSR guard: bail when `typeof window === "undefined"`.
  - Missing measurement ID: no-op (no throw).
  - Stamps `surface: "scanner"` and `env: process.env.NEXT_PUBLIC_VERCEL_ENV ?? "development"` on every event.
  - Uses `@next/third-parties/google` `sendGAEvent` for dispatch.
  - Once-per-session dedupe is NOT here — that lives in `TermDisclosure` (B3).

**Acceptance:**
- Vitest: SSR no-op; missing measurement ID no-op; `surface` + `env` + `vehicle` stamped correctly.
- Vitest: each typed tracker (`trackTermView`, `trackExplainerExpand`, `trackExternalLink`, `trackRecordView`, `trackPageView`) dispatches its expected `eventName` + params. Spy on the underlying `sendGAEvent` to assert.
- Vitest: `trackExplainerExpand` deduplicates — same `copyKey` called twice in one session fires once.
- No `any` in public API.

**Deps:** none.

**Notes:** B2 OWNS the `@next/third-parties` package install — this is the dep-graph fix from codex audit. Subsequent beads (B3, B10) just `import` from it.

---

### B3 — `TermDisclosure` shared popover primitive · Size M · Batch 2

**Goal:** Single source of truth for popover behavior across InfoBubble + GlossaryTerm + (anywhere else a popover is needed). Owns hover/tap/pin/click-outside/Esc/a11y/reduced-motion/z-index/analytics-dedupe. Without this, every primitive would re-implement the same behavior inconsistently.

**Scope:**
- Create `apps/explorer/components/comprehensibility/TermDisclosure.tsx`.
- Props:
  - `trigger: ReactNode` — the visible trigger element (the `i` glyph, the inline term, etc.).
  - `content: ReactNode` — popover body.
  - `term: TermSlug` — for analytics + a11y.
  - `vehicle: TermViewVehicle` — passed to `trackTermView`.
  - `clickMode?: "pin" | "navigate"` (default `"pin"`) — disambiguates click behavior. `"pin"` holds the popover open after click (used by InfoBubble where the trigger has no navigation intent). `"navigate"` lets the trigger's own click handler run (used by GlossaryTerm whose trigger is an `<a>` that navigates); the popover does NOT pin — it stays open on hover but click goes through to navigation.
- Behavior contract:
  - Desktop: hover opens (no delay > 100ms). Click behavior depends on `clickMode` — `"pin"` holds open, `"navigate"` propagates click to the trigger (popover does not interfere with the `<a>` click). Click-outside closes (both modes). Esc closes.
  - Touch: tap opens (both modes). For `"navigate"`, a SECOND tap on the same trigger lets the underlying click navigate (first tap = open preview, second tap = navigate — standard mobile pattern). For `"pin"`, tap-outside closes.
  - Keyboard: trigger is `tabindex={0}` + `role="button"` with `aria-describedby` pointing at the popover's ID. Enter/Space opens; Esc closes.
  - z-index: above the row, BELOW global nav. Use a dedicated daisyUI z-token (NOT a magic number).
  - `prefers-reduced-motion`: skip transition, instant open/close.
  - Once-per-session analytics dedupe: `trackTermView(slug, vehicle)` fires AT MOST ONCE per (slug × vehicle) per browser session. Use a sessionStorage-backed set.

**Acceptance:**
- Vitest: hover/tap/Esc/click-outside all dismiss correctly.
- Vitest: `clickMode="pin"` pins on click; `clickMode="navigate"` does NOT pin (popover ignores click, click propagates).
- Vitest: analytics fires exactly once per (slug × vehicle) per test session.
- Manual keyboard smoke: Tab to trigger, Enter opens, Esc closes, focus returns to trigger.
- `prefers-reduced-motion: reduce` skips the open/close transition.

**Deps:** B1 (TermSlug), B2 (trackTermView).

---

### B4 — Primitive: `PanelIntro` · Size S · Batch 3

**Goal:** Always-visible structural copy at the top of a panel/section. NOT a popover. Establishes "what is this panel about?" in plain prose.

**Scope:**
- Create `apps/explorer/components/comprehensibility/PanelIntro.tsx`.
- Props: `panelKey: PanelKey` (looked up via `getPanel`).
- Renders:
  - A small title row (`getPanel(key).title`).
  - Intro paragraph (`getPanel(key).intro`).
- No popover trigger. No hover behavior. Always shown.
- Visual: restrained — ink, not chartreuse. Sits above the panel content; daisyUI surface tokens for spacing.

**Acceptance:**
- Renders null when `panelKey` unknown.
- Vitest: known key renders title + intro; unknown key renders nothing.
- No analytics fires (this is structural, always-visible — no interaction to measure).

**Deps:** B1.

**Notes:** This bead is INDEPENDENT of B3 — PanelIntro doesn't use TermDisclosure (no popover behavior). The bead is intentionally simple.

---

### B5 — Primitive: `InfoBubble` · Size M · Batch 3

**Goal:** The `i`-in-circle inline glyph. Highest-volume primitive across the sweep. Wraps `TermDisclosure` with the glyph as trigger and short-register copy as content.

**Scope:**
- Create `apps/explorer/components/comprehensibility/InfoBubble.tsx`.
- Props: `term: TermSlug`, `size?: "sm" | "md"` (default `sm`).
- Renders `<TermDisclosure term={term} vehicle="info_bubble" clickMode="pin" trigger={<Glyph/>} content={<ShortCopy term={term}/>} />`.
- Glyph: inline SVG `i`-in-circle. `text-current` for color (inherits surrounding text color). 14×14 (sm) or 18×18 (md).
- Content: short-register copy from `getTerm(term).short`. Also renders a "Learn more →" link to `/docs/concepts/[term]` (fires `trackExternalLink(url, "internal")` on click).

**Acceptance:**
- Renders the glyph as a proper SVG.
- Vitest: renders nothing when term unknown; renders short copy + learn-more link when term known.
- Inherits color from parent (test via `color: red` parent → SVG text fill is currentColor).

**Deps:** B1, B2, B3.

---

### B6 — Primitive: `GlossaryTerm` · Size M · Batch 3

**Goal:** Inline term decorator. Wraps `<GlossaryTerm term="tag">tag</GlossaryTerm>` to make any text a hover-preview + click-through to the canonical concept page.

**Scope:**
- Create `apps/explorer/components/comprehensibility/GlossaryTerm.tsx`.
- Props: `term: TermSlug`, `children: ReactNode`.
- Renders `<TermDisclosure term={term} vehicle="glossary_term" clickMode="navigate" trigger={<a>...</a>} content={<ShortCopy term={term}/>} />`.
- Trigger is an `<a href={getTerm(term).docPath}>` with subtle visual affordance (per Ink & Highlighter — dotted-underline or `text-decoration: underline; text-decoration-style: dotted`). **Not chartreuse** — that's reserved for tags-as-marks.
- Hover opens the popover. Click navigates to `/docs/concepts/[term]`; fires `trackExternalLink(url, "internal")` before navigation. Popover does NOT pin (clickMode="navigate" tells TermDisclosure to step out of the way).

**Acceptance:**
- Vitest: renders children inline, doesn't break parent layout. Click navigates + fires analytics.
- Visual: no chartreuse on text/decoration (run impeccable detector during dev).
- Keyboard: Tab focuses the `<a>`, Enter navigates.

**Deps:** B1, B2, B3.

---

### B7 — Primitive: `SiblingExplainer` · Size M · Batch 3

**Goal:** A structural expandable explainer that sits NEXT TO a piece of content (not over it). Used when the content needs context but InfoBubble feels too cramped (e.g., next to a consent seal on a Record card). Takes a `copyKey`, NOT a term.

**Scope:**
- Create `apps/explorer/components/comprehensibility/SiblingExplainer.tsx`.
- Props: `copyKey: SiblingCopyKey`, `position?: "right" | "below"` (default `right`).
- Renders affordance icon + label `getSibling(copyKey).title`. Click expands to show `getSibling(copyKey).body`.
- Animates with exponential easing. Respects `prefers-reduced-motion`.
- Analytics: calls `trackExplainerExpand(copyKey)` from `lib/analytics.ts` (exposed in B2). Tracker handles `copyKey × session` dedupe internally.

**Acceptance:**
- Vitest: collapsed by default; expand on click; collapse on click again.
- Vitest: `trackExplainerExpand(copyKey)` called once per copyKey per session (spy on the tracker).
- Reduced-motion: instant transitions.

**Deps:** B1, B2.

---

### B8 — Primitive: `EmptyStateTeach` · Size S · Batch 3

**Goal:** Empty-state component that teaches the interface when there's no data. Replaces bland "No results" with explanatory copy + optional CTA.

**Scope:**
- Create `apps/explorer/components/comprehensibility/EmptyStateTeach.tsx`.
- Props: `scenarioKey: EmptyStateKey`.
- Renders headline + body from `getEmptyState(scenarioKey)`. Optional CTA button if `cta` present in the entry; click fires `trackExternalLink(href, kind)` then navigates.

**Acceptance:**
- Vitest: renders scenario copy; CTA renders only when present in entry; analytics on CTA click.

**Deps:** B1, B2.

**Notes:** Bead does NOT enumerate the empty-state scenarios — that's content (B9). Bead delivers the primitive; sweeps (B12-B15) apply it.

---

### B9 — Content: terms + panels + empty-states + sibling copy · Size L · Batch 3

**Goal:** Land ALL copy for the comprehensibility system in `lib/copy.ts`. Single biggest leverage bead — wrong content propagates everywhere.

**Scope:** Modify `apps/explorer/lib/copy.ts` to populate:

1. **11 term entries** with `slug`, `label`, `short` (1 sentence), `long` (3-4 sentences), `docPath: "/docs/concepts/<slug>"`, `related: TermSlug[]`. Slugs: `tagging-record`, `tag`, `target`, `channel`, `tagger`, `attribution-mode`, `tokenized`, `registered`, `tag-coin`, `sponsor-roles`, `operation`.
2. **Panel copy** for each panel that gets a `PanelIntro`. At minimum: `dashboard-activity`, `dashboard-tags`, `tag-detail-header`, `channel-detail-header`, `record-detail-header`, `activity-table`, `tags-table`, `channels-table`. Each has `title` + `intro` (1-2 sentences).
3. **Empty-state scenarios** for: `activity-empty`, `tags-empty`, `channels-empty`, `records-empty`, `tag-no-records`, `channel-no-records`, `user-no-records`, `search-no-results`. Each has `headline` + `body` + optional `cta`.
4. **Sibling-explainer copy** for: `record-card-consent-seal`, `tag-card-tokenized-state`, `target-card-onchain`, `record-detail-operation-history`. Each has `title` + `body`.

Voice: terse, evidentiary, no marketing (per plan §2.3 WHAT pillar). Cross-check term definitions against:
- `packages/contracts/SPEC.md`
- `docs/architecture/ETS-PROTOCOL-CONSTITUTION.md`
- `apps/explorer/SPEC.md`
- Memory: `feedback_tags_not_nfts.md` (tags ≠ NFTs; ETSToken's ERC-721 storage shape is registration, not collectibility).
- Memory: `project_etscan_facet_grammar.md` (citation/shape-trio grammar).

**Acceptance:**
- All 11 terms, ~8 panels, ~8 empty-states, ~4 sibling-explainers present.
- Voice + protocol-accuracy double-check via cross-references above.
- Vitest: every key registered in B1's union resolves to an entry; `listTerms()` returns 11.

**Deps:** B1 (storage shape).

**Notes:** This is the highest-leverage bead. Worker should read all 4 cross-reference sources before drafting. Output language matters more than implementation here.

---

### B10 — GA wiring: `_app.tsx` mount + route-change tracking · Size S · Batch 3

**Goal:** Mount the GA component, wire Pages-Router route-change tracking, document env config.

**Scope:**
- Modify `apps/explorer/pages/_app.tsx`:
  - Import `GoogleAnalytics` from `@next/third-parties/google` (already installed in B2).
  - Conditionally render `<GoogleAnalytics gaId={process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID} />` only when env var present.
  - Set `debug_mode: true` when `process.env.NODE_ENV === "development"` for GA4 DebugView validation.
  - Add Router.events.on('routeChangeComplete', ...) firing `trackPageView(path)`.
- Modify `apps/explorer/.env.example`:
  - Add `NEXT_PUBLIC_GA_MEASUREMENT_ID=` with comment pointing at `.ga-measurement-ids.local` at the repo root (gitignored) for the actual value.
  - **Do not commit a real measurement ID.** `.env.example` stays blank.
  - Worker reads the Scanner row from the gitignored ledger file at runtime; never inlines the value in any committed source (this bead plan included).

**Acceptance:**
- When `NEXT_PUBLIC_GA_MEASUREMENT_ID` is absent, **no script tags or events are emitted** (verify via grep on the rendered HTML and assert zero `googletagmanager`-domain references).
- When set, GA bootstraps + route changes fire `page_view` events with `surface`/`env` dimensions.
- DebugView shows events when running `pnpm dev` with the measurement ID set in `.env.local`.
- Vitest: conditional mount when env var present/absent.
- **Grep gate (added to epic-level acceptance too):** `git grep -nE 'G-[A-Z0-9]{8,12}' apps/ docs/ packages/` returns ZERO matches in any committed file. The PR pre-merge check confirms this.

**Deps:** B2 (analytics wrapper + `@next/third-parties` install).

**Notes:** SSR-safety is delegated to `@next/third-parties` — `GoogleAnalytics` is designed to render correctly in SSR contexts. Acceptance is framed as "no scripts/events when env var absent" per codex audit, not "no GA mounted on SSR" (which would be incorrect framing).

---

### B11 — Route: `/docs/concepts/[term]` + index · Size M · Batch 4

**Goal:** Canonical URL per term. GlossaryTerm clicks land here. Acts as the long-form concept page.

**Scope:**
- Create `apps/explorer/pages/docs/concepts/index.tsx` — index listing all 11 terms with short copy.
- Create `apps/explorer/pages/docs/concepts/[term].tsx` — per-term page: title (`label`), long-register copy, related-terms cross-links (via `GlossaryTerm` inline), "appears in" hardcoded copy.
- Uses `getStaticPaths` + `getStaticProps` driven from `lib/copy.ts`.
- On mount, each `[term]` page fires `trackTermView(slug, "doc_page")` — NOT `trackRecordView` (codex correction).

**Acceptance:**
- All 11 terms have working `/docs/concepts/[term]` URLs.
- 404 for unknown terms.
- Index links to all 11.
- Each page fires `trackTermView(slug, "doc_page")` on mount.
- Related-term cross-links use `GlossaryTerm`.
- Lighthouse accessibility ≥ 95 on each page.

**Deps:** B6 (GlossaryTerm — for related-term cross-links), B9 (content).

---

### B12 — Sweep A: Homepage · Size M · Batch 4

**Goal:** Apply primitives to the homepage stack.

**Scope:**
- `apps/explorer/pages/index.tsx`: `PanelIntro` for `dashboard-activity` and `dashboard-tags` panels.
- `apps/explorer/components/Dashboard.tsx`: integrate the panel intros.
- `apps/explorer/components/ActivityFeed.tsx`: `InfoBubble` next to the first "tagging record" reference in copy; `GlossaryTerm` wrapping "tagged" verb (or equivalent) on each row in a non-noisy way.

**Acceptance:**
- All terms referenced in homepage copy are reachable via at least one primitive.
- No visual regression vs PR #735 baseline screenshots (capture before/after).
- `npx impeccable` detector on apps/explorer ≤ prior baseline of findings.

**Deps:** B4-B8 (primitives), B9 (content), B10 (GA so analytics actually fires).

---

### B13 — Sweep B: Hover preview cards · Size M · Batch 4

**Goal:** Apply primitives to the hover-preview card stack.

**Scope:**
- `apps/explorer/components/RecordCard.tsx`: `SiblingExplainer` on the consent seal (`copyKey: "record-card-consent-seal"`). `GlossaryTerm` wrapping "attribution mode", "tagger", "sponsor" in card copy.
- `apps/explorer/components/TaggingRecordCard.tsx`: same treatment as RecordCard.
- `apps/explorer/components/TagCard.tsx`: `SiblingExplainer` for `tag-card-tokenized-state` when tag is minted. `GlossaryTerm` wrapping "tokenized", "TAG coin".
- `apps/explorer/components/TargetCard.tsx`: `SiblingExplainer` for `target-card-onchain`. `GlossaryTerm` wrapping "target".

**Acceptance:**
- Each card has at least one comprehensibility primitive applied.
- No visual regression vs PR #735 baselines for hover-preview cards.
- Hover preview cards still close on outside-click as before (regression check on existing behavior).

**Deps:** B4-B8, B9, B10.

---

### B14 — Sweep C: Detail pages · Size M · Batch 4

**Goal:** Apply primitives to top-level detail pages.

**Scope:**
- `apps/explorer/pages/tags/[address].tsx`: `PanelIntro` for `tag-detail-header`. `GlossaryTerm` wrapping "tokenized", "TAG coin", "attribution mode", "channel" in detail copy.
- `apps/explorer/pages/channels/[address].tsx`: `PanelIntro` for `channel-detail-header`. `GlossaryTerm` wrapping "channel", "attribution mode".
- `apps/explorer/pages/records/[id].tsx`: `PanelIntro` for `record-detail-header`. `SiblingExplainer` for `record-detail-operation-history`. `GlossaryTerm` wrapping "operation", "attribution mode", "tagger", "target".
- `apps/explorer/pages/users/[address].tsx` (if it exists — confirm before scoping; codex flagged this as missing from the original plan): `GlossaryTerm` wrapping "tagger", "channel" in user-bio copy.

**Acceptance:**
- Each detail page has `PanelIntro` at the top.
- All glossary terms in detail copy are reachable via `GlossaryTerm`.
- No visual regression on existing detail-page layouts.

**Deps:** B4-B8, B9, B10.

**Notes:** If `pages/users/[address].tsx` doesn't exist, the worker should leave a comment in the bead body noting it and skip that file. Do NOT create a users page in this bead — that would be scope creep.

---

### B15 — Sweep D: Tables + nav + empty states · Size M · Batch 4

**Goal:** Apply primitives to the remaining surface area — tables, navigation, and all empty-state slots.

**Scope (explicit file ownership — does NOT touch any file owned by B12-B14):**
- `apps/explorer/components/Navigation.tsx`: `GlossaryTerm` on nav labels ONLY where natural (don't decorate every label).
- `apps/explorer/components/TagsTable.tsx`: `PanelIntro` for `tags-table`. `EmptyStateTeach` for `tags-empty` scenario.
- `apps/explorer/components/DataTable.tsx`: `PanelIntro` for `activity-table` (or accept a prop for the panel key — confirm with reading the component first).
- `apps/explorer/components/TaggingRecordsTable.tsx`: `EmptyStateTeach` for `activity-empty`.
- `apps/explorer/components/ChannelsTable.tsx` (if it exists — confirm before scoping): `PanelIntro` for `channels-table`. `EmptyStateTeach` for `channels-empty`.

**Explicit exclusions** (owned by other sweeps; B15 worker must NOT modify):
- B12 owns: `pages/index.tsx`, `Dashboard.tsx`, `ActivityFeed.tsx`.
- B13 owns: `RecordCard.tsx`, `TaggingRecordCard.tsx`, `TagCard.tsx`, `TargetCard.tsx`.
- B14 owns: `pages/tags/[address].tsx`, `pages/channels/[address].tsx`, `pages/records/[id].tsx`, `pages/users/[address].tsx`.

If B15 worker discovers another empty-state slot outside the enumerated files, they file a follow-up bead — do not encroach on a sibling sweep's territory.

**Acceptance:**
- Each file in the explicit scope list has its planned primitive applied.
- Files in the exclusion list are unmodified by this bead.
- Navigation has minimal `GlossaryTerm` wrapping (favor restraint — fewer than 3 wraps).
- No visual regression on table layouts.

**Deps:** B4-B8, B9, B10.

---

### B16 — SPEC + README update · Size S · Batch 5

**Goal:** Document the comprehensibility system in `apps/explorer/SPEC.md` + `README.md`.

**Scope:**
- `apps/explorer/SPEC.md`:
  - New section "Comprehensibility Surface" listing the 5 primitives + TermDisclosure + props.
  - Routes section: add `/docs/concepts` (index) + `/docs/concepts/[term]`.
  - Analytics section: list events (`page_view`, `term_view`, `external_link_click`, `record_view`, `explainer_expand`) + custom dimensions (`surface`, `env`, `vehicle`).
  - Bump `<!-- last-verified: YYYY-MM-DD -->` to current date.
- `apps/explorer/README.md`:
  - Features list: "Glossary system (`/docs/concepts`) with 11 canonical terms"; "GA4 analytics with surface-scoped dimensions".

**Acceptance:**
- `/ph:doc-audit apps/explorer` passes.
- last-verified bumped.

**Deps:** B11 (route), B12-B15 (sweeps), so SPEC reflects final state.

---

### B17 — `/critique` re-run + H10 score verification · Size S · Batch 5

**Goal:** Verify the epic achieved its primary outcome — H10 (Help & Documentation) score lift from the prior 1/4 baseline.

**Scope:**
- Run `/critique` against `apps/explorer` with the comprehensibility-relevant argument string (similar to the prior critique that scored H10=1/4).
- Capture the new heuristic-score table.
- Compare H10 against baseline. Target: ≥3/4.
- File a memory comment on the epic summarizing the lift; flag any regression ≥1 step in other heuristics.

**Acceptance:**
- `/critique` re-run completed; full report captured in epic comments.
- H10 score documented; ≥3/4.
- No regressions ≥1 step in other Nielsen heuristics.

**Deps:** B11-B16 (everything else done).

---

## Changelog vs v1

- **+ B3 TermDisclosure** (codex audit Q2: shared popover foundation).
- **B11 split → B12-B15** (codex audit Q1: grouped surface sweeps, not L-bead atomization).
- **B1 expanded** to cover panels + empty-states + sibling copy + compile-time-safe slug unions (codex audit Gap 1).
- **B4 (PanelIntro) rewrite** — `panelKey`, always-visible, no popover (codex audit Gap 2).
- **B7 (SiblingExplainer) rewrite** — `copyKey` not `term`; fires `explainer_expand` not `trackTermView` (codex audit Gap 2 + 3).
- **B9 (content) expanded** — now lands all 4 copy categories, not just terms.
- **B10 SSR acceptance reframed** — "no scripts/events when env var absent" (codex audit Gap 5).
- **B11 (route) analytics fix** — fires `trackTermView(slug, "doc_page")` not `trackRecordView` (codex audit Gap 3).
- **B2 expanded** — owns `@next/third-parties` install + adds `vehicle` dimension (codex audit Q3 + Gap 3).
- **B14 (Sweep C) added `/users/[address]`** (codex audit Gap 4).
- **Epic-level acceptance block added** (codex audit Q4).
- **All beads stay at `feature` profile** (codex audit Q5: confirmed).

## Changelog v2 → v3

Absorbed from codex pre-spawn audit pass #2 (2026-05-30):

- **B10 GA ID redacted** from the committed plan text. Worker reads from gitignored ledger at runtime. Grep gate bubbled to epic-level acceptance.
- **B2 expanded** — `trackExplainerExpand(copyKey)` typed tracker exposed; vehicle union pruned (removed `panel_intro` + `sibling_explainer` — they're structural, not term-scoped).
- **B7 analytics tightened** — calls `trackExplainerExpand(copyKey)` from B2 directly; dedupe lives in the tracker.
- **B3 `clickMode` prop added** — disambiguates click-to-pin (InfoBubble) from click-to-navigate (GlossaryTerm). Behavior contract documents desktop + touch semantics for both modes.
- **B5 + B6 updated** to pass `clickMode="pin"` and `clickMode="navigate"` respectively.
- **B15 sweep scope made explicit** — enumerates files owned + files explicitly excluded (no overlap with B12-B14). Catch-all "any other table" language removed.
- **Vitest coverage tightened** in B2, B3, B7 — explicit assertions on analytics event dispatches, click-mode disambiguation, and dedupe behavior.

## Codex v2 Pass Verdict (2026-05-30)

> **V1 FEEDBACK ABSORBED: YES** — v2 materially incorporates the v1 structural fixes: shared disclosure primitive, split sweeps, expanded copy model, analytics corrections, and epic gates.

Per-question answers (v2 open questions):
- **Q1 (sweep groupings):** v3 fix in place — B15 ownership explicit, B12-B14 carve-out documented.
- **Q2 (content bead split):** AS-IS — single content bead with cross-reference list is sufficient if review enforces protocol accuracy.
- **Q3 (TermDisclosure blocking):** AS-IS — B3 blocks only B5/B6 (popover consumers). B4/B7/B8 don't use popover behavior; forcing the dep adds idle time.
- **Q4 (explainer_expand event):** v3 fix in place — kept separate from `term_view`, typed `trackExplainerExpand(copyKey)` exposed in B2.
- **Q5 (acceptance permissiveness):** v3 fix in place — tightened behavioral contracts (analytics events, click modes, unknown-term routing, no-GA-ID grep).

> **OVERALL: Ready after minor tweaks** — and all minor tweaks have been absorbed into v3.

## Next Steps

1. Mike final-review of v3 doc.
2. `br create` the epic + 17 children.
3. `/ph:spawn` with appropriate concurrency (Batch 3 wants up to 7 parallel workers).
4. Standard codex epic+bead review on produced work as normal.

---

**This is a draft v3 — codex-audited twice and ready to enter `br`.**
