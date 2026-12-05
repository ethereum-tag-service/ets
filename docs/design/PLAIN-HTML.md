# Tagscan plain-HTML design language

Normative reference for the plain-HTML Tagscan (`apps/explorer`), epic
`ets-o1lk`. Every child bead (`ets-o1lk.2`–`.15`) builds to this file. MUST,
MUST NOT, SHOULD and MAY are used as in RFC 2119.

- Status: normative. Since the `ets-o1lk.15` cutover (2026-11-30) this file
  defines Tagscan; the ets-hxf2 retheme ([DESIGN.md](DESIGN.md)) is marked
  superseded for Tagscan and kept for ets.xyz.
- Sources: epic `ets-o1lk` decisions (2026-11-28); reference mockup
  `etscan-plain-html/etscan-activity-raw.html` (kept outside this repository)
  and its generator `gen.py`; review
  `docs/reviews/ets-o1lk-agent-crawler-surface-review.md`. Where the mockup
  and the epic differ, the epic wins (see [Divergences from the
  mockup](#divergences-from-the-mockup)).
- Specs this file defers to: [explorer SPEC](../../apps/explorer/SPEC.md)
  (routes, fees), [Autonomous Target Data spec](../architecture/AUTONOMOUS-TARGET-DATA-SPEC.md)
  (observation identity §5.2, selection §11.3, safe rendering §11.4),
  [Protocol Constitution](../architecture/ETS-PROTOCOL-CONSTITUTION.md)
  (Tagscan is a consumer of the indexed graph, not a processor),
  [subgraph schema](../../apps/data-api/schema.graphql).
- Rendering mechanism, cache mechanics and the restack technique are decided
  in [ADR-003](../architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md)
  (`ets-o1lk.2`). This file states what the output must be, not how
  it is produced.

## 1. Principles

1. **Machines first, humans second.** The primary readers are bots,
   crawlers and agents. A page is correct when its HTML source alone states
   every fact it shows.
2. **Plain semantic HTML is the baseline.** The shared stylesheet is the
   look; with it blocked, browser defaults are.
   Elements are used for their HTML meaning, not an ETS-specific one.
3. **Enhancements are additive and registered.** CSS or JS is allowed only
   if the page fully works without it and the addition is listed in the
   [enhancement register](#enhancement-register) with its reason. An
   unregistered enhancement is a defect.
4. **Primary facts are visible content.** Identity, state, provenance and
   relationships live in ordinary server-rendered text and links. They MUST
   NOT exist only in a popover, `details` body, attribute, `title`, ARIA
   text or client state.
5. **Display forms pair with canonical values.** A shortened or labeled
   value carries its canonical value in `<data value>`, in the format of
   [§5.2](#52-canonical-value-formats). For a value read from one field,
   that is the field's value in JSON and Atom. For a derived value, it is
   the result of a named formula over named JSON fields (M9).
6. **Tagscan is a consumer.** Every fact comes from the indexed subgraph.
   Tagscan's own choices (selection, ordering, labels) are named as Tagscan's,
   never presented as protocol fact. Machine views carry no Tagscan
   selection.
7. **Zero client JavaScript by default.** No page ships a `<script>` other
   than `application/ld+json` unless a register entry allows it. The one
   entry is the GA4 snippet the shell adds to HTML pages on production
   (owner, 2026-11-29; `ets-o1lk.17`). Every page works with it blocked.

### Enhancement register

| Enhancement | Where | Reason | Without it |
|---|---|---|---|
| Shared stylesheet: the base look ([§9](#9-phones-one-markup), [§13](#13-owner-decisions) decision 2; `ets-zpdc.4`) | Every HTML page | Readability for people; one look with ets.xyz. | Browser defaults. Every page states the same facts. |
| Phone restack media query, in the shared stylesheet ([§9](#9-phones-one-markup)) | Every table | Tables wider than a phone otherwise scroll sideways. | Table renders with browser defaults and scrolls. |
| `popover` target details ([§5.4 P5](#p5-target-details-popover)) | Target cells in record lists | One-click look at the target without leaving the list. | The popover's content renders inline (browsers without popover support) or stays reachable through the target link. |
| Meta refresh on `/internal/status` (`ets-o1lk.12`) | `/internal/status` only | Operators watch it live. | Reload by hand. |
| GA4: Google's gtag.js loader and one inline config script (`ets-o1lk.17`) | `<head>` of every HTML page except `/internal/status`, on a production deployment (`NEXT_PUBLIC_VERCEL_ENV`, else `VERCEL_ENV`, is `production`) with a valid `NEXT_PUBLIC_GA_MEASUREMENT_ID` and no preview prefix. `/internal/status` states these inputs, never the id. Never in `.json`, `.atom`, sitemaps or robots. | The owner needs usage analytics (2026-11-29). Same measurement id as the retired Pages Router scanner, so data continues. | No page view is counted. The page is unchanged. |

`<meta name="color-scheme" content="light dark">` is a document declaration,
not an enhancement. Any script beyond GA4 needs a register row first. One
stylesheet ships, linked from every HTML page; a rule outside its scope
needs a new owner decision and a register row
([§13](#13-owner-decisions), decision 2).

## 2. Machine contract and human presentation

Two layers, counted separately. Only layer (a) is machine surface area.

**(a) Machine contract**: what an agent can rely on.

- Canonical values: `<data value>`, `<time datetime>`, full ids in hrefs.
- Visible relationships: every related entity is an `<a href>` to its
  canonical Tagscan URL ([§4](#4-urls-and-canonical-rules)).
- Visible provenance: source transaction links as ordinary anchors.
- Alternate representations: JSON, GraphQL page, Atom, JSON-LD
  ([§8](#8-list-views)).
- HTTP metadata: status codes, content types, `Link`, `ETag`,
  `Last-Modified`, `X-Robots-Tag`, ETS headers ([§3](#3-network-identity),
  [§10](#10-errors-and-status-codes)).
- Network identity in every page and machine view ([§3](#3-network-identity)).

**(b) Human and accessibility presentation**: never carries a fact that (a)
lacks.

- `<bdi dir="auto">`, `<wbr>`, `translate="no"`.
- `details`/`summary` disclosures, `popover`.
- `aria-current`, the `<search>` landmark, captions, `tabindex="0"` on
  tables.
- The shared stylesheet: the base look and the phone restack.

## 3. Network identity

One deployment serves one network. `https://sepolia.scan.ets.xyz` serves Base
Sepolia only. Identifiers on a deployment are scoped to its network; a URL
never names a chain.

| Fact | Value (Base Sepolia) | Source of truth |
|---|---|---|
| Network name | Base Sepolia | `packages/config` environment `staging`, field `network.chain.name` (viem `baseSepolia`) |
| Chain id | `84532` | `packages/contracts/src/deployments.ts` (`staging`) |
| Contract addresses | the `staging` entry's `contracts`, in source order | `packages/contracts/src/deployments.ts` |
| GraphQL endpoint | `https://sepolia.data.ets.xyz/graphql`, the public keyless data endpoint for the chain | `apps/data-endpoint/SPEC.md`; `DATA_ENDPOINTS` in `lib/plain/network.ts`, keyed by chain id |
| Subgraph endpoint (layer below) | the URL Tagscan queries at runtime (`SUBGRAPH_URL`), without the API key | explorer runtime config |
| Subgraph deployment (layer below) | `_meta.deployment` | subgraph response |
| Indexed block | `_meta.block.number`, `.hash`, `.timestamp` | subgraph response |

Values MUST be read from those sources at build or request time, never typed
into templates. A chain with no `DATA_ENDPOINTS` entry has no data endpoint,
and pages name none. At the time of writing they are: subgraph endpoint
`https://gateway.thegraph.com/api/deployments/id/QmZ19JA1F4H35fT3y6eZ7oVEVoMdJ6gWetmQV4XwtUQcNG`
(The Graph Network gateway, subgraph v0.1.5; `ets-zpdc.1`, `ets-zpdc.21`, `ets-zpdc.23`, `ets-zpdc.35`), and contracts
`accessControls` `0x26f4b4767e924da5c799afbc3745391e49634e9e`, `target`
`0x0f49a17a4efadb827d31f6e6c6c6b6c9c6c537be`, `token`
`0x77616c90ac24ef6177539d00a8169d596793f6ed`, `core`
`0x9200b9bf715892ad2761d7e932b29e6f0940b78b`, `channelApiPolicy`
`0xac23a4a7340cee9e30e6b05023097b0ffebcaae9`, `channelFactory`
`0x9e4ed13e31cdbf45886ec52308aa013367ba34b6`, `channelApiSettlementRouter`
`0x2baea32c90f53bc4d71c481b5347ea5934abf2ee`.

**Every HTML page** ends with this footer:

```html
<footer>
<h2>Network</h2>
<dl>
<dt>Network</dt><dd>Base Sepolia</dd>
<dt>Chain id</dt><dd>84532</dd>
<dt>Contracts</dt>
<dd><code translate="no">core</code> <a href="https://sepolia.basescan.org/address/0x9200b9bf715892ad2761d7e932b29e6f0940b78b" rel="external"><code translate="no">0x9200b9bf715892ad2761d7e932b29e6f0940b78b</code></a></dd>
<dt>GraphQL</dt><dd><code translate="no">https:/<wbr>/<wbr>sepolia.data.ets.xyz/<wbr>graphql</code></dd>
<dd>No API key. Queries only.</dd>
<dt>Indexed to</dt><dd>block 64907247 at <time datetime="2026-11-28T22:01:58Z">2026-11-28 22:01 UTC</time></dd>
</dl>
<p><a href="https://sepolia.scan.ets.xyz/about">About Tagscan</a> · <a href="https://ets.xyz">ets.xyz</a> · <a href="https://github.com/ethereum-tag-service/ets/issues">Feedback</a></p>
</footer>
```

The `Contracts` `dd` repeats once per contract (one shown). Every value is
shown in full, so none carries `<data>` (M3). The endpoint takes P2
`<wbr>`s, plus a `<wbr>` every 16 characters inside a run longer than 25, so
the footer wraps at 390px with the stylesheet blocked
([§9](#9-phones-one-markup)); `<wbr>` adds no characters. A network with no
data endpoint leaves out the `GraphQL` `dt` and its two `dd`s.

The last line links the repository's GitHub issues as `Feedback`
(`ets-zpdc.13`). `/about` lists the same link under Sources, after the
source repository:
`<li><a href="https://github.com/ethereum-tag-service/ets/issues" rel="external">Feedback</a></li>`.
JSON and Atom responses carry no footer and no feedback link.

**Source links** (`ets-tnk3`). The repository is public. `/about` and the
Concepts policy sources link each source they name: the repository as its
URL, and a file or folder as its repo path, linked to that path on `main`
(`/blob/main/<path>` for a file, `/tree/main/<path>` for a folder), from
`sourceRepoLink` and `sourceLink` in `lib/plain/links.ts`:
`<li>Tagscan plain-HTML design language: <a href="https://github.com/ethereum-tag-service/ets/blob/main/docs/design/PLAIN-HTML.md" rel="external"><code translate="no">docs/<wbr>design/<wbr>PLAIN-HTML.md</code></a></li>`.

**The layer below** (`ets-zpdc.25`). Which surfaces name the data endpoint
and which name the layer below (the two "layer below" rows above) is stated
once, in
[`apps/explorer/SPEC.md`, "Data endpoint and the layer below"](../../apps/explorer/SPEC.md#data-endpoint-and-the-layer-below).
On `/about`, the "Other ways to read the same data" section shows the
layer below; the data endpoint's own `/` page and error messages link
there. Its own-key line appears only when Tagscan itself sends a key: a
local development build, which reads an open endpoint, leaves it out.

When `_meta.hasIndexingErrors`
is true, the footer adds `<p>Subgraph reports indexing errors.</p>` after the
`dl`; the page still serves ([§10](#10-errors-and-status-codes)).

**Testnet notice** (owner, 2026-12-02; `ets-zpdc.27`). On a testnet
deployment every HTML page's header states, directly under its descriptor
line:

```html
<header>
<p><a href="https://sepolia.scan.ets.xyz/"><b>Tagscan</b></a>: the explorer for Ethereum Tag Service, Base Sepolia</p>
<p><strong>Testnet.</strong> Data may be reset at any time and has no financial value.</p>
<nav aria-label="Primary">…P7…</nav>
<search>…P6…</search>
</header>
```

- The deployment is a testnet when its chain's `testnet` flag is set
  (`network.chain.testnet` of the `packages/config` environment, viem's
  chain definition; Base Sepolia, chain 84532, sets it). A deployment on a
  chain without it, such as Base mainnet, shows no notice anywhere.
- The sentence is approved copy, used verbatim on every ETS surface. It is
  defined once, as `TESTNET_NOTICE` in `lib/plain/network.ts`.
- `<strong>` on `Testnet.` is the only emphasis; the stylesheet adds no rule
  for the notice ([§13](#13-owner-decisions) decision 2), so it reads in the
  page's ink with the browser's bold.
- `/about` states the same paragraph once more, after its opening paragraph.
- The Atom `<subtitle>` ends with the sentence ([§8.4](#84-atom)). The JSON
  views pass the subgraph's response through and have no field of their
  own for it, so they do not carry it; the GraphQL pages carry it in their
  header, as every HTML page does.

**Every machine view** (JSON, Atom, GraphQL page) states the same identity:

- JSON and Atom responses carry headers `ETS-Chain-Id: 84532`,
  `ETS-Network: Base Sepolia`, `ETS-Subgraph-Deployment: <_meta.deployment>`,
  `ETS-Indexed-Block: <_meta.block.number>`, and
  `Link: <…/<list>/graphql>; rel="describedby"`. An error envelope
  answered before `_meta` was read (an unreadable subgraph, a 405)
  carries `ETS-Chain-Id` and `ETS-Network` only; `/about` states this.
- Every declared query selects
  `_meta { deployment hasIndexingErrors block { number hash timestamp } }`,
  so the pass-through JSON body carries deployment and indexed block itself.
- Atom `<subtitle>` states network, chain id and indexed block
  ([§8.4](#84-atom)), then, on a testnet, the testnet notice.
- The GraphQL page shows the [§3](#3-network-identity) table.

## 4. URLs and canonical rules

- Canonical origin: `https://sepolia.scan.ets.xyz`. `<link rel="canonical">`,
  JSON-LD, Atom and sitemap URLs are absolute on that origin.
- No trailing slash, except the root `/`. A trailing-slash request redirects
  (308) to the slashless URL.
- Addresses in paths are lowercase `0x` hex. A mixed-case address redirects
  (308) to lowercase.
- Record, target and tag ids are decimal integers exactly as the subgraph
  stores them (`TaggingRecord.id`, `Target.id`, `Tag.id`). They are not hex.
- Query parameters are allowed only for the cursor (`before`, `after`;
  [§8.5](#85-cursor-pagination)) and search (`q`, on `/search` only). Any
  other parameter is ignored and dropped from the canonical URL.

### Routes

The HTML routes are the stable routes of [apps/explorer/SPEC.md](../../apps/explorer/SPEC.md),
plus `/search` (`ets-o1lk.11`) and `/about` (`ets-o1lk.12`).

| Route | Entity id in path |
|---|---|
| `/` | — |
| `/activity` | — |
| `/records/<id>` | `TaggingRecord.id`, decimal |
| `/targets`, `/targets/<id>` | `Target.id`, decimal |
| `/tags`, `/tags/<id>` | `Tag.id`, decimal (the retired `pages/` route named this param `[address]`; the URL is unchanged) |
| `/channels`, `/channels/<address>` | `Channel.id`, lowercase hex |
| `/users`, `/users/<address>` | `User.id`, lowercase hex |
| `/docs/concepts`, `/docs/concepts/<term>` | term slug |
| `/search?q=…` | — |
| `/about` | — |
| `/internal/status` | — |

Every list has all four views: `/<list>` (Table), `/<list>.json`,
`/<list>/graphql`, `/<list>.atom`, for `activity`, `targets`, `tags`,
`channels`, `users`. A detail page that offers views for its related list
uses `/<list>/<id>.json`, `/<list>/<id>/graphql` and `/<list>/<id>.atom`
under the same contract; which detail pages offer them is owned by that
page's bead.
Extensionless URLs are HTML only; there is no `Accept` negotiation.

### Indexability matrix

Implemented exactly by `ets-o1lk.14`.

| URL | Robots | Sitemap | `rel=canonical` |
|---|---|---|---|
| `/`, first page of each list | index, follow | yes | itself |
| Entity detail pages | index, follow | yes | itself |
| List page with `before` | index, follow | no | itself, with only the `before` parameter |
| List page with `after` | `X-Robots-Tag: noindex, follow` | no | — |
| `/docs/concepts`, `/docs/concepts/<term>`, `/about` | index, follow | yes | itself |
| `/<list>.json`, `/<list>.atom` | not applicable | no | — (reached through `rel=alternate`) |
| `/<list>/graphql` | `X-Robots-Tag: noindex, follow` | no | itself |
| `/search?q=…` | `X-Robots-Tag: noindex, follow` | no | — |
| `/internal/status`, `/api/internal/*` | `X-Robots-Tag: noindex, nofollow` | no | — |
| Any non-2xx response | not applicable | no | — |

`robots.txt` names the sitemap and agrees with this matrix. It is not access
control.

## 5. Markup catalog

Each pattern is exact. Helpers in `ets-o1lk.3` emit these strings and their
tests assert them. Snippets use one real Base Sepolia record (id
`81639033491039322280286806452557286093792368146561654840947354462816074287106`).

### 5.1 Machine-contract patterns

#### M1. List table

```html
<table class="records" tabindex="0">
<caption>Tagging records, newest first</caption>
<thead>
<tr><th scope="col">Record</th><th scope="col">Type</th><th scope="col">Target</th><th scope="col">Tags</th><th scope="col">Tagger</th><th scope="col">Channel</th><th scope="col">Created (UTC)</th><th scope="col">Cost</th></tr>
</thead>
<tbody>
<tr>
<th scope="row"><a href="https://sepolia.scan.ets.xyz/records/81639033491039322280286806452557286093792368146561654840947354462816074287106" translate="no"><data value="81639033491039322280286806452557286093792368146561654840947354462816074287106">816390…7106</data></a></th>
<td><bdi dir="auto">bookmark</bdi></td>
<td>…target cell (M6)…</td>
<td>…tag links (M5)…</td>
<td><a href="https://sepolia.scan.ets.xyz/users/0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18"><code translate="no"><data value="0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18">0xfa8a…2b18</data></code></a></td>
<td><a href="https://sepolia.scan.ets.xyz/channels/0x2a847d17a9b144f186775afc3f73966310424629" translate="no"><bdi dir="auto">ETSChannel</bdi></a></td>
<td><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25</time></td>
<td><data value="306505038000000">0.00031 ETH</data></td>
</tr>
</tbody>
</table>
```

- The first column is the entity id as `<th scope="row">`, linking the
  canonical URL. Hierarchy comes from this placement, not styling.
- Every table has a `<caption>` and `scope="col"` headers.
- Every table has `tabindex="0"`, so a keyboard can scroll a wide table
  ([§9](#9-phones-one-markup); owner, 2026-12-01). The caption names the
  focused table.
- Every table has a `class` naming its column set, the hook for the phone
  restack labels ([§9](#9-phones-one-markup)): `records` (tagging records,
  on `/activity` and every entity-scoped record list), `targets`, `tags`,
  `channels`, `users`. A table with another column set (for example a
  record's operations or a target's observations) takes the plural of its
  row entity (`operations`, `observations`), named by that page's bead.
  `class` is HTML's own attribute and carries no fact.
- A channel with an empty `name` shows its shortened address (M3).
- A time column header names its zone (`(UTC)`) so time cells carry no
  zone text. Cost cells carry their unit (M9).

#### M2. Relationship links

Every entity reference is an anchor to its canonical Tagscan URL
([§4](#4-urls-and-canonical-rules)): record → `/records/<id>`, target →
`/targets/<id>`, tag → `/tags/<id>`, user (tagger, creator, owner, sponsor)
→ `/users/<address>`, channel → `/channels/<address>`. Transactions and
contracts link to BaseScan (`https://sepolia.basescan.org/tx/<hash>`,
`/address/<address>`, from `lib/explorerUrl.ts`) with `rel="external"`.
The href carries the canonical value, so a link whose text is a label (a
channel name, a tag) needs no `<data>`; a link whose text is a shortened
value keeps `<data>` (M3).

One markup for an address shown as a link, everywhere (tagger, creator,
owner, sponsor, submitter):

```html
<a href="https://sepolia.scan.ets.xyz/users/0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18"><code translate="no"><data value="0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18">0xfa8a…2b18</data></code></a>
```

#### M3. Shortened or labeled value

```html
<data value="0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb">0x5aa6…befb</data>
```

Shortening keeps the first 6 and last 4 characters around `…`. `<data value>`
is required on every value whose visible text differs from its canonical
form: shortened ids, addresses and hashes; ETH amounts (value in wei); enum
labels (`<data value="REMOVE">Remove</data>`). An enum label is the schema
value in sentence case. A tag's status is `REGISTERED` (no coin) or
`TOKENIZED` (`<data value="REGISTERED">Registered</data>`,
`<data value="TOKENIZED">Tokenized</data>`). `<data>` is never used on a value
shown in full (footer values, full addresses, block numbers, counts).

#### 5.2 Canonical value formats

| Kind | Canonical format | Example |
|---|---|---|
| Address | lowercase `0x` + 40 hex | `0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18` |
| Transaction or block hash, payload hash | lowercase `0x` + 64 hex | `0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb` |
| Observation id | lowercase `0x` hex of `TargetDataObservation.id` (tx hash + little-endian i32 log index) | — |
| Record, target, tag id | decimal integer string | `81639033491039322280286806452557286093792368146561654840947354462816074287106` |
| Amount | decimal integer wei | `306505038000000` |
| Instant (`datetime`) | RFC 3339 UTC with `Z`, seconds precision | `2026-11-25T00:25:52Z` |
| Enum | schema value | `REMOVE`, `TOKENIZED`, `SELF` |

These are the subgraph's own formats. For a value read from one field,
`<data value>` equals that field's JSON value. For a derived value it is
the decimal-wei result of a named formula over named JSON fields; the only
derived value is Cost (M9). JSON carries instants as unix seconds
(`"1795566352"`), as the subgraph returns them; `<time datetime>` carries the
same instant.

#### M4. Times

```html
<time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time>
```

- Absolute UTC only; no relative times. Text is `YYYY-MM-DD HH:MM UTC`; in a
  column whose header says `(UTC)`, the `UTC` suffix is dropped.
- Each time is labeled with its kind, never one overloaded "Time":

| Label | Field |
|---|---|
| Created | `TaggingRecord.timestamp`, `Tag.timestamp`, `Target.created` |
| Tokenized | `Tag.mintedAt` (shown only when `status` is `TOKENIZED`) |
| First seen | `User.firstSeen`, `Channel.firstSeen` |
| Operation time | `TaggingRecordOperation.timestamp` |
| Observed | `TargetDataObservation.timestamp` (block time) |
| Indexed to | `_meta.block.timestamp` |

#### M5. Tag link, tokenized tag

```html
<a href="https://sepolia.scan.ets.xyz/tags/1" translate="no"><bdi dir="auto">#ountlive</bdi></a>,
<mark><data value="0x5ad6f0ad81bb38ddc09edbf7b817c476796e7a88"><a href="https://sepolia.scan.ets.xyz/tags/2" translate="no"><bdi dir="auto">#ethereum</bdi></a></data></mark>
```

- Text is `Tag.displayVersion`; href uses `Tag.id`.
- Tokenized (`status` `TOKENIZED` with a `coinAddress`): wrap in `<mark>`
  and `<data value="<coinAddress>">`. `<mark>` is for people; the list's
  intro states "Highlighted tags are tokenized." The tag page also states
  tokenization as a labeled fact:

```html
<dt>Status</dt><dd><data value="TOKENIZED">Tokenized</data></dd>
<dt>Coin</dt><dd><a href="https://sepolia.basescan.org/address/0x5ad6f0ad81bb38ddc09edbf7b817c476796e7a88" rel="external"><code translate="no">0x5ad6f0ad81bb38ddc09edbf7b817c476796e7a88</code></a></dd>
```

- Tags in a cell are separated by `, `. No tag is truncated or hidden.

#### M6. Target label and selection label

See [§6](#6-target-label-rule) for the rule. Target cell with a selected
title:

```html
<td><a href="https://sepolia.scan.ets.xyz/targets/114160714298935596023826269865944905225944167591834721877466134763650699067322"><cite><bdi dir="auto">Ethereum roadmap</bdi></cite></a><br>
<small>Tagscan's selection, submitted by <a href="https://sepolia.scan.ets.xyz/users/0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18"><code translate="no"><data value="0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18">0xfa8a…2b18</data></code></a>, <data value="IMPLICIT_SELF">Implicit self</data>, observed <time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time></small><br>
<button type="button" popovertarget="t-114160714298935596023826269865944905225944167591834721877466134763650699067322">details</button></td>
```

Order inside the cell: label link, then the M6 `<small>` line (when a title
is shown), then the P5 details button and its popover. The popover `div`
(P5) follows the button and is omitted above.

Target cell without a title (no `<small>` line), with the P5 details
button (popover omitted, as above):

```html
<td><a href="https://sepolia.scan.ets.xyz/targets/111227786253723435953350062659287167311711247785971524451904856702701475758971"><bdi dir="auto" translate="no">https:/<wbr>/<wbr>warpcast.com/<wbr>~/<wbr>conversations/<wbr>0xc6a2379c4e176b1eb13ee244aecb4974e33b2181</bdi></a><br>
<button type="button" popovertarget="t-111227786253723435953350062659287167311711247785971524451904856702701475758971">details</button></td>
```

A blank `targetURI` labels the link with the target id (M3) instead, so
no link has empty text; a blank tag `displayVersion` (M5) shows the tag
id the same way.

#### M7. Target-data description with visible provenance

```html
<blockquote cite="https://sepolia.basescan.org/tx/0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb">
<p><bdi dir="auto">ets-ount.15 live smoke observation</bdi></p>
</blockquote>
<p>Submitted in tx <a href="https://sepolia.basescan.org/tx/0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb" rel="external"><data value="0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb">0x5aa6…befb</data></a></p>
```

M7 is per observation: each observation's description is its own
`blockquote`, citing that observation's transaction. Every `blockquote cite`
is followed by this visible link to the same transaction. The `cite`
attribute alone is never the provenance. Wherever a selected description is
shown (target page selection block, P5), it carries the same §11.3
provenance as the selected title: producer, attribution mode and observed
time, as in the §6 selection block.

#### M8. REMOVE

The record persists; tags were removed. No `<del>`, no strike-through. When
the record's latest operation (below) is `REMOVE`, the Type cell keeps
`recordType` and adds the operation. Illustrative tx:

```html
<td><bdi dir="auto">bookmark</bdi><br><data value="REMOVE">Remove</data> in tx <a href="https://sepolia.basescan.org/tx/0x1111111111111111111111111111111111111111111111111111111111111111" rel="external"><data value="0x1111111111111111111111111111111111111111111111111111111111111111">0x1111…1111</data></a></td>
```

The Tags cell shows the post-operation set; an empty set shows `none`.

**Latest operation.** The latest operation is the operation whose `id`
equals `TaggingRecord.lastOperationId`, found in the record's operations
window ([§8.6](#86-declared-queries)). When `lastOperationId` is null or
not in the window, Tagscan falls back to the newest operation by
`blockNumber` descending. If two or more operations share
that newest block, Tagscan does not guess between them; the cell states:

```html
<small>Operation order within one block is not indexed.</small>
```

`ets-2oh8` (adds `logIndex` to `TaggingRecordOperation`) removes the
fallback's ambiguity.

#### M9. Cost

```html
<data value="306505038000000">0.00031 ETH</data>
```

- Cost is derived. List cost is `gasCostWei + totalFeeWei` of the
  `TaggingRecord` ([explorer SPEC "Fees and cost"](../../apps/explorer/SPEC.md#fees-and-cost));
  `value` is that sum in decimal wei. Other cost figures follow the same
  SPEC section and name their fields the same way.
- Text is `formatWeiEth(...)` from `lib/formatters.ts`: the summed wei in
  ETH at 5 decimals with trailing zeros and a trailing point stripped, plus
  ` ETH` (`0.00031 ETH`); `0 ETH` for zero; `< 0.00001 ETH` below 0.00001.
- When any input is null, or is not a decimal integer (an empty string
  included), the text is `—` with no `<data>`, never `0`.

#### M10. Pagination links

In `<head>`:

```html
<link rel="next" href="https://sepolia.scan.ets.xyz/activity?before=1795566352:81639033491039322280286806452557286093792368146561654840947354462816074287106">
```

Below the table:

```html
<nav aria-label="Pages">
<a href="https://sepolia.scan.ets.xyz/activity">First</a> |
<a href="https://sepolia.scan.ets.xyz/activity?after=1795903000:12345" rel="prev">Previous 50</a> |
<a href="https://sepolia.scan.ets.xyz/activity?before=1795566352:81639033491039322280286806452557286093792368146561654840947354462816074287106" rel="next">Next 50</a>
</nav>
```

- Next: `?before=<last row's cursor>`, present unless the page is the last.
- Previous: on every non-first page (any page reached with a cursor),
  `?after=<first row's cursor>`. The first page (no cursor) has none.
- A row's cursor is `<sortValue>:<id>` ([§8.5](#85-cursor-pagination)).
- `rel="prev"` and `rel="next"` appear in `<head>` when the matching link
  exists.

#### M11. Views line and alternate links

In `<head>`:

```html
<link rel="canonical" href="https://sepolia.scan.ets.xyz/activity">
<link rel="alternate" type="application/json" href="https://sepolia.scan.ets.xyz/activity.json" title="Tagging records as JSON">
<link rel="alternate" type="application/atom+xml" href="https://sepolia.scan.ets.xyz/activity.atom" title="Tagging records as Atom">
```

Above the table, the same line on every HTML view of the list (Table and
GraphQL page):

```html
<p>View: <a href="https://sepolia.scan.ets.xyz/activity" aria-current="page">Table</a> | <a href="https://sepolia.scan.ets.xyz/activity.json">JSON</a> | <a href="https://sepolia.scan.ets.xyz/activity/graphql">GraphQL</a> | <a href="https://sepolia.scan.ets.xyz/activity.atom">Atom</a></p>
```

On a cursor page every view link carries the same cursor.

#### M12. JSON-LD, scoped to one list

In `<head>` of the list's first page only:

```html
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Dataset",
  "name": "ETS tagging records, Base Sepolia",
  "description": "Tagging records from the Ethereum Tag Service on Base Sepolia (chain 84532), as indexed by the ETS subgraph: who tagged which target, with which tags, through which channel.",
  "url": "https://sepolia.scan.ets.xyz/activity",
  "isAccessibleForFree": true,
  "creator": { "@type": "Organization", "name": "Ethereum Tag Service", "url": "https://ets.xyz" },
  "dateModified": "2026-11-28T22:01:58Z",
  "distribution": [
    { "@type": "DataDownload", "encodingFormat": "application/json", "contentUrl": "https://sepolia.scan.ets.xyz/activity.json" },
    { "@type": "DataDownload", "encodingFormat": "application/atom+xml", "contentUrl": "https://sepolia.scan.ets.xyz/activity.atom" }
  ]
}
</script>
```

- One Dataset per list, describing that list only. Detail pages emit none.
- `dateModified` is the indexed block time.
- No completeness, count or "complete history" claim. The GraphQL endpoint
  is not a `DataDownload`.

### 5.3 Presentation patterns

#### P1. User text: `<bdi dir="auto">`

Every value a user or channel supplied (tag display text, channel name,
channel URL and description, target URI, `recordType`, observation title
and description) is
HTML-escaped and wrapped in `<bdi dir="auto">` (spec §11.4). Never on
Tagscan's own prose.

#### P2. Long URIs: `<wbr>`

Insert `<wbr>` after each `/`, `?`, `&`, `=` in displayed URI text. `<wbr>`
never appears in an `href`, a `<data value>`, or any copied value; it adds no
characters.

#### P3. `translate="no"`

Only on literal protocol strings: tag text, channel names, ids, addresses,
hashes, URIs, enum values in `<code>`, and query text. Never on prose.

#### P4. Definitions: `details` + `dl`

```html
<details>
<summary>What the columns mean</summary>
<dl>
<dt>Record</dt><dd>One tagging record. The id opens its full history.</dd>
<dt>Target</dt><dd>What was tagged: the target-data title Tagscan selected, else the URI. Selection: strongest attribution, then newest block, then highest log index. No observation is canonical truth.</dd>
<dt>Cost</dt><dd>Gas plus ETS protocol fees: gasCostWei + totalFeeWei, summed in wei and shown in ETH.</dd>
</dl>
</details>
```

`details` holds supplementary text only. Entity pages state their fields in
an always-open `<dl>`.

#### P5. Target details popover

```html
<button type="button" popovertarget="t-114160714298935596023826269865944905225944167591834721877466134763650699067322">details</button>
<div popover id="t-114160714298935596023826269865944905225944167591834721877466134763650699067322">
<dl>
<dt>URI</dt><dd><a href="https://ethereum.org/en/roadmap/" rel="external nofollow" translate="no"><bdi dir="auto">https:/<wbr>/<wbr>ethereum.org/<wbr>en/<wbr>roadmap/<wbr></bdi></a></dd>
<dt>Target data observations</dt><dd>1</dd>
</dl>
<p><a href="https://sepolia.scan.ets.xyz/targets/114160714298935596023826269865944905225944167591834721877466134763650699067322">Open target page</a></p>
<button type="button" popovertarget="t-114160714298935596023826269865944905225944167591834721877466134763650699067322" popovertargetaction="hide">Close</button>
</div>
```

Convenience only: everything in it is on the target page. Popover ids are
`t-<target id>`; when one target repeats on a page, the second and later
rows reuse the first popover. The button shows on every row, including
rows that reuse an earlier popover ([§13](#13-owner-decisions), decision 1).

#### P6. Search

```html
<search>
<form action="https://sepolia.scan.ets.xyz/search" method="get">
<label for="q">Search</label>
<input id="q" name="q" type="search" required>
<button type="submit">Search</button>
</form>
</search>
```

A plain GET form. `<search>` is the landmark; the form carries no `role`.

The server resolves `/search?q=…` (`ets-o1lk.11`) with `findMatches` in
`lib/search.ts`, which the nav search also uses. Every results page states
the rules in a P4 `details` ("How search matches").

- `q`: given once, valid percent-encoded UTF-8, `+` as a space. It is
  trimmed first; the rest must hold 1 to 512 characters (code points) and
  no C0, DEL or C1 control character (U+0000 to U+001F, U+007F to
  U+009F). Any other parameter is ignored
  ([§4](#4-urls-and-canonical-rules)). A `q` that fails any of these
  answers 400 `invalid_input` ([§10](#10-errors-and-status-codes)) before
  the subgraph is read.
- Rules, in order; the first with a match decides.
  - Digits: every tag, tagging record and target with that id.
  - `0x` and 40 hex digits: the channel and the user at that address.
  - A URI scheme, or a host with an optional path: targets whose URI
    equals `q`, else targets whose URI contains it ignoring case. A host
    with neither goes on to the name rule.
  - Channels whose name equals `q` ignoring case, among the 100 channels
    with the most tagging records, and tags whose machine name equals it.
  - Fulltext: the subgraph's `targetDataObservationSearch` (target-data
    titles and descriptions) and `targetSearch` (target URIs) indexes,
    Postgres English text search. Tagscan sends the runs of letters and
    numbers in `q`, at most 8, joined by `&`, so a target matches only when
    every run is a whole token of the index. The index decides how a URI
    splits: a host such as `warpcast.com` is one token, so `warpcast` alone
    matches no URI.
- The nav search differs in two ways. It sends any digits to
  `/tags/<q>` without a subgraph read. On every other input it takes the
  first match and stops. It makes as many requests, in the same order and
  with the same first match, as before `ets-o1lk.11`: a channel name
  match skips the tag query, a tag match skips fulltext. The query texts
  and variables differ: each now takes `first` as a variable and selects
  the fields the results page shows, and the nav sends `first: 1` to
  each, including fulltext `SearchTargets`, which used the default 5.
- Each source is read with `first: 11`, one more than the 10 shown per
  kind. Matches are deduped by kind and id.
- One match answers 303 See Other with the entity's canonical URL in
  `Location`, only when no source returned 11 hits, so the hits prove one
  entity. 303 rather than 307: the search is answered by another resource,
  and the client should GET it. The 303 carries the 200's
  `Cache-Control` and no validators.
- Otherwise the answer is 200 with a `<dl>` (Query, Matched by, Matches)
  and a `<ul>` of links, each led by its kind: `Tag` (M5), `Record`,
  `Target`, `Channel`, `User` (M2). A target is labeled by its full URI
  (P2), not a title: the results carry no observation window, so no §6
  selection is made.
- Matches is the count when the list is complete within the sources the
  rule reads; the channel name source is the 100 channels named above, so
  a complete name count says nothing of channels outside them. When it is
  not complete, the
  visible Matches value says so, with `<data value="M+">` meaning M or
  more: `<data value="11+">more than 10</data> (first 10 shown)` when more
  distinct matches were found than listed; `<data value="1+">at least
  1</data> (1 shown)` when a source returned 11 hits that deduped to fewer
  entities, so further matches may exist.
- No match answers 200 with Matches 0 and "No match.", not 404. The search
  resource exists and answered; an empty result is a fact about indexed
  state, not an error, and 404 stays reserved for unknown routes and absent
  entities ([§10](#10-errors-and-status-codes)). Machines read Matches.
- A failed search query answers 503 `subgraph_unavailable`; an upstream
  429 answers 429 `rate_limited` with the upstream `Retry-After`. 200 and
  304 responses carry the ETag and caching of other pages and
  `X-Robots-Tag: noindex, follow` ([§4](#indexability-matrix)), which
  replaces the preview `noindex, nofollow`; no page is canonical.
- Requests: one `_meta` read, then 1 to 4 data reads (the bare-host path
  reads URI, channels, tags and fulltext). This is a stated exception to
  one request per route ([ADR-003](../architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md#cache-mechanics)):
  the ETag names the block `_meta` reported, and the data reads may come
  from a later block.

#### P7. Navigation and `aria-current`

```html
<nav aria-label="Primary">
<a href="https://sepolia.scan.ets.xyz/">Home</a> |
<a href="https://sepolia.scan.ets.xyz/activity" aria-current="page">Activity</a> |
<a href="https://sepolia.scan.ets.xyz/channels">Channels</a> |
<a href="https://sepolia.scan.ets.xyz/users">Users</a> |
<a href="https://sepolia.scan.ets.xyz/targets">Targets</a> |
<a href="https://sepolia.scan.ets.xyz/tags">Tags</a> |
<a href="https://sepolia.scan.ets.xyz/docs/concepts">Concepts</a>
</nav>
```

`aria-current="page"` marks only the exact current page: the nav item of
the list page being viewed, and the current view (M11). On a detail page or
a GraphQL page, the parent list's nav item carries `aria-current="true"`
(`/records/<id>` and `/activity/graphql` mark Activity; `/targets/<id>`
marks Targets). The current item keeps its `href`. The order is Home,
Activity, Channels, Users, Targets, Tags, Concepts. Home and Activity stay
separate pages (`ets-o1lk.16`, 2026-12-01).

#### P8. Row and element ids

List rows carry no `id`: each row's identity is its canonical URL. A detail
page MAY give ids to rows it supports deep links to, as
`<kind>-<canonical id>` (for example `o-<observation id>` on a target page);
the page's bead documents which. Ids are never the source of identity.

### 5.4 Not used

`<del>` for REMOVE; `<address>` for wallets; microdata and RDFa; `Accept`
negotiation; a server-side GraphQL runner; relative times; icons or images
standing in for text; `title` attributes carrying facts. `/llms.txt` is
deferred; `/about` (`ets-o1lk.12`) is the site descriptor.

### 5.5 Titles, descriptions and link previews

`ets-zpdc.6`. Every page has a `<title>` naming what the page is. A page in
the table below also has a meta description, and with it the description
block, placed after `<title>`:

```html
<title>Tag #ethereum - Tagscan</title>
<meta name="description" content="Tag on the Ethereum Tag Service, Base Sepolia. Status: Tokenized. Times applied: 12. Display version: #ethereum">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Tagscan">
<meta property="og:title" content="Tag #ethereum - Tagscan">
<meta property="og:description" content="Tag on the Ethereum Tag Service, Base Sepolia. Status: Tokenized. Times applied: 12. Display version: #ethereum">
<meta property="og:url" content="https://sepolia.scan.ets.xyz/tags/2">
<meta name="twitter:card" content="summary">
```

- `og:title` is the `<title>`; `og:description` is the description;
  `og:url` is the `rel=canonical` URL and is left out on a page without one
  (an `after` page, [§4](#indexability-matrix)).
- Text only: no `og:image`, and `twitter:card` is `summary`.
- A description repeats facts the page shows as content and adds none
  (§1.4). It is plain text under the [§11](#11-copy-rules) copy rules, and
  its labels are the page's own labels.
- The block is document metadata, like `color-scheme`, not an enhancement.

User text (tag display text, channel name, target URI) in a `<title>` or a
description cannot be wrapped in `<bdi>`, so four rules hold there. The
page body is unchanged and keeps P1.

1. **Facts first.** In a description, every value the protocol or the
   subgraph controls (address, count, status, roles, time) comes before
   any user text, so user text cannot be read as one of those facts.
2. **No period after user text.** A description that ends in user text
   ends there. A URI is never followed by a sentence period.
3. **Cleaned.** Each user value has its whitespace runs made one space, its
   C0, DEL and C1 control characters and its bidi controls (U+200E, U+200F,
   U+202A to U+202E, U+2066 to U+2069) removed, and its ends trimmed. It is
   then HTML-escaped with the rest of the value.
4. **Bounded.** Each user value is cut at 200 code points, with `…`
   appended when cut. A record's tags are bounded one by one.

A user value that is empty after cleaning is replaced by the entity id in
a title and left out, with its label, of a description. This is `metaText`
in `lib/plain/html.ts`.

| Page | `<title>` | Description |
|---|---|---|
| `/` | `Tagscan: the explorer for Ethereum Tag Service, <network>`, the header's descriptor | The orientation sentences ([§8.6 Home](#home)) |
| List, Table view (every cursor page) | The M12 Dataset `name`, then ` - Tagscan` | The M12 Dataset `description` |
| `/records/<id>` | `Tagging record: <tags> on <URI> - Tagscan`; with no tags, `Tagging record on <URI> - Tagscan` | `Tagging record on the Ethereum Tag Service, <network>. Tagger: <address>. Created: <M4 time>. Channel: <name, else address>. Tags: <tags, else none>. Target: <URI>` |
| `/targets/<id>` | `Target <URI> - Tagscan` | `Target on the Ethereum Tag Service, <network>. Tagging records: <taggingRecordCount>. Target data observations: <targetDataObservationCount>. URI: <URI>` |
| `/tags/<id>` | `Tag <displayVersion> - Tagscan` | `Tag on the Ethereum Tag Service, <network>. Status: <M3 label>. Times applied: <tagAppliedInTaggingRecord>. Display version: <displayVersion>` |
| `/channels/<address>` | `Channel <name, else address> - Tagscan` | `Channel <address> on the Ethereum Tag Service, <network>. Tagging records published: <taggingRecordsPublished>. Tags published: <tagsPublished>. Name: <name>`; an unnamed channel has no `Name` |
| `/users/<address>` | `User <address> - Tagscan` | `Address <address> on the Ethereum Tag Service, <network>. Roles: <roles, else none>. Tagging records created: <taggingRecordsCreated>.` |
| `/docs/concepts` | `Concepts - Tagscan` | The page's opening paragraph |
| `/docs/concepts/<term>` | `<label> - Concepts - Tagscan` | The term's short definition, the page's first paragraph |
| `/about` | `About Tagscan` | The page's opening paragraph |

Every cursor page of a page in the table carries the block, an `after`
page without `og:url`. A target's title and description never use a
target-data title: that is Tagscan's selection and appears only where it is
labeled as one ([§6](#6-target-label-rule) rule 4). GraphQL pages,
`/search`, `/internal/status` and error pages
([§10](#10-errors-and-status-codes)) have a `<title>` and no description
block.

## 6. Target label rule

1. Tagscan selects one observation under the policy
   ([lib/observations.ts](../../apps/explorer/lib/observations.ts)
   `selectObservation`, spec §11.3), ignoring titles: VALID only, then
   attribution rank, block number, log index, each descending. Selection
   does not skip an observation because its title is blank. The second key
   is the block number, not spec §11.3's block timestamp: Base makes several
   blocks a second, and a timestamp tie would fall through to log index
   across blocks. Block order refines timestamp order, so the two agree
   wherever timestamps differ. The observation windows order by
   `blockNumber` for the same reason.
2. If the selected observation's title is non-blank after trimming, the
   label is that title as `<cite><bdi dir="auto">` (a target is a work).
   If there is no selected observation, or its title is blank, the label is
   the full `Target.targetURI` with `<wbr>` (P2), never truncated. This is
   `targetDisplay` in `lib/observations.ts`.
3. The label always links to `/targets/<id>`. The target's external link
   is `targetExternalLink(target)` (`lib/explorerUrl.ts`): the BaseScan
   address page for account targets, otherwise the URI through
   `safeExternalUrl` (http/https). It appears in exactly three places: the
   target page, P5, and the Atom entry's `link rel="related"`. HTML anchors
   carry `rel="external nofollow"`. When it returns null the URI is text and
   Atom has no `related` link.
4. A selected title is labeled as Tagscan's selection wherever it appears,
   with its provenance visible (spec §11.3 MUST): the M6 `<small>` line in
   tables; a labeled `<dl>` group on detail pages. The policy is named in the
   list's column definitions (P4) and on the target page, as
   `SELECTION_POLICY_COPY`.
5. Selection runs on the merged observation window `lib/subgraph.ts` fetches
   (`mergeObservationWindows`), never on a single newest-first window.
6. Machine views carry no selection. JSON passes the subgraph's observation
   fields through; Atom entry titles use the URI ([§8.4](#84-atom)).

Target page selection block:

```html
<section>
<h2>Tagscan's selection</h2>
<p>Shown by default: strongest attribution, then newest block, then highest log index. No observation is canonical truth.</p>
<dl>
<dt>Policy version</dt><dd>1</dd>
<dt>Title</dt><dd><cite><bdi dir="auto">Ethereum roadmap</bdi></cite></dd>
<dt>Description</dt><dd>
<blockquote cite="https://sepolia.basescan.org/tx/0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb">
<p><bdi dir="auto">ets-ount.15 live smoke observation</bdi></p>
</blockquote>
<p>Submitted in tx <a href="https://sepolia.basescan.org/tx/0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb" rel="external"><data value="0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb">0x5aa6…befb</data></a></p>
</dd>
<dt>Submitted by</dt><dd><a href="https://sepolia.scan.ets.xyz/users/0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18"><code translate="no"><data value="0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18">0xfa8a…2b18</data></code></a></dd>
<dt>Attribution mode</dt><dd><data value="IMPLICIT_SELF">Implicit self</data></dd>
<dt>Observed</dt><dd><time datetime="2026-11-25T00:25:52Z">2026-11-25 00:25 UTC</time></dd>
<dt>Observation</dt><dd><a href="#o-0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb00000000" translate="no"><data value="0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb00000000">0x5aa6…0000</data></a></dd>
</dl>
</section>
```

Producer, attribution mode and observed time are the §11.3 provenance; the
block omits Title or Description when the selected observation's value is
blank after trimming. The observation id above is illustrative (log index
0). It links the observation's row (P8) when that row is on the page shown;
on a cursor page without it, the id is `<code translate="no">` text with
its `<data>`.

- **Policy version.** `SELECTION_POLICY_VERSION` in `lib/observations.ts`
  (version 1, the ordering in rule 1). A change to which observation the
  policy picks bumps it and is recorded here. The block states it as
  `Policy version`; the targets list's column definitions and the Concepts
  policy entry state it too.
- **No selection.** When the target has no observation the block's `dl`
  holds only Policy version and is followed by `<p>None submitted.</p>`;
  when it has observations but none is VALID, by
  `<p>None selected. No observation is VALID.</p>`.

## 7. Entity pages

- Top: `<h1>` naming the entity kind and its display value, then an
  always-open `<dl>` of every field the page's query selects, in schema
  terms, with M2 links for relationships and M4 labels for times.
- Then the entity's related lists as M1 tables, each with its own caption,
  cursor links and, where offered, its views. The channel and user pages'
  tag and channel lists are capped at the first 50, with a statement of the
  cap above each list (owner, 2026-11-29; full lists to follow in
  `ets-b3ce`).
- A target page lists every indexed observation, including MALFORMED and
  UNKNOWN ones labeled by `classification`, with all provenance the
  subgraph holds (`ets-o1lk.8`).
- A record page (`ets-o1lk.6`) labels its target by the full URI in its
  field list and shows a selected title only in the §6 selection block (its
  Observation link goes to the target page's `#o-<id>` row), its
  operations as an M1 `operations` table in M8 order (the latest operation,
  then `blockNumber` descending, then the same-block statement when two
  share a block), and Cost per the explorer SPEC. Operation rows carry the
  P8 id `op-<operation id>` on their row header. Views: HTML,
  `/records/<id>.json` and `/records/<id>/graphql`; no Atom.

### Channel URL and description

`ets-zpdc.32` (owner, 2026-12-04). `Channel.url` and `Channel.description`
(subgraph v0.1.5) are set by the channel's owner. The contract accepts any
bytes for both, so both are untrusted text.

- Where: the channel page's field list, after Name, and the URL and
  Description columns of the `channels` table, after Name. A null or blank
  value states `none` ([§11](#11-copy-rules)), as an empty name does.
- Who set them is visible content (§1.4). The channel page says so in each
  label; the list says so in a sentence above the table.
- Description: escaped text in `<bdi dir="auto">` (P1). Never markup, never
  a link, whatever it holds.
- URL: the value in full as P1 text with P2 breaks and `translate="no"`. It
  is a link only when `ownerHttpsLink` (`lib/url.ts`) passes it:
  - it starts with `https://` and holds only the characters RFC 3986 allows
    in a URI: no whitespace, control character, bidi control, quote,
    backslash or non-ASCII character (an internationalized host is written
    in its `xn--` form);
  - it parses as an absolute URL whose protocol is exactly `https:`;
  - it has no username or password;
  - the host as written is the host the parser reads, ignoring case, and
    is followed by `/`, `?`, `#` or the end. A percent-encoded host, a
    numeric IPv4 host in another base, an explicit `:443` and extra slashes
    fail this.

  Any other value is text with no link. The `href` is the value unchanged,
  and the link text is the same value, so the reader sees where the link
  goes.
- The link carries `rel="external nofollow noopener"`.
- A run of more than 25 characters with no break gets a `<wbr>` every 16
  characters, in the URL and in the description, between characters as a
  reader counts them (grapheme clusters). `<wbr>` adds no characters (P2).
- No image, no favicon, no preview: Tagscan requests nothing from the URL.
- Neither value enters a `<title>`, a description block
  ([§5.5](#55-titles-descriptions-and-link-previews)) or an Atom entry.
  The `.json` view passes both through as the subgraph returned them (§8.2).

```html
<dt>URL (set by channel owner)</dt><dd><a href="https://tagcaster.app" rel="external nofollow noopener" translate="no"><bdi dir="auto">https:/<wbr>/<wbr>tagcaster.app</bdi></a></dd>
<dt>Description (set by channel owner)</dt><dd><bdi dir="auto">Tag casts on Farcaster</bdi></dd>
```

A URL that is not a link:

```html
<dt>URL (set by channel owner)</dt><dd><bdi dir="auto" translate="no">http:/<wbr>/<wbr>example.com</bdi></dd>
```

### Tag page

`/tags/<id>` (`ets-o1lk.7`). `<h1>Tag <bdi dir="auto" translate="no">…</bdi></h1>`,
then one `<dl>`: Id, Display version, Machine name, Status (M5), Coin (M5)
and a Clanker link when tokenized, Created, Creator, Channel, Tokenized
(`mintedAt`, M4) when tokenized, Minter, Mint channel and Mint tx when the
subgraph holds them, Times applied, Times removed. The schema has no tag
owner field, so none is shown. Then `<h2>Tagging records</h2>` and an M1
`records` table of the records holding the tag, with M10 cursor links on
`/tags/<id>` and the §4 matrix rules of a list page. The page offers no
machine views. A malformed id (not a §5.2 decimal) or an absent tag
answers 404 `not_found`.

The page's one request, with the §8.6 variables plus `id`, and the scope
`{"tags_": {"id": "<id>"}}` nesting the cursor in `and` (§8.5):

```graphql
query Tag($id: ID!, $first: Int!, $orderDirection: OrderDirection!, $where: TaggingRecord_filter) {
  tag(id: $id) {
    id
    displayVersion
    machineName
    status
    coinAddress
    timestamp
    mintedAt
    creatorUser { id }
    channel { id name }
    minter { id }
    mintChannel { id name }
    mintTxHash
    tagAppliedInTaggingRecord
    tagRemovedFromTaggingRecord
  }
  taggingRecords(first: $first, where: $where, orderBy: timestamp, orderDirection: $orderDirection) {
    id
    txnHash
    recordType
    timestamp
    gasCostWei
    totalFeeWei
    lastOperationId
    tags { id displayVersion status coinAddress }
    target {
      id
      targetURI
      targetDataObservationCount
      targetDataObservations(first: 10, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank2: targetDataObservations(where: { classification: VALID, attributionRank: 2 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank1: targetDataObservations(where: { classification: VALID, attributionRank: 1 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank0: targetDataObservations(where: { classification: VALID, attributionRank: 0 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    }
    taggerUser { id }
    channel { id name }
    operations(first: 5, orderBy: blockNumber, orderDirection: desc) {
      id action blockNumber timestamp transactionHash
    }
  }
  _meta { deployment hasIndexingErrors block { number hash timestamp } }
}

fragment ObsFields on TargetDataObservation {
  id tagger channel attributionMode attributionRank classification
  transactionHash logIndex blockNumber timestamp
  title description image contentType semanticType publishedAt language contentDigest
}
```

The `taggingRecords` selection is `/activity`'s (`RECORD_LIST` in
`lib/plain/queries.ts`). Checked against the Base Sepolia subgraph (v0.1.2)
on 2026-11-29: first page, both cursor forms and an absent id.

### Target page

`/targets/<id>` (`ets-o1lk.8`, `lib/plain/target-page.ts`), in order:

1. `<h1>` `Target` and the full `Target.targetURI` (P1, P2, P3). The h1
   carries no title: a title is Tagscan's selection and appears only where
   it is labeled as one.
2. The target's fields as a `dl`: Id (in full), URI (in full; linked only
   through `targetExternalLink`, `rel="external nofollow"`, §6 rule 3),
   Target type, Created, Tagging records, Target data observations.
3. The §6 selection block.
4. The page's related list, the target's observations: an M1 table, class
   `observations`, every classification, newest first by `blockNumber` with
   observation id descending as the tie-break, 50 per page under the §8.5
   cursor (`<blockNumber>:<observation id>`). Block number, not timestamp:
   several blocks share a second. Within one block the id order is not log
   order (the id ends in the little-endian log index), and the intro says
   so: "Newest block first. Within one block, by observation id, which is
   not log order." Columns: Observation (the id,
   linking its own row), Classification (plus `Tagscan's selection` on the
   selected row), Transaction (M2 tx link and log index), Record (the
   tagging record of `taggingRecordOperation` and its action, else
   `none`), Tagger, Channel, Attribution (mode and rank), Envelope version,
   Payload hash, Block, Observed (UTC), Fee (M9 `targetDataFeeWei`, plus the
   fee sponsor), Target data. Target data holds, for a VALID observation,
   its parsed fields (title as `<cite>`, description as M7, the rest as
   P1 text; no URI in them is linked or fetched, spec §11.4), and for every
   observation the exact bytes as hex with their length. A MALFORMED or
   UNKNOWN observation states `Not parsed.`
5. The target's newest 50 tagging records as an M1 `records` table. When
   `taggingRecordCount` is larger, `<p>Newest 50 of N shown.</p>` precedes
   it. They have no cursor: the page's cursor pages its observations.

Row ids (P8): each observation row is `o-<observation id>`, which the
selection block links to. No other table row has an id. (The records
table's P5 popovers keep their `t-<target id>` ids; those are popover
ids, not row ids.)

Views (§4): `/targets/<id>.json` and `/targets/<id>/graphql` under the §8
contract, for the observations list; the views line and alternate links
carry no Atom view. An absent target answers 404 `not_found` from the
page and its JSON; a malformed id answers 404 before any read.

```graphql
query Target($id: ID!, $first: Int!, $orderDirection: OrderDirection!, $where: TargetDataObservation_filter) {
  target(id: $id) {
    id
    targetURI
    targetType
    created
    taggingRecordCount
    targetDataObservationCount
    targetDataObservations(first: 10, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    rank2: targetDataObservations(where: { classification: VALID, attributionRank: 2 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    rank1: targetDataObservations(where: { classification: VALID, attributionRank: 1 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    rank0: targetDataObservations(where: { classification: VALID, attributionRank: 0 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    taggingRecords(first: 50, orderBy: timestamp, orderDirection: desc) {
      id
      txnHash
      recordType
      timestamp
      gasCostWei
      totalFeeWei
      lastOperationId
      tags { id displayVersion status coinAddress }
      taggerUser { id }
      channel { id name }
      operations(first: 5, orderBy: blockNumber, orderDirection: desc) {
        id action blockNumber timestamp transactionHash
      }
    }
  }
  targetDataObservations(first: $first, where: $where, orderBy: blockNumber, orderDirection: $orderDirection) {
    ...ObsFields
    targetDataVersion
    targetDataHash
    targetData
    targetDataFeeWei
    feeSponsorUser { id }
    taggingRecordOperation { id action taggingRecord { id } }
  }
  _meta { deployment hasIndexingErrors block { number hash timestamp } }
}

fragment ObsFields on TargetDataObservation {
  id tagger channel attributionMode attributionRank classification
  transactionHash logIndex blockNumber timestamp
  title description image contentType semanticType publishedAt language contentDigest
}
```

Variables are `{"id": "<id>"}` plus the §8.6 cursor variables with
`<sort>` `blockNumber` and the scope `{"target": "<id>"}` (§8.5
entity-scoped form). Selection uses the
`target` windows, the targets list's windows, so a target's selection is
the same on every surface and every page. The query was checked against
the Base Sepolia subgraph (v0.1.2) on 2026-11-29: first page, both cursor
forms and an absent id.

## 8. List views

Every list offers four views with one scope: same query, same rows, same
cursor. HTML and Atom show rows in list order; JSON shows them in the order
the subgraph returned them, which is ascending on `after` pages (§8.2,
§8.5).

### 8.1 Table

`/<list>`: M1 table, M11 views line, P4 column definitions, M10 cursor
links, M12 JSON-LD on the first page. The intro states the order: "Newest
first by creation time. Times are UTC." Page size is fixed at 50.

### 8.2 JSON: declared subgraph pass-through

`/<list>.json`, `Content-Type: application/json`.

- The body is the subgraph's top-level response object (`{"data": …}`) to
  the route's declared query and variables, as returned: parsed and
  re-serialized with key order preserved. It is not byte-identical to the
  upstream bytes (whitespace may differ). No Tagscan field is added, removed
  or renamed, and no array is reordered. It is not a Tagscan API.
- On an `after` page the list array is in ascending order, exactly as the
  subgraph returned it, and holds the 51 rows of the `first: 51` query
  (§8.5): the 50 rows the HTML and Atom show, then the lookahead row. The
  `Link` relations still describe list order.
- A response containing `errors` is never passed through: it becomes the
  503 `subgraph_unavailable` envelope ([§10](#10-errors-and-status-codes)).
- One subgraph request per route. Several windows (for example the
  observation `rank2`/`rank1`/`rank0` windows) are aliases in that one
  GraphQL document. `/search` and the sitemap are the recorded exceptions
  ([ADR-003](../architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md#sitemap-and-robots)).
- The shape follows the subgraph schema. A subgraph version bump is the
  compatibility event and is noted in the explorer changelog.
- Continuation is in the `Link` header: `rel="next"`, `rel="prev"` and
  `rel="first"` to the matching `.json` URLs, plus `rel="describedby"` to the
  GraphQL page.
- Headers per [§3](#3-network-identity).
- CORS (`ets-zpdc.8`): any origin may read a `.json` view. The `.json`
  views are `/<list>.json` for the five lists, `/records/<id>.json` and
  `/targets/<id>.json`. Every response a view's handler sends carries
  these two headers: to `GET` and `HEAD`, the 200, the 304, the 307 of
  [§8.5](#85-cursor-pagination) and every
  [§10](#10-errors-and-status-codes) error, a malformed id's 404
  included; to any other method, the 405.

  ```http
  Access-Control-Allow-Origin: *
  Access-Control-Expose-Headers: ETag, Link, Retry-After, Allow, ETS-Chain-Id, ETS-Network, ETS-Subgraph-Deployment, ETS-Indexed-Block
  ```

  - The origin is the literal `*`, never an echo of `Origin`, so a response
    does not vary by origin and carries no `Vary: Origin`.
    `Access-Control-Allow-Credentials` is never sent: the views read no
    cookie and no `Authorization`.
  - The exposed headers are the ones a script needs that the CORS safelist
    leaves out. `Cache-Control`, `Content-Type` and `Last-Modified` are on
    the safelist.
  - `If-None-Match` is not a safelisted request header, so a browser sends
    a preflight before a conditional request. `OPTIONS` on a `.json` view
    that names `Access-Control-Request-Method` answers 204 with no body:

    ```http
    Access-Control-Allow-Origin: *
    Access-Control-Allow-Methods: GET, HEAD
    Access-Control-Allow-Headers: If-None-Match, Cache-Control, Content-Type
    Access-Control-Max-Age: 86400
    ```

    The views read `If-None-Match` only. `Cache-Control` and
    `Content-Type` are allowed because client code commonly sets them on
    a `GET`; the views ignore both. Any other `OPTIONS` there is the §10
    405.
  - No other route carries a CORS header or answers a preflight: not an
    HTML page, a GraphQL page, an Atom feed, a sitemap, `/internal/status`
    or `/api/internal/*`. A `.json` URL that is not a view
    (`/tags/<id>.json`, `/users/<address>.json`, an unknown path) answers
    the HTML 404 with none.
  - A response no handler produces carries none either: Next's 308 for a
    trailing slash, and an error the platform answers before the function
    runs.
- Each route's exact query is recorded in [§8.6](#86-declared-queries) and
  shown on its GraphQL page.

### 8.3 GraphQL page

`/<list>/graphql`, HTML, `X-Robots-Tag: noindex, follow`. It shows, in order:

1. The public data endpoint (`https://sepolia.data.ets.xyz/graphql`) as
   `<code translate="no">`, then the paragraph `No API key. Queries only.`
   (the endpoint's own `/` wording), then one limits paragraph (owner,
   2026-12-02): `Limits: 10 queries per minute per IP; first at most 1000;
   skip at most 5000.`, with `first` and `skip` in `<code translate="no">`.
2. The [§3](#3-network-identity) network table: network name, chain id,
   contracts, GraphQL endpoint and indexed block. It leaves out the layer
   below ([§3](#3-network-identity)).
3. The exact bounded query in `<pre translate="no"><code>` and its
   variables as JSON.
4. A `curl` command that sends exactly that query and those variables to
   the data endpoint, with no key.
5. A link to the matching `.json` URL, which returns the same response.

A network with no data endpoint leaves out items 1 and 4.

It never runs, accepts or echoes a user-supplied query.

### 8.4 Atom

`/<list>.atom` for every list, and `/<list>/<id>.atom` on detail pages that
offer views; `Content-Type: application/atom+xml`, RFC 4287, paged per
RFC 5005. A feed holds the list's entities in list order (creation,
[§8.5](#85-cursor-pagination)), one entry per row of the matching HTML page,
in the HTML's order on every page, including `after` pages.

Entry semantics per list. In every list, entry `<id>` and `link
rel="alternate"` are the entity's canonical URL; `published` is the list's
creation field; `updated` is the latest change where the schema has a field
for it, else the creation field.

| List | `title` | `published` | `updated` | `author` | Other |
|---|---|---|---|---|---|
| `activity` (records) | tag display texts joined by `, ` (`none` for an empty post-REMOVE set, as in M8), then ` on ` and `Target.targetURI` | `TaggingRecord.timestamp` | latest operation's `timestamp` (M8) | tagger address, `uri` `/users/<address>` | `link rel="related"` (§6 rule 3); `category` per tag; `summary` stating the latest operation |
| `tags` | `Tag.displayVersion` | `Tag.timestamp` | `Tag.mintedAt` when `status` is `TOKENIZED` and `mintedAt` is not 0, else `Tag.timestamp` | creator address, `uri` `/users/<address>` | `summary` stating the status label (M3), e.g. `Status: Registered.` |
| `targets` | `Target.targetURI` | `Target.created` | `Target.created` (no change field) | feed author | `link rel="related"` (§6 rule 3) |
| `channels` | `Channel.name`, else the address | `Channel.firstSeen` | `Channel.firstSeen` (no change field) | creator address, `uri` `/users/<address>` | — |
| `users` | `User.id` | `User.firstSeen` | `User.lastActive` | feed author | — |

Every feed carries a feed-level
`<author><name>Tagscan</name><uri>https://sepolia.scan.ets.xyz/about</uri></author>`,
so entries without a natural author are valid. Activity example:

```xml
<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>https://sepolia.scan.ets.xyz/activity</id>
  <title>Tagscan tagging records, Base Sepolia</title>
  <subtitle>Base Sepolia, chain 84532. Indexed to block 64907247. Testnet. Data may be reset at any time and has no financial value.</subtitle>
  <updated>2026-11-25T00:25:52Z</updated>
  <author><name>Tagscan</name><uri>https://sepolia.scan.ets.xyz/about</uri></author>
  <link rel="self" type="application/atom+xml" href="https://sepolia.scan.ets.xyz/activity.atom"/>
  <link rel="alternate" type="text/html" href="https://sepolia.scan.ets.xyz/activity"/>
  <link rel="first" href="https://sepolia.scan.ets.xyz/activity.atom"/>
  <link rel="next" href="https://sepolia.scan.ets.xyz/activity.atom?before=1795566352:81639033491039322280286806452557286093792368146561654840947354462816074287106"/>
  <entry>
    <id>https://sepolia.scan.ets.xyz/records/81639033491039322280286806452557286093792368146561654840947354462816074287106</id>
    <title>#ountlive, #ethereum on https://ethereum.org/en/roadmap/</title>
    <published>2026-11-25T00:25:52Z</published>
    <updated>2026-11-25T00:25:52Z</updated>
    <author><name>0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18</name><uri>https://sepolia.scan.ets.xyz/users/0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18</uri></author>
    <link rel="alternate" type="text/html" href="https://sepolia.scan.ets.xyz/records/81639033491039322280286806452557286093792368146561654840947354462816074287106"/>
    <link rel="related" href="https://ethereum.org/en/roadmap/"/>
    <category term="#ountlive"/>
    <category term="#ethereum"/>
    <summary type="text">Latest operation: CREATE in tx 0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb.</summary>
  </entry>
</feed>
```

- Feed `<id>` is the HTML list URL; `<updated>` is the newest entry
  `<updated>` on the page.
- `<subtitle>` ends with the testnet notice only on a testnet deployment
  ([§3](#3-network-identity)).
- A later change (an operation on a record, a tag's tokenization) changes
  `updated` (and `summary`); the entry keeps its id and position.
- When M8 cannot determine a record's latest operation (operations share
  the newest block), its `summary` is
  `Operation order within one block is not indexed.`
- `link rel="related"` only when `targetExternalLink` returns a URL.
- `rel="next"` is `?before=<last entry's cursor>`; `rel="previous"`
  (RFC 5005) is `?after=<first entry's cursor>` on every non-first page, as
  in M10.

### 8.5 Cursor pagination

The Graph rejects `skip` above 5000, so paging is by cursor.

- Each list orders by one creation field descending, with `id` descending
  as the unique tie-break: `activity` `TaggingRecord.timestamp`; `tags`
  `Tag.timestamp`; `targets` `Target.created`; `channels`
  `Channel.firstSeen`; `users` `User.firstSeen`. The target page's
  observations list (§7) orders by `TargetDataObservation.blockNumber`,
  since several blocks share one timestamp.
- A row's cursor is `<sortValue>:<id>`, both the subgraph's own strings.
- `?before=<cursor>` returns the 50 rows that follow that row in list order
  (older). It queries descending:

  ```graphql
  taggingRecords(first: 50, orderBy: timestamp, orderDirection: desc,
    where: { or: [{ timestamp_lt: $v }, { timestamp: $v, id_lt: $id }] })
  ```

- `?after=<cursor>` returns the 50 rows that precede that row in list order
  (newer). It queries **ascending** with `_gt` and `first: 51` (one
  lookahead row):

  ```graphql
  taggingRecords(first: 51, orderBy: timestamp, orderDirection: asc,
    where: { or: [{ timestamp_gt: $v }, { timestamp: $v, id_gt: $id }] })
  ```

  If it returns 50 or fewer rows, those rows are the first page, and the
  response is a 307 redirect to the bare URL of the same view:
  `/<list>?after=` to `/<list>`, `/<list>.json?after=` to `/<list>.json`,
  `/<list>.atom?after=` to `/<list>.atom`. Otherwise HTML and Atom show the
  first 50 rows reversed into list order, and drop the lookahead row. The
  JSON body is the response unchanged: ascending, 51 rows (§8.2).
- On an entity-scoped list (for example a tag's records), the cursor `or`
  nests inside `and` with the scope filter:
  `where: { and: [{ tags_: { id: $tag } }, { or: [ … ] }] }`. `ets-o1lk.4`
  tests this form.
- `id` comparison follows the subgraph's ordering of the `ID` type, and the
  same ordering breaks ties inside `orderBy`; `ets-o1lk.4` tests no gap or
  duplicate across a sort-value tie in both directions.
- The first page has no cursor and is the canonical list URL. Only `before`
  pages are indexable; `after` pages are `noindex, follow` (§4 matrix).
- A request with both `before` and `after`, or a malformed cursor, returns
  400 `invalid_cursor`. A well-formed `before` cursor past the end returns
  200 with an empty table, the caption "No records", and a First link.
- HTML (M10), JSON (`Link` header) and Atom (`link` elements) expose the
  same continuation.

### 8.6 Declared queries

Each list's exact query and variables live here, in
`lib/plain/queries.ts` (`DECLARED_LISTS`), and on the list's GraphQL page. A
test holds the code and these blocks equal. Every list takes the same three
variables:

- first page: `{"first": 50, "orderDirection": "desc", "where": {}}`;
- `?before=<v>:<id>`: `{"first": 50, "orderDirection": "desc", "where":
  {"or": [{"<sort>_lt": "<v>"}, {"<sort>": "<v>", "id_lt": "<id>"}]}}`;
- `?after=<v>:<id>`: `{"first": 51, "orderDirection": "asc", "where":
  {"or": [{"<sort>_gt": "<v>"}, {"<sort>": "<v>", "id_gt": "<id>"}]}}`.

`<sort>` is the list's §8.5 field. Cursor sort values are decimal
integers. Cursor ids are decimal for `activity`, `targets` and `tags`,
lowercase addresses for `channels` and `users`, and, for the target page's
observations (§7, which adds the `id` and scope variables), lowercase `0x`
observation ids of 36 bytes (tx hash plus 4-byte log index); that cursor is
`<blockNumber>:<observation id>`.
Every query was checked against the Base Sepolia subgraph (v0.1.2) on
2026-11-29, first page and both cursor forms.

#### Activity

```graphql
query Activity($first: Int!, $orderDirection: OrderDirection!, $where: TaggingRecord_filter) {
  taggingRecords(first: $first, where: $where, orderBy: timestamp, orderDirection: $orderDirection) {
    id
    txnHash
    recordType
    timestamp
    gasCostWei
    totalFeeWei
    lastOperationId
    tags { id displayVersion status coinAddress }
    target {
      id
      targetURI
      targetDataObservationCount
      targetDataObservations(first: 10, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank2: targetDataObservations(where: { classification: VALID, attributionRank: 2 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank1: targetDataObservations(where: { classification: VALID, attributionRank: 1 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank0: targetDataObservations(where: { classification: VALID, attributionRank: 0 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    }
    taggerUser { id }
    channel { id name }
    operations(first: 5, orderBy: blockNumber, orderDirection: desc) {
      id action blockNumber timestamp transactionHash
    }
  }
  _meta { deployment hasIndexingErrors block { number hash timestamp } }
}

fragment ObsFields on TargetDataObservation {
  id tagger channel attributionMode attributionRank classification
  transactionHash logIndex blockNumber timestamp
  title description image contentType semanticType publishedAt language contentDigest
}
```

The observation windows are those of `lib/subgraph.ts`
(`OBSERVATION_CARD_WINDOW` 10 plus `rank2`/`rank1`/`rank0` aliases of
`OBSERVATION_RANK_WINDOW` 5), merged by `mergeObservationWindows` before
selection. `lastOperationId` and the `operations` window resolve the latest
operation (M8). The route sends this one document as its one subgraph
request.

#### Targets

```graphql
query Targets($first: Int!, $orderDirection: OrderDirection!, $where: Target_filter) {
  targets(first: $first, where: $where, orderBy: created, orderDirection: $orderDirection) {
    id
    targetURI
    targetType
    created
    taggingRecordCount
    targetDataObservationCount
    targetDataObservations(first: 10, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    rank2: targetDataObservations(where: { classification: VALID, attributionRank: 2 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    rank1: targetDataObservations(where: { classification: VALID, attributionRank: 1 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    rank0: targetDataObservations(where: { classification: VALID, attributionRank: 0 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    latestRecord: taggingRecords(first: 1, orderBy: timestamp, orderDirection: desc) { id timestamp }
  }
  _meta { deployment hasIndexingErrors block { number hash timestamp } }
}

fragment ObsFields on TargetDataObservation {
  id tagger channel attributionMode attributionRank classification
  transactionHash logIndex blockNumber timestamp
  title description image contentType semanticType publishedAt language contentDigest
}
```

The fields and windows of `fetchTargets` in `lib/subgraph.ts`, plus
`latestRecord`, the newest tagging record citing the target, for the
Latest record column (`ets-o1lk.8`).

#### Tags

```graphql
query Tags($first: Int!, $orderDirection: OrderDirection!, $where: Tag_filter) {
  tags(first: $first, where: $where, orderBy: timestamp, orderDirection: $orderDirection) {
    id
    displayVersion
    machineName
    status
    coinAddress
    timestamp
    mintedAt
    creatorUser { id }
    channel { id name }
    mintChannel { id name }
    tagAppliedInTaggingRecord
    volumeEth
    tradeCount
    lastTradeAt
    totalFeesEth
    creatorEarningsEth
  }
  _meta { deployment hasIndexingErrors block { number hash timestamp } }
}
```

The fields of `fetchTagCoins` in `lib/subgraph.ts`.

#### Channels

```graphql
query Channels($first: Int!, $orderDirection: OrderDirection!, $where: Channel_filter) {
  channels(first: $first, where: $where, orderBy: firstSeen, orderDirection: $orderDirection) {
    id
    name
    url
    description
    owner
    creator
    firstSeen
    tagsPublished
    taggingRecordsPublished
    tagsApplied
    lockedByProtocol
    pausedByOwner
    acceptedAttributionModes
    provenanceTier
    channelEarningsEth
  }
  _meta { deployment hasIndexingErrors block { number hash timestamp } }
}
```

The fields of `CHANNEL_FIELDS` in `lib/subgraph.ts`. The Atom author is
`creator`. `url` and `description` (subgraph v0.1.5, `ets-zpdc.32`) render
per [§7](#channel-url-and-description).

#### Users

```graphql
query Users($first: Int!, $orderDirection: OrderDirection!, $where: User_filter) {
  users(first: $first, where: $where, orderBy: firstSeen, orderDirection: $orderDirection) {
    id
    firstSeen
    lastActive
    isCreator
    isTagger
    isChannelOwner
    isSponsor
    tagsCreated
    taggingRecordsCreated
    tagsApplied
    channelsOwned
    creatorEarningsEth
  }
  _meta { deployment hasIndexingErrors block { number hash timestamp } }
}
```

A list page's bead (`ets-o1lk.7`–`.9`) that needs another field adds it here
and in `lib/plain/queries.ts` together.

#### Record

The record page's query (`DECLARED_DETAILS.record`), sent by
`/records/<id>`, `/records/<id>.json` and `/records/<id>/graphql` with the
variables `{"id": "<id>"}`. A null `taggingRecord` answers 404 `not_found`.

```graphql
query Record($id: ID!) {
  taggingRecord(id: $id) {
    id
    txnHash
    recordType
    timestamp
    attributionMode
    lastOperationId
    tags { id displayVersion status coinAddress }
    target {
      id
      targetURI
      targetType
      targetTypeKeywords
      targetDataObservationCount
      targetDataObservations(first: 10, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank2: targetDataObservations(where: { classification: VALID, attributionRank: 2 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank1: targetDataObservations(where: { classification: VALID, attributionRank: 1 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank0: targetDataObservations(where: { classification: VALID, attributionRank: 0 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    }
    taggerUser { id }
    gasPaidBy { id }
    channel { id name }
    gasCostWei
    operations(first: 1000, orderBy: blockNumber, orderDirection: desc) {
      id action blockNumber timestamp transactionHash
      taggerUser { id } gasSponsorUser { id } feeSponsorUser { id } settlementPayer { id }
      attributionMode attributionSource correctsOperationId
      newTagCount removedTagCount taggingFeeWei targetDataFeeWei totalFeeWei
    }
  }
  _meta { deployment hasIndexingErrors block { number hash timestamp } }
}

fragment ObsFields on TargetDataObservation {
  id tagger channel attributionMode attributionRank classification
  transactionHash logIndex blockNumber timestamp
  title description image contentType semanticType publishedAt language contentDigest
}
```

The fields of `fetchTaggingRecord` in `lib/subgraph.ts`, plus
`lastOperationId` and `newTagCount`, with the list observation windows.
`first: 1000` reads the whole history for the SPEC fee sums; a record with
1000 operations or more shows its sums as `—`.

#### Home

The home page's query (`DECLARED_HOME`, `ets-o1lk.10`), sent by `/` with
the variables `{"first": 10, "orderDirection": "desc", "where": {}}`: the
`Platform` totals, then the latest 10 tagging records as the Activity
selection. The totals are the subgraph's own counters, never counted from a
list. `channelCountActive` is a counter: plus 1 on each `ChannelAdded`
event, a duplicate included, and on each channel bootstrapped from
`ReleaseAddressesEmitted` on a fresh index; on each `ChannelLockToggled`,
minus 1 when `lockedByProtocol` becomes true and plus 1 when it becomes
false. `pausedByOwner` does not change it. `/channels` includes locked
channels. A null
`platform` states "No protocol totals indexed."

The page's "What the totals mean" definitions (P4) name each `Platform`
field in `<code>`, then define it in plain words (`ets-zpdc.6`). The event
names above stay in this file and are not page copy: on the page a channel
"is added" (a `ChannelAdded` event or a bootstrap), and the protocol "locks"
or "unlocks" it (`ChannelLockToggled`).

Under the `<h1>`, one paragraph says what ETS is and what Tagscan shows,
then links Concepts and ets.xyz (`ets-zpdc.6`). Its first two sentences are
the page's meta description ([§5.5](#55-titles-descriptions-and-link-previews)):

```html
<p>The Ethereum Tag Service (ETS) is an onchain registry of tags and tagging records: who tagged which target, with which tags, through which channel. Tagscan shows what the ETS subgraph has indexed on Base Sepolia. <a href="https://sepolia.scan.ets.xyz/docs/concepts">Concepts</a> defines the terms. <a href="https://ets.xyz" rel="external">ets.xyz</a> describes the protocol.</p>
```

```graphql
query Home($first: Int!, $orderDirection: OrderDirection!, $where: TaggingRecord_filter) {
  platform(id: "ETSPlatform") {
    taggingRecordCount
    tagCount
    taggerCount
    channelCountActive
  }
  taggingRecords(first: $first, where: $where, orderBy: timestamp, orderDirection: $orderDirection) {
    id
    txnHash
    recordType
    timestamp
    gasCostWei
    totalFeeWei
    lastOperationId
    tags { id displayVersion status coinAddress }
    target {
      id
      targetURI
      targetDataObservationCount
      targetDataObservations(first: 10, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank2: targetDataObservations(where: { classification: VALID, attributionRank: 2 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank1: targetDataObservations(where: { classification: VALID, attributionRank: 1 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
      rank0: targetDataObservations(where: { classification: VALID, attributionRank: 0 }, first: 5, orderBy: blockNumber, orderDirection: desc) { ...ObsFields }
    }
    taggerUser { id }
    channel { id name }
    operations(first: 5, orderBy: blockNumber, orderDirection: desc) {
      id action blockNumber timestamp transactionHash
    }
  }
  _meta { deployment hasIndexingErrors block { number hash timestamp } }
}

fragment ObsFields on TargetDataObservation {
  id tagger channel attributionMode attributionRank classification
  transactionHash logIndex blockNumber timestamp
  title description image contentType semanticType publishedAt language contentDigest
}
```

## 9. Phones: one markup

- One HTML source for all widths. No second rendering, no hidden
  duplicate, no JS.
- One stylesheet (`lib/plain/restack.ts`, served at `/restack.css`) is
  linked from every HTML page, with or without a table. It holds the base
  look and, last, the phone media query
  ([§13](#13-owner-decisions) decision 2). The path keeps the name it had
  when the file held the restack alone.
- The base look, at every width: serif type
  (`Palatino, "Palatino Linotype", Georgia, serif`, no web font), ink on
  white with one underlined link blue, and a dark palette for a dark
  `color-scheme`. Tables have a 1px grid, a shaded header row and
  start-aligned cells. Definition lists are a term column and a value
  column. The header and footer are set off by a 1px rule, and the current
  nav item and current view are bold. A tokenized tag's `<mark>` (M5) has
  its own ground in both schemes. Text and links are at WCAG AA (4.5:1) or
  better on every ground, light and dark. A browser without
  `light-dark()` gets system colours (`CanvasText`, `Canvas`, `LinkText`,
  `VisitedText`, `GrayText`) and its own `<mark>`.
- Wrapping at every width: `h1`, `p`, `dd` and `pre` break long values
  (`overflow-wrap: anywhere`), and `pre { white-space: pre-wrap }` wraps
  the GraphQL pages' query and curl blocks. Table cells are left out, since
  the rule would let a column shrink to one character; the cells of the §3
  network table (`table.network td`) are the exception. The `<wbr>` rules
  (P2) stay.
- Wide tables at every width above the breakpoint: every `table` is
  `display: block; max-width: 100%; overflow-x: auto`, so a table wider
  than the page (Operations, Observations, the 8-column record list
  below about 1250px, and the 10-column channels list when its values need
  more than the page's width) scrolls sideways inside its own box. No page
  scrolls sideways at 1280px (`ets-jo22`). The channels list holds an
  owner's URL of up to 200 bytes and description of up to 160 bytes
  ([§7](#channel-url-and-description)); both wrap inside their cells. It
  was rendered with the three live channels on 2026-12-04 (`ets-zpdc.32`):
  no sideways scroll at 1280px, and the restack at 390px. Operations and Observations (caption
  and rows) are set at 14px at every width. The caption is inside the box and scrolls with the columns.
  Tables carry `tabindex="0"` (M1) so a keyboard can scroll a wide table;
  the focused table shows a 2px outline in the link colour
  (`table:focus-visible`).
- At narrow widths the media query, `@media (max-width: 40em)`, restacks
  each table row into one block per record:
  `table`, `caption`, `thead`, `tbody`, `th` and `td` become blocks,
  `thead` is visually hidden (clip pattern, so it stays in the
  accessibility tree), each row is a bordered box that ends with a 0.75rem
  gap, and definition lists return to stacked blocks.
- The restacked row is a wrapping flex line (`tr { display: flex;
  flex-wrap: wrap }`, `ets-zpdc.7`), set at 15px with a 1.35 line height.
  Each labelled cell is as wide as its content, and cells fill each line
  in markup order: the next cell joins the current line when it fits and
  starts a new one when it does not. Which cells share a line depends on
  the values and the width. A cell wider than the row (a long target URI,
  a long tag list, an observation's Target data) takes the full width and
  wraps inside it: the cells have `min-width: 0`, so a value with no break
  opportunity, such as a payload's hex chunks, still wraps at the row's
  edge. The row header (the record, tag, target, channel or user) starts
  each box, and no value is reordered or hidden. Operations and
  Observations stay at 14px. The generated labels are muted (`--muted`, AA on the page
  ground), which sets each value apart from its label when cells share a
  line. The rule is generic: every column set restacks the same way. On
  production data the Activity page (50 records) went from 17,238 to
  10,724 CSS px at 390px and from 20,067 to 14,574 at 320px.
- The caption spans the restacked table as a block, and the caption and the
  `<th scope="row">` line start at the start edge (`text-align: start`),
  like every other line of the block.
- Each restacked cell shows its column label, equal to its `<th scope="col">`
  text, through a mechanism that adds no invented attribute vocabulary: CSS
  generated content keyed by the table's `class` (M1) and the column
  position, `table.<set> > tbody > tr > :nth-child(n)::before { content:
  "<label>: "; content: "<label>: " / ""; }`. The labels come from the same
  column definitions (`COLUMN_SETS`) as the `<th>` text, and a test asserts
  every column set is covered: `records`, `targets`, `observations`,
  `tags`, `channels`, `users`, `operations` and `network`.
- Table semantics survive. `ets-o1lk.13` checked the Chromium accessibility
  tree (Chromium 151) at 390px and at 1280px: the same `table`, `caption`,
  `row`, `columnheader`, `rowheader` and `cell` nodes at both widths, and
  cell names without the generated label. `ets-zpdc.4` repeated the check
  in Chromium 151 with every table `display: block`, at 1280px (desktop) and
  at 390px (iPhone 13, restacked), on the `records`, `tags`, `targets`,
  `network`, `operations` and `observations` tables: one `table` named
  by its caption,
  and as many `row`, `columnheader`, `rowheader` and `cell` nodes as the
  markup has `tr`, `th scope="col"`, `th scope="row"` and `td`, at both
  widths; at 1280px the same nodes as with `display: table`.
  `ets-zpdc.7` makes the restacked `tr` a flex container, and its review
  repeated the check in Chromium 151 (`Accessibility.getFullAXTree`) at
  390px, 320px and 1280px on `/activity`, a record page, a target page
  (with and without observation rows), `/targets`, `/tags`, `/channels`,
  `/users` and `/activity/graphql`: the `table`, `row`, `columnheader`,
  `rowheader` and `cell` counts are the same at every width and equal the
  markup's (`/activity`: 1 table, 51 rows, 8 column headers, 50 row
  headers, 350 cells). Safari and Firefox were not run: for them this
  rests on the source ADR-003 cites (Roselli, "Tables, CSS Display
  Properties, and ARIA", update of 2023-10-07), which reports that Gecko
  and WebKit (Safari 17 and later) keep table semantics under a `display`
  change. That source does not test `display: flex` on `tr`. No ARIA
  roles are emitted. If a
  supported engine is shown to strip them, the M1 helper adds
  `role="table"`, `rowgroup`, `row`, `columnheader`, `rowheader` and `cell`
  in one place.
- No horizontal page scroll at 390px: inside the media query
  `body { overflow-wrap: anywhere }`
  wraps long URIs, ids, hashes and wei in cells, lists, headings and the
  footer. With the stylesheet blocked, long values outside tables still
  wrap through `<wbr>` (the
  §3 footer, and the URL templates and endpoint on `/about`).
- The breakpoint, the label mechanism and the role technique are decided in
  [ADR-003](../architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md#phones-one-markup-plus-a-media-query).

## 10. Errors and status codes

No error is ever served with status 200. HTML and JSON views share one
helper (`ets-o1lk.3`).

| Status | Code | When | Retryable |
|---|---|---|---|
| 400 | `invalid_input` | Empty or malformed `q` | no |
| 400 | `invalid_cursor` | Malformed cursor, or `before` with `after` | no |
| 404 | `not_found` | Unknown route; entity absent from the subgraph; malformed id in a path | no |
| 405 | `method_not_allowed` | Any standard non-GET, non-HEAD method (`POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`); other methods never reach a handler ([ADR-003](../architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md#rendering)). The one exception is a CORS preflight of a `.json` view, which answers 204 ([§8.2](#82-json-declared-subgraph-pass-through)) | no |
| 429 | `rate_limited` | Upstream or Tagscan rate limit; with `Retry-After` | yes |
| 503 | `subgraph_unavailable` | Subgraph unreachable, its response contains `errors`, or the gateway refuses Tagscan's API key (401, 402, 403; a bad key or a reached spending cap); with `Retry-After`. The message never repeats the upstream body | yes |
| 503 | `subgraph_behind` | Indexed block lags the chain head by more than 600 s, measured as wall-clock time minus `_meta.block.timestamp` ([ADR-003](../architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md#subgraph_behind)) | yes |

- HTML error body: `<h1>` with the status and its reason phrase
  (`<h1>404 Not found</h1>`), then the message in a `<p>`, then a `<dl>`
  with Code, Retryable and, when known, Indexed to (M4); the normal header
  and footer. The `<title>` is `<status> <reason phrase> - Tagscan`.
- JSON error body (Tagscan's own envelope; the only non-pass-through JSON):

```json
{
  "error": {
    "status": 404,
    "code": "not_found",
    "message": "No tagging record 123 on Base Sepolia.",
    "retryable": false,
    "indexedBlock": 64907247
  }
}
```

- `indexedBlock` is `null` when the subgraph cannot be read.
- `_meta.hasIndexingErrors` true is not an error status. Pages serve
  normally and the footer states "Subgraph reports indexing errors."
  ([§3](#3-network-identity)).
- Atom errors return the same JSON body with `Content-Type:
  application/json`.
- An error a `.json` view sends carries the CORS headers of
  [§8.2](#82-json-declared-subgraph-pass-through), so a script on another
  origin reads its status, its body, `Retry-After` and `Allow`. An error
  at any other URL carries none.
- Conditional GET returns 304 with no body. `If-None-Match` is the only
  precondition honoured; `If-Modified-Since` is ignored, and
  `Last-Modified` is informational. How ETag and Last-Modified
  derive from `_meta.block`, the conditional-GET rules and the default
  Cache-Control are decided in
  [ADR-003](../architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md#cache-mechanics);
  `ets-o1lk.14` specifies the final Cache-Control values and stale-on-error
  behavior.

## 11. Copy rules

The owner's copy rule (workspace `AGENTS.md`, "facts stand alone"): state the
fact and stop.

- Facts are plain: "1 observation", "50 records", "None submitted". Never
  "already", "just", "over", "and counting", "still".
- Labels are nouns from the schema or the glossary
  (`/docs/concepts/<term>`): Record, Target, Tag, Tagger, Channel,
  Observation, Operation.
- Absent values state their absence ("None submitted", "none", `—` for null
  amounts); never `0` for unknown.
- Tagscan's choices say so: "Tagscan's selection", "Newest first by creation
  time". Protocol facts carry no such qualifier.
- No coaching, no exclamation marks, no marketing in scanner pages.

## 12. Schema notes

What the subgraph does and does not index, as it bears on this doc:

- `TaggingRecord` has no last-operation timestamp, so lists order by
  creation. It has `lastOperationId` (`Bytes`, nullable; not a relation),
  the id of its most recent operation; M8 resolves the latest operation
  from it.
- `TaggingRecordOperation` has no `logIndex` field; its `id` is tx hash +
  little-endian log index, so ordering by `timestamp` then `id` is not chain
  order. M8 falls back to `blockNumber` and states when
  operations share a block. `ets-2oh8` adds `logIndex`.
- The subgraph stores no chain id; network identity comes from the
  deployment config ([§3](#3-network-identity)).
- `TargetDataObservation` carries no record pointer; it joins a record by
  `transactionHash` = `TaggingRecord.txnHash` /
  `TaggingRecordOperation.transactionHash`.
- `Target.createdBy` is always the ETS Core proxy and is not shown.
- `_meta` (deployment, block number, hash, timestamp, `hasIndexingErrors`)
  is served by the subgraph host and is not in `schema.graphql`.

## 13. Owner decisions

The three questions this section held are answered (owner, 2026-11-28).
Decision 2 was amended on 2026-12-01.

1. **Per-row details button.** Asked: does the P5 "details" popover button
   stay visible on every row, or go, since the target link and the M6 line
   carry the facts? Decided: it stays on every row (P5).
2. **Stylesheet scope.** Decided 2026-11-28: no stylesheet beyond the
   phone media query. Amended 2026-12-01 (owner, `ets-zpdc.3`): one
   shared stylesheet ships on every HTML page. It holds the base look
   (type, link colour, spacing, table borders and header shade,
   definition-list layout, the `<mark>` ground in light and dark,
   wrapping of long values and `pre` at every width, and each table's
   own sideways scroll box) and the phone restack media query
   ([§9](#9-phones-one-markup)). It is hand-written and stays under 40
   rules before the generated restack label rules. It ships no web font,
   no image and no script. It selects elements, `aria-current` and the
   M1 table classes only. The one piece of markup added for it is
   `tabindex="0"` on every table (owner, 2026-12-01), so a keyboard can
   scroll a table inside its box. Every page states
   the same facts with the stylesheet blocked. A rule outside this scope
   needs a new owner decision and a register row.
3. **Provenance line in list rows.** Asked: keep the M6 line on every titled
   row (§11.3), or show the URI in lists and reserve titles for the target
   page? Decided: keep the M6 provenance line in list rows (M6, §6 rule 4).
4. **Activity column definitions** (2026-11-29). The owner approved the five
   Activity P4 definitions beyond the catalog (Type, Tags, Tagger, Channel,
   Created (UTC)), with Channel worded "The channel that facilitated the
   record: its name, else its address."
5. **CORS on the JSON views** (2026-12-01, `ets-zpdc.8`). Asked: allow any
   origin on the `.json` views, or keep them same-origin and say so on
   `/about`? Decided: "allow any origin for CORS on the json views"
   ([§8.2](#82-json-declared-subgraph-pass-through)). The decision names
   the JSON views, so the Atom feeds stay without CORS headers.

## Divergences from the mockup

The mockup is the reference for patterns; these points follow the epic or
the repo instead.

| Mockup | This doc |
|---|---|
| `<del>` and "(removed)" on REMOVE targets | M8: Type cell states Remove with the operation tx |
| `blockquote cite` with no visible link | M7: visible "Submitted in tx" link |
| `?page=N`, `rel=next` to `?page=2` | §8.5 cursor `before`/`after` |
| All views as sections of one page | Each view at its own URL (§4) |
| JSON-LD lists the GraphQL endpoint as a `DataDownload` | M12: JSON and Atom only |
| Tag links by display name (`/tags/ethereum`) | `/tags/<Tag.id>`, as the scanner links today |
| Title from the newest observation | §6: `lib/observations.ts` selection, labeled, with provenance |
| Time column "Time" | M4: labeled by kind ("Created (UTC)") |
| `<form role="search">` inside `<search>` | P6: no `role` on the form |
| Row `id` on every row | P8: no list row ids |
| Target URI linked as-is in the popover | §6 rule 3: `targetExternalLink`, which links account targets to their BaseScan address page. Kept: it is the scanner's existing per-network link gate. |
| Latest operation by `timestamp` | M8: `lastOperationId`, then `blockNumber` |
| Cost to 6 decimals | M9: `formatWeiEth` output |

## Conflicts with current routes

To resolve in the named bead before its page ships:

- `/tags?filter=tradable|registered` (current tokenized filter) is a query
  parameter outside §4. Resolved (`ets-o1lk.7`): dropped. The plain
  `/tags` ignores `filter` and drops it from the canonical URL, as it does
  every parameter outside §4. A filtered list would need its own declared
  query and four views to keep one scope per list (§8); the Status column
  and `<mark>` already state tokenization on every row.
- `DataTable` `?sort=<col>:<dir>` parameters are outside §4 and are not
  carried into the plain-HTML lists. Owner: `ets-o1lk.4`.
- Lists currently ordered by other metrics change to the §8.5 creation
  orders. Owner: each list's bead.
