# Data Endpoint — Public Interface Specification

A keyless, read-only GraphQL endpoint for ETS subgraph data. It forwards
each query to The Graph gateway with ETS's API key.

| Network | URL |
| ------- | --- |
| Base Sepolia | `https://sepolia.data.ets.xyz/graphql` |
| Base (later) | `https://data.ets.xyz/graphql` |

The endpoint is a convenience, not a protocol dependency (Protocol
Constitution, "No Protocol Processors"). The same data is readable three
ways, all listed on Tagscan's About page (`<ETS_SCAN_URL>/about`):

1. This endpoint.
2. The Graph gateway with your own API key.
3. Your own graph-node running the open-source subgraph (`apps/data-api`).

## Stability

| Surface | Stability |
| ------- | --------- |
| `/graphql` URL, GET and POST forms, error `extensions.code` values | **Stable** |
| Response bodies | Follow the subgraph schema (`/schema.graphql`) |
| Limits, rates, cache TTL | May change; stated on `/` |
| `/` text | Informational |

## Routes

| Route | Response |
| ----- | -------- |
| `POST /graphql` | `application/json` body `{ query, variables?, operationName? }` |
| `GET /graphql?query=&variables=&operationName=` | `variables` is URL-encoded JSON |
| `OPTIONS /graphql` | 204, CORS preflight |
| `GET /`, `HEAD /` | `text/plain`: what the endpoint is, the testnet line (while `ETS_TESTNET` is on), its limits, the schema link, the About link |
| `GET /schema.graphql` | `text/plain`: `apps/data-api/schema.graphql`, copied at build time |

`/graphql/` (trailing slash) is the same route. Every response carries
`Access-Control-Allow-Origin: *`, and `Retry-After` is exposed to browsers.
A preflight allows `GET, POST, OPTIONS` on `/graphql` (`GET, HEAD, OPTIONS`
on `/`) and allows back the headers it asks for when they are a plain list
of header names (else `Content-Type`), so clients that add their own
headers (Apollo, urql, `Authorization`) pass it.

## What is forwarded

Only what was checked goes upstream: the selected operation and the
fragments it uses, printed by `graphql`'s `print`, with the variables.
Other operations, unused fragments, comments and whitespace are dropped,
and `operationName` is not sent (the forwarded document has one operation).
Upstream error locations therefore refer to the printed text.

## Results

A 200 GraphQL result from the subgraph is passed through byte for byte,
including graph-node's own errors, located (an unknown field) or not (a
timeout, a result too large, a block not yet indexed, a store error). Only
the gateway's own refusals become errors (see `upstream_refused` and
`upstream_unavailable`). `X-ETS-Cache: hit|miss` says whether the
in-function cache answered.

## Request and query limits

Checked before anything goes upstream; fragments are expanded when counting.

| Limit | Value | Error |
| ----- | ----- | ----- |
| POST body; GET `variables` | 64 KB | 413 `query_too_large` |
| Query text | 16 KB | 413 `query_too_large` |
| Lexical tokens | 2000 | 413 `query_too_large` |
| Field depth, data | 10 | 400 `query_too_deep` |
| Field depth under a root `__schema` or `__type` | 16 | 400 `query_too_deep` |
| Fields selected | 300 | 400 `too_many_fields` |
| Aliases | 20 | 400 `too_many_aliases` |
| Operation type | `query` only, anywhere in the document | 400 `operation_not_allowed` |
| Batching (a JSON array body) | refused | 400 `bad_request` |
| Nesting inside `variables` | 32 levels | 400 `bad_request` |
| Number literal length | 400 characters, refused before any other work | 400 `bad_request` |
| Numbers in the request | a literal must read back exactly: `String(Number(literal))` has the same value as the literal (so `0.30000000000000004` and `12345678901234568` pass; `9007199254740993`, `0.1000000000000000000000001`, `1e400` and `1e-400` do not). Send others as strings | 400 `bad_request` |
| Response size | 4 MB | 502 `response_too_large` |

Introspection is allowed: the standard introspection query is depth 15
and 220 fields. A document with more than one operation needs
`operationName`; only the selected operation is limit-checked and sent.

## Caching

- TTL 5 seconds. A result carrying `errors` is never cached.
- `GET` results get `Cache-Control: public, max-age=5, s-maxage=5`, so the
  Vercel CDN answers repeats by URL without invoking the function.
- `POST` results get `Cache-Control: no-store` and are cached in the
  function instance, keyed by the forwarded text and the variables with
  sorted keys.
- Identical queries in flight at once share one upstream call.
- Order: read request → limits → cache → join an identical query in flight
  → rate limits → upstream. A cache hit or a joined query spends no
  rate-limit units.
- A joining request waits at most 300 ms for the opening request's rate-limit
  check. Past that, or if the opener was rate limited and sent nothing, it
  runs its own check, concurrently with the other waiters, and then joins a
  call already being sent or sends it itself. One slow check never holds up
  the queue, and an opener whose check passes late joins the call a waiter
  sent instead of sending a second one.

## Rate limits

Three limits, checked in this order for every query that is neither a cache
hit nor joining a query in flight. Each returns early, so a request one
limit refuses spends nothing on the limits after it.

| Scope | Firewall `rate_limit_api_id` | Key | Limit | Over it |
| ----- | ---------------------------- | --- | ----- | ------- |
| Per client, short | `graphql` | IPv4 address, or the IPv6 /56 | 10 per 60 s | 429 `rate_limited` |
| Per client, long | `graphql-ip-10m` | IPv4 address, or the IPv6 /56 | 50 per 600 s | 429 `rate_limited` |
| Whole endpoint | `graphql-global` | the constant `global` | 250 per 600 s | 503 `budget_limited` |

250 per 10 minutes is 1,500 an hour and 1.08M in a 30-day month, inside the
$25/month spending cap (100k free, then $2 per 100k: about 1.35M). With 50
per client per 10 minutes, it takes at least five clients to use up a
global window. The numbers scale with the cap; apps that need more should
query with their own The Graph key.

In production on Vercel (`VERCEL` set and `NODE_ENV=production`) the Vercel
Firewall counts both through `checkRateLimit` from `@vercel/firewall`. When
the firewall cannot answer for a scope (rule missing, failure, 500 ms
timeout) an in-memory per-instance counter with the same numbers decides
that scope. Anywhere else, including Vercel outside production where
`checkRateLimit` always answers "not limited", only the in-memory counters
run. The choice and its reason are logged once per instance at startup.
The function is pinned to one region (`iad1`, as `vercel.json` sets), so
the firewall counters, which are per region, form one pool. In-memory
counters are per instance.

An edge rule (600 per minute per IP on `/graphql` and `/api/graphql`) stops
floods before the function runs; Vercel answers it with its own 429.

## Errors

Every error is `{"errors":[{"message":"…","extensions":{"code":"…"}}]}`
with `Cache-Control: no-store`. Messages are fixed text: an upstream body,
the API key, `operationName`, fragment names and parser text never appear
in one. A syntax error adds its position as numbers:
`"extensions":{"code":"bad_request","line":1,"column":36}`.

| Status | `code` | When | `Retry-After` |
| ------ | ------ | ---- | ------------- |
| 400 | `bad_request` | Body not JSON, missing `query`, `variables` not an object or over a variables limit, a number that cannot be kept exactly, syntax error, batch, unknown or missing `operationName`, undefined, duplicate or cyclic fragment | — |
| 400 | `operation_not_allowed` | A mutation or subscription | — |
| 400 | `query_too_deep`, `too_many_fields`, `too_many_aliases` | Over a query limit | — |
| 405 | `method_not_allowed` | `/graphql`: not GET, POST or OPTIONS. `/`: not GET, HEAD or OPTIONS. `Allow` header | — |
| 413 | `query_too_large` | Over a size limit | — |
| 415 | `unsupported_media_type` | POST that is not `application/json` | — |
| 429 | `rate_limited` | Over a per-client limit; the message names both limits, the bring-your-own-key path and the About page | The window: 60 or 600 (or its remainder) |
| 502 | `response_too_large` | Upstream result over 4 MB | — |
| 503 | `budget_limited` | Over the global limit; the message names the bring-your-own-key and graph-node paths and the About page | 600 (or the window's remainder) |
| 503 | `upstream_refused` | The gateway refused ETS's key or its spending cap is reached: 401, 402 or 403; or a 200 with errors and no data (absent, null or `{}`) whose message starts `auth error` (any case). The gateway wraps every key check so, including `auth error: spend limit exceeded for this API key` (cap reached) and `auth error: payment required for subsequent requests for this API key` (account shut off); those two also match without the prefix. The message names the bring-your-own-key and graph-node paths and the About page | 3600 |
| 503 | `upstream_unavailable` | Network error, redirect, 10 s timeout, 5xx, upstream 429, non-JSON, a gateway-level error (`bad indexers`, `no indexers`, `internal error`, `subgraph not found`, `deployment not found`), a body containing the key, or `SUBGRAPH_URL` unset or refused | 30, or the upstream 429's value (1–3600) |

## Configuration

| Variable | Purpose |
| -------- | ------- |
| `SUBGRAPH_URL` | Upstream GraphQL URL, server-only. Recommended: the pinned `https://gateway.thegraph.com/api/deployments/id/<Qm…>`, repointed on purpose per the subgraph change procedure (ets-zpdc.26). The `/api/subgraphs/id/<id>` form is accepted. A URL whose path holds an API key (`/api/<32 hex>/…`) is refused and treated as unset. Consumers never see it |
| `GRAPH_API_KEY` | The Graph API key, server-only, sent as `Authorization: Bearer`. Sent only when `SUBGRAPH_URL` is `https:` on exactly `gateway.thegraph.com`, with redirects refused. Never logged or returned |
| `ETS_SCAN_URL` | Tagscan origin for the About link. Default `https://sepolia.scan.ets.xyz` |
| `ETS_NETWORK_NAME` | Network named on `/`. Default `Base Sepolia` |
| `ETS_TESTNET` | `false` removes the testnet line from `/`; any other value or unset keeps it. Set `false` for mainnet |

The key rule is `packages/config/src/gateway.ts` (`isGatewayUrl`), shared with `apps/explorer`.

## Dependencies

- `apps/data-api` — the subgraph (upstream) and `schema.graphql`.
- The Graph gateway; the Vercel Firewall rules `graphql`, `graphql-global`
  and the edge rule (README, Owner setup).

## Breaking change triggers

- `/graphql` URL, request forms, or error `code` values.
- Removing GET support or CORS.
