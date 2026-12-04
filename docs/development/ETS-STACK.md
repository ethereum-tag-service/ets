# ETS Stack Guide

How the ETS development and staging environments work end-to-end.

## Local Dev Stack

The canonical full local workflow is Path A:

```bash
./scripts/stack/stack-manager.sh start all --profile dev-full --fresh
```

Path A starts a Base Sepolia Anvil fork, deploys fresh ETS contracts, rebuilds contract exports, funds local operators, starts local services, and runs smoke verification. Use [LOCAL-FORK-STACKUP.md](LOCAL-FORK-STACKUP.md) for the detailed operator runbook and Path A vs Path B distinction.

### Data Flow

```text
Anvil Fork (:8545)
  fresh Base Sepolia fork + fresh ETS deployment
  receives CLI and Channel API writes
  target data arrives inside the tagging transaction (TargetDataObserved)

Graph Node (:8000 GraphQL, :8020 admin)
  indexes fresh fork events for ets-local, including target-data observations

Channel API (:3001 HTTP)
  health, readiness, ETSChannel capabilities, sponsored/router requests
```

### Services

| Service | Runtime | Port(s) | Start / Stop | Logs |
| ------- | ------- | ------- | ------------ | ---- |
| Anvil | Docker (`foundry:latest`) | 8545 | `stack-manager start anvil` | `.stack/logs/anvil.log` |
| Graph Node | Docker Compose (graph-node + IPFS + PG) | 8000, 8020, 5432, 5001 | `stack-manager start graph-node` | `.stack/logs/graph-node.log` |
| Channel API | Fastify (`nohup pnpm dev`) | 3001 HTTP | `stack-manager start channel-api` | `.stack/logs/channel-api.log` |
| ETS Core Postgres (Channel API database) | Docker (postgres:14) | 5435 | Shared infrastructure; holds the `channel_api` schema | service logs |

PIDs are tracked in `.stack/pids/`. Services wait for health checks before reporting as started.

Tagcaster is an external app adapter: github.com/ethereum-tag-service/tagcaster. The ETS stack does not start or configure it.

### Quick Commands

```bash
# Path A, clean local fork with fresh contracts and smoke
./scripts/stack/stack-manager.sh start all --profile dev-full --fresh

# Start without cleaning or redeploying
./scripts/stack/stack-manager.sh start all --profile dev-full

# Other profiles
./scripts/stack/stack-manager.sh start all --profile dev-quick       # Anvil fork only
./scripts/stack/stack-manager.sh start all --profile testnet-local   # Live Base Sepolia + local services

# Status / logs / stop
./scripts/stack/stack-manager.sh status
./scripts/stack/stack-manager.sh logs all --follow
./scripts/stack/stack-manager.sh logs channel-api --follow
./scripts/stack/stack-manager.sh stop all

# Validation
./scripts/stack/stack-manager.sh healthcheck
./scripts/stack/stack-manager.sh smoke

# Seed test data
./scripts/stack/stack-manager.sh seed 4
./scripts/stack/stack-manager.sh seed-trades 10

# Wallet balances
./scripts/stack/stack-manager.sh wallets local
```

### Key Env Vars (Local)

Set in `.env` or `.env.local`:

| Variable | Purpose |
| -------- | ------- |
| `ALCHEMY_API_KEY` | RPC access for the Anvil fork source |
| `ETS_DEPLOYER_KEY` | Contract deployment/admin key |
| `ETS_PLATFORM_KEY` | Platform operations key |
| `PRIVATE_KEY` or `~/.config/ets/.env` | CLI writer for smoke tag creation |
| `CHANNEL_API_ENABLED` | Enables Channel API write/capabilities behavior; false gates writes |
| `CHANNEL_API_POSTGRES_URL` | Channel API database connection |

### Local Limitations

- The subgraph indexes events after the fork block. Pre-fork live events are not replayed unless a script emits new local events.
- The Anvil state is disposable in Path A. Fresh contracts have new local addresses.
- Graph Node polling and startup dominate local indexing latency. Smoke and e2e evidence capture per-step timings.
- Channel API runs as a local `nohup` process. Check `stack-manager status` and `.stack/logs/` after crashes.

## Staging Stack (Base Sepolia)

### Data Flow

```text
Base Sepolia (84532)
  -> The Graph Studio (indexes tagging records and target-data observations)
  -> Explorer / clients
Channel API
  -> sponsored/router channel writes and operation tracking
```

No ETS-operated service sits between a tagging transaction and the indexed
graph. The ETS Core Processor was removed in `ets-ount.12`; its external
cleanup is in
[ETS-CORE-PROCESSOR-DECOMMISSION.md](../deployment/ETS-CORE-PROCESSOR-DECOMMISSION.md).

### Services

| Service | Platform | App / Name | Region | Deploy |
| ------- | -------- | ---------- | ------ | ------ |
| Subgraph | The Graph Studio | `ets-base-sepolia-staging` | - | `cd apps/data-api && pnpm deploy:staging:base` (stops when `apps/data-api/CHANGELOG.md` has no entry for the version; see [DEPLOYMENT-GUIDE.md, "Subgraph Schema Changes"](../deployment/DEPLOYMENT-GUIDE.md#subgraph-schema-changes)) |
| Explorer | Vercel | preview env | - | `vercel deploy` from `apps/explorer/` |
| Grafana | Fly.io | `ets-observatory-grafana-staging` | ewr | stack scripts |

### Cloud Commands

```bash
# Deploy all staging services
./scripts/stack/stack-manager.sh cloud-deploy staging

# Status
./scripts/stack/stack-manager.sh cloud-status staging

# Wallet balances
./scripts/stack/stack-manager.sh wallets staging
```

### Key Env Vars / Secrets (Staging)

Set as Fly.io secrets or in deploy environment:

| Variable | Purpose |
| -------- | ------- |
| `ALCHEMY_API_KEY` | Base Sepolia RPC |
| `STAGING_MNEMONIC` | Legacy pool/test wallet seed where still needed |
| `ETS_DEPLOYER_KEY` | Deployment/admin key |
| `ETS_PLATFORM_KEY` | Platform operations key |
| `BASESCAN_API_KEY` | Contract verification |

Subgraph version can be overridden per environment via `SUBGRAPH_VERSION_BASE_SEPOLIA` or `SUBGRAPH_VERSION_STAGING`.

## Key File Paths

| What | Path |
| ---- | ---- |
| Stack manager | `scripts/stack/stack-manager.sh` |
| Path A runbook | `docs/development/LOCAL-FORK-STACKUP.md` |
| Stack manager docs | `scripts/stack/README.md` |
| Root env template | `.env.template` |
| Anvil Docker Compose | `infrastructure/anvil/docker-compose.yml` |
| Infrastructure Compose | `infrastructure/docker-compose.yml` |
| Graph Node Docker Compose | `apps/data-api/graph-node/docker-compose.yml` |
| Contract deployment exports | `packages/contracts/dist/deployments.cjs` |
| Local logs | `.stack/logs/` |
| Path A smoke evidence | `.stack/logs/smoke/` |
| Path A e2e evidence | `.stack/evidence/path-a-fresh/` |
| Local PIDs | `.stack/pids/` |
| Prometheus config | `apps/ets-observatory/prometheus/` |
| Alertmanager config | `apps/ets-observatory/notifier/alertmanager/` |
