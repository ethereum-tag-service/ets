<!-- last-reviewed: 2026-11-30 -->
# Tagscan

The ETS scanner: tagging records, targets, tags, channels and users from the
ETS subgraph, published as plain semantic HTML with machine views beside
every list. Its primary readers are machines (crawlers, agents); every page
works with JavaScript disabled.

- Spec: [docs/design/PLAIN-HTML.md](../../docs/design/PLAIN-HTML.md)
- Rendering decisions: [ADR-003](../../docs/architecture/ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md)
- Public interface: [SPEC.md](SPEC.md)

## What it serves

- HTML pages: `/`, `/activity`, `/records/<id>`, `/targets`, `/tags`,
  `/channels`, `/users` and their detail pages, `/docs/concepts`,
  `/search`, `/about`, `/internal/status`.
- Every list in four views: Table (`/<list>`), JSON (`/<list>.json`, the
  declared subgraph query's response passed through), GraphQL
  (`/<list>/graphql`, the exact query and how to run it) and Atom
  (`/<list>.atom`). Cursor pagination with `before` / `after`.
- Crawl surface: `/sitemap.xml` and its shards, `/robots.txt`, canonical
  links, `X-Robots-Tag` per the indexability matrix, `ETag` with 304 on
  `If-None-Match`.
- `/api/internal/*`: the monitoring API (subgraph health, wallets, Channel
  API capabilities).

## Setup

```bash
cd apps/explorer
pnpm install
cp .env.example .env.local   # optional: GA id stays empty locally
```

In local development the scanner reads the subgraph at
`NEXT_PUBLIC_SUBGRAPH_URL` (default
`http://localhost:8000/subgraphs/name/ets-local`), with no auth. A
deployment sets `SUBGRAPH_URL` to The Graph Network gateway and
`GRAPH_API_KEY` to its API key, both server-only; see
[Environment Variables](#environment-variables). For a local subgraph,
run the ETS stack from the repo root:

```bash
./scripts/stack/stack-manager.sh start all --profile dev-full
```

Then:

```bash
pnpm dev     # http://localhost:3001
pnpm test    # vitest: markup catalog, routes, crawl matrix, cache rules
pnpm build
```

## Architecture

```
request → app/<path>/route.ts → lib/plain/* (one declared GraphQL query) → ETS subgraph
                              → HTML string, JSON pass-through or Atom
```

- `app/**/route.ts`: App Router route handlers, one per URL. No React,
  no layouts, no client components.
- `lib/plain/`: the page shell, markup helpers, declared queries, cursor
  pagination, validators and error responses.
- `lib/observations.ts`, `lib/search.ts`, `lib/target.ts`,
  `lib/explorerUrl.ts`, `lib/url.ts`, `lib/formatters.ts`: pure helpers
  shared by the routes.
- `pages/api/internal/*`: the monitoring API, kept on the Pages Router.

The only CSS is the shared stylesheet at `/restack.css`, linked from every
HTML page: the base look and the phone restack media query. The only
script is GA4 on production deployments (`NEXT_PUBLIC_GA_MEASUREMENT_ID`).

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `SUBGRAPH_URL` | ETS subgraph endpoint for a deployment, server-only: `https://gateway.thegraph.com/api/deployments/id/<deployment id>`. Shown where [SPEC.md, "Data endpoint and the layer below"](SPEC.md#data-endpoint-and-the-layer-below) says, so it must not contain a key | unset |
| `GRAPH_API_KEY` | The Graph API key, server-only, sent as `Authorization: Bearer`. Sent only when `SUBGRAPH_URL` is an `https:` URL on host `gateway.thegraph.com`; ignored for any other endpoint. Never commit a value | unset |
| `NEXT_PUBLIC_SUBGRAPH_URL` | Local development endpoint, read with no auth when `SUBGRAPH_URL` is unset | `http://localhost:8000/subgraphs/name/ets-local` |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | GA4 measurement id; the snippet is emitted only on production | unset |
| `NEXT_PUBLIC_T4AG_URL` | t4.ag app linked from tokenize links | `https://sepolia.t4.ag` |
| `RPC_URL` | Base RPC for `/internal/status` and `/api/internal/*` | public Base Sepolia RPC |
| `CHANNEL_API_BASE_URL` | Server-side base URL for the Channel API capability proxy | unset |
| `NEXT_PUBLIC_CHANNEL_API_BASE_URL` | Optional public fallback Channel API base URL | unset |
| `NEXT_PUBLIC_CHANNEL_API_UI_ENABLED` | Channel API fields in subgraph reads | `false` |

## Troubleshooting

- Pages answer 503 `subgraph_unavailable`: the subgraph URL is unreachable
  or returned errors. Locally, check `NEXT_PUBLIC_SUBGRAPH_URL` and the
  stack (`./scripts/stack/stack-manager.sh status`). On a deployment,
  check `SUBGRAPH_URL` and `GRAPH_API_KEY`: the gateway answers a missing
  or unknown key, or a reached spending cap, with an error, which Tagscan
  serves as this 503. `/internal/status` states whether the key is set.
- Pages answer 503 `subgraph_behind`: the indexed block is more than 600 s
  behind wall-clock time. Check graph-node indexing.
- Pages answer 429 `rate_limited`: the subgraph host rate-limited Tagscan;
  retry after the `Retry-After` seconds.
