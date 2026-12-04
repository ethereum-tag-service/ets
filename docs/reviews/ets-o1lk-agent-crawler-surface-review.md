# Tagscan `ets-o1lk` review: agent and crawler information surfaces

**Reviewed:** 2026-11-28  
**Scope:** Completeness of epic `ets-o1lk` and its 16 child beads, with emphasis on making Tagscan useful and unambiguous to agents, search crawlers, and other automated readers.  
**Overall assessment:** Strong direction and unusually good semantic-HTML intent. The epic is not yet a complete machine-surface contract. Several important choices are delegated to implementation without acceptance criteria, and the “JSON unchanged” requirement conflicts with the likely need for stable, paginated, documented public data surfaces.

## What is already strong

- The machine-first goal is expressed as a testable implementation posture: server-rendered HTML, no required JavaScript, semantic elements, and real URLs for alternate representations.
- The page inventory covers the main registry entities and relationships: records, tags, targets and observations, channels, and users.
- Provenance is treated as first-class data. The target-data titles and descriptions are observations, not canonical target truth; the epic retains attribution and transaction references.
- Every page is intended to expose crawlable links, absolute UTC timestamps, machine-readable full values for shortened text, and alternate JSON/Atom views.
- The work is decomposed into a sensible dependency chain, with a design contract and rendering decision before broad page implementation, and cutover last.
- This direction aligns with the protocol boundary: Tagscan is a consumer of the indexed graph, not a protocol processor. Its derived views must remain clearly distinguishable from protocol facts.

## Findings to resolve

### P1 — Define a stable machine-readable public contract

Child `.4` says `/<list>.json` returns “the subgraph response, unchanged,” but does not define which subgraph query/response, schema version, endpoint/network identity, or compatibility policy. An upstream GraphQL schema change could silently change an advertised public interface. Returning raw subgraph shape also couples clients to indexer implementation details.

**Recommendation:** Choose and document whether these routes are intentionally transparent subgraph pass-throughs or stable Tagscan API responses. If pass-through is retained, specify the exact query per route, include the chain/network and subgraph identity, document that the schema follows the subgraph, and set expectations for breaking changes. If stable Tagscan responses are desired, version them and define their schema and error envelope. Do not leave “unchanged” open to interpretation.

### P1 — Make pagination discoverable and complete for crawlers

The epic says pagination is shared as `?page=N`, but does not specify page-size limits, deterministic sort and tie-break rules, behavior for invalid/out-of-range pages, total count or next-page discovery, or whether all pages are enumerable from HTML, JSON, Atom, and the sitemap. `rel=next/prev` is useful but not uniformly consumed by crawlers.

**Recommendation:** Define a deterministic ordering with a unique tie-breaker; stable page size; canonical URL for each page; explicit first/next/previous links; and handling for invalid pages. Ensure list HTML contains ordinary links to every adjacent page and that JSON/Atom expose the same continuation state. Define sitemap index/sharding thresholds and coverage for entity detail pages. Avoid relying on query-parameter URL guessing.

### P1 — Specify identity and link resolution across chains

The target detail URL is `/targets/<id>` and chain ID appears in the observation identity in the target-data spec, but the epic does not state whether IDs are unique across networks or how URLs remain unambiguous if Tagscan adds networks. The same concern applies to record IDs, addresses, transaction links, and canonical URLs.

**Recommendation:** State the network scope of every identifier and URL. If one deployment can cover multiple chains, include chain identity in route/data identifiers or define a canonical network namespace and collision behavior. Put chain ID, network name, contract addresses, and relevant subgraph endpoint in a visible machine-readable site-level description and in data representations.

### P1 — Preserve provenance and distinguish facts from derived views

The detail-page task mentions the selected observation and all observations, but does not require the selection policy, selection timestamp, observation identity, validation/classification state, or enough source coordinates to independently verify the source log. “Selected observation” can be misread as canonical truth. The existing explorer spec states that observations coexist and consumer selection is derived; the target-data spec defines observation identity as `(chainId, transactionHash, logIndex)`.

**Recommendation:** Require every observation representation to expose its observation ID/log coordinates, submitted-by/tagger, channel, attribution mode/rank, block and transaction coordinates, target-data hash/version, classification, and a link to the source transaction. Label the displayed selection as Tagscan’s current consumer-selected view, name the policy, and retain access to all observations, including invalid or unknown ones where indexed. Include `selected` as a derived flag only with an explicit policy/version, never as a protocol field.

### P1 — Resolve one rendering versus two mobile representations

The design child explicitly leaves open whether phones use a second no-JS rendering or one rendering with a media query. The phone-treatment bead then assumes a different sentence/list presentation but does not settle delivery. A media query cannot change semantic table structure into a sentence list; duplicate representations risk duplicated content and confusing screen-reader/crawler output.

**Recommendation:** Decide in the ADR whether one semantic table stays on all widths (with accessible horizontal handling) or server-rendered duplicate views are emitted with one hidden accessibly at each breakpoint. If duplicate markup is chosen, specify how hidden content is excluded from accessibility and indexing and prove no-JS behavior. Make the choice consistent across every list, not just `/activity`.

### P2 — Define Atom feed completeness and update semantics

The Atom task names entry fields and `rel=next`, but not feed ID, self link, alternate HTML link, stable update timestamps, page size/window, author identity semantics, deletion/removal behavior, or what an update to a record means. The UI’s records may reflect later operations, while ordering may reflect creation time; feed consumers need a consistent contract.

**Recommendation:** Specify RFC 4287 feed metadata and stable entry IDs, `self`/`alternate` links, deterministic ordering, and the relationship between record creation and later operations. Decide whether the feed represents latest records or latest operations. If it represents records, expose creation and last-operation times separately and define how revised entries update. Ensure pagination can reach the complete history rather than only a moving recent window.

### P2 — Add representation negotiation and cache semantics

The epic lists `.json`, `.atom`, GraphQL demonstration HTML, ETag, Last-Modified, and Cache-Control but not `Accept` behavior, `Vary`, conditional request behavior, validators per representation/page, or how subgraph lag and freshness affect validators. `Last-Modified` may have insufficient precision for multiple index changes in one second.

**Recommendation:** Document whether extensionless routes negotiate content types or remain HTML-only; set correct content types and `Vary: Accept` if negotiation exists. Define ETag/conditional GET semantics separately for HTML, JSON, and Atom. Define cache freshness, stale/error behavior, and a validator source that accounts for subgraph indexed block and response parameters. Include `X-Robots-Tag` only where needed (e.g. internal status or duplicate query variants).

### P2 — Clarify crawler discovery, duplicate URLs, and crawl boundaries

Sitemap, robots, and canonical are named, but the epic does not specify which routes are canonical, how `.json`/`.atom`/GraphQL pages advertise alternates, whether pagination URLs are indexable, or how search results/internal status/query variants are treated. Robots is not an access-control mechanism.

**Recommendation:** Define an explicit indexability matrix: canonical HTML entity/list pages; alternate machine representations; indexable pagination policy; noindex treatment for search result pages and internal status; and sitemap membership. Keep robots rules consistent with this policy and never rely on robots to protect private status information. Specify canonical URL host, scheme, trailing slash, and query handling.

### P2 — Make failure responses machine-actionable

The search and crawl/cache tasks ask for plain errors, but do not define HTTP status codes, response content types, error-page minimum fields, or behavior when the subgraph is unavailable/behind. A friendly HTML 200 error page looks like success to many crawlers and agents.

**Recommendation:** Define status and representations for not found, invalid input, rate limiting, and upstream/indexing failure. Preserve correct HTTP status codes for HTML and machine views; provide a concise error code/message plus retryability and indexed-block context where relevant. Specify whether stale cached data is served during upstream failure.

### P2 — Avoid accidentally turning GraphQL guidance into a crawler dead end

The GraphQL route intentionally does not run submitted queries, which avoids an open proxy. However, the epic says “exact query” without specifying variables, safe endpoint discovery, query stability, or whether the linked `.json` is the same dataset/window. Agents need executable examples that cannot accidentally query a different network or unbounded dataset.

**Recommendation:** Show endpoint, network/chain, exact bounded query, variables, and curl command; label the query as an example and clearly identify the endpoint owner and limits. Link to the matching JSON representation and document when their shapes differ. Do not echo arbitrary user input as executable query content.

### P3 — Add an agent-oriented site map and entity relationship guide

The page design makes relationships navigable, but there is no explicit compact machine-readable inventory of routes, identifiers, entities, and their links. Agents otherwise need to infer the data graph page by page.

**Recommendation:** Add a concise `/llms.txt` or equivalent discovery document if useful, plus a stable `/about` or machine-readable site descriptor listing network, entities, canonical routes, alternate formats, search, pagination conventions, and authoritative source links. Keep it generated from the same route/data configuration where practical. This is additive; semantic HTML and the existing JSON/Atom representations remain the core.

## Semantic HTML and machine-surface audit

**Assessment:** The markup direction is good, but the catalog is not yet optimal as a machine surface. It mixes elements that expose data reliably, elements whose semantics are narrower than the proposed use, and human disclosure controls. Keep useful human-facing affordances when they do not hide, alter, or ambiguously label machine-relevant facts. Semantic HTML is a useful baseline; it is not a substitute for stable IDs, explicit relationships, or a defined JSON/Atom contract.

| Proposed feature | Machine-surface value | Recommendation |
|---|---|---|
| `<time datetime>` with absolute UTC | High. `datetime` gives a parseable instant while text remains readable. | Keep. Require timezone-qualified ISO 8601 values and distinguish record creation, operation time, observation time, and index freshness rather than overloading one timestamp. |
| `<data value>` for shortened IDs, addresses, hashes, wei | High if the value is canonical and typed by context; the element itself does not define a universal identifier format. | Keep for visible short forms, with full canonical value in `value`. Define formats (e.g. lowercase `0x` hex, decimal integer wei) and use the same values in JSON/Atom. Do not use it as the sole source of identity or metadata. |
| `<th scope="row">` for record ID | High for table navigation and row association; the ID should be a link to the canonical record URL. | Keep. Put a stable, full ID in the row header and ensure the table has a caption and scoped column headers. |
| `<bdi dir="auto">` on user text | Good bidi isolation and safer display; little extra machine data by itself. | Keep as a presentation safeguard for untrusted/mixed-direction text. Pair with escaping and explicit canonical values; avoid wrapping large semantic structures unnecessarily. |
| `<wbr>` in long URIs | Human readability aid; no machine data added. | Keep where it improves line wrapping. It must not insert characters or change the `href`, displayed canonical URI, or copyable value. |
| `translate="no"` on tags, IDs, addresses, code | Helps preserve literal strings in translation tools; not an identifier or crawler contract. | Keep on literal protocol strings where translation could corrupt them. Do not apply broadly to explanatory prose. |
| `<mark>` for tags / tokenized tags | Weak or misleading. `<mark>` denotes text highlighted for relevance, not “tag” or “tokenized.” | Do not use it to encode tag type or tokenization. A normal link with visible `#tag` text is clearer. If tokenized, expose the coin address and state as ordinary labeled fields and in structured data. `<mark>` is fine only for actual search-term highlighting. |
| `<cite>` for target titles | Semantics do not mean “target title” or “untrusted observation”; `cite` is for a title of a cited work. | Use plain text, such as `<span>` or heading text, with explicit context (“Title reported by observation …”) and links. Retain `<cite>` only when the value really is the title of a work being cited. |
| `<blockquote cite="tx">` for target-data descriptions | `cite` is a URL attribute for a source, but its value is not normally exposed as a visible provenance label and does not make the quote verifiable. | A blockquote may suit a substantial quoted description, but render a visible “Submitted in transaction” link and observation details. Don’t rely on the `cite` attribute alone; use the source transaction URL as a normal link. |
| `<del datetime cite>` for removed records | Risk of semantic mismatch. `del` means content was deleted from the document, not that a protocol record’s tag set changed or a target was removed. | Reserve `<del>` for content actually deleted/superseded in the represented document. For protocol REMOVE operations, state “removed” as an operation fact and link to the operation/transaction; don’t strike through the persistent record or imply it was erased. |
| `details` / `summary` for definitions and observation details | Useful native human disclosure; content may be closed initially and less discoverable to some extractors. | Keep for supplementary detail. Put record identity, current state, provenance summary, and important relationships in initially visible content. Ensure the summary names what is inside and the details remain present in server HTML. |
| Popover for target details | Human convenience, not a dependable primary data surface; hidden/interactive content may be missed by lightweight crawlers or extraction tools. | Keep as optional enhancement only. Repeat key provenance and target identity on the target page and in the main HTML, with a normal link. A no-JS user must still reach the complete detail page. |
| `<search>` element and GET form | The form is machine-usable if it has a named input, action, and method; the wrapper adds little data semantics. | Keep the ordinary GET form and visible label. Verify keyboard use and no-JS submission. Treat `<search>` as a useful landmark, not a crawler API. |
| `aria-current` | Helps assistive technology understand current navigation; not a general crawler signal. | Keep for navigation and current pagination links, alongside normal `href` links and clear visible text. |
| `rel="next"` / `rel="prev"` | Potentially useful hints, but not sufficient for discovery or a pagination contract. | Keep in HTML head or links if supported, and also provide visible, crawlable next/previous anchors and explicit pagination data in JSON/Atom. |
| Schema.org `Dataset` JSON-LD / `DataDownload` | Useful only if properties accurately describe actual datasets and downloadable representations. | Keep if validated against Schema.org and the linked distributions resolve with accurate media types, URLs, and scope. Do not claim completeness, downloadability, or canonical status beyond what the endpoint provides. Link to the relevant entity/list rather than emitting one generic Dataset blob on every page. |
| Atom feed | Strong standardized machine surface for feed consumers; complements, but does not replace, HTML and JSON. | Keep. Complete the feed contract in the P2 finding above: stable IDs, self/alternate links, timestamps and pagination/update semantics. |
| `rel="alternate"` | Useful relationship between HTML and machine representations. | Keep on every applicable list and detail representation, with correct `type` and absolute or resolvable URLs. Ensure the alternate is actually the same scope and entity set. |
| Sitemap and robots | Important discovery hints, but neither describes the full data model nor provides access control. | Keep, governed by an explicit indexability matrix. Sitemap must include canonical pages and reachable pages; robots policy must not be treated as privacy protection. |
| ETag / Last-Modified | Strong HTTP-level machine surface for cache validation, independent of document semantics. | Keep. Define validators per representation and page, conditional request behavior, and their relationship to subgraph indexed state. |
| Row IDs / element IDs | Useful only if stable and intentionally addressable; arbitrary DOM IDs are not entity identity. | Use predictable fragment IDs only where deep linking is supported. Base identity on canonical URLs and explicit data values, not DOM IDs. |

### Principles for the catalog

1. **Put primary facts in ordinary server-rendered content.** Human-oriented labels, summaries, and disclosures are welcome, but key identity, state, provenance, and relationships must not exist only in popovers, client state, ARIA text, or microdata attributes.
2. **Use native elements for their actual meaning.** Avoid overloading `<mark>`, `<cite>`, or `<del>` with ETS-specific meanings that HTML consumers will interpret differently.
3. **Pair display forms with canonical values.** A shortened address can remain readable to people while a machine can recover the complete value. The same canonical value must appear consistently in links and alternate representations.
4. **Prefer links and labeled text for relationships and provenance.** A visible linked transaction or observation ID is more robust than provenance stored only in a `cite` attribute.
5. **Keep alternate formats authoritative within their declared scope.** HTML, JSON, Atom, and JSON-LD should agree on entity identity, network, ordering/window, and provenance; state the exceptions explicitly.
6. **Treat enhancements as additive.** CSS, popovers, and interaction can improve human scanning, provided the complete useful record remains available without JavaScript and enhancement never changes or hides the machine contract.

The current catalog should therefore be edited in `.1` to distinguish **machine contract** (canonical values, visible relationships, alternate representations, HTTP metadata) from **human/accessibility presentation** (bidi isolation, wrapping, disclosures, current-navigation cues). Both belong in the design, but only the first should be counted as additional machine surface area.

## Completeness by child bead

| Bead | Assessment |
|---|---|
| `.1` Plain-HTML design language | Good foundation. Add network identity, indexability/canonical rules, representation contract, and observation provenance requirements. |
| `.2` Rendering architecture ADR | Must resolve mobile rendering and define cache/conditional response feasibility and correct MIME handling for HTML/JSON/Atom. |
| `.3` Shared shell/helpers | Add metadata helpers for network/chain, record/observation identity, canonical/alternate links, and accessible hidden/duplicate mobile content if selected. |
| `.4` List views | Highest-risk underspecification: schema stability, sort/tie-break, pagination completeness, Atom lifecycle semantics, and error contract. |
| `.5` Activity | Define whether order means creation or latest operation and represent both times if needed; preserve stable links and status for removed records. |
| `.6` Record detail | Require full provenance coordinates and all operation fields, including operation identity/time/action and separate creation vs latest-operation semantics. |
| `.7` Tags | Define tokenization state/status vocabulary and stable address/network scope; list/detail JSON/Atom behavior should be explicit. |
| `.8` Targets | Strong coverage, but require all observation classifications and IDs, explicit selection-policy disclosure, and stable target identity. |
| `.9` Channels/users | Define role vocabulary and whether lists are complete, ranked, or capped; make address/network identity explicit. |
| `.10` Home | Minimal approach is sound; ensure protocol counts state their indexed-block/freshness context. |
| `.11` Search | Define HTTP status, canonical/noindex policy, query limits, and exact/ambiguous match semantics for agents. |
| `.12` Concepts/status | Keep protocol explanations distinct from consumer policy; ensure internal status is not publicly indexable or treated as protocol state. |
| `.13` Phone treatment | Blocked on ADR decision; acceptance criteria should include screen-reader behavior and one-source-of-truth semantics in addition to viewport width. |
| `.14` Crawl/cache | Define indexability matrix, conditional GET, validator source, error statuses, and sitemap completeness. |
| `.15` Cutover | Add redirect/URL preservation and rollback criteria; production screenshots alone do not verify machine contracts, crawl reachability, or conditional requests. |
| `.16` Refinements | Fine as a post-launch placeholder, but should not own unresolved launch-blocking IA decisions such as nav order if those affect link discovery. |

## Suggested acceptance gates for the epic

Add a compact epic-level “machine surface acceptance” section. At minimum:

1. Every entity has a stable canonical URL, explicit network identity, and linked relationships to related entities.
2. Every list has deterministic ordering, complete adjacent-page discovery, matching HTML/JSON/Atom scope, and declared schema/compatibility behavior.
3. Target data exposes all observation provenance and clearly labels Tagscan’s selection as a consumer-derived view.
4. HTML works with JavaScript disabled; machine views return correct content types and status codes; alternate links and canonical links resolve.
5. Sitemap coverage matches the documented indexability policy; robots does not stand in for access control.
6. Conditional GET and cache freshness work independently per representation, and freshness is tied to indexed data state.
7. Cutover preserves existing stable routes or documents redirects, has a rollback path, and verifies machine endpoints and crawlability on preview/production.

These gates should be divided among `.1`, `.2`, `.4`, `.14`, and `.15` rather than adding a broad new implementation bead.

## Bottom line

The epic is ready to guide the plain-HTML rebuild, but not yet ready to serve as a complete agent/crawler contract. Before implementation hardens the routes, close the P1 decisions on public JSON stability, pagination, network-scoped identity, observation provenance, and mobile delivery. Then add explicit crawl/indexability, Atom lifecycle, cache/error, and cutover acceptance criteria. This will let independent agents consume Tagscan predictably without confusing indexed facts, derived selections, and display choices.

## Sources reviewed

- Beads: `ets-o1lk` and children `.1`–`.16`.
- `apps/explorer/SPEC.md` — stable route inventory, existing target-observation model, fee and operation semantics, and search behavior.
- `docs/architecture/ETS-PROTOCOL-CONSTITUTION.md` — protocol/application boundary and no-processor principle.
- `docs/architecture/AUTONOMOUS-TARGET-DATA-SPEC.md` — immutable observation identity and append-only semantics.
- `apps/explorer/docs/INFORMATION-ARCHITECTURE.md` — existing explorer information hierarchy.
