# Infrastructure - Claude Context

Shared platform services for ETS. These are services you deploy and configure, not application code.

## Overview

```
infrastructure/
└── docker-compose.yml      # All platform services
```

> **Note**: Prometheus, Grafana, and Alertmanager configs have moved to `apps/ets-observatory/`. The docker-compose.yml mounts those paths directly.

## Quick Start

```bash
cd infrastructure

# Start all services
docker compose up -d

# Start specific services
docker compose up -d prometheus grafana

# Check status
docker compose ps
```

## Services

| Service | Port | Purpose |
|---------|------|---------|
| ETS Core PostgreSQL | 5435 | Shared `ets_core` database (Channel API `channel_api` schema) |
| Prometheus | 9090 | Metrics collection |
| Grafana | 3030 | Dashboards (admin/admin) |
| Alertmanager | 9093 | Alert routing |
| alertmanager-discord | 9094 (internal) | Discord webhook bridge |

## Observability Stack

### Access URLs (Local)

| Service | URL | Credentials |
|---------|-----|-------------|
| Grafana | http://localhost:3030 | admin / admin |
| Prometheus | http://localhost:9090 | - |
| Alertmanager | http://localhost:9093 | - |

### Metrics Endpoints (Apps)

| Service | Port | Endpoint |
|---------|------|----------|
| Channel API | 3001 | /metrics |

### Alert Rules

Alert rule files are now in the Observatory:

| File | Alerts |
|------|--------|
| `apps/ets-observatory/prometheus/rules/channel-api-alerts.yml` | Channel API availability, DB/Redis errors, operations |

### Verifying Prometheus Targets

```bash
curl -s localhost:9090/api/v1/targets | jq '.data.activeTargets[].labels.job'
# Should show: channel-api
```

## Docker Labels

All infrastructure containers use `ets.infrastructure=true` label for filtering:

```bash
docker ps --filter "label=ets.infrastructure=true"
```

## Network

All services share the `ets-infrastructure` bridge network.

## Volumes

| Volume | Purpose |
|--------|---------|
| `ets-core-postgres-data` | Shared `ets_core` database (Channel API schema) |
| `ets-infra-prometheus-data` | Metrics storage (7d retention) |
| `ets-infra-grafana-data` | Dashboard state |

## Stack Manager Cloud

Cloud service function names must match `cloud_{service_with_underscores}_{action}`. For example, use `cloud_subgraph_*` to match the service script filename `cloud-subgraph.sh`.

## Fly.io Deployment

**`flyctl --yes` flag**: Use `--yes` for non-interactive `flyctl postgres attach`. Without it: `Error: prompt: non interactive`.

**Postgres connect piping**: `flyctl postgres connect` hangs in non-interactive shells. Pipe SQL instead:
```bash
echo 'CREATE DATABASE mydb;' | flyctl postgres connect --app myapp
```

**Secrets `--stage` flag**: `flyctl secrets set --stage` prevents auto-deployment. DB secrets (`DB_HOST`, `DB_PORT`, etc.) should be set during Postgres provisioning, not overwritten on every deploy.

**Drizzle push to Fly Postgres**: Proxy the connection locally, then run `drizzle-kit push` with Fly credentials:
```bash
flyctl proxy 15432:5432 --app dbapp
DB_HOST=localhost DB_PORT=15432 drizzle-kit push --force
```
Use `--force` to skip confirmation.

**BuildKit cache for pnpm**: Preserve pnpm store between Docker builds:
```dockerfile
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
```

## Related Documentation

- [Public Interface Spec](./SPEC.md) - Stable service ports, volumes, and Docker configuration

## Adding New Services

1. Add service to `docker-compose.yml`
2. Use `ets.infrastructure=true` label
3. Join `ets-infrastructure` network
4. Document in this file
