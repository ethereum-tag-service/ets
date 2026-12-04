# ADR-003: Tagscan Plain-HTML Rendering

| Field    | Value |
|----------|-------|
| Status   | **Accepted** |
| Date     | 2026-11-28 |
| Decision | App Router route handlers returning HTML strings, inside the existing explorer app, under `/plain` until the `ets-o1lk.15` cutover (2026-11-30), at the root since |
| Epic     | ets-o1lk (Tagscan as plain HTML), bead ets-o1lk.2 |
| Spec     | [docs/design/PLAIN-HTML.md](../design/PLAIN-HTML.md) |

## Context

[PLAIN-HTML.md](../design/PLAIN-HTML.md) states what Tagscan's output must
be. It leaves to this ADR how that output is produced: the rendering
mechanism, cache mechanics, the phone restack technique, and the
`subgraph_behind` threshold.

What the mechanism must give:

- No client JavaScript by default. No `<script>` other than
  `application/ld+json` (§1.7), and enhancements opted into per page from
  the enhancement register.
- Raw `application/json` and `application/atom+xml` at `.json` and `.atom`
  URLs, including `/<list>/<id>.json`. Extensionless URLs are HTML only,
  with no `Accept` negotiation.
- Subgraph queries on the server, one request per route (§8.2). `/search`
  is the stated exception ([Cache mechanics](#cache-mechanics)).
- Full control of the status code (400, 404, 405, 429, 503, 303, 307, 308) and
  of `ETag`, `Last-Modified` and `Cache-Control`, plus 304 for conditional
  GET.
- Markup that the `ets-o1lk.3` helpers emit as exact strings, which their
  tests assert (§5).
- Hosting stays on the Vercel explorer project (`apps/explorer`,
  `sepolia.scan.ets.xyz` deploys from `main`).

The explorer today is Next.js 14.2.35 with the Pages Router. `_app.tsx`
imports the Tailwind and daisyUI stylesheet and mounts Google Analytics.
`_document.tsx` injects an inline theme script with
`next/script strategy="beforeInteractive"`.

## Options evaluated

Each option was built with `next build` and served with `next start` on
Next 14.2.35 and Node 22, using a copy of the explorer's `_app` and
`_document` patterns (global CSS import, `beforeInteractive` script,
`GoogleAnalytics`). The output was then inspected with `curl`.

### A. Pages Router with `export const config = { unstable_runtimeJS: false }`

The page under test also exported `getServerSideProps`, which set
`res.statusCode = 404` and `ETag: "abc"`. Observed output:

```html
<!DOCTYPE html><html lang="en"><head><meta charSet="utf-8"/>…<title>nojs</title>
<script type="application/ld+json">{"a":1}</script><meta name="next-head-count" content="4"/>
<script id="boot" data-nscript="beforeInteractive">window.x=1</script>
<link rel="preload" href="/_next/static/css/….css" as="style"/><link rel="stylesheet" href="/_next/static/css/….css" data-n-g=""/>
<noscript data-n-css=""></noscript></head><body><div id="__next"><main><h1>Hi <!-- -->1</h1>…
```

- The Next runtime chunks and `__NEXT_DATA__` are gone, and so is the
  `afterInteractive` Google Analytics script.
- The `beforeInteractive` script from `_document` is still emitted inline.
  The explorer's theme-boot script would therefore ship on every
  "zero-JS" page.
- The `_app` global stylesheet (Tailwind preflight plus daisyUI) is still
  linked and preloaded, so browser defaults are reset. In the Pages
  Router, global CSS cannot be scoped to some pages only.
- `ETag: "abc"` set in `getServerSideProps` was replaced by Next's own
  body-hash ETag (`"fkr5cb434aja"`). Turning that off (`generateEtags:
  false`) is app-wide and would change the live pages.
- React output does not match the §5 strings: `<!-- -->` between text
  nodes, `<br/>`, `charSet`, `popover=""`, `next-head-count`, and the
  `__next` wrapper.
- `next/link` renders a plain `<a href>`, and `next/head` works.
- The flag is read only when `NODE_ENV === "production"`
  (`next/dist/server/render.js`), so `next dev` ships the full runtime and
  hides the difference. The flag is not in the current Next.js
  documentation; its `unstable_` prefix has never been removed.
- `.json` and `.atom` URLs would still need `rewrites` to API routes.

Rejected. It is undocumented, it leaks `_document` scripts and `_app` CSS,
it takes the ETag away from us, and React's serializer cannot produce the
spec's exact strings.

### B. App Router route handlers (`app/**/route.ts`) returning HTML strings (chosen)

A route handler returns a Web `Response` and does not take part in
layouts, `_app` or `_document`. Observed on the same build:

| Probe | Result |
|---|---|
| `GET /plain` | 200, body exactly the handler's string, our `Content-Type`, `ETag`, `Cache-Control` |
| `GET /plain` with matching `If-None-Match` | 304, no body (handler-controlled) |
| `HEAD /plain` | 200, headers and no body (Next derives HEAD from GET) |
| `POST /plain`, no POST export | 405 (Next default, empty body) |
| `GET /plain/x.json` from `app/plain/x.json/route.ts` | 200 `application/json` |
| `GET /plain/r/1.json` from `app/plain/r/[id]/route.ts` | handler receives `params.id = "1.json"` |
| `GET /plain/nope/deep` from `app/plain/[...rest]/route.ts` | 404 from the catch-all, which named routes override |
| `GET /plain/r/1/` | 308 to `/plain/r/1` (Next default `trailingSlash: false`) |
| Pages Router routes in the same build | unchanged; unknown live routes still get the Pages 404 |

The Next 14 Route Handlers documentation describes `app/rss.xml/route.ts`
as the pattern for non-HTML responses with a custom `Content-Type`. It
also documents the automatic 405 for unsupported methods, and notes that
`GET` handlers are cached by default unless they opt out (`dynamic =
"force-dynamic"`). An `app/` directory holding only route handlers builds
without a root layout.

One header is not ours to control. Next adds `Vary: RSC,
Next-Router-State-Tree, Next-Router-Prefetch` to every App Router
response. A handler's own `Vary` is sent as a second header and does not
replace it. None of those request headers is sent by a crawler, so they
do not split the cache in practice. It is not `Vary: Accept`, so the
spec's no-negotiation rule holds.

### C. A separate minimal server (Hono, Fastify or `node:http`)

This option gives full control, but it needs a second Vercel project or a
custom server inside the Next project. That breaks the hosting
constraint, or it gives up Vercel's Next.js integration for the live
scanner until cutover. Option B already gives the same control inside the
existing project. Rejected.

## Decision

### Rendering

Plain-HTML routes are App Router route handlers in `apps/explorer/app/`.
Each one returns a `Response` whose body is a string built by typed
helpers in `apps/explorer/lib/plain/`. Pages use no React, no JSX and no
`_app` or `_document`.

- Every route module sets `export const dynamic = "force-dynamic"`. It
  exports `GET`, and exports `methodNotAllowed` as `POST`, `PUT`, `PATCH`,
  `DELETE` and `OPTIONS`, so that 405 carries the §10 body and
  `Allow: GET, HEAD`. Next derives HEAD from GET. A `.json` route's
  `OPTIONS` export answers a CORS preflight first; see
  [CORS on the JSON views](#cors-on-the-json-views).
- §10's 405 covers the standard methods only. Others never reach a
  handler (checked on `next start`, 2026-11-28):
  - A method Node's HTTP parser does not know (`FOO`) gets a 400 from
    Node before the app sees it.
  - A method the parser knows but Next's route module does not (`PROPFIND`,
    `PURGE`) gets Next's empty-body 400.
  - `TRACE` makes undici's `Request` constructor throw inside Next, which
    answers 500. No handler can intercept it, and middleware builds the
    same `Request`. Vercel's edge rejects `TRACE` with 405 before it
    reaches the function: observed on production `/plain`, `/` and
    `/api/internal/subgraph` on 2026-11-29 (`ets-o1lk.15`); the cutover
    preview verification repeats it.
- Route modules export only handlers and segment config (Next rejects
  other exports). Rendering functions live in `lib/plain/`.
- Subgraph reads go through `fetch` on the server with `cache:
  "no-store"` and a timeout. A failed read maps to 429 `rate_limited` or
  503 `subgraph_unavailable` (`lib/plain/meta.ts`, `lib/plain/errors.ts`).
  Every read is sent by `subgraphFetch` in `lib/subgraph.ts`; see
  [Subgraph endpoint and key](#subgraph-endpoint-and-key).
  The pure modules in `lib/` (`formatters`, `observations`, `explorerUrl`,
  the query windows in `subgraph`) are reused as they are.
- Escaping: every interpolated value passes through `escapeHtml`
  (`lib/plain/html.ts`). `ets-o1lk.3` adds the §5 pattern helpers on top
  and tests them against the spec's strings.

### Machine views and routing

There are no rewrites and no middleware. File-system routes map one to one
onto the spec's URLs:

| URL | Module |
|---|---|
| `/<list>` | `app/<list>/route.ts` |
| `/<list>.json`, `/<list>.atom` | `app/<list>.json/route.ts`, `app/<list>.atom/route.ts` |
| `/<list>/graphql` | `app/<list>/graphql/route.ts` |
| `/<list>/<id>`, `/<list>/<id>.json`, `/<list>/<id>.atom` | `app/<list>/[id]/route.ts`, which dispatches on the suffix of `params.id` and answers 404 for any other suffix |
| `/<list>/<id>/graphql` | `app/<list>/[id]/graphql/route.ts` |
| unmatched | `app/[...path]/route.ts`, 404 |

`/sitemap.xml`, `/sitemap-<shard>.xml` and `/robots.txt` (`ets-o1lk.14`)
are route handlers of the same kind (`app/sitemap.xml/route.ts`, one
`app/sitemap-<shard>.xml/route.ts` per shard, `app/robots.txt/route.ts`),
so they follow the §4 matrix exactly instead of Next's metadata
conventions. See [Sitemap and robots](#sitemap-and-robots).

### CORS on the JSON views

Owner decision 2026-12-01 (`ets-zpdc.8`): any origin may read the `.json`
views. PLAIN-HTML.md §8.2 holds the contract; this is how it is built.

- The handler sets the headers, like every other header of these routes.
  `withCors` in `lib/plain/http.ts` adds `Access-Control-Allow-Origin: *`
  and `Access-Control-Expose-Headers` to the finished `Response`, so one
  call covers the 200, the 304, the 307 and every error:
  - `jsonView` wraps every list `.json` response;
  - `recordView` and `app/targets/[id]/route.ts` wrap by the `.json`
    suffix of the path segment, which also covers the 404 for a malformed
    id.
- `next.config.js` `headers()` sets none of them: the handler is the one
  source.
- `corsOptions` answers the preflight: an `OPTIONS` that names
  `Access-Control-Request-Method` gets 204 with
  `Access-Control-Allow-Methods: GET, HEAD`,
  `Access-Control-Allow-Headers: If-None-Match, Cache-Control,
  Content-Type` and `Access-Control-Max-Age: 86400`. Chromium caps the
  lifetime at two hours and Firefox at a day, so a later change to the
  list reaches clients slowly; it therefore names the headers client code
  commonly sets on a GET, beside the one the views read. An `OPTIONS`
  without `Access-Control-Request-Method` keeps the 405.
- A response no handler produces carries no CORS header: Next's 308 for
  a trailing slash, and an error the platform answers before the
  function runs.
- Edge cache: unchanged. The headers are the same for every request, so
  there is no `Vary: Origin`, the edge still keys by URL alone, and the
  `Cache-Control` values are the ones in
  [Cache mechanics](#cache-mechanics). The edge stores a 200 with its CORS
  headers and serves them to every origin.
- Observed on the preview deployment behind Vercel's edge, 2026-12-01:
  - Three 304s on `/activity.json` with `x-vercel-cache: HIT` carried
    `Access-Control-Allow-Origin: *` and the expose list. The edge drops
    `X-Robots-Tag` from such a 304 (Cache mechanics) but keeps the CORS
    headers, so a script that sets `If-None-Match` itself can read the
    304.
  - The 200, HEAD, the 404 of `/records/1.json`, a 400 and a 405 carried
    both headers.
  - The preflight answered 204 with its four headers.
  - `/activity` and `/activity.atom` carried none.

### Enhancements

The shell (`renderPage`, `ets-o1lk.3`) applies the register. It links the
shared stylesheet from every HTML page (`ets-zpdc.4`), and it
throws on any `<script>` other than `application/ld+json` in the markup a
route passes in (`main`, `head`, `alternates`), so no route can ship one
(`ets-vz9l`). Markup the shell emits itself is not checked: a script the
register admits is added once, in the shell, never by a route. The
`popover` and the `/internal/status` meta refresh are plain markup and
need no opt-in.

- CSS: one shared stylesheet, linked with `<link rel="stylesheet">` from
  every HTML page and served by a route handler (`/restack.css`; the path
  keeps the name it had when the file held the restack alone). It is one
  file, not a base file and a phone file: one request per page, one
  content hash, and the phone rules override base rules in the same
  cascade. The owner decided on 2026-11-28 that the phone restack media
  query was the only CSS, and amended that on 2026-12-01 (`ets-zpdc.3`;
  PLAIN-HTML.md §13 decision 2). The file is `lib/plain/restack.ts`, in
  this order:
  - `:root` with system colours, the fallback for a browser without
    `light-dark()`;
  - `@supports (color: light-dark(#000, #fff))` with the light and dark
    palette and the `mark` rule;
  - the base rules (type, links, spacing, tables, definition lists);
  - `@media (max-width: 40em)` with the phone restack and its generated
    label rules.

  Tests assert the rule that replaced "no rule outside the media query":
  that order; fewer than 40 hand-written rules; selectors that name only
  elements, `aria-current` and the M1 table classes; no `@font-face`,
  `@import` or `url()`; every colour declared for light and dark; and
  every generated label rule inside the media query. The page ETag takes
  no new input: the link is on every page, and its URL changes only with
  a deployment, which the ETag already names.
- The P5 `popover` details button stays on every row (owner, 2026-11-28;
  §13 decision 1). It is native HTML (`popover`, `popovertarget`) and
  needs no CSS or JS.
- JS ships as a file with `<script src defer>`, never inline, with one
  exception: GA4 (`ets-o1lk.17`, owner 2026-11-29, register row in
  PLAIN-HTML.md §1). `analyticsHead()` in `shell.ts` emits Google's
  gtag.js loader (`<script async src>`) and one inline config script, in
  the form `@next/third-parties` emitted for the Pages Router, with the
  same `NEXT_PUBLIC_GA_MEASUREMENT_ID`. The id must match `G-[A-Z0-9]+`.
  `renderPage` appends it after the route's head, so it is not a
  `PageParts` field and the route guard still sees only route markup.
  The snippet is emitted only when the environment is `production` and
  the preview prefix is `""`. The environment is read as
  `NEXT_PUBLIC_VERCEL_ENV`, which Next inlines at build, falling back to
  `VERCEL_ENV` at runtime (`ets-o1lk.18`). The measurement id is trimmed
  before it is validated and used. After cutover, production rendered no
  snippet because the stored production value of
  `NEXT_PUBLIC_GA_MEASUREMENT_ID` ended in a newline, which the
  `G-[A-Z0-9]+` check rejects; `@next/third-parties` had passed it
  through untrimmed. Preview deployments and local builds send no
  hits, and the `/plain` preview pages sent none before cutover.
  `/internal/status` states the gate's inputs in its Analytics section:
  the measurement id as unset, set but invalid, or set and valid (never
  its value); the environment as read; the preview prefix; and whether
  pages render the snippet. Its
  config carries the custom dimensions the retired scanner's
  `lib/analytics.ts` sent (`surface: "scanner"`, `env`). The page views are gtag's automatic `page_view` on each full
  page load. The React-only events (`term_view`, `explainer_expand`,
  `record_view`, `external_link_click`, `scanner_page_view`) are dropped:
  each full load is a `page_view`, and the URL names the term or record.
  `/internal/status` opts out (`analytics: false`), because its meta
  refresh would count a page view every 30 s. Machine views never pass
  through `renderPage`, so `.json`, `.atom`, sitemaps, robots and error
  JSON carry no script.
- Every route test asserts, through `tests/helpers/plain-scripts.ts`,
  that the document has no `<script>` other than `application/ld+json`
  and the shell's GA4 snippet. Admitting a further script needs a
  register row; the shell then emits it, and that helper allows it.

### Status codes

Handlers set the status directly. The 308s for trailing slashes come from
Next. The 308s for mixed-case addresses and the 307s for `after` cursors
are `Response.redirect` in the handler. `/search` answers 303 See Other to
the one entity a query matched (PLAIN-HTML.md P6). No error is ever a 200.

### Cache mechanics

All validators derive from the `_meta` fields that every declared query
selects (§3). This needs no extra request.

Block rate, measured 2026-11-28:

- Two subgraph `_meta` reads 20 s apart moved from block 64922425
  (timestamp 1795906353) to 64922532 (1795906375): 107 blocks in 22 s.
- The pilot's review measured 727 blocks in 146 s.
- The Base Sepolia RPC shows blocks 64922541 to 64922545 all carrying
  timestamp 1795906377.

Base Sepolia therefore makes about 5 blocks a second, and several blocks
share one second-precision timestamp.

- `ETag: W/"b<block.number>-<block.hash, 12 hex>-<deployment>-<build>"`.
  The body is a function of the request URL, the subgraph deployment, the
  indexed block and the Vercel deployment (code plus environment), and the
  tag names all four:
  - `<deployment>` is the last 12 characters of `_meta.deployment`. The
    gateway URL names the deployment, so it changes only with
    `SUBGRAPH_URL`; a local development URL can point at a version alias,
    where a republish swaps the deployment without an app deploy.
  - `<build>` is `VERCEL_DEPLOYMENT_ID` without its `dpl_` prefix, cut to
    12 characters. It is unique per deployment, so a Vercel Redeploy with
    changed environment variables changes the tag. Vercel exposes it at
    build and run time when "Enable access to System Environment
    Variables" is on. It falls back to `VERCEL_GIT_COMMIT_SHA`, then
    `local`.
  - The tag is weak because the body is re-serialized (JSON) and may be
    re-encoded on the way.
- At about 5 blocks a second the tag changes several times a second. A
  304 mostly helps bursts of requests within one block, such as a crawler
  revalidating a page set, and the edge cache.
- `Last-Modified`: `_meta.block.timestamp` as an HTTP-date. It is
  informational only. A second-precision time cannot tell apart the
  blocks within one second: a client holding block N with time T would
  ask again at block N+1, still time T, and get a 304 for a different
  body. So `If-Modified-Since` is never honoured.
- Conditional GET: `If-None-Match` is the only precondition (RFC 9110
  §13.1.2 weak comparison, a list, or `*`). A match answers 304 with no
  body and the same `ETag`, `Last-Modified`, `Cache-Control` and
  `X-Robots-Tag` the 200 would carry. A matching `If-Modified-Since` alone
  gets a 200.
  - That holds for a 304 the function sends. A 304 Vercel's edge answers
    from its cache carries `ETag`, `Last-Modified`, `Cache-Control` and
    `Vary` but no `X-Robots-Tag` (observed on production `/plain/activity`,
    2026-11-29, `x-vercel-cache: HIT` and `STALE`). RFC 9110 §15.4.5 does
    not require it on a 304, and a crawler revalidating keeps the header it
    stored with the 200, so the gap is accepted.
  - The 304 is decided after the route's one subgraph request, so it saves
    transfer, not upstream calls; the edge cache bounds upstream calls.
  - `subgraph_behind` is checked first, so a stale index answers 503 even
    to a matching `If-None-Match`.
- `Cache-Control` values (`CACHE_CONTROL` in `lib/plain/http.ts`; final as
  of `ets-o1lk.14`):
  - 200 and 304 of lists, Home, search and the pages not read from the
    subgraph: `public, max-age=0, s-maxage=15, stale-while-revalidate=60`.
    Browsers always revalidate (the tag changes several times a second);
    the edge holds a body for 15 s, about 75 blocks, and may serve it for
    60 s more while it refetches.
  - 200 and 304 of a record page, its `.json` and its GraphQL page
    (`ets-zpdc.1`): `public, max-age=0, s-maxage=3600,
    stale-while-revalidate=86400`. A record changes only when an operation
    is applied to it. A crawl of the sitemap then costs each record URL
    about one subgraph query an hour. As with the sitemap, the first
    request after the hour gets the stale copy and starts the refetch, so
    a rarely fetched record page can be up to 25 hours old; its footer
    states the block it was indexed to.
  - 200 and 304 of a target, tag, channel or user page, and of a target's
    `.json` and GraphQL page (`ets-zpdc.1`): `public, max-age=0,
    s-maxage=300, stale-while-revalidate=3600`. These pages list the
    entity's records, so a new record reaches a page fetched often within
    five minutes, and a rarely fetched one within 65.
  - The edge keys its cache by URL, so each cursor page of an entity is
    held on its own.
  - 200 without `_meta` (a page whose content is not indexed data, served
    while the subgraph cannot be read; `ets-o1lk.12`): `no-store`.
  - 303 from `/search`: the same value as 200, with no `ETag` or
    `Last-Modified`. The match it names can change only with indexed
    state, so it gets the 200's short edge lifetime.
  - 404: `public, max-age=0, s-maxage=60`.
  - Every other status (400, 405, 429, 503): `no-store`.
  - 429 and 503 also carry `Retry-After`. That is the upstream value when
    it is a non-negative integer of delta-seconds, otherwise 30.
  - Sitemap index and entity shards: `public, max-age=0, s-maxage=3600,
    stale-while-revalidate=86400`, with the `_meta` validators. Each read
    walks the subgraph, so the edge bounds it to one walk an hour. An edge
    copy is fresh for an hour, then may be served stale for up to a day
    while it refetches: the first request after the hour gets the stale
    copy and starts the refetch. A crawler that fetches rarely can
    therefore receive a copy up to 25 hours old, so a new entity reaches
    the sitemap a crawler reads within 25 hours, and usually within one.
  - `/robots.txt` and `/sitemap-pages.xml`: `public, max-age=3600,
    s-maxage=86400`, with a content-hash ETag. Their bodies change only
    with a deployment, and Vercel keys its edge cache by deployment.
  - The shared stylesheet: see [Stylesheet cache-busting](#stylesheet-cache-busting).
  - What a client sees: Vercel's edge consumes `s-maxage` and
    `stale-while-revalidate` and strips them, so the response a client
    receives carries only the browser part: `public, max-age=0` for 200,
    304, 404 and the sitemaps; `public, max-age=3600` for `/robots.txt`
    and `/sitemap-pages.xml`; `public, max-age=31536000, immutable` for the
    versioned stylesheet; `no-store` unchanged (observed on production
    `/plain`, 2026-11-29). Verification against a deployment checks these
    edge-visible values; the handler values above are checked in tests
    and on `next start`.
- Stale-on-error (`ets-o1lk.14`): Tagscan never serves stale indexed data
  itself; it has no server-side cache. When the subgraph fails, the route
  answers the §10 429 or 503 with `no-store`, so an error never replaces a
  cached 200 at the edge. Within a 200's `stale-while-revalidate` window
  the edge may go on serving that 200, which states its own indexed block.
  No response carries `stale-if-error`: Vercel's CDN documentation does
  not list it and browsers do not implement it, so it would promise a
  behaviour nothing here delivers.
- Exception, `/search` (`ets-o1lk.11`): its match rules are separate
  queries, so it reads `_meta` first, then makes 1 to 4 data requests
  (PLAIN-HTML.md P6). The `ETag` and `Last-Modified` name the block that
  `_meta` reported, and the data reads may be answered from a later block.
  A 304 or edge hit can therefore serve a body whose matches are a few
  blocks newer than its tag names. Search pages are `noindex` and
  short-lived, so the gap is accepted rather than merging the rules into
  one query.
- Vercel's edge passes the handler's `ETag` through unchanged and answers
  a matching `If-None-Match` from its cache with 304 (production `/plain`
  and `/plain/activity`, 2026-11-29: the same tag on `MISS`, `HIT` and
  `STALE`). `next start` passes it through unchanged too (2026-11-29). The
  cutover preview verification repeats both at the root paths.

### Subgraph endpoint and key

Settled in `ets-zpdc.1`, after a crawl took the site to 429 (`ets-fe91`).

- Production reads The Graph Network gateway:
  `https://gateway.thegraph.com/api/deployments/id/QmVzYYJzDsEt9oBTLirapZrkYX5HY6SZZNtQ2xP5wik5UF`
  (subgraph v0.1.2, published to the network 2026-12-01). The Graph
  Studio development endpoint is retired for production: it allows 3,000
  queries a day for the whole endpoint, and the sitemap lists about 1,300
  URLs.
- `ets-zpdc.21` moved production to subgraph v0.1.3
  (`QmXrYCBYcn2gzJuHBVCHzjnE9De7FYVcmZD61hycDTgx4r`).
- `ets-zpdc.23` moved production to subgraph v0.1.4
  (`QmbZnxwsR8QwBQrTKRx4Dxdwfeje9xDdjUdK8QL5yhuxcD`) on 2026-12-03.
  [BASE-SEPOLIA-DEPLOYMENT.md](../deployment/BASE-SEPOLIA-DEPLOYMENT.md)
  holds the current deployment.
- Two server-only variables configure it (`readSubgraphEndpoint` in
  `lib/subgraph.ts`):
  - `SUBGRAPH_URL`: the endpoint. It is shown where
    [`apps/explorer/SPEC.md`, "Data endpoint and the layer below"](../../apps/explorer/SPEC.md#data-endpoint-and-the-layer-below)
    says, so it should not hold a key.
  - `GRAPH_API_KEY`: the gateway API key, sent as
    `Authorization: Bearer <key>`. It lives in the secrets manager and in
    Vercel's environment, never in the repository.
- The key is sent only when `SUBGRAPH_URL` is an `https:` URL whose host
  is exactly `gateway.thegraph.com`, on the default port. Any other value,
  such as a Studio URL, an `http:` URL, localhost or a look-alike host, is
  read with no `Authorization` header and no own-key line on `/about`, and
  `GRAPH_API_KEY` is ignored.
- `SUBGRAPH_URL` is Tagscan's name alone (`ets-zpdc.10`). The stack exports
  the root `.env` to every process it starts, so the tooling reads other
  names: `ETS_SUBGRAPH_URL` for the CLI, the seed scripts and the e2e
  scripts, and `ETSCAN_SUBGRAPH_URL` for the keyless gateway URL that
  `scripts/stack/services/cloud-explorer.sh` writes to Vercel as
  `SUBGRAPH_URL`.
- Local development and tests leave `SUBGRAPH_URL` unset. Reads then go to
  `NEXT_PUBLIC_SUBGRAPH_URL`, else the local graph-node, with no
  `Authorization` header.
- Every read sets `redirect: "error"`: a redirect rejects the fetch, so
  neither the key nor the query body follows one, and the route answers
  503 `subgraph_unavailable`.
- One function, `subgraphFetch`, sends every server-side read: the
  declared queries (`lib/plain/meta.ts`), search (`query` in
  `lib/subgraph.ts`), the sitemap, `/internal/status` and
  `/api/internal/subgraph`. No other module calls `fetch` on the subgraph.
- The key appears in the `Authorization` request header and nowhere else:
  not in a URL, a log line, an error message, a response body or a
  response header. Tagscan never reads a failed response's body and never
  repeats an upstream error's text, so nothing the gateway echoes can
  reach a client. `tests/subgraph-gateway.test.ts` sends every route
  through each failure with the key planted in the upstream body, headers
  and error, and searches each response, header and log line for it.
- What readers see is `SUBGRAPH_ENDPOINT.publicUrl`: the endpoint parsed
  and rebuilt from its protocol, host and path alone (no userinfo, query
  string or fragment), with any path segment of 32 hex digits removed, in
  case `SUBGRAPH_URL` is ever set to the gateway's key-in-URL form. A
  value that does not parse is shown as `(not a URL)`. The footer,
  `/about` and the GraphQL pages add `The endpoint needs an API key from
  The Graph.`; the GraphQL page's curl carries the literal placeholder
  `<YOUR_API_KEY>`. `/api/internal/subgraph` returns `subgraphUrl` and
  `apiKeyRequired`; `/internal/status` states the key as set or unset.
- Failures map to PLAIN-HTML.md §10. A 429 answers 429 `rate_limited` with
  the upstream `Retry-After`. 401, 402 and 403 (a bad key, a reached
  spending cap) and 5xx answer 503 `subgraph_unavailable`. The gateway
  reports a missing or unknown key as 200 with `errors` (observed
  2026-12-01: `auth error: API key not found`), which is 503
  `subgraph_unavailable` like any body with `errors`.
- The `.json` pass-through contract is unchanged: the gateway's response
  body is the subgraph's.

### Stylesheet cache-busting

Settled in `ets-o1lk.14` (review comment from `ets-o1lk.3`): a content-hash
query, not a shorter lifetime.

- Every HTML page links `/restack.css?v=<hash>` (`RESTACK_STYLESHEET_HREF`
  in `lib/plain/shell.ts`). The file is the whole shared stylesheet: the
  base rules and the phone media query (`ets-zpdc.4`). `<hash>` is the
  first 16 hex digits of the
  SHA-256 of `RESTACK_CSS`, which is also the ETag. A deployment that
  changes the CSS, for example by adding a column set, changes the URL, so
  no browser keeps the old rules.
- At `?v=` the current hash: `public, max-age=31536000, immutable`.
- Without `v`, or with any other value: the current body with
  `public, max-age=0, s-maxage=60`. An HTML page cached from the previous
  deployment can name the old hash for up to 75 s; it gets the new body
  but never pins it under the old hash.
- A query, not a path: one route handler serves every version, and the
  App Router has no partial dynamic segment for `restack.<hash>.css`.

### Sitemap and robots

`lib/plain/sitemap.ts`, `ets-o1lk.14`.

- `/sitemap.xml` is a sitemap index (sitemaps.org 0.9). It names
  `/sitemap-pages.xml` and, per entity kind (`records`, `targets`, `tags`,
  `channels`, `users`), `/sitemap-<kind>.xml` plus one
  `/sitemap-<kind>.xml?after=<cursor>` per further 50,000 entities. A kind
  with no listable entity has no shard, since a `urlset` must hold one
  `url`.
- Every sitemap file sits at the root. sitemaps.org "Sitemap file
  location": a file at `/catalog/sitemap.xml` may list only URLs under
  `/catalog/`, and Google applies the same rule to sitemaps it is not given
  through Search Console. Shards under `/sitemap/` would have every entry
  discarded. The App Router has no partial dynamic segment, so each shard
  is its own thin route folder (`app/sitemap-pages.xml/route.ts`,
  `app/sitemap-records.xml/route.ts`, …) over one view,
  `sitemapShardView`; a `next.config.js` rewrite was rejected so the
  routes stay visible in the file tree. Before cutover they were
  `/plain/sitemap-*.xml`, beside the `/plain` pages they listed. Nothing is
  served under `/sitemap/`; the catch-all answers it 404.
- `sitemap-pages.xml` lists `/`, the five lists' first pages, `/docs/concepts`,
  every concept and `/about`: the PLAIN-HTML.md §4 rows marked "Sitemap:
  yes" other than entity pages. Each entity shard lists `/<kind>/<id>` for
  up to 50,000 entities. Cursor pages, machine views, GraphQL pages,
  search and status are never listed. Entries carry `<loc>` only; no
  `lastmod`, since the schema has no change time for targets and channels.
- A shard reads its kind in ascending creation order, the reverse of list
  order, with the same `(<sort>, id)` tie-break and the §8.6 `after`
  filter. `after` is a §8.5 cursor; `before`, a malformed cursor or a
  repeated `after` answers 400 `invalid_cursor`, and a cursor past the end
  answers 404.
- Stability is not guaranteed. Entities mostly arrive in creation order and
  land in the last shard, but an entity can be indexed with a sort value
  earlier than existing ones: lazily created entities take their time from
  event or contract data (`Tag.timestamp` comes from the contract,
  `apps/data-api/src/entities/Tag.ts:74`). Such an entity shifts every later
  row by one. What does hold: one index walk and the shards read right
  after it list every listable entity exactly once; each shard holds at
  most 50,000 URLs, whenever it is read; and between an insertion before a
  boundary and the index's next refresh (at most 25 hours, above), a shard
  boundary can drop one entity per insertion from the crawler's view or
  list it twice. The next walk recomputes every boundary.
- Only rows whose id is canonical for the kind (`isEntityId`, §4) and whose
  sort value is a decimal are listed, counted toward a shard or used as a
  boundary, so no listed URL answers 308 or 404 and every boundary cursor
  parses.
- Errors are the §10 JSON envelope, as for Atom. Content type
  `application/xml; charset=utf-8`.
- Under the preview prefix the sitemap listed preview URLs, which were
  themselves `noindex, nofollow`; nothing named it to crawlers until the
  cutover put it at `/sitemap.xml`.

**Exception to PLAIN-HTML.md §8.2's one request per route.** A sitemap
must list every entity, and The Graph caps `first` at 1000 and `skip` at
5000, so one request cannot cover a kind past 6,000 rows. Each request is
still one GraphQL document: per kind, six aliased windows (`first: 1000`,
`skip` 0 to 5000) selecting only `id` and the sort field, so one document
reads 6,000 rows of every kind from one indexed block.

- The index walks every kind to find the shard boundaries:
  `ceil(largest kind / 6000)` documents, at least 1. On Base Sepolia today
  (261 records, 261 targets, 257 tags, 3 channels, 90 users) that is one.
- A shard reads at most `ceil(50000 / 6000)` = 9 documents.
- Its `ETag` and `Last-Modified` name the first document's block. Later
  documents may be answered from a later block, as for `/search`; the gap
  is accepted because the sitemap is cached for an hour and lists only
  URLs that persist.
- `subgraph_behind` is checked on the first document.
- When a kind reaches millions of rows the index walk grows linearly (about
  170 documents per million). The fix then is to derive shard boundaries
  from `skip`-jumps (`first: 1, skip: 5000`) rather than full windows;
  not needed at current volume.

`/robots.txt` names the sitemap and disallows nothing:

```text
# Tagscan, Base Sepolia. Indexing rules are each response's X-Robots-Tag. This file is not access control.
User-agent: *
Disallow:

Sitemap: https://sepolia.scan.ets.xyz/sitemap.xml
```

A `Disallow` would stop crawlers fetching the `noindex` pages (search,
GraphQL pages, `after` pages, status) and so from reading their
`X-Robots-Tag`, and a disallowed URL can still be indexed from links. The
§4 matrix is therefore carried entirely by `X-Robots-Tag`, and robots.txt
agrees with it by not overriding it. `/internal/status` and
`/api/internal/*` are protected, if at all, by their own access rules,
never by robots. The Pages Router still serves `/api/internal/*`; its
`noindex, nofollow` is the one `headers()` entry in
`apps/explorer/next.config.js`. `/internal/status` is a route handler that
sends the header itself, so its former `headers()` entry was removed at
cutover and the header has exactly one source.

`apps/explorer/pages/` has no sitemap or robots file and there is no
`public/` directory, so `app/sitemap.xml`, `app/sitemap-*.xml` and
`app/robots.txt` conflict with nothing (checked 2026-11-29).

### `subgraph_behind`

The route answers 503 `subgraph_behind`, with `Retry-After` and the
Indexed-to fact, when wall-clock time minus `_meta.block.timestamp` is
more than 600 s (`SUBGRAPH_BEHIND_SECONDS`).

- The lag is measured in time, not by an RPC call for the chain head.
  That keeps each route to its one subgraph request and removes the RPC
  as a failure path. A time threshold does not depend on the block rate.
  At the measured rate of about 5 blocks a second, 600 s is about 3000
  blocks of head lag.
- 600 s is looser than the "healthy" line on `/internal/status`, which is
  100 blocks, about 20 s at that rate. The status page alerts operators;
  this threshold withholds data from readers. Every page already states
  its indexed block, so short lag is disclosed rather than refused.
- For `ets-o1lk.12`: the status page's 100-block line was presumably set
  for 2 s blocks, and at about 20 s it may alert on ordinary indexing
  lag. `.12` should restate it in time or re-derive it from the measured
  rate.
- A `_meta` whose block number or timestamp is not a non-negative integer
  (a number or a decimal-integer string) makes the read unavailable. A
  null timestamp therefore answers 503 `subgraph_unavailable` rather than
  a `subgraph_behind` dated 1970.
- Negative lag (clock skew) counts as 0.

### Hosting

The Vercel explorer project is unchanged: same `vercel.json`, same build
command. Route handlers deploy as functions of the same Next build. Next
adds the App Router entries it requires to `tsconfig.json` (the `next`
plugin and `.next/types/**/*.ts`) and to `next-env.d.ts`; both are
committed.

### Cutover (`ets-o1lk.15`)

Done in one PR, 2026-11-30.

- Before cutover the routes lived under the `/plain` prefix
  (`app/plain/**`), every response carried `X-Robots-Tag: noindex,
  nofollow`, and absolute links used `PREVIEW_PREFIX`
  (`lib/plain/preview.ts`), so a preview page linked to preview pages.
- A path cannot exist in both `app/` and `pages/`. `next build` fails on a
  duplicate path, and on two dynamic segments with different names at one
  position (`pages/tags/[address]` against `app/tags/[id]`:
  `getSortedRoutes` sorts both routers together). The flip was therefore
  one PR:
  - `app/plain/**` moved to `app/**`, sitemaps and `robots.txt` included;
    their URLs are now `/sitemap.xml`, `/sitemap-*.xml` and `/robots.txt`.
  - The Pages Router pages, `_app` and `_document` were deleted (owner
    approval, 2026-11-29); `pages/api/internal/*` stays.
  - `PREVIEW_PREFIX` is `""`, which drops the preview `X-Robots-Tag` and
    lets the GA4 snippet emit on production. The module stays, so the
    prefix machinery reads one constant.
  - The `/internal/status` entry left `next.config.js` `headers()`: the
    route sends `noindex, nofollow` itself, so the header has one source.
- Every stable route of `apps/explorer/SPEC.md` keeps its path, so no
  redirect is needed. Parameters outside §4 (the old `/tags?filter=`,
  `DataTable` `?sort=`) are ignored and dropped from the canonical URL.
  The former `/plain/*` preview URLs, never indexed, now answer the
  catch-all 404.
- Metadata routes: Next 14.2.35 classifies `/robots.txt` (anchored) and
  any path with a `/sitemap` segment (unanchored, so `/plain/sitemap*.xml`
  already were) as metadata routes, but `next-app-loader` wraps the
  metadata loader only when the file is not `route`, so these handlers
  run unchanged. On `next start` after the move, `/robots.txt` returns the
  handler's body, `text/plain; charset=utf-8`, its `Cache-Control` and
  `ETag`, and 304 on a matching `If-None-Match`.
- Already observed on production `/plain` before the flip (2026-11-29):
  `TRACE` gets 405 at the edge, the `ETag` passes through, the edge answers
  304 from cache (without `X-Robots-Tag`; see
  [Cache mechanics](#cache-mechanics)), and clients see the edge-visible
  `Cache-Control`. The preview and production verification repeats these
  at the root, with a single `X-Robots-Tag: noindex, nofollow` on
  `/internal/status` and `/api/internal/subgraph`.
- Rollback: revert the PR, or use Vercel instant rollback to the last
  pre-cutover production deployment. No data migrates, so either is
  complete. After an instant rollback Vercel stops assigning production
  domains to new deployments until one is promoted again.
- A middleware or env flag that rewrites live paths to the new handlers
  was considered and rejected. It adds an edge hop to every request, and
  routing would depend on deployment configuration instead of the file
  tree.

### Phones: one markup plus a media query

The owner decided on one markup plus a media query. This section records
how. Since `ets-zpdc.4` the media query is the last block of the one
shared stylesheet, after the base rules
([Enhancements](#enhancements)).

- Breakpoint: `@media (max-width: 40em)`, which is 640 px at the default
  font size. It is in `em` so that a reader's larger font size restacks
  sooner. Above it the table renders with the base rules: a 1px grid, a
  shaded header row, and `display: block; max-width: 100%;
  overflow-x: auto` on every `table`, so a table wider than the page
  scrolls inside its own box and the page does not scroll sideways
  (`ets-jo22`).
- Restack: `table, caption, thead, tbody, th, td { display: block }`.
  `thead` is visually hidden (clip pattern, not `display: none`) so it
  stays in the accessibility tree. Each `tr` becomes one box, a wrapping
  flex line (`ets-zpdc.7`): each labelled cell is as wide as its content,
  so short cells share a line and long ones take the full width and wrap,
  in markup order. That cut the 50-record Activity page at 390 px by
  about 38% (PLAIN-HTML.md §9). The
  caption, as a block, spans the restacked table instead of shrinking to
  an anonymous table's width. The base rules start the caption and every
  cell at the start edge (`text-align: start`), at every width. Each
  restacked row is a bordered box, and definition lists return to stacked
  blocks.
  `body { overflow-wrap: anywhere }` wraps long values in cells, lists,
  headings and the footer, so 390 px has no horizontal
  scroll. `pre { white-space: pre-wrap }` is a base rule: the GraphQL
  pages' query and curl blocks wrap at every width. Long values outside
  tables (the §3 footer, `/about`'s URL templates) also carry `<wbr>`,
  which wraps them with the stylesheet blocked.
- Column labels: CSS generated content, `td:nth-child(n)::before {
  content: "<label>: "; content: "<label>: " / ""; }`. The second
  declaration uses the CSS alternative-text syntax so screen readers do
  not read the label twice; engines without it keep the first. The labels
  come from the same column definitions that produce each `<th
  scope="col">` text, and a test asserts the two are equal. Rules are
  keyed by column set through a `class` on `<table>` naming the set:
  `records` (tagging records, on `/activity` and every entity-scoped
  record list), `targets`, `tags`, `channels`, `users`. A table with
  another column set takes the plural of its row entity (`operations`,
  `observations`), named by that page's bead. PLAIN-HTML.md M1 lists the
  same values. `class` is a standard global attribute, and the restack
  needs no `data-*` or other invented attribute.
- Table semantics: §9 requires explicit ARIA roles only "where the
  display change strips them". Roselli's tracking ("Tables, CSS Display
  Properties, and ARIA", update of 2023-10-07) reports `display` changes
  on tables keep table semantics in Chromium, Gecko and WebKit (Safari 17
  and later). The helpers therefore emit no `role` attributes, which keeps
  every cell lean. If `ets-o1lk.13`'s screen-reader check on a supported
  engine shows stripping, the M1 helper adds `role="table"`, `rowgroup`,
  `row`, `columnheader`, `rowheader` and `cell` in one place.
  `ets-zpdc.4` makes every `table` a block above the breakpoint too, and
  checked the Chromium accessibility tree at 1280 px: the same nodes as
  with `display: table` (PLAIN-HTML.md §9).

### Tailwind, daisyUI, SWR and the React component tree

The plain routes import none of them. They were removed at cutover
(`ets-o1lk.15`, owner approval 2026-11-29 and 2026-11-30):

- Files: `pages/_app.tsx`, `pages/_document.tsx`, the replaced `pages/**`
  routes, `components/`, `hooks/`, `styles/`, `tailwind.config.js`,
  `postcss.config.js`, the UI-only `lib/` modules (`analytics`, `neynar`,
  `record`, `sponsor`, `stateColor`, `surface`) and the tests that covered
  only them.
- Dependencies: `tailwindcss`, `daisyui`, `postcss`, `autoprefixer`,
  `swr`, `@tanstack/react-query`, `@tanstack/react-table`, `recharts`,
  `@next/third-parties`, the wallet stack (`wagmi`, `@rainbow-me/rainbowkit`,
  `@coinbase/onchainkit`), `@types/react-dom` and the React test tooling
  (`@testing-library/*`, `@vitejs/plugin-react`).
- Kept:
  - `react` and `react-dom`, which Next 14 requires as peer dependencies,
    and `@types/react`, which its TypeScript check requires.
  - `jsdom`: the plain-HTML tests parse pages with `DOMParser`.
  - `viem` (`lib/status.ts` and `scripts/`).
  - The pure `lib/` modules.
  - `pages/api/internal/*`, the stable monitoring API. These are API
    routes with no React and may move to route handlers later.
- Google Analytics: the plain pages carry GA4 from the shell (register
  row, `ets-o1lk.17`; see [Enhancements](#enhancements)), so
  `lib/analytics.ts` and `@next/third-parties` went with the Pages Router.
- DESIGN.md is marked superseded for Tagscan, not deleted (PLAIN-HTML.md
  status line).

## Skeleton (this bead)

| Path | Role |
|---|---|
| `app/plain/route.ts` | `GET /plain`: reads `_meta`, applies `subgraph_behind`, validators and 304, renders a minimal page |
| `app/plain/[...path]/route.ts` | Any other `/plain/...` path: real 404 in plain HTML |
| `lib/plain/html.ts` | `escapeHtml`, M4 time, document shell |
| `lib/plain/http.ts` | Cache-Control defaults, validators, conditional GET, lag threshold, response builders that apply the preview header |
| `lib/plain/preview.ts` | Preview prefix (`PREVIEW_PREFIX`; its own module since `ets-o1lk.14`) |
| `lib/plain/meta.ts` | Server-side `_meta` read and validation |
| `lib/plain/errors.ts` | §10 error page and responses (HTML; `.3` adds the JSON envelope) |
| `lib/plain/home.ts` | Skeleton body for `/plain` (replaced by `ets-o1lk.5`) |
| `tests/plain-http.test.ts`, `tests/plain-routes.test.ts` | Validators, 304 rules, threshold, escaping, route statuses, no-script assertion |

The full §3 footer and shell are `ets-o1lk.3`'s.

Verified on `next build && next start` against the Base Sepolia subgraph:

- `GET /plain` returns 200 with zero `<script>` tags and zero `_next`
  references.
- A request with the returned ETag in `If-None-Match` gets 304 with 0
  bytes; HEAD gets 200 and POST gets 405.
- `/plain/no/such/page` returns 404 with no script.
- `/`, `/activity` and `/records/1` still return 200 from the Pages
  Router.

## Spec notes

- M1 gains one attribute: `<table class="<column set>">`, the hook for the
  restack labels. It is the only change to a §5 string. The pilot accepted
  it (2026-11-28) because `class` is HTML's own attribute, not invented
  vocabulary. PLAIN-HTML.md M1 and §9 are amended in this bead and name
  the class values.
- M1 gains a second attribute in `ets-zpdc.4`: `tabindex="0"` on every
  `<table>` (owner, 2026-12-01). Every table is its own sideways scroll
  box, and Safari does not make a scroll box focusable, so without it a
  keyboard cannot scroll a wide table that holds no link.
- §9's conditional role rule resolves to "no roles" on current engines,
  with the fallback above (pilot, 2026-11-28). §9 states it and points
  here.
- PLAIN-HTML.md §13 is resolved in this bead with the owner's decisions of
  2026-11-28: the P5 details button stays on every row; no stylesheet
  ships beyond the phone media query (amended 2026-12-01, `ets-zpdc.3`:
  one shared stylesheet ships on every page); the M6 provenance line stays
  in list rows. The P5 text and the enhancement register note now state these
  decisions.

## Consequences

- One Next build served both scanners until cutover; nothing live changed
  in `.2` through `.14`. Since `.15` the build serves only the plain
  routes and `pages/api/internal/*`.
- Markup is plain TypeScript string building: no JSX type checking of
  HTML, and escaping is the helpers' job, enforced by tests.
- The App Router is present only for route handlers. No `page.tsx`,
  `layout.tsx` or client components are added; any such addition would
  reintroduce the React runtime and is out of scope for the epic.
