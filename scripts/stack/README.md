<!-- last-reviewed: 2026-05-14 -->
# ETS Stack Manager

Unified management for the ETS development stack. Start, stop, inspect, and smoke-test local services with one entry point.

## Quick Start

```bash
# Path A: clean local fork, fresh contracts, service startup, smoke verification
./scripts/stack/stack-manager.sh start all --profile dev-full --fresh

# Start everything without resetting local state for an existing fork
./scripts/stack/stack-manager.sh start all --profile dev-full

# Inspect and stop
./scripts/stack/stack-manager.sh status
./scripts/stack/stack-manager.sh stop all
```

The full Path A runbook is [LOCAL-FORK-STACKUP.md](../../docs/development/LOCAL-FORK-STACKUP.md).

For Path A, non-fresh `start all --profile dev-full` is only useful while the same Anvil fork and deployment exports are still coherent. After `stop all` stops Anvil, rerun `start all --profile dev-full --fresh`; non-fresh start creates a new ephemeral fork without redeploying fresh contracts, so Path A smoke can fail the onchain code check.

## Services

| Service | Port(s) | Purpose |
| ------- | ------- | ------- |
| `anvil` | 8545 | Local Base Sepolia fork |
| `graph-node` | 8000 GraphQL, 8020 admin, 5432 Postgres, 5001 IPFS | Local subgraph indexing |
| `channel-api` | 3001 HTTP | Channel API health, capabilities, sponsored/router paths |

Start order is managed by stack-manager. `dev-full --fresh` starts Anvil first, deploys contracts, starts graph-node, runs ETS post-subgraph configuration, starts Channel API, then runs smoke verification. A service that fails to start fails the fresh run at that step.

## Profiles

| Profile | Blockchain | Services | Use case |
| ------- | ---------- | -------- | -------- |
| `dev-full` | Anvil fork of Base Sepolia | All local services | Full local development and Path A |
| `dev-quick` | Anvil fork of Base Sepolia | Anvil only | Quick contract iteration |
| `testnet-local` | Live Base Sepolia | Local graph-node, Channel API | Test against live testnet |
| `testnet-cloud` | Live Base Sepolia | Cloud services | Staging operations |
| `mainnet` | Live Base Mainnet | Cloud services | Production operations |

`--fresh` is intentionally narrow: only `start all --profile dev-full --fresh` is accepted. It refuses non-loopback mutation RPCs.

## Commands

### Lifecycle

```bash
./stack-manager.sh start all --profile dev-full --fresh
./stack-manager.sh start all --profile dev-full
./stack-manager.sh start channel-api
./stack-manager.sh stop all
./stack-manager.sh restart channel-api
./stack-manager.sh status
```

Use `STACK_FRESH_DRY_RUN=1` to validate the fresh cleanup/startup plan without deleting state:

```bash
STACK_FRESH_DRY_RUN=1 ./stack-manager.sh start all --profile dev-full --fresh
```

### Logs

```bash
./stack-manager.sh logs channel-api
./stack-manager.sh logs channel-api --follow
./stack-manager.sh logs all --follow
./stack-manager.sh logs --terminal
./stack-manager.sh logs --sizes
./stack-manager.sh logs --truncate
```

Log files live under `.stack/logs/` at the repo root. The top-level `logs/` path is legacy.

### Validation And Data

```bash
# Path A smoke verification for an already-running dev-full fresh stack
./stack-manager.sh smoke

# General health check
./stack-manager.sh healthcheck

# Generate test tagging records
./stack-manager.sh seed 5

# Execute trades on TAG coins
./stack-manager.sh seed-trades 10

# Show system wallet balances
./stack-manager.sh wallets staging
```

Path A smoke artifacts are written to `.stack/logs/smoke/`, with the runner log at `.stack/logs/smoke.log`. The opt-in e2e harness writes run summaries under `.stack/evidence/path-a-fresh/`.

Stack changes are guarded by the same regression suites CI runs:

```bash
bash scripts/stack/tests/fresh-guard.test.sh
bash scripts/stack/tests/path-a-fresh.test.sh
bash scripts/stack/tests/service-failures.test.sh
```

### Cloud Operations

```bash
./stack-manager.sh cloud-deploy staging
./stack-manager.sh cloud-deploy staging --only contracts
./stack-manager.sh cloud-deploy staging --only contracts --fresh
./stack-manager.sh cloud-deploy staging --only subgraph
./stack-manager.sh cloud-deploy staging --only subgraph --start-block 1h
./stack-manager.sh cloud-status staging
```

Cloud subgraph deploys emit `ReleaseAddressesV1` post-deploy. Non-zero exit from that emit step fails the deploy.

A cloud subgraph deploy publishes a new Studio version label: the patch version after the one in `apps/data-api/src/version.ts`. Before it changes that file, it runs `apps/data-api/scripts/check-changelog.mjs --publishing <next version>`:

- When `apps/data-api/CHANGELOG.md` has no `## v<next version>` entry, the deploy stops, names the entry to add, and leaves `version.ts` unchanged. A rerun targets the same version.
- When the entry exists, `version.ts` is set to the next version and the deploy runs. The deploy counts as failed when the deploy command exits non-zero, or when its output holds one of the markers `Failed to deploy`, `EEXIT: 1`, `error:` or `Deployment failed:` (the graph CLI can exit 0 after a failure). After a failed deploy `version.ts` is set back, so a rerun targets the same version.
- After a successful deploy `version.ts` holds the new version as an uncommitted change. Commit it with the entry's dates and deployment ID filled in.

`--start-block` iterations go through the same gate. Each successful one takes the next version label, so each needs its own entry, and the entry of the version before it must have its dates and deployment ID filled in. The procedure is in [DEPLOYMENT-GUIDE.md, "Subgraph Schema Changes"](../../docs/deployment/DEPLOYMENT-GUIDE.md#subgraph-schema-changes).

## Directory Structure

```text
scripts/stack/
├── stack-manager.sh
├── smoke-test.sh
├── lib/
│   ├── config-loader.sh
│   ├── fresh-guard.sh
│   ├── health-checker.sh
│   ├── log-manager.sh
│   ├── pid-manager.sh
│   ├── smoke-contracts.sh
│   ├── smoke-runner.sh
│   ├── smoke-services.sh
│   ├── state-manager.sh
│   ├── cloud-deployer.sh
│   └── view-logs.sh
├── services/
│   ├── anvil.sh
│   ├── graph-node.sh
│   ├── channel-api.sh
│   └── ...
└── tests/
    ├── fresh-guard.test.sh
    ├── path-a-fresh.test.sh
    └── service-failures.test.sh
```

## State Directory

State lives in `.stack/` at the project root:

```text
.stack/
├── pids/
├── logs/
│   ├── anvil.log
│   ├── graph-node.log
│   ├── channel-api.log
│   ├── smoke.log
│   └── smoke/
├── state/
└── evidence/
    └── path-a-fresh/
```

## Environment Variables

### Required For Path A Fresh

| Variable | Purpose |
| -------- | ------- |
| `ALCHEMY_API_KEY` | Base Sepolia fork source |
| `ETS_DEPLOYER_KEY` | Contract deployment and admin |
| `ETS_PLATFORM_KEY` | Platform operations and fee collection |
| `PRIVATE_KEY` or `~/.config/ets/.env` | CLI writer used by smoke `ets tags create` |

`STAGING_MNEMONIC` is legacy and only needed for pool/test wallets at HD positions 3+.

### Optional Local Controls

| Variable | Default | Purpose |
| -------- | ------- | ------- |
| `GRAPH_POSTGRES_HOST_PORT` | `5432` | Graph Node Postgres host port; change when another local database already uses 5432 |
| `LOG_LEVEL` | `info` | Service log verbosity |
| `STACK_PROFILE` | unset | Override profile for non-`--fresh` commands |
| `STACK_FRESH_DRY_RUN` | unset | Validate fresh plan without cleanup/startup |
| `SEED_TAG` | unset | Target a specific TAG coin for `seed-trades` |
| `SEED_AMOUNT_WEI` | unset | Force exact WETH amount per trade |
| `SEED_TRADER_FUND` | `0.05ether` | Per-wallet funding amount for trade seeding |

### Channel API

| Variable | Purpose |
| -------- | ------- |
| `ETS_CHANNEL_API_KEY` | Local-dev submitter signer private key |
| `ETS_CHANNEL_API_TREASURY_KEY` | Local-dev treasury/top-up signer private key |
| `CHANNEL_API_ENABLED` | Master enable flag; false keeps writes gated |
| `CHANNEL_API_PORT` | HTTP port, default 3001 |
| `CHANNEL_API_POSTGRES_URL` / `CHANNEL_API_POSTGRES_SCHEMA` | Shared Postgres connection and schema |
| `CHANNEL_API_RPC_URL` | Chain RPC URL used by Channel API |
| `CHANNEL_API_ROUTER_ENABLED` | Router-funded path gate |
| `CHANNEL_API_SPONSORED_ENABLED` | Sponsored path gate |
| `CHANNEL_API_WRITE_FROZEN` | Freeze writes while keeping reads/recovery live |
| `CHANNEL_API_WAIT_FOR_INDEX_DEFAULT` | Default `waitForIndex` behavior |
| `CHANNEL_API_REDIS_URL` | Shared Redis for rate limiting and multi-instance coordination |

`dev-full` starts Channel API after graph-node. The service applies migrations idempotently and waits for `/healthz`.

## Troubleshooting

### Service Will Not Start

1. Check status: `./stack-manager.sh status`
2. Check logs: `./stack-manager.sh logs <service>`
3. Check port conflicts: `lsof -i :8545`, `lsof -i :3001`

### Fresh Path A Issues

```bash
STACK_FRESH_DRY_RUN=1 ./stack-manager.sh start all --profile dev-full --fresh
./stack-manager.sh logs all --truncate
./stack-manager.sh smoke
```

Common signatures:

- `Refusing ... non-loopback RPC`: `--fresh` is not running against local Anvil.
- `Local Anvil chainId mismatch`: wrong Anvil fork or stale RPC on port 8545.
- CLI smoke cannot write: set CLI `PRIVATE_KEY` in env or `~/.config/ets/.env`.
- Channel API capabilities returns stale addresses: stop any old process on port 3001 and rerun the fresh command.
- Path A smoke fails fresh contract code after `stop all` plus non-fresh start: rerun `./stack-manager.sh start all --profile dev-full --fresh`; the non-fresh command does not redeploy contracts for the new ephemeral Anvil fork.
## Adding New Services

1. Create `services/my-service.sh` with `my_service_start`, `my_service_stop`, `my_service_info`.
2. Add it to `AVAILABLE_SERVICES` in `stack-manager.sh`.
3. Add health checks in `lib/health-checker.sh`.
4. Add log limits in `lib/log-manager.sh`.
5. Add profile configuration in `lib/config-loader.sh` if needed.

## Related Documentation

- [Local Fork Stack-up](../../docs/development/LOCAL-FORK-STACKUP.md)
- [ETS Stack Guide](../../docs/development/ETS-STACK.md)