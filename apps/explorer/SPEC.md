<!-- last-verified: 2026-12-04 -->
# apps/explorer — Public Interface Specification

Tagscan, the scanner at `https://sepolia.scan.ets.xyz` (Base Sepolia, chain
84532): plain semantic HTML and machine views served by App Router route
handlers, plus the internal operational API.

- What every page and view must contain: [docs/design/PLAIN-HTML.md](../../docs/design/PLAIN-HTML.md).
- How it is produced (rendering, cache mechanics, phone restack,
  `subgraph_behind`, cutover): [ADR-003](../../docs/architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md).

No page needs client JavaScript. The only `<script>` elements are
`application/ld+json` and, on a production deployment with
`NEXT_PUBLIC_GA_MEASUREMENT_ID` set, the shell's GA4 snippet (PLAIN-HTML.md
§1 register).

## Target data model

Targets have no canonical metadata. Display titles, descriptions, and images
come from immutable `TargetDataObservation` entities (spec
`docs/architecture/AUTONOMOUS-TARGET-DATA-SPEC.md` §11); conflicting
observations coexist and Tagscan selects which to display entirely
consumer-side (`lib/observations.ts`): attribution rank descending, block
timestamp descending, log index descending. Selected values are always
labeled with their provenance and never presented as canonical truth. Safe
rendering per spec §11.4: all observation values render as escaped text,
links only through `safeExternalUrl` (http/https). There is no enrichment
service and no deferred-enrichment model.

## Channel URL and description

`Channel.url` and `Channel.description` (subgraph v0.1.5, `ets-zpdc.32`) are
set by the channel's owner; the contract accepts any bytes for both. Tagscan
shows them on `/channels` (URL and Description columns) and on
`/channels/<address>` (fields "URL (set by channel owner)" and
"Description (set by channel owner)"), states that the owner set them, and passes them
through in `/channels.json`. Rules, in full in PLAIN-HTML.md §7 "Channel URL
and description":

- Both render as escaped text. A null or blank value states "none".
- The URL is a link only when `ownerHttpsLink` (`lib/url.ts`) passes it: an
  `https://` URL of URI characters only, with no credentials, whose host as
  written is the host it opens. The link carries
  `rel="external nofollow noopener"`. Any other value is text.
- Tagscan requests nothing from the URL: no image, no favicon, no preview.
- Neither value appears in a `<title>`, a meta description or an Atom entry.

## Fees and cost

ETS Core charges two protocol fees per raw input: `taggingFee` per new tag
and `targetDataFee` per input carrying target data. Tagscan reads both from
the subgraph (fields added in v0.1.2; Tagscan reads v0.1.5):

- `/activity` Cost column = `TaggingRecord.gasCostWei` (creation transaction)
  + `TaggingRecord.totalFeeWei` (the latest operation's tagging + target-data
  fee).
- `/records/<id>` Cost: creation gas, then tagging fees, target-data fees
  and protocol fees (`totalFeeWei`), each summed over all of the record's
  operations. No grand total: the subgraph records gas for the creation
  transaction only. The operation history lists each operation's tagging
  fee, target-data fee and protocol fee.
- Unknown (null) amounts render "—", never "0 ETH" (PLAIN-HTML.md M9).
- `/targets/<id>` observation rows show `TargetDataObservation.targetDataFeeWei`.

## Stability

| Interface | Stability |
|-----------|-----------|
| HTML routes | **Stable** — user-facing URLs |
| Machine views (`.json`, `.atom`, `/graphql`), sitemaps, `robots.txt` | **Stable** — URL and content type; JSON shape follows the subgraph schema (PLAIN-HTML.md §8.2) |
| HTTP API routes (`/api/internal/*`) | **Stable** — consumed by monitoring |
| Exported lib functions | Internal — app-internal helpers |

## HTML routes

Each is `app/<path>/route.ts`. Indexability per route is the PLAIN-HTML.md §4
matrix.

| Route | Purpose |
|-------|---------|
| `/` | Home: protocol counts and the latest tagging records |
| `/activity` | Tagging records, newest first |
| `/records/<id>` | One tagging record (canonical detail page) |
| `/targets`, `/targets/<id>` | Target list; one target with all target-data observations |
| `/tags`, `/tags/<id>` | Tag list; one tag and its tagging records (`Tag.id`, decimal) |
| `/channels`, `/channels/<address>` | Channel list; one channel |
| `/users`, `/users/<address>` | User list; one user |
| `/docs/concepts`, `/docs/concepts/<term>` | Glossary index and entries (`lib/copy.ts`) |
| `/search?q=…` | Server-side search: 303 to a single match, else a results page (PLAIN-HTML.md P6) |
| `/about` | Plain descriptor of the scanner, its URL templates and network, and the layer below the data endpoint ([Data endpoint and the layer below](#data-endpoint-and-the-layer-below)) |
| `/internal/status` | Operator health (`noindex, nofollow`) |

Rules (PLAIN-HTML.md §4, §8.5, §10):

- No trailing slash (308 to the slashless URL); mixed-case addresses 308 to
  lowercase.
- Query parameters are only `before` and `after` (cursor pagination) and
  `q` (on `/search`). Any other parameter, including the old `?filter=` and
  `?sort=`, is ignored and dropped from the canonical URL.
- Unknown paths answer a real 404 (`app/[...path]/route.ts`). No error is
  served with 200.
- On a testnet deployment (the configured chain's `testnet` flag; Base
  Sepolia sets it) every HTML page, error pages included, states
  "Testnet. Data may be reset at any time and has no financial value."
  under the header's descriptor line, `/about` states it in its lead, and
  each Atom `<subtitle>` ends with it (PLAIN-HTML.md §3, `ets-zpdc.27`). A
  mainnet deployment shows it nowhere.
- Every route answers `GET` and `HEAD`; `POST`, `PUT`, `PATCH`, `DELETE` and
  `OPTIONS` answer 405 with `Allow: GET, HEAD`. A CORS preflight of a `.json`
  view answers 204 instead.

### Data endpoint and the layer below

Owner rule, `ets-zpdc.25` (2026-12-02). This section is the one statement
of it; other documents refer here.

- Every reader-facing page, feed and document names the public data
  endpoint (`DATA_ENDPOINTS` in `lib/plain/network.ts`, keyed by chain id;
  `https://sepolia.data.ets.xyz/graphql` for Base Sepolia). A chain with no
  entry has no data endpoint, and pages name none.
- `/about` is the only reader-facing page that names the layer below: The
  Graph, the subgraph endpoint Tagscan reads (`SUBGRAPH_URL`, the gateway
  URL pinned by deployment id), the deployment id, reading with your own
  The Graph API key, and running graph-node with the open-source subgraph.
- Operators and caches also see the deployment, and these are not
  reader-facing pages:
  - `/internal/status` (`noindex, nofollow`) shows the subgraph endpoint,
    the deployment id and whether an API key is set.
  - `/api/internal/subgraph` returns `subgraphUrl`, `apiKeyRequired` and
    `deployment`.
  - JSON and Atom responses carry the `ETS-Subgraph-Deployment` header, and
    every ETag holds the deployment id's last 12 characters.
  - The `.json` views pass the subgraph's response through, `_meta.deployment`
    included.
- None of these carries the API key (ADR-003, "Subgraph endpoint and
  key").

## Machine views, sitemaps and robots

| Route | Content type |
|-------|--------------|
| `/<list>.json`, `/<list>/<id>.json` | `application/json` — the declared query's subgraph response, passed through |
| `/<list>.atom` | `application/atom+xml` |
| `/<list>/graphql`, `/records/<id>/graphql`, `/targets/<id>/graphql` | `text/html` — the declared query, variables, endpoint and network |
| `/sitemap.xml`, `/sitemap-{pages,records,targets,tags,channels,users}.xml` | `application/xml` |
| `/robots.txt` | `text/plain` — names the sitemap, disallows nothing |
| `/restack.css` | `text/css` — the shared stylesheet every HTML page links: the base look and the phone restack media query. The only CSS |

`<list>` is `activity`, `targets`, `tags`, `channels` or `users`. Which detail
pages offer `.json` and `/graphql` is set per page (PLAIN-HTML.md §4, §7).
Errors on machine views use the §10 JSON envelope.

Every response a `.json` view sends carries `Access-Control-Allow-Origin: *`
(PLAIN-HTML.md §8.2), so a page on any origin can read it. No other route
carries a CORS header; a `.json` URL that is not a view (`/tags/1.json`)
answers the HTML 404 without one.

## HTTP API Routes

`pages/api/internal/*` (Pages Router API routes, no React). Each carries
`X-Robots-Tag: noindex, nofollow` from `next.config.js`.

**`GET /api/internal/subgraph`**
- Input: none
- Output: `{ isHealthy, currentBlock, chainHeadBlock, blocksBehind, hasIndexingErrors, subgraphUrl, apiKeyRequired, deployment, timestamp }`. `subgraphUrl` is the endpoint without the API key; the key is never returned.
- Errors: 429 with `Retry-After` when the subgraph rate limits; 503 with `Retry-After` when it cannot be read. Body `{ error }`, a fixed message.
- Side effects: none

**`GET /api/internal/channel-capabilities`**
- Input: `channelRef` query param (channel address or registered name)
- Output: Explorer-normalized Channel API capability state for the requested channel:
  - Available: `{ identity, policySnapshot, liveState, liveStateUnavailable: false }`
  - Unavailable: `{ identity, policySnapshot: null, liveState: null, liveStateUnavailable: true, unavailableReason }`
- Status: `404` when `unavailableReason` is `channel-api-not-found`, `200` for other unavailable states, `503` when `CHANNEL_API_BASE_URL` is unset, `502` on invalid upstream payloads or upstream failures
- Side effects: none

**`GET /api/internal/wallets`**
- Input: none
- Output: operational wallet balance list (label, role, address, balance, per-wallet `thresholdEth`, `isLow`) (no processor or pool wallets — the protocol has no event-processor role); returns partial data with per-wallet `ERROR` markers on individual fetch failures
- Side effects: none

All non-GET methods return `405`.

## Exported Function Surface

**`lib/plain/`**: the plain-HTML renderers, one module per page or concern
(`shell`, `html`, `http`, `list`, `views`, `cursor`, `queries`, `meta`,
`errors`, `sitemap`, `search`, and the page modules). Route handlers in
`app/` import only these and the modules below. Internal; their contracts
are the PLAIN-HTML.md §5 markup catalog, asserted by `tests/plain-*.test.ts`.

**`lib/subgraph.ts`**: `query` (throws `SubgraphRateLimitError`, carrying the upstream `Retry-After`, on a 429), `subgraphFetch` (the one sender of every server-side subgraph read: `SUBGRAPH_URL`, with `GRAPH_API_KEY` as a bearer token), `SUBGRAPH_ENDPOINT` (`url`, `apiKey`, and `publicUrl`, the endpoint as shown, without the key), the observation fragments and windows (`OBSERVATION_DISPLAY_FIELDS`, `OBSERVATION_CARD_WINDOW`, `OBSERVATION_RANK_WINDOW`, `mergeObservationWindows`), and the fetchers `lib/search.ts` uses (`fetchChannels`, `findTargetsByUri`, `searchTargetsFulltext`). Its other `fetch*` functions served the retired React pages.

**`lib/observations.ts`**: the consumer-side selection policy (spec §11.3) — `compareObservations`, `orderObservations`, `selectObservation` (attribution rank desc, timestamp desc, log index desc; VALID only), `targetDisplay(target)`, `countByClassification`, `decodeUtf8Preview` / `hexByteLength` (raw-byte inspection, plain text only), `SELECTION_POLICY_COPY` (the visible statement of the policy).

**`lib/target.ts`**: `targetKind(target)` — classifies a target as `"account" | "media" | "link"` from the URI shape. `targetHost(uri)`, `accountMonogram(uri)`, `targetTypeLabel(targetType)` / `targetTypeKeywords(keywords)` (`UNKNOWN` treated as absent).

**`lib/explorerUrl.ts`**: `BASESCAN_TX`, `BASESCAN_ADDR`, `T4AG_URL`. `targetExternalLink(target)` — external destination for a target (BaseScan address for account targets, validated HTTP(S) URL otherwise). Owns the per-network gate for all external links.

**`lib/url.ts`**: `safeExternalUrl(uri)` — http/https allowlist for links. `safeImageUrl(uri)` — https-only image policy. `ownerHttpsLink(value)` — the link policy for a channel owner's URL ([Channel URL and description](#channel-url-and-description)): the value unchanged when it may be a link, else null.

**`lib/search.ts`**: `findMatches(q, { limit, exhaustive })` — matches under the first rule that yields one (decimal id; address; target URI exact, else substring; channel or tag name; then fulltext), returned as distinct `SearchMatch` values with the rule (`MatchBasis`) and `truncated` / `moreThanShown` flags. `/search` calls it with `exhaustive: true`. `matchPath(match)`, `fulltextExpression(raw)`.

**`lib/formatters.ts`**: `formatWeiEth(...wei)` / `sumWei` (null as unknown, 5-decimal trimmed ETH), `formatAttributionMode`, `hasRealTitle`, `targetLabel`, and older display formatters.

**`lib/status.ts`**: server-side status reads shared by `/api/internal/*` and `/internal/status` — `statusRpcUrl`, `fetchChainHead`, `fetchWalletBalances`, `SYSTEM_WALLETS` (the Base Sepolia deployer, platform, Tagcaster channel and Tagcaster signer, each with its own low threshold in ETH).

**`lib/channelApi.ts`**: `fetchChannelCapabilities`, `channelCapabilitiesFromPayload`, `channelCapabilitiesUnavailableFromErrorPayload`, `getChannelBalanceHealth`, `normalizeLiveProvenanceTier`. `channelCapabilitiesFromPayload` accepts the live Channel API's flat upstream payload and the proxy's normalized discriminated shape.

**`lib/copy.ts`**: canonical copy registry for glossary terms (`TermSlug`), read by `/docs/concepts`; exports `getTerm`, `listTerms` and the panel, empty-state and sibling registries.

**`lib/features.ts`**: `CHANNEL_API_UI_ENABLED` (read by `lib/subgraph.ts`).

## Analytics

GA4 through Google's gtag.js snippet in the page shell (`analyticsHead` in
`lib/plain/shell.ts`, `ets-o1lk.17`). It is emitted only when
`NEXT_PUBLIC_GA_MEASUREMENT_ID` matches `G-[A-Z0-9]+` and `VERCEL_ENV` is
`production`; never on `/internal/status`, machine views, sitemaps or
robots. The only event is gtag's automatic `page_view` on each full page
load, with custom dimensions `surface: "scanner"` and `env`.

## Configuration

| Variable | Purpose |
|----------|---------|
| `SUBGRAPH_URL` | Subgraph GraphQL endpoint, server-only: The Graph Network gateway in production. Shown where [Data endpoint and the layer below](#data-endpoint-and-the-layer-below) says, so it never holds a key |
| `GRAPH_API_KEY` | The Graph API key, server-only, sent as `Authorization: Bearer`. Sent only when `SUBGRAPH_URL` is an `https:` URL on host `gateway.thegraph.com`; never shown, logged or returned |
| `NEXT_PUBLIC_SUBGRAPH_URL` | Local development: the endpoint read, with no auth, when `SUBGRAPH_URL` is unset (default: the local graph-node) |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | GA4 measurement id (production only) |
| `NEXT_PUBLIC_T4AG_URL` | t4.ag base URL for tokenize links (default `https://sepolia.t4.ag`) |
| `RPC_URL` | Base chain RPC for status reads (default: public Base Sepolia RPC) |
| `CHANNEL_API_BASE_URL` | Server-side base URL used by the Channel API capability proxy |
| `NEXT_PUBLIC_CHANNEL_API_BASE_URL` | Optional fallback Channel API base URL |
| `NEXT_PUBLIC_CHANNEL_API_UI_ENABLED` | Channel API fields in subgraph reads |
| `VERCEL_ENV`, `VERCEL_DEPLOYMENT_ID`, `VERCEL_GIT_COMMIT_SHA` | Set by Vercel: analytics gate and the ETag build segment (ADR-003) |

## Dependencies

- `apps/data-api` subgraph endpoint.
- `apps/data-endpoint`: the public endpoint pages name (not read by Tagscan).
- Base RPC endpoint for operational checks.
- `packages/config` (network environments) and `packages/contracts` (deployment addresses).

## Changed By

Update this spec when modifying:
- `app/` — new routes, views or route restructuring
- `pages/api/` — new API endpoints or response shape changes
- `lib/plain/` — anything that changes a route's output contract (also update PLAIN-HTML.md)
- `lib/channelApi.ts` — new live capability helpers or capability-state transforms
- `lib/subgraph.ts` — new query functions or GraphQL query changes
- `lib/target.ts` / `lib/explorerUrl.ts` / `lib/observations.ts` / `lib/search.ts` — new exported helpers or selection-policy changes
- `lib/features.ts` — new feature flags
