# Data Endpoint

The public, keyless, read-only GraphQL endpoint for ETS subgraph data:
`https://sepolia.data.ets.xyz/graphql`. It forwards queries to The Graph
gateway with ETS's API key, with a short cache, a per-IP rate limit and
query limits. The interface is in [SPEC.md](SPEC.md).

```bash
curl -s https://sepolia.data.ets.xyz/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"{ tags(first: 3) { id machineName } }"}'
```

## Layout

| Path | Role |
| ---- | ---- |
| `api/graphql.ts`, `api/index.ts` | Vercel Functions (Node, Fluid compute); `vercel.json` rewrites `/graphql` and `/` to them |
| `lib/` | Request reading, query limits, cache, rate limit, upstream call, handlers |
| `../../packages/config/src/gateway.ts` | The gateway-key rule, shared with the explorer; imported by relative path, and Vercel compiles it into the function |
| `scripts/copy-schema.mjs` | Build step: copies `apps/data-api/schema.graphql` to `public/schema.graphql` (gitignored) |
| `tests/` | Vitest; the upstream is an injected mock, so tests send no network traffic |

A commit that changes only `packages/config/src/gateway.ts` may not trigger
a data-endpoint deploy: the Vercel project deploys only affected projects,
judged by workspace dependencies, and this app does not depend on
`@ethereum-tag-service/config`. Redeploy the data endpoint after such a change.

## Develop

```bash
pnpm --filter @ethereum-tag-service/data-endpoint test
pnpm --filter @ethereum-tag-service/data-endpoint typecheck
pnpm --filter @ethereum-tag-service/data-endpoint build   # schema copy + typecheck
```

With `SUBGRAPH_URL` pointing at a local graph-node
(`http://localhost:8000/subgraphs/name/ets-local`), `vercel dev` serves the
endpoint with no key. Locally, and on Vercel outside production, the
in-memory counters decide; the firewall check runs only in production on
Vercel (`VERCEL` set, `NODE_ENV=production`).

The code is ESM (`"type": "module"`, tsconfig `nodenext`): every relative
import ends in `.js`, which `tsc` enforces. Vercel transpiles each file on
its own and Node needs the extension to load it.

## Limits and region

| Firewall ID | Key | Limit |
| ----------- | --- | ----- |
| `graphql` | client: IPv4 address or IPv6 /56 | 10 per 60 s |
| `graphql-ip-10m` | client | 50 per 600 s |
| `graphql-global` | the constant `global` | 250 per 600 s |

They are `RATE_LIMITS` in `lib/ratelimit.ts`, checked in that order. The
global limit keeps a 30-day month near 1.08M upstream queries, inside the
$25/month cap. The numbers scale with the cap: raise the cap and the global
limit together. Apps that need more than these limits should query The
Graph with their own API key; the About page says how.

`vercel.json` pins the function to `iad1`, the region the repo's other
Vercel projects use by default. Firewall rate-limit counters are kept per
region, so one region keeps each limit a single pool.

Each instance logs its rate limiter once at startup:
`data-endpoint: rate limiter: Vercel Firewall (…)` or
`data-endpoint: rate limiter: in-memory (<reason>)`.

## Repointing the upstream

`SUBGRAPH_URL` names a pinned deployment
(`https://gateway.thegraph.com/api/deployments/id/<Qm…>`). To move to a new
subgraph version, follow the subgraph change procedure
([DEPLOYMENT-GUIDE.md, "Subgraph Schema Changes"](../../docs/deployment/DEPLOYMENT-GUIDE.md#subgraph-schema-changes)):
set the new `SUBGRAPH_URL` in the Vercel project, redeploy, and run a smoke
query. Consumers keep the same URL.

## Owner setup

1. **API key.** In Subgraph Studio, add a payment method and create a
   dedicated key for this endpoint with a $25/month spending cap,
   restricted to the ETS subgraph. Ingest it with `bws-ingest` into the
   `ets` surface (for example as `DATA_ENDPOINT_GRAPH_API_KEY`).
2. **Vercel project.** Create a project (for example `ets-data-endpoint`)
   with Root Directory `apps/data-endpoint`, framework "Other", and
   "Include files outside the root directory" on (the build copies
   `apps/data-api/schema.graphql`). Set Production env:
   - `SUBGRAPH_URL` — `https://gateway.thegraph.com/api/deployments/id/<Qm…>`
   - `GRAPH_API_KEY` — the key from step 1
   - `ETS_SCAN_URL` — `https://sepolia.scan.ets.xyz`
   - `ETS_NETWORK_NAME` — `Base Sepolia`
   - `ETS_TESTNET` — leave unset on testnet; `false` on mainnet removes the
     testnet line from `/`
3. **Domain.** Add `sepolia.data.ets.xyz` to the project, and at the
   `ets.xyz` DNS host add `CNAME sepolia.data → cname.vercel-dns.com`
   (or the record Vercel shows).
4. **Firewall rules.** Four rate-limit rules (Pro allows 40). From
   `apps/data-endpoint`, after `vercel link` to the project:

   ```bash
   # Edge flood guard: Vercel answers 429 itself, before the function runs.
   vercel firewall rules add "data-endpoint edge flood guard" \
     --condition '{"type":"path","op":"pre","value":"/graphql"}' \
     --or \
     --condition '{"type":"path","op":"pre","value":"/api/graphql"}' \
     --action rate_limit \
     --rate-limit-window 60 \
     --rate-limit-requests 600 \
     --rate-limit-keys ip \
     --rate-limit-algo fixed_window \
     --rate-limit-action rate_limit \
     --yes

   # Per client, 1 minute, checked from the function (key: IPv4 address or IPv6 /56).
   vercel firewall rules add "data-endpoint graphql per client 1m" \
     --condition '{"type":"rate_limit_api_id","op":"eq","value":"graphql"}' \
     --action rate_limit \
     --rate-limit-window 60 \
     --rate-limit-requests 10 \
     --rate-limit-keys ip \
     --rate-limit-algo fixed_window \
     --rate-limit-action rate_limit \
     --yes

   # Per client, 10 minutes, checked from the function (same key).
   vercel firewall rules add "data-endpoint graphql per client 10m" \
     --condition '{"type":"rate_limit_api_id","op":"eq","value":"graphql-ip-10m"}' \
     --action rate_limit \
     --rate-limit-window 600 \
     --rate-limit-requests 50 \
     --rate-limit-keys ip \
     --rate-limit-algo fixed_window \
     --rate-limit-action rate_limit \
     --yes

   # Whole endpoint, checked from the function (key: the constant "global").
   # 250 per 10 minutes = 1,500 an hour = 1.08M in 30 days, inside the $25 cap.
   vercel firewall rules add "data-endpoint graphql global budget" \
     --condition '{"type":"rate_limit_api_id","op":"eq","value":"graphql-global"}' \
     --action rate_limit \
     --rate-limit-window 600 \
     --rate-limit-requests 250 \
     --rate-limit-keys ip \
     --rate-limit-algo fixed_window \
     --rate-limit-action rate_limit \
     --yes

   vercel firewall diff
   vercel firewall publish --confirm-name ets-data-endpoint
   ```

   The three `rate_limit_api_id` rules are the dashboard's custom rules
   with condition "@vercel/firewall" and Rate limit ID `graphql`,
   `graphql-ip-10m` or `graphql-global`. For them the function passes its
   own key (`rateLimitKey`), which the docs say replaces the rule's IP key;
   `--rate-limit-keys ip` is only the CLI's required value. Verify that in a
   preview before launch (below). The edge rule counts plain addresses, so
   an IPv6 /56 can spread past it; the function's rules still hold. Without
   a rule the function logs `firewall rule "<id>" not found` once per
   instance and the in-memory counter decides that scope.
5. **Verify in a preview** (next section).
6. **Smoke.** `curl https://sepolia.data.ets.xyz/` and the query above.

## Before launch: verify in a preview

The global limit depends on one assumption: that `checkRateLimit`'s
`rateLimitKey` replaces the rule's IP key, so every client shares the
`global` bucket. The Vercel docs say so; this checks it on a deployment.

1. Deploy a preview and read its startup log. It must say
   `rate limiter: Vercel Firewall`. If it says `in-memory`, the deployment
   is not running with `NODE_ENV=production` and the check below would
   test the in-memory counters instead; resolve that first.
2. Temporarily set `graphql-global` to 3 per 600 s:

   ```bash
   vercel firewall rules update "data-endpoint graphql global budget" \
     --rate-limit-window 600 --rate-limit-requests 3 --yes
   vercel firewall publish --confirm-name ets-data-endpoint
   ```

3. Send four POST queries that differ (so neither the cache nor a joined
   flight answers them), two from each of two IPs, one after another:
   `{ tags(first: 1) { id } }` through `{ tags(first: 4) { id } }`.
4. Expect the first three to return 200 and the fourth to return 503 with
   `"code":"budget_limited"`. That shows the bucket is shared across IPs.
   If the fourth returns 200, each IP got its own bucket: `rateLimitKey`
   does not override the IP key.
5. Restore the rule to 250 per 600 s and publish.

If `rateLimitKey` does not override the IP key, the firewall cannot hold
the global limit as configured. The fallback plan:

- Remove the `graphql-global` rule. The function then logs that the rule
  is missing, and the in-memory counter decides the global scope. With
  Fluid compute in one region that is a small number of instances, each
  holding 250 per 600 s: best effort, not exact.
- Keep the per-client rules (their IP-based buckets are what they need
  anyway) and the $25 spending cap, which is the hard stop: past it the
  endpoint answers 503 `upstream_refused` with the bring-your-own-key text.
- For an exact global count, put a shared counter behind the same
  `RateLimiter` interface, such as a single `INCR` with expiry on a hosted
  Redis. That is a new paid service and needs owner approval.
