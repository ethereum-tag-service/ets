# Tagscan Comprehensibility — Brief & Implementation Plan

**How to use this doc:** every place I want your input has a `> **Mike →**` reply slot. Empty = fine as proposed. Strike-through (`~~text~~`) what you disagree with. Tell me "done with the doc" and I'll turn responses into ordered work.

---

## 1. Working definitions

- **Comprehensibility** = the umbrella term for Tagscan's whole "can a visitor decode what they're seeing" surface. Replaces the narrow "Help and Documentation" framing from Nielsen / the /critique.
- **Goal:** every Tagscan visitor — Jordan, Alex, or Eva — can decode any surface they land on without leaving the page, in vocabulary calibrated for them.
- **Non-goals (NOT building now):**
  - i18n / translation machinery (designing copy storage to be i18n-ready, but no library).
  - A full content management system.
  - Guided onboarding tours / coach marks (modal interruptions; anti-brand).
  - External docs site beyond a `/docs/concepts/[term]` route.

> **Mike →** _agree on scope? anything to add to non-goals?_
Agree
---

## 2. The four pillars

### 2.1 WHO — Audience model

We have three personas from the /critique. Adding explicit primary/secondary assignments per surface so help placement decisions become mechanical.

| Persona | Profile | Comes from | Needs |
|---|---|---|---|
| **Jordan** | Confused first-timer | Social post, Tagcaster, a link in the wild | Definitions, basic orientation, "what is ETS?" |
| **Alex** | Crypto-native power user | Etherscan-style exploration, expects parity | Functional speed, no condescension, BaseScan links |
| **Eva** | ETS-specific evaluator (operator / integrator) | Came to verify a specific record | Protocol-native facts (attribution mode, sponsor roles), no vocabulary lessons |

**Surface → audience map (proposed):**

| Surface | Primary | Secondary |
|---|---|---|
| Homepage (`/`) | Jordan | Alex |
| `/activity` table | Alex | Eva |
| `/records/[id]` | Eva | Alex |
| `/tags` listing | Alex | Jordan |
| `/tags/[id]` | Alex | Eva |
| `/channels` | Alex | — |
| `/channels/[id]` | Eva | Alex |
| `/users` | Alex | — |
| `/users/[id]` | Alex | Eva |

> **Mike →** _persona model + surface map look right? any surface where I have audience wrong?_
Looks right
---

### 2.2 WHERE — IA placement vocabulary

Six **vehicles** — each has a specific role, don't mix them:

| Vehicle | What it is | When to use | Audience |
|---|---|---|---|
| **PanelIntro** | One calm sentence under panel headers (`text-xs text-base-content/55`) | Always-visible context for what the panel contains | Jordan |
| **InfoBubble** | Small `i` glyph next to a term; tap/hover reveals short tooltip + "learn more" link | Per-term definitions on first-encounter surfaces | Jordan |
| **GlossaryTerm** | Inline word with dotted underline → tooltip on hover | Mid-prose terms that need clarification without breaking flow | Jordan + Alex |
| **SiblingExplainer** | Small block adjacent to a complex section | When a section needs structural context (e.g. operation history on `/records/[id]`) | Jordan + Alex |
| **EmptyStateTeach** | Empty states that explain what would appear + how to make it appear | Every empty state, not just `"No tags yet"` | Jordan |
| **DocPage** | `/docs/concepts/[term]` long-form canonical definition | Single source of truth; tooltips link here for "learn more" | All audiences |

**Placement rules:**
1. **Redundancy is allowed.** Same definition can appear in PanelIntro + InfoBubble + DocPage. Vehicles aren't mutually exclusive — they serve different reading modes.
2. **DocPage is the single source of truth.** All shorter forms (PanelIntro, InfoBubble) are *derived* from the DocPage entry. Edit one place, propagate.
3. **Higher-audience surfaces get fewer vehicles.** Eva's `/records/[id]` doesn't need GlossaryTerm dots everywhere; she knows the terms.
4. **First-time-on-page principle.** Each term gets InfoBubble or GlossaryTerm treatment on its *first* appearance per page; subsequent appearances stay plain.
5. **Help text never blocks primary content.** Tooltips can't obscure data, intros sit *above* the data, sibling explainers sit *beside* it.

> **Mike →** _vehicles cover what you'd reach for? any vehicle missing, or any to drop?_
Love this
---

### 2.3 WHAT — Voice, register, glossary baseline

**Voice principles** (anchored to Mike's brand persona):
- Crisp, concise, unsentimental. No hedging ("might be", "could potentially"). No hype.
- Confident, opinionated, refined.
- Calibrated up, not down — Jordan gets clarity, not condescension.
- Active voice. Subject-verb-object.
- No emojis.

**Two registers:**

| Register | Length | Where | Example |
|---|---|---|---|
| **Short** | ≤ 80 chars, single sentence | InfoBubble, GlossaryTerm tooltip, PanelIntro | "A tagging record binds tag(s) to a target with onchain provenance." |
| **Long** | 150–400 words, structured | DocPage at `/docs/concepts/[term]` | What it is · Why it exists · Example · Related terms |

**Glossary baseline — the terms that need definitions.** Draft short-form below; you'll want to edit.

| Term | Short form draft |
|---|---|
| **Tagging record** | A onchain record binding tag(s) to a target with provenance (who tagged what, where, why). |
| **Tag** (ETS) | A registered onchain entity. Distinct from a "tag" in the colloquial sense — ETS tags are protocol primitives. |
| **Target** | The thing being tagged — a URL, an NFT, a wallet address. Identified by URI. |
| **Channel** | The venue that facilitated the tagging — an app, integrator, or contract that wrote the record. |
| **Tagger** | The wallet credited as the originator of the record. |
| **Attribution mode** | How strongly the tagger consented: `asserted` (channel asserted), `delegated` (pre-authorized), `self` (signed directly), `direct` (own wallet). |
| **Tokenized** | The tag has been minted as a TAG coin on Clanker. Distinct from "registered" — most tags are registered first, tokenized later. |
| **Registered** | The tag exists as a protocol entity but has not been tokenized. |
| **TAG coin** | The ERC-20 form of a tokenized ETS tag, minted via Clanker. |
| **Sponsor roles** | Who paid for the record's onchain costs: gas (network fee), fee (protocol fee), settlement (deferred payer). |
| **Operation** | A discrete event on a tagging record. Lifecycle: `CREATE`, `APPEND`, `REPLACE`, `REMOVE`. |

> **Mike →** _per-term comments below if you want; otherwise blank = fine as drafted_:
> - tagging record:
> - tag:
> - target:
> - channel:
> - tagger:
> - attribution mode:
> - tokenized:
> - registered:
> - tag coin:
> - sponsor roles:
> - operation:

> **Mike →** _any terms missing from this baseline?_
Yes!!
---

### 2.4 HOW — Components, copy storage, triggers, i18n-readiness

#### Component primitives

```tsx
// apps/explorer/components/comprehensibility/PanelIntro.tsx
<PanelIntro panelKey="activity" />
// → renders the COPY.panels.activity.intro string

// apps/explorer/components/comprehensibility/InfoBubble.tsx
<InfoBubble termKey="taggingRecord" />
// → tiny `i` icon; tap/hover shows tooltip with short form + "learn more →" link to /docs/concepts/tagging-record

// apps/explorer/components/comprehensibility/GlossaryTerm.tsx
<GlossaryTerm termKey="attributionMode">attribution mode</GlossaryTerm>
// → wraps inline; dotted underline at rest; hover/tap reveals tooltip

// apps/explorer/components/comprehensibility/SiblingExplainer.tsx
<SiblingExplainer copyKey="operationHistory" />
// → small block beside a section

// apps/explorer/components/comprehensibility/EmptyStateTeach.tsx
<EmptyStateTeach copyKey="noActivity" />
// → empty state pulling from COPY.empty.noActivity
```

#### Copy storage — `apps/explorer/lib/copy.ts`

Single source of truth. Typed, TS-narrowed, grep-able.

```ts
export const COPY = {
  panels: {
    activity: {
      intro: "A tagging record binds tag(s) to a target with onchain provenance.",
    },
    tags: {
      intro: "Tags become TAG coins once they meet protocol-defined usage.",
    },
  },
  terms: {
    taggingRecord: {
      label: "tagging record",
      short: "A onchain record binding tag(s) to a target with provenance.",
      docPath: "/docs/concepts/tagging-record",
    },
    attributionMode: {
      label: "attribution mode",
      short: "How strongly the tagger consented: asserted, delegated, self, or direct.",
      docPath: "/docs/concepts/attribution-mode",
    },
    // ...
  },
  empty: {
    noActivity: {
      title: "No tagging activity yet",
      body: "Be the first via Tagcaster, t4ag, or the CLI.",
    },
  },
} as const;

// Typed accessor — refs to non-existent keys fail at compile.
export type TermKey = keyof typeof COPY.terms;
export type PanelKey = keyof typeof COPY.panels;
```

Tooltip components do `COPY.terms[termKey]` and render `.short` + a link to `.docPath`. DocPage long-form lives separately in `apps/explorer/pages/docs/concepts/[term].tsx` reading from a parallel `LONG_FORM` map (so the short-form file stays small and grep-friendly).

#### Trigger / interaction model

This is the same problem as the **mobile/touch model for hover cards** (parking lot item #2) — they unify here. One decision, both apply.

Proposed model:
- **Desktop**: hover opens tooltip (200ms delay), click pins it (persistent until click-outside).
- **Touch**: tap toggles. Tap outside dismisses.
- **Keyboard**: focusable (`tabindex=0`), `Enter` / `Space` toggles, `Esc` dismisses.
- **A11y**: `aria-describedby` on the trigger, `role="tooltip"` on the bubble.

> **Mike →** _hover-then-pin OK as the desktop model? mobile tap-to-toggle correct? anything else?_

#### Glyph for InfoBubble

`i` in a circle (less interrogative than `?`), 14px, `text-base-content/40` at rest, `text-base-content/70` on hover, no chartreuse (chartreuse stays for inline links + tag chips).

> **Mike →** _glyph + sizing OK? want to see a quick mock first?_
We can adjust one we see it.
#### i18n-readiness — what we build now vs later

**Now**: centralize all copy in `lib/copy.ts` with typed keys. That's it.
**Later** (when a second locale ships): swap the consumer side from `COPY.terms[key].short` to `t("terms.key.short", locale)` resolver. Keys stay the same, components stay the same. Pain-free migration.

**Don't add now**: `next-i18next`, `react-intl`, language toggle UI, translation pipeline. All premature given English-only pre-launch.

> **Mike →** _agree on the no-i18n-machinery-now call?_
Agree
---

## 3. Phase plan

### Phase 1 — Lock the system (this brief)
- Lock the four pillars, the vehicle vocabulary, the glossary baseline, the component API shape, the interaction model.
- **Output**: this doc, signed off.

### Phase 2 — Build the primitives + initial copy
- Build the 5 components (PanelIntro, InfoBubble, GlossaryTerm, SiblingExplainer, EmptyStateTeach).
- Build `lib/copy.ts` with the ~11 glossary entries from §2.3 + the initial PanelIntro + EmptyStateTeach copy.
- Build the `/docs/concepts/[term]` route + long-form copy for ~3 most important terms (tagging record, attribution mode, tokenized vs registered) — rest can be empty placeholders linking to a stub.
- One commit (or short bundle) per primitive.
- **Output**: working components, ~11 terms wired, no surfaces touched yet.

### Phase 3 — Sweep the surfaces
- Homepage first (Jordan needs it most).
- `/records/[id]` next (Eva's surface — selective: only `attributionMode`, `sponsor roles` get GlossaryTerm).
- `/activity` table.
- Detail pages last.
- **Output**: every surface in the audit has the appropriate vehicles wired.

### Phase 4 — Measure + iterate (post-launch)
- Use GA events (next section) to track which terms get tapped most.
- Iterate copy based on signal — drop terms nobody opens, expand terms with high open-rate-but-fast-close (suggests unsatisfying definition).

---

## 4. Google Analytics 4 — install, configure, wire up

You have the property; we wire it. Recommended approach: **`@next/third-parties`** (Next.js's official wrapper for GA4, available in 14.x — the explorer is on 14.2.35 so it's free).

### 4.1 Install

```bash
pnpm --filter @ethereum-tag-service/explorer add @next/third-parties
```

### 4.2 Configure

**Env var** — add to `apps/explorer/.env.example`:

```
# Google Analytics 4 measurement ID (e.g. G-XXXXXXXXXX)
NEXT_PUBLIC_GA_MEASUREMENT_ID=
```

Then set the real value in:
- `apps/explorer/.env.local` (your local dev).
- Vercel project env vars (preview + production deployments). Add via `vercel env add NEXT_PUBLIC_GA_MEASUREMENT_ID` or the dashboard.

> **Mike →** _share the GA4 measurement ID (the `G-XXXXXXXXXX` string) and I'll put it in the right places, OR confirm you'll add it to Vercel yourself._
You have the ids, and should handle this in your deployments.


### 4.3 Wire up — root mount + Pages Router route-change tracking

In `apps/explorer/pages/_app.tsx` — add `GoogleAnalytics` mount conditional on the env var being set:

```tsx
import { GoogleAnalytics, sendGAEvent } from "@next/third-parties/google";
import { useRouter } from "next/router";
import { useEffect } from "react";

const GA_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;

export default function App({ Component, pageProps }: AppProps) {
  // Pages Router needs explicit route-change tracking. App Router gets it free.
  const router = useRouter();
  useEffect(() => {
    if (!GA_ID) return;
    const onRouteChange = (url: string) => sendGAEvent({ event: "page_view", page_path: url });
    router.events.on("routeChangeComplete", onRouteChange);
    return () => router.events.off("routeChangeComplete", onRouteChange);
  }, [router.events]);

  return (
    <>
      <Component {...pageProps} />
      {GA_ID && <GoogleAnalytics gaId={GA_ID} />}
    </>
  );
}
```

GA is gated on the env var — local dev without `NEXT_PUBLIC_GA_MEASUREMENT_ID` set runs without GA, no console noise.

### 4.4 Custom events — the comprehensibility feedback loop

This is what makes "not set in stone" operational. Build a thin `lib/analytics.ts` wrapper:

```ts
import { sendGAEvent } from "@next/third-parties/google";

export function trackTermView(termKey: string, vehicle: "info_bubble" | "glossary_term" | "doc_page") {
  sendGAEvent({ event: "term_view", term: termKey, vehicle });
}

export function trackExternalLink(destination: "basescan_tx" | "basescan_addr" | "web_url" | "clanker", url: string) {
  sendGAEvent({ event: "external_link_click", destination, url });
}

export function trackRecordView(recordId: string) {
  sendGAEvent({ event: "record_view", record_id: recordId });
}
```

Then in the InfoBubble / GlossaryTerm components, on hover/tap, fire `trackTermView(termKey, "info_bubble")`. The DocPage fires `trackTermView(termKey, "doc_page")` on mount.

**What we learn from this:**
- Which terms get opened most often (= biggest comprehensibility gaps).
- Which terms get opened then immediately closed (= unsatisfying definition).
- Which surfaces are visited most (helps with audience-surface map calibration).
- Which external links get the most clicks (helps with priority for BaseScan-icon vs ↗ decision).

> **Mike →** _the event set above feel right? want to add/drop any events?_
this is good start 

### 4.5 Privacy / consent considerations

Flagging, not building:
- GA4 sets cookies; **GDPR requires consent banner for EU visitors**. Pre-public Tagscan is probably below the threshold to worry, but worth a consent-banner decision before any public launch announcement.
- **Vercel Analytics** is a cookie-less alternative that doesn't require a banner — worth knowing if Mike ever wants to swap. But GA4 has richer event tooling, which we want.
- For now: ship GA4 unconsented since Tagscan is pre-public testnet. Add a consent banner before any production launch.

> **Mike →** _OK to defer the consent-banner question until mainnet/public-launch prep?_
yes
---

## 5. Open decisions for you (a quick scan-and-react list)

1. **Scope + non-goals** (§1) — agree?
2. **Audience surface map** (§2.1) — any audience assignments wrong?
3. **Vehicle vocabulary** (§2.2) — missing any vehicle, or any to drop?
4. **Glossary baseline** (§2.3) — per-term edits + any terms missing?
5. **Interaction model** (§2.4) — hover-pin desktop / tap-toggle touch — confirm?
6. **InfoBubble glyph** (§2.4) — `i`-in-circle, ink/40 — confirm or mock first?
7. **No-i18n-machinery-now** (§2.4) — confirm?
8. **GA4 measurement ID** (§4.2) — share it OR confirm you'll add to Vercel?
9. **GA4 event set** (§4.4) — feel right?
10. **Consent banner** (§4.5) — defer until mainnet/public?

> **Mike →** _anything missing from this brief that should be in here?_
This is solid!
---

When you're done, tell me and I'll read back + start on Phase 2 (the components + `lib/copy.ts` + the docs route) plus the GA wiring in parallel.
