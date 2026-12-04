<!-- last-verified: 2026-05-03 -->
# ETS Public Interface Specification — Index

Complete public interfaces, behaviors, and contracts for the Ethereum Tag Service.

Each service has its own SPEC.md colocated at the service root. This file contains the cross-cutting concerns that don't belong to any single service.

## Per-Service Specs

| Service | Spec |
|---------|------|
| Smart Contracts | [packages/contracts/SPEC.md](packages/contracts/SPEC.md) |
| Channel API Types | [packages/channel-api-types/SPEC.md](packages/channel-api-types/SPEC.md) |
| ETS CLI | [packages/ets-cli/SPEC.md](packages/ets-cli/SPEC.md) |
| Config | [packages/config/SPEC.md](packages/config/SPEC.md) |
| Infrastructure | [infrastructure/SPEC.md](infrastructure/SPEC.md) |
| Channel API | [apps/channel-api/SPEC.md](apps/channel-api/SPEC.md) |
| Data API (Subgraph) | [apps/data-api/SPEC.md](apps/data-api/SPEC.md) |
| Data Endpoint (public GraphQL) | [apps/data-endpoint/SPEC.md](apps/data-endpoint/SPEC.md) |
| Explorer | [apps/explorer/SPEC.md](apps/explorer/SPEC.md) |
| ETS Observatory | [apps/ets-observatory/SPEC.md](apps/ets-observatory/SPEC.md) |

Tagcaster is an external app adapter: github.com/ethereum-tag-service/tagcaster.
t4.ag is an external app in its own repo: github.com/ethereum-tag-service/t4ag. It reads the public data endpoint.

---

## Cross-Component Dependencies

```
packages/contracts
    └── (standalone - ABIs and deployments)

packages/channel-api-types
    └── (standalone - canonical Channel API schemas, hashes, and typed errors)

packages/config
    └── packages/contracts (deployment addresses)

packages/ets-cli
    ├── packages/contracts (ABIs)
    └── packages/config (environment detection)

infrastructure
    └── (standalone Docker services)

apps/channel-api
    ├── packages/channel-api-types (canonical request/response schemas, hashes, errors)
    ├── packages/contracts (ABIs, deployments)
    └── infrastructure (shared Postgres + Redis state)

apps/data-api
    └── packages/contracts (addresses for subgraph template)

apps/data-endpoint
    └── apps/data-api (upstream GraphQL via The Graph gateway; schema.graphql copied at build)

apps/explorer
    ├── apps/data-api (GraphQL endpoint)
    └── apps/channel-api (server-side capability proxy via /api/internal/channel-capabilities)

apps/ets-observatory
    └── apps/data-api + the running services (event + metric collectors)

scripts
    └── orchestrates all of the above
```

**Data flow:**
- `channel-api` reads live chain state + shared Postgres/Redis → returns channel-scoped capability, quote, plan, tag, and operation responses.
- `data-api` indexes on-chain events → queryable GraphQL state.
- `explorer` consumes GraphQL + Channel API capability reads → exposes operational internal APIs.
- `scripts` act as the operational control plane over all components.

---

## Environment Variable Summary

### Wallets — Role-Separated Private Keys (landed 2026-03)

| Variable | Used By | Purpose |
|----------|---------|---------|
| `ETS_DEPLOYER_KEY` | contracts, scripts | Deployment + admin (upgrades, config). Holds `DEFAULT_ADMIN_ROLE`. |
| `ETS_PLATFORM_KEY` | contracts, scripts | Platform operations + fee collection. |

`STAGING_MNEMONIC` is legacy; only used for HD pool/test wallet positions 3+ and will be removed.

### Infrastructure

| Variable | Used By | Purpose |
|----------|---------|---------|
| `NETWORK` | ets-cli | Default network |
| `RPC_URL` | config, explorer | Blockchain RPC override |
| `ALCHEMY_API_KEY` | config, scripts | Alchemy RPC authentication |
| `INFURA_API_KEY` | config, data-api | Infura RPC authentication (fallback) |
| `GRAPH_ETHEREUM_NETWORK` | data-api | Graph-node network |
| `GRAPH_STUDIO_QUERY_KEY` | config | The Graph API key |
| `SUBGRAPH_VERSION_*` | config | Subgraph version override |

### Channel API

| Variable | Used By | Purpose |
|----------|---------|---------|
| `CHANNEL_API_ENABLED` | channel-api | Enable the service and DB schema pre-flight |
| `CHANNEL_API_ENV` | channel-api | Environment key used for deployment and behavior normalization |
| `CHANNEL_API_HOST` | channel-api | Bind host |
| `CHANNEL_API_PORT` | channel-api | Bind port |
| `CHANNEL_API_POSTGRES_URL` | channel-api | Operation-ledger Postgres connection string |
| `CHANNEL_API_POSTGRES_SCHEMA` | channel-api | Postgres schema name (default `channel_api`) |
| `CHANNEL_API_REDIS_URL` | channel-api | Redis for production-like coordination and rate limiting |
| `CHANNEL_API_RPC_URL` | channel-api | Primary blockchain RPC endpoint |
| `CHANNEL_API_ACCESS_CONTROLS_ADDRESS` | channel-api | Override ETSAccessControls address |
| `CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS` | channel-api | Override Channel API settlement router address |
| `CHANNEL_API_SETTLEMENT_USDC_ADDRESS` | channel-api | Override settlement USDC address |
| `CHANNEL_API_ROUTER_ENABLED` | channel-api | Enable router-funded mode |
| `CHANNEL_API_SPONSORED_ENABLED` | channel-api | Enable sponsored mode |
| `CHANNEL_API_WRITE_FROZEN` | channel-api | Freeze write routes without removing read surfaces |
| `CHANNEL_API_WAIT_FOR_INDEX_DEFAULT` | channel-api | Default write behavior for index wait mode |
| `CHANNEL_API_CAPABILITIES_LOG_CHUNK_BLOCKS` | channel-api | Max `eth_getLogs` window for capability scans |
| `CHANNEL_API_OTEL_SERVICE_NAME` | channel-api | OpenTelemetry service name |
| `CHANNEL_API_OTEL_EXPORTER_OTLP_ENDPOINT` | channel-api | OTLP HTTP exporter base URL |
| `CHANNEL_API_OTEL_EXPORTER_OTLP_HEADERS` | channel-api | OTLP exporter headers |
| `CHANNEL_API_SUBMITTER_SIGNER_KIND` | channel-api | Submitter signer backend kind (`hex`, `kms`, `hsm`) |
| `CHANNEL_API_SUBMITTER_SIGNER_REF` | channel-api | Submitter remote signer reference |
| `CHANNEL_API_SUBMITTER_SIGNER_REGION` | channel-api | Submitter remote signer region |
| `ETS_CHANNEL_API_KEY` | channel-api | Local-development submitter private key |
| `CHANNEL_API_TREASURY_SIGNER_KIND` | channel-api | Treasury signer backend kind (`hex`, `kms`, `hsm`) |
| `CHANNEL_API_TREASURY_SIGNER_REF` | channel-api | Treasury remote signer reference |
| `CHANNEL_API_TREASURY_SIGNER_REGION` | channel-api | Treasury remote signer region |
| `ETS_CHANNEL_API_TREASURY_KEY` | channel-api | Local-development treasury private key |

Channel API build identity comes from the shared CI/runtime variables `COMMIT_SHA`, `BUILD_SHA`, or `SOURCE_COMMIT`; there is no dedicated `CHANNEL_API_BUILD_SHA` override today.

### Frontend

| Variable | Used By | Purpose |
|----------|---------|---------|
| `SUBGRAPH_URL` | explorer | Subgraph endpoint on a deployment, server-only: The Graph Network gateway. Shown where `apps/explorer/SPEC.md` ("Data endpoint and the layer below") says, so it never holds a key |
| `GRAPH_API_KEY` | explorer | The Graph API key, server-only. Sent as `Authorization: Bearer`, only to `https://gateway.thegraph.com` |
| `NEXT_PUBLIC_SUBGRAPH_URL` | explorer | Local development endpoint, read with no auth when `SUBGRAPH_URL` is unset |
| `NEXT_PUBLIC_SPONSOR_UI_ENABLED` | explorer | Enable sponsor UI elements |
| `NEXT_PUBLIC_CHANNEL_API_UI_ENABLED` | explorer | Enable Channel API capability and provenance UI |
| `CHANNEL_API_BASE_URL` | explorer | Server-side base URL for the Channel API capability proxy |
| `NEXT_PUBLIC_CHANNEL_API_BASE_URL` | explorer | Optional public fallback base URL for Channel API capability reads |
| `NEXT_PUBLIC_NEYNAR_API_KEY` | explorer | Neynar API (client-side) |

### Seed & Test Tooling

| Variable | Used By | Purpose |
|----------|---------|---------|
| `STACK_PROFILE` | scripts/stack | Profile selector (dev-full, staging-cloud, etc.) |
| `ETS_SUBGRAPH_URL` | ets-cli, scripts/stack/services/seed-data.sh, e2e scripts | Subgraph endpoint override for tooling. Distinct from Tagscan's `SUBGRAPH_URL` |
| `ETSCAN_SUBGRAPH_URL` | scripts/stack/services/cloud-explorer.sh | Keyless gateway URL the explorer deploy writes to Vercel as `SUBGRAPH_URL` |
| `SEED_TAG` | scripts/stack/services/seed-data.sh | Target specific TAG coin for seed-trades |
| `SEED_AMOUNT_WEI` | scripts/stack/services/seed-data.sh | Force exact WETH amount per trade |
| `SEED_TRADER_FUND` | scripts/stack/services/seed-data.sh | Per-wallet funding amount |

### Infrastructure / Alerts

| Variable | Used By | Purpose |
|----------|---------|---------|
| `DISCORD_WEBHOOK_URL` | infrastructure | Alert notifications |
