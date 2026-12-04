<!-- last-verified: 2026-03-08 -->
# infrastructure — Public Interface Specification

Shared platform services via Docker Compose.

## Stability

| Interface | Stability |
|-----------|-----------|
| Service ports and endpoints | **Stable** — consumed by services and scripts |
| Docker Compose service names | **Stable** — referenced in stack-manager |
| Prometheus scrape config | **Stable** — services expose /metrics |
| Grafana dashboard provisioning | Internal |
| Alert rules | Internal |

## Services

| Service | Container | Port | Purpose |
|---------|-----------|------|---------|
| ETS Core PostgreSQL | `ets-core-postgres` | 5435 | Shared `ets_core` database (Channel API schema) |
| Prometheus | `ets-infra-prometheus` | 9090 | Metrics collection |
| Grafana | `ets-infra-grafana` | 3030 | Dashboards |
| Alertmanager | `ets-infra-alertmanager` | 9093 | Alert routing |
| Discord Webhook | `ets-infra-alertmanager-discord` | - (9094 internal) | Alert bridge |
| Anvil RPC | (separate compose) | 8545 | Local EVM JSON-RPC |

## Usage

```bash
cd infrastructure
docker compose up -d                             # Start all services
docker compose up -d prometheus grafana           # Start specific services
docker compose ps                                 # Check status
docker ps --filter "label=ets.infrastructure=true"  # Filter infra containers
```

## Access URLs

| Service | URL | Credentials |
|---------|-----|-------------|
| Grafana | http://localhost:3030 | admin / admin |
| Prometheus | http://localhost:9090 | - |
| Alertmanager | http://localhost:9093 | - |

## Prometheus Configuration

**Scrape Targets:**

| Target | Port | Endpoint |
|--------|------|----------|
| Channel API | 3001 | /metrics |

Scrape address: `host.docker.internal:3001`

**Alert Rules:**

| File | Alerts |
|------|--------|
| `prometheus/rules/channel-api-alerts.yml` | Channel API availability, DB/Redis errors, operations |

## Alertmanager

- Routes alerts by severity/service/layer.
- Discord notification bridge via `alertmanager-discord` service.
- Requires `DISCORD_WEBHOOK_URL` environment variable.

## Volumes

| Volume | Purpose |
|--------|---------|
| `ets-core-postgres-data` | Shared `ets_core` database (Channel API schema) |
| `ets-infra-prometheus-data` | Metrics (7-day retention) |
| `ets-infra-grafana-data` | Dashboard state |

## Network

All services connect via `ets-infrastructure` bridge network.

## Behavioral Contracts

- **Compose stack**: Input `docker compose up/down` lifecycle commands → output running persistent services. Side effects: creates/uses named Docker volumes and bridge network.
- **Observability**: Prometheus scrapes service metrics and evaluates rules. Alertmanager groups/routes alerts. Grafana auto-provisions datasources and dashboards at startup.
- **Anvil**: Provides forked local EVM JSON-RPC endpoint with an ephemeral chain timeline pinned by stack-manager at startup. Chain state is not persisted across starts.

## Changed By

Update this spec when modifying:
- `docker-compose.yml` — service additions, port changes, new volumes
- `prometheus/prometheus.yml` — scrape target changes
- `prometheus/rules/*.yml` — alert rule changes
- `grafana/provisioning/` — dashboard or datasource changes
